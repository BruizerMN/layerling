/*
 * The static half of the L1 ratchet: two constructions in the editor that let a write start from something older than the
 * document, read from the source with the TypeScript parser (no types are resolved; names and symbols within one file).
 *
 * "State" is a `useState` value, or (since L1-2) a value of the document store as rendered: bound from the snapshot
 * `useDocumentSnapshot` returns.
 *
 *   mirror effects    an effect that copies (anything read from) document or editor STATE into a ref that writers treat as current
 *                     (`useEffect(() => { shapesRef.current = shapes }, [shapes])`): a late effect writes older state back.
 *   rendered writes   a function that hands `commitShapes`, `setShapes`, `commitNotes` or `shapesRef.current =` a value
 *                     computed from the RENDERED scene (`shapes`, `notes`, `selectedIds`, or anything derived from them).
 *
 * Items are named by file and function, never by line, so ordinary edits above them change nothing; each carries how many
 * times it occurs, so a second one in a listed place is new too. The census follows local
 * declarations only: it is a floor, not a proof that nothing else is stale.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(__dirname, "../..");
export const CENSUS_FILES = ["apps/web/src/components/LayerlingEditor.tsx", "apps/web/src/components/workplane/useBuildPlates.ts", "apps/web/src/lib/useCustomShapes.ts"];

// `writeHeld` and `writeSessionRef.current` are the way into an editing session (L1-3): they take a whole scene too.
const SINKS = new Set(["commitShapes", "setShapes", "commitNotes", "writeHeld", "writeSessionRef.current"]);
const SCENE_STATE = ["shapes", "notes", "selectedIds"];

export interface Census {
  mirrorEffects: string[];
  renderedWrites: string[];
}

export function census(files: readonly string[] = CENSUS_FILES): Census {
  const mirrorEffects: string[] = [];
  const renderedWrites: string[] = [];
  for (const relative of files) scan(relative, mirrorEffects, renderedWrites);
  // "name", then "name (2)", "name (3)"…: removing one occurrence removes the highest.
  const numbered = (items: string[]) => {
    const seen = new Map<string, number>();
    return items.map((item) => { const n = (seen.get(item) ?? 0) + 1; seen.set(item, n); return n === 1 ? item : `${item} (${n})`; }).sort();
  };
  return { mirrorEffects: numbered(mirrorEffects), renderedWrites: numbered(renderedWrites) };
}

function scan(relative: string, mirrorEffects: string[], renderedWrites: string[]) {
  const file = path.join(ROOT, relative);
  const program = ts.createProgram([file], { noResolve: true, noLib: true, allowJs: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext });
  const source = program.getSourceFile(file)!;
  const checker = program.getTypeChecker();
  const short = path.basename(relative);
  const walk = (node: ts.Node, visit: (n: ts.Node) => void) => { visit(node); ts.forEachChild(node, (child) => walk(child, visit)); };
  const symbolOf = (id: ts.Identifier) =>
    id.parent && ts.isShorthandPropertyAssignment(id.parent) && id.parent.name === id ? checker.getShorthandAssignmentValueSymbol(id.parent) : checker.getSymbolAtLocation(id);
  const isRead = (id: ts.Identifier) => {
    const p = id.parent;
    if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
    if (ts.isPropertyAssignment(p) && p.name === id) return false;
    if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && p.name === id) return false;
    if (ts.isBindingElement(p) && p.propertyName === id) return false;
    return true;
  };
  const isCall = (e: ts.Expression, name: RegExp) => ts.isCallExpression(e) && name.test(e.expression.getText(source));

  // State of the component (every `const [x, setX] = useState`), and the scene among it. A hook takes the scene as options.
  const state = new Set<ts.Symbol>();
  const scene = new Map<ts.Symbol, string>();
  walk(source, (n) => {
    if (!((ts.isBindingElement(n) || ts.isParameter(n)) && ts.isIdentifier(n.name))) return;
    const parent = n.parent as ts.Node & { parent: any };
    const fromState = ts.isArrayBindingPattern(parent) && parent.parent.initializer && /useState/.test(parent.parent.initializer.getText(source)) && parent.elements[0] === (n as ts.BindingElement);
    const fromHookOptions = !short.startsWith("LayerlingEditor") && ts.isObjectBindingPattern(parent);
    const symbol = symbolOf(n.name);
    if (!symbol) return;
    if (fromState) state.add(symbol);
    if (SCENE_STATE.includes(n.name.text) && (fromState || fromHookOptions)) scene.set(symbol, n.name.text);
  });

  // L1-2: what is rendered from the document store is state too: `const renderedDocument = useDocumentSnapshot(...)`, then
  // names destructured from it or read off it.
  const snapshots = new Set<ts.Symbol>();
  walk(source, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isCall(n.initializer, /^useDocumentSnapshot$/)) {
      const s = symbolOf(n.name);
      if (s) snapshots.add(s);
    }
  });
  const fromSnapshot = (e: ts.Expression | undefined) => Boolean(e && ts.isIdentifier(e) && snapshots.has(symbolOf(e)!));
  const noteStored = (name: ts.Identifier) => {
    const s = symbolOf(name);
    if (!s) return;
    state.add(s);
    if (SCENE_STATE.includes(name.text)) scene.set(s, name.text);
  };
  walk(source, (n) => {
    if (!ts.isVariableDeclaration(n) || !n.initializer) return;
    if (ts.isObjectBindingPattern(n.name) && fromSnapshot(n.initializer)) for (const element of n.name.elements) { if (ts.isIdentifier(element.name)) noteStored(element.name); }
    if (ts.isIdentifier(n.name) && ts.isPropertyAccessExpression(n.initializer) && fromSnapshot(n.initializer.expression)) noteStored(n.name);
  });

  // Values computed from the scene while rendering (plain consts and memos). Refs and callbacks are not values of a render.
  const declarations: ts.VariableDeclaration[] = [];
  walk(source, (n) => { if (ts.isVariableDeclaration(n) && n.initializer) declarations.push(n); });
  const enclosingFunction = (n: ts.Node) => { let p = n.parent; while (p && !ts.isFunctionLike(p)) p = p.parent; return p as ts.SignatureDeclaration | undefined; };
  const componentScope = (n: ts.Node) => { const f = enclosingFunction(n); return Boolean(f && !enclosingFunction(f)); };
  const refersTo = (node: ts.Node, set: ReadonlyMap<ts.Symbol, string>) => {
    let hit: string | null = null;
    walk(node, (c) => { if (!hit && ts.isIdentifier(c) && isRead(c)) { const s = symbolOf(c); if (s && set.has(s)) hit = c.text; } });
    return hit;
  };
  const derived = new Map(scene);
  for (let changed = true; changed;) {
    changed = false;
    for (const d of declarations) {
      const init = d.initializer!;
      if (!componentScope(d) || ts.isArrowFunction(init) || ts.isFunctionExpression(init) || isCall(init, /^(React\.)?(useCallback|useRef|useState)$/)) continue;
      if (!refersTo(init, derived)) continue;
      const names: ts.Identifier[] = [];
      if (ts.isIdentifier(d.name)) names.push(d.name);
      else walk(d.name, (c) => { if (ts.isBindingElement(c) && ts.isIdentifier(c.name)) names.push(c.name); });
      for (const name of names) { const s = symbolOf(name); if (s && !derived.has(s)) { derived.set(s, name.text); changed = true; } }
    }
  }

  // The outermost named function inside the component that holds a node.
  const unitOf = (n: ts.Node) => {
    const chain: ts.Node[] = [];
    for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p)) chain.push(p);
    chain.reverse();
    const fn = (chain[1] ?? chain[0]) as (ts.SignatureDeclaration & { name?: ts.Node }) | undefined;
    if (!fn) return { fn: undefined, name: "<module>" };
    let p: any = fn.parent;
    let name = fn.name ? fn.name.getText(source) : null;
    let hook: string | null = null;
    if (!name && p && ts.isCallExpression(p)) { hook = p.expression.getText(source); p = p.parent; }
    if (!name && p && ts.isVariableDeclaration(p)) name = p.name.getText(source);
    // An unnamed effect or callback: named by the sink's own text so that it stays the same item when lines move.
    if (!name) name = `${hook ?? "fn"}(${n.getText(source).replace(/\s+/g, " ").slice(0, 48)})`;
    return { fn, name };
  };

  // Does an expression inside a function draw on the rendered scene? Local declarations and assignments are followed.
  function rendered(expression: ts.Node, fn: ts.Node | undefined, seen = new Set<ts.Symbol>()): boolean {
    let found = false;
    walk(expression, (c) => {
      if (found || !ts.isIdentifier(c) || !isRead(c)) return;
      const s = symbolOf(c);
      if (!s) return;
      if (derived.has(s)) { found = true; return; }
      if (seen.has(s)) return;
      seen.add(s);
      const declaration: any = s.valueDeclaration;
      if (!declaration || !fn || declaration.pos < fn.pos || declaration.end > fn.end) return;
      if (ts.isParameter(declaration)) {
        const owner: any = declaration.parent;
        if (owner?.parent && ts.isCallExpression(owner.parent) && ts.isPropertyAccessExpression(owner.parent.expression)) found = rendered(owner.parent.expression.expression, fn, seen) || found;
        return;
      }
      let d: any = declaration;
      while (d && !ts.isVariableDeclaration(d)) d = d.parent;
      if (d?.initializer) found = rendered(d.initializer, fn, seen) || found;
      if (d && ts.isVariableDeclarationList(d.parent) && ts.isForOfStatement(d.parent.parent)) found = rendered(d.parent.parent.expression, fn, seen) || found;
      walk(fn, (a) => { if (ts.isBinaryExpression(a) && a.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(a.left) && symbolOf(a.left) === s) found = rendered(a.right, fn, seen) || found; });
    });
    return found;
  }

  const refAssignment = (n: ts.Node) =>
    ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === "current" && ts.isIdentifier(n.left.expression)
      ? { ref: n.left.expression.text, value: n.right }
      : null;

  walk(source, (n) => {
    // Mirror effects.
    if (ts.isCallExpression(n) && /^(React\.)?use(Layout)?Effect$/.test(n.expression.getText(source)) && n.arguments[0]) {
      walk(n.arguments[0], (inner) => {
        const assignment = refAssignment(inner);
        if (!assignment) return;
        const reads = new Set<string>();
        walk(assignment.value, (c) => { if (ts.isIdentifier(c) && isRead(c)) { const s = symbolOf(c); if (s && (state.has(s) || scene.has(s))) reads.add(c.text); } });
        if (reads.size) mirrorEffects.push(`${short}: ${assignment.ref} <= ${[...reads].sort().join("+")}`);
      });
    }
    // Writes built from rendered scene values.
    let sink: string | null = null;
    let argument: ts.Node | null = null;
    if (ts.isCallExpression(n) && SINKS.has(n.expression.getText(source)) && n.arguments[0]) { sink = n.expression.getText(source); argument = n.arguments[0]; }
    const assignment = refAssignment(n);
    if (assignment?.ref === "shapesRef") { sink = "shapesRef="; argument = assignment.value; }
    if (!sink || !argument) return;
    const unit = unitOf(n);
    // The mirror effects themselves are listed above, not here.
    if (assignment && ts.isIdentifier(argument) && scene.has(symbolOf(argument)!)) return;
    if (rendered(argument, unit.fn)) renderedWrites.push(`${short}: ${unit.name} -> ${sink}`);
  });
}

/*
 * The second inventory (L1-3, P10): EVERY place that writes a whole scene, whatever it computed it from. `commitShapes` and
 * `setShapes` take a scene their caller composed; so does `set("shapes", ...)` on the store. No new place may adopt the
 * pattern while the commands are being moved off it, so the whole application source is read and every use is listed:
 * a call, or handing the function to someone else (a hook's options, a prop). Dependency lists, declarations and types
 * are not uses. A necessary exception is added to the list BY NAME, with its justification in violations.json.
 */
const WHOLE_SCENE = new Set(["commitShapes", "setShapes", "writeHeld"]);

export function wholeSceneWriters(root = path.join(ROOT, "apps/web/src")): string[] {
  const out: string[] = [];
  const files = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(path.join(directory, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(directory, entry.name)] : []));
  for (const file of files(root).sort()) {
    const text = readFileSync(file, "utf8");
    if (!/commitShapes|setShapes|writeHeld|writeSessionRef|set\("shapes"/.test(text)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const short = path.relative(root, file);
    const owner = (node: ts.Node) => {
      const names: string[] = [];
      for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
        if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name && ts.isIdentifier(p.name)) names.unshift(p.name.text);
        else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(p.left)) names.unshift(p.left.getText(source));
      }
      // the component (or hook) itself, then the first function inside it
      return names[1] ?? names[0] ?? "<module>";
    };
    const inDependencyList = (node: ts.Node) => {
      const list = node.parent;
      return ts.isArrayLiteralExpression(list) && ts.isCallExpression(list.parent) && /^(React\.)?use(Callback|Effect|LayoutEffect|Memo)$/.test(list.parent.expression.getText(source)) && list.parent.arguments.indexOf(list) > 0;
    };
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && WHOLE_SCENE.has(node.text)) {
        const p = node.parent;
        const declares = (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isPropertySignature(p) || ts.isFunctionDeclaration(p) || ts.isMethodSignature(p)) && p.name === node;
        const names = (ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node) || ts.isTypeQueryNode(p) || ts.isImportSpecifier(p);
        if (!declares && !names && !inDependencyList(node)) out.push(`${short}: ${owner(node)} -> ${node.text}${ts.isCallExpression(p) && p.expression === node ? "" : " (handed on)"}`);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "set" && node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "shapes") {
        out.push(`${short}: ${owner(node)} -> set("shapes")`);
      }
      if (ts.isCallExpression(node) && node.expression.getText(source) === "writeSessionRef.current") out.push(`${short}: ${owner(node)} -> writeSessionRef.current`);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const seen = new Map<string, number>();
  return out.map((item) => { const n = (seen.get(item) ?? 0) + 1; seen.set(item, n); return n === 1 ? item : `${item} (${n})`; }).sort();
}


/*
 * The third inventory (L1-4 family 6b, P17): scenes built OUTSIDE the boundary and handed INTO it. `editShapes` (and `editHeld`, `editAfterWait`) give
 * the command the document as it is now (`compose(current, …)`); a command that ignores it and returns a scene it built elsewhere passes the boundary's
 * review but writes a scene the boundary did not compose (BUILD-0160 §7). Read from the source:
 *
 *   handedInScenes      a boundary call whose compose returns a `shapes:` value that does not come from compose's own `current` parameter (directly, or
 *                       through a local of compose computed from it); a compose that is not written inline; and every ADAPTER: a function that hands
 *                       its own parameter to the boundary that way (the MCP adapter), named once. Named in violations.json; shrinks only.
 *   staleHandOffs       a call of such an adapter (`mcpCommit(scene, …)`) whose scene is a local assigned BEFORE an `await` that comes before the call in
 *                       the same function: a scene composed before a wait and written after it. Must be empty: no stale whole-scene commit, through the
 *                       boundary or not.
 *   asyncFinalCommits   every `editAfterWait(class, …)`: an asynchronous command's final write behind the boundary, with its L1-5 class (C, D, E, F of
 *                       docs/L1-5-ASYNC-INVENTORY.md). The boundary judges that write; the RESULT was computed before the wait, so these are the remaining
 *                       asynchronous correctness limitations, by name. The list matches the source exactly (a site that changes class is a change).
 */
const BOUNDARY = new Set(["editShapes", "editHeld", "editAfterWait", "editWithTicket", "editTransition"]);

/**
 * L1-5 part 2 (P19): `wholeProjectFingerprints` lists every comparison of the WHOLE project's fingerprint (`projectShapesFingerprint(shapesRef.current)` or
 * the AI bridge's `currentShapes()`) by the function it is in: the conservative guard L1-5 replaces with dependency tickets. What is left is listed with its
 * reason (a stricter guard kept by decision, a test that is not a guard, the development-only AI bridge); nothing may be added without one.
 */
export interface HandOffs { handedInScenes: string[]; staleHandOffs: string[]; asyncFinalCommits: string[]; wholeProjectFingerprints: string[] }

export function handOffs(files: readonly string[] = CENSUS_FILES, rootDir = ROOT): HandOffs {
  const handed: string[] = [];
  const stale: string[] = [];
  const asyncCommits: string[] = [];
  const fingerprints: string[] = [];
  for (const relative of files) {
    const file = path.join(rootDir, relative);
    const text = readFileSync(file, "utf8");
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const short = path.basename(file);
    const isFn = (n: ts.Node): n is ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);
    const owner = (node: ts.Node) => {
      const names: string[] = [];
      for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
        if ((ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p)) && p.name && ts.isIdentifier(p.name)) names.unshift(p.name.text);
        else if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) names.unshift(p.name.text);
        else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(p.left)) names.unshift(p.left.getText(source));
      }
      return names[1] ?? names[0] ?? "<module>";
    };
    const mentions = (node: ts.Node, names: ReadonlySet<string>) => {
      let hit = false;
      const go = (n: ts.Node) => { if (hit) return; if (ts.isIdentifier(n) && names.has(n.text)) hit = true; else ts.forEachChild(n, go); };
      go(node);
      return hit;
    };
    /** The identifiers inside `fn` derived from its first parameter: the parameter, and locals whose initializer (or a later assignment) mentions one. */
    const derivedNames = (fn: ts.ArrowFunction | ts.FunctionExpression) => {
      const first = fn.parameters[0];
      const names = new Set<string>();
      if (!first) return names;
      if (ts.isIdentifier(first.name)) names.add(first.name.text);
      let grew = true;
      while (grew) {
        grew = false;
        const go = (n: ts.Node) => {
          const targets: Array<{ name: string; value: ts.Node }> = [];
          if (ts.isVariableDeclaration(n) && n.initializer) {
            // `const x = …` and `const { a, b } = …`
            const bind = (b: ts.Node) => { if ((ts.isVariableDeclaration(b) || ts.isBindingElement(b)) && ts.isIdentifier(b.name)) targets.push({ name: b.name.text, value: n.initializer! }); ts.forEachChild(b, bind); };
            bind(n);
          }
          if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) targets.push({ name: n.left.text, value: n.right });
          for (const target of targets) if (!names.has(target.name) && mentions(target.value, names)) { names.add(target.name); grew = true; }
          ts.forEachChild(n, go);
        };
        go(fn.body);
      }
      return names;
    };
    /**
     * The `shapes:` values a compose returns (any object literal in it, as written). A value under an IDENTITY GUARD on the parameter
     * (`current === composedFrom ? { shapes: next } : null`) is the document itself, recomposed: it is taken only when `current` IS the scene it was built
     * from, so it counts as composed from `current` (the 6a pattern for a scene a helper builds in the same run).
     */
    const sceneValues = (fn: ts.Node, param: string | null) => {
      const out: ts.Node[] = [];
      const guarded = (n: ts.Node) => {
        for (let p: ts.Node | undefined = n.parent; p && p !== fn; p = p.parent) {
          if (ts.isConditionalExpression(p) && isAncestorOf(p.whenTrue, n) && ts.isBinaryExpression(p.condition) && p.condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
            && param && [p.condition.left, p.condition.right].some((side) => ts.isIdentifier(side) && side.text === param)) return true;
        }
        return false;
      };
      const go = (n: ts.Node) => {
        if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "shapes" && ts.isObjectLiteralExpression(n.parent) && !guarded(n)) out.push(n.initializer);
        if (ts.isShorthandPropertyAssignment(n) && n.name.text === "shapes" && !guarded(n)) out.push(n.name);
        ts.forEachChild(n, go);
      };
      go(fn);
      return out;
    };
    const isAncestorOf = (a: ts.Node, b: ts.Node) => { for (let p: ts.Node | undefined = b; p; p = p.parent) if (p === a) return true; return false; };
    /** A compose handed by the name of a local function (`const compose = (current) => …; editShapes("nudge", compose)`). */
    const localFunction = (id: ts.Identifier, from: ts.Node): ts.ArrowFunction | ts.FunctionExpression | undefined => {
      for (let p: ts.Node | undefined = from.parent; p; p = p.parent) {
        let found: ts.ArrowFunction | ts.FunctionExpression | undefined;
        const go = (n: ts.Node) => {
          if (found) return;
          if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === id.text && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) found = n.initializer;
          else if (n === p || !isFn(n)) ts.forEachChild(n, go);
        };
        if (ts.isBlock(p) || isFn(p)) { go(p); if (found) return found; }
      }
      return undefined;
    };
    const adapters = new Map<string, number>();
    const enclosing = (node: ts.Node) => { for (let p = node.parent; p; p = p.parent) if (isFn(p)) return p; return null; };
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && BOUNDARY.has(node.expression.text)) {
        const callee = node.expression.text;
        let compose = [...node.arguments].reverse().find((argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) as ts.ArrowFunction | ts.FunctionExpression | undefined;
        if (!compose) for (const argument of node.arguments) if (ts.isIdentifier(argument)) compose = compose ?? localFunction(argument, node);
        if (callee === "editAfterWait") {
          const kind = node.arguments[0] && ts.isStringLiteral(node.arguments[0]) ? node.arguments[0].text : "?";
          asyncCommits.push(`${short}: ${owner(node)} -> editAfterWait [${kind}]`);
        }
        // L1-5: a final write judged by a dependency ticket (lib/document/asyncTicket.ts)
        if (callee === "editWithTicket") asyncCommits.push(`${short}: ${owner(node)} -> editWithTicket [T]`);
        if (!compose) {
          // a compose handed on by name (a wrapper's own parameter, such as `propertyEdit`'s): its callers are read where it is defined
          if (!(node.arguments.some((argument) => ts.isIdentifier(argument) && enclosing(node)?.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === argument.text)))) handed.push(`${short}: ${owner(node)} -> ${callee} (compose not inline)`);
        } else {
          const names = derivedNames(compose);
          const param = compose.parameters[0] && ts.isIdentifier(compose.parameters[0].name) ? compose.parameters[0].name.text : null;
          for (const value of sceneValues(compose.body, param)) {
            if (mentions(value, names)) continue;
            // the scene is a parameter of the function around the call: an adapter; its callers hand the scene
            const outer = enclosing(node);
            const index = outer ? outer.parameters.findIndex((p) => ts.isIdentifier(p.name) && ts.isIdentifier(value) && p.name.text === value.text) : -1;
            const holder = outer?.parent && ts.isVariableDeclaration(outer.parent) && ts.isIdentifier(outer.parent.name) ? outer.parent.name.text : null;
            const name = index >= 0 && holder ? holder : outer ? owner(compose) : "<module>";
            if (index >= 0) adapters.set(name, index);
            handed.push(`${short}: ${name} -> ${callee} (scene handed in${index >= 0 ? ", adapter" : ""})`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    // Callers of the adapters: no scene assigned before an await and handed in after it.
    const isAncestor = (a: ts.Node, b: ts.Node) => { for (let p: ts.Node | undefined = b; p; p = p.parent) if (p === a) return true; return false; };
    // A node can run before `call` unless it sits in another `case` of a switch, or in the other branch of an `if`, than the call.
    const exclusive = (n: ts.Node, call: ts.Node) => {
      for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
        if ((ts.isCaseClause(p) || ts.isDefaultClause(p)) && !isAncestor(p, call) && isAncestor(p.parent, call)) return true;
        if (ts.isIfStatement(p) && p.elseStatement) {
          const inThen = isAncestor(p.thenStatement, n), callInThen = isAncestor(p.thenStatement, call);
          const inElse = isAncestor(p.elseStatement, n), callInElse = isAncestor(p.elseStatement, call);
          if ((inThen && callInElse) || (inElse && callInThen)) return true;
        }
      }
      return false;
    };
    const awaitsBetween = (fn: ts.Node, from: number, call: ts.Node) => {
      let hit = false;
      const go = (n: ts.Node) => { if (hit || n.end <= from || n.pos >= call.pos) return; if (n !== fn && isFn(n)) return; if (ts.isAwaitExpression(n) && n.pos >= from && !exclusive(n, call)) hit = true; else ts.forEachChild(n, go); };
      go(fn);
      return hit;
    };
    // the declaration is in scope at the call (its block contains the call)
    const inScope = (decl: ts.Node, call: ts.Node) => { for (let p = decl.parent; p; p = p.parent) if (ts.isBlock(p) || ts.isCaseClause(p) || ts.isDefaultClause(p) || ts.isSourceFile(p) || isFn(p)) return isAncestor(p, call); return false; };
    const visitCalls = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && adapters.has(node.expression.text)) {
        const scene = node.arguments[adapters.get(node.expression.text)!];
        const fn = enclosing(node);
        // A scene that reads the document AT the hand-off (`currentShapes()`, `shapesRef.current`, or a local function that does, called there) is composed
        // in the same run as the write, whatever ids or results it uses: not stale.
        const LIVE = /\bcurrentShapes\(\)|\bshapesRef\.current\b/;
        const liveFunctions = new Set<string>();
        if (fn) {
          const collect = (n: ts.Node) => {
            if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) && LIVE.test(n.initializer.getText(source))) liveFunctions.add(n.name.text);
            ts.forEachChild(n, collect);
          };
          collect(fn);
        }
        const live = scene && (LIVE.test(scene.getText(source)) || [...liveFunctions].some((name) => new RegExp(`\\b${name}\\(`).test(scene.getText(source))));
        if (scene && fn && !live) {
          const locals = new Set<string>();
          const go = (n: ts.Node) => { if (ts.isIdentifier(n)) locals.add(n.text); ts.forEachChild(n, go); };
          go(scene);
          // the last assignment of each local the scene mentions, before the call, within the function
          let lastAssignment = -1;
          const find = (n: ts.Node) => {
            if (n.pos >= node.pos) return;
            if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && locals.has(n.name.text) && n.initializer && inScope(n, node)) lastAssignment = Math.max(lastAssignment, n.end);
            // a destructuring declaration (`const { nextShapes } = …`)
            if (ts.isVariableDeclaration(n) && !ts.isIdentifier(n.name) && n.initializer && inScope(n, node)) {
              const bound: string[] = [];
              const names = (b: ts.Node) => { if (ts.isBindingElement(b) && ts.isIdentifier(b.name)) bound.push(b.name.text); ts.forEachChild(b, names); };
              names(n.name);
              if (bound.some((name) => locals.has(name))) lastAssignment = Math.max(lastAssignment, n.end);
            }
            if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && locals.has(n.left.text) && !exclusive(n, node)) lastAssignment = Math.max(lastAssignment, n.end);
            ts.forEachChild(n, find);
          };
          find(fn);
          if (lastAssignment >= 0 && awaitsBetween(fn, lastAssignment, node)) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            stale.push(`${short}: ${owner(node)} -> ${node.expression.text} (scene assigned before an await; line ${line + 1})`);
          }
        }
      }
      ts.forEachChild(node, visitCalls);
    };
    visitCalls(source);
    const visitFingerprints = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "projectShapesFingerprint" && node.arguments[0]) {
        const argument = node.arguments[0].getText(source);
        if (argument === "shapesRef.current" || argument === "currentShapes()") fingerprints.push(`${short}: ${owner(node)} (whole project)`);
      }
      ts.forEachChild(node, visitFingerprints);
    };
    visitFingerprints(source);
  }
  const numbered = (items: string[]) => {
    const seen = new Map<string, number>();
    return items.map((item) => { const n = (seen.get(item) ?? 0) + 1; seen.set(item, n); return n === 1 ? item : `${item} (${n})`; }).sort();
  };
  return { handedInScenes: numbered(handed), staleHandOffs: stale.sort(), asyncFinalCommits: numbered(asyncCommits), wholeProjectFingerprints: numbered(fingerprints) };
}

/*
 * L1-6c (P22): the RENDERER mirrors. `renderedShapesRef` and `renderWaitersRef` hold what the renderer has DRAWN, so that a screenshot or the native
 * bridge's acknowledgement can wait for a draw. That is renderer state, not document state: the census names every function that reads them and
 * says whether the same function can write the document. Nothing that writes the document may read them.
 */
export const RENDERER_MIRRORS = ["renderedShapesRef", "renderWaitersRef"];
const DOCUMENT_WRITE_CALLEE = /^(commitShapes|setShapes|commitNotes|writeHeld|writeSessionRef\.current|editShapes|editHeld|editTransition|editWithTicket|editAfterWait|editPlates|mcpCommit|restoreHistoryEntry|setNotes|setWorkspaceSettings|documentStore\.(set|transact))$/;
export function rendererMirrorUsers(files: readonly string[] = CENSUS_FILES, root: string = ROOT): { users: string[]; writers: string[] } {
  const users: string[] = [];
  const writers: string[] = [];
  for (const relative of files) {
    const file = path.join(root, relative);
    const program = ts.createProgram([file], { noResolve: true, noLib: true, allowJs: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext });
    const source = program.getSourceFile(file)!;
    program.getTypeChecker(); // binds the parents
    const short = path.basename(relative);
    const walk = (node: ts.Node, visit: (n: ts.Node) => void) => { visit(node); ts.forEachChild(node, (child) => walk(child, visit)); };
    // The nearest named function (a const bound to a function, or a function declaration, or a property function), as in the other inventories.
    const unitName = (n: ts.Node): string => {
      for (let p: ts.Node | undefined = n; p; p = p.parent) {
        if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.initializer && /^(useCallback|async|function|\(|[A-Za-z_$][\w$]*\s*=>)/.test(p.initializer.getText(source))) return p.name.text;
        if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && ts.isFunctionLike(p.initializer)) return p.name.text;
        if (ts.isCallExpression(p) && /^(React\.)?use(Layout)?Effect$/.test(p.expression.getText(source))) return "effect";
      }
      return "(module)";
    };
    const unitNode = (n: ts.Node): ts.Node => {
      for (let p: ts.Node | undefined = n; p; p = p.parent) {
        if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.initializer && /^(useCallback|async|function|\(|[A-Za-z_$][\w$]*\s*=>)/.test(p.initializer.getText(source))) return p;
        if (ts.isFunctionDeclaration(p)) return p;
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && ts.isFunctionLike(p.initializer)) return p;
        if (ts.isCallExpression(p) && /^(React\.)?use(Layout)?Effect$/.test(p.expression.getText(source))) return p;
      }
      return source;
    };
    const seen = new Set<ts.Node>();
    walk(source, (n) => {
      if (!ts.isIdentifier(n) || !RENDERER_MIRRORS.includes(n.text)) return;
      if (ts.isVariableDeclaration(n.parent) && n.parent.name === n) return;
      const unit = unitNode(n);
      const name = `${short}: ${unitName(n)} (${n.text})`;
      if (!users.includes(name)) users.push(name);
      if (seen.has(unit)) return;
      seen.add(unit);
      let writes = false;
      walk(unit, (c) => { if (ts.isCallExpression(c) && DOCUMENT_WRITE_CALLEE.test(c.expression.getText(source))) writes = true; });
      if (writes) writers.push(`${short}: ${unitName(n)}`);
    });
  }
  return { users: users.sort(), writers: writers.sort() };
}
