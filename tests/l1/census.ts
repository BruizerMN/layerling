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

