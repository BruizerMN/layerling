// @vitest-environment jsdom
/*
 * L1-6b (P21, L1-6 plan §1): a randomized corpus over the SESSION TRANSITIONS (enter, nested enter, Done, Cancel, a breadcrumb), edits inside and outside a
 * session, Undo and Redo, against an INDEPENDENT model written without production code: the object tree by name, the open levels, the document history and
 * the session's own history (with its floor at the opening), and Cancel's restore of a level as it was when that level opened.
 *
 * After every step the app's object tree (with its open levels) must equal the model's; after the run the document's Undo chain must equal the model's.
 * The whole-session Cancel and an unchanged outermost Done must also hand back the very objects the document had (A2): checked whenever they happen.
 */
import manifoldModule from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { seeded } from "./model";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());
beforeAll(async () => {
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});
const state = () => (window as any).__layerlingViewportHandlers.current.documentState();
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const WAIT = 1500;

// ---------------------------------------------------------------- the model (no production code)
type N = { id: string; name: string; children: N[] | null };
type Tree = N[];
type SessionState = { tree: Tree; open: string[]; opened: Record<string, N> };
const clone = (tree: Tree): Tree => tree.map((n) => ({ ...n, children: n.children ? clone(n.children) : null }));
const showInner = (tree: Tree, open: readonly string[]): string => tree.map((n) => `${n.name}${open.includes(n.id) ? "*" : ""}${n.children?.length ? `(${n.children.map((c) => showInner([c], open)).join(",")})` : ""}`).join(" ");
const find = (tree: Tree, id: string): N | null => { for (const n of tree) { if (n.id === id) return n; const inner = n.children ? find(n.children, id) : null; if (inner) return inner; } return null; };
const replace = (tree: Tree, id: string, by: N): Tree => tree.map((n) => (n.id === id ? by : { ...n, children: n.children ? replace(n.children, id, by) : null }));
const same = (a: Tree, b: Tree) => showInner(a, []) === showInner(b, []);

class Model {
  doc: Tree[];
  index = 0;
  session: { history: SessionState[]; index: number; before: Tree } | null = null;
  constructor(tree: Tree) { this.doc = [tree]; }
  get tree(): Tree { return this.session ? this.session.history[this.session.index].tree : this.doc[this.index]; }
  get open(): string[] { return this.session ? this.session.history[this.session.index].open : []; }
  private get now(): SessionState { return this.session!.history[this.session!.index]; }
  /** What may be edited: the innermost open group's parts, or the top level. */
  members(): N[] { const open = this.open; return open.length ? find(this.tree, open.at(-1)!)!.children! : this.tree; }
  /** What may be renamed by its id: the top level, or in a session the innermost level's parts (a part inside a closed group is addressed by a path, not driven here). */
  renamable(id: string): boolean { return this.members().some((n) => n.id === id); }
  private docCommit(tree: Tree) { if (same(tree, this.doc[this.index])) return; this.doc = [...this.doc.slice(0, this.index + 1), tree]; this.index += 1; }
  private sessionCommit(next: SessionState) { const s = this.session!; s.history = [...s.history.slice(0, s.index + 1), next]; s.index += 1; }
  rename(id: string, name: string) {
    if (!this.renamable(id)) return; // outside the context: refused
    const target = find(this.tree, id)!;
    const tree = replace(this.tree, id, { ...target, name });
    if (this.session) this.sessionCommit({ ...this.now, tree }); else this.docCommit(tree);
  }
  enter(id: string): boolean {
    const target = this.members().find((n) => n.id === id && n.children?.length);
    if (!target) return false;
    if (!this.session) { this.session = { history: [{ tree: clone(this.tree), open: [id], opened: { [id]: target } }], index: 0, before: this.tree }; return true; }
    this.sessionCommit({ tree: this.tree, open: [...this.open, id], opened: { ...this.now.opened, [id]: target } });
    return true;
  }
  /** Done of the innermost level; with `keep`, the levels deeper than `keep` together (a breadcrumb). */
  done(keep = this.open.length - 1) {
    if (!this.session || keep >= this.open.length) return;
    if (keep === 0) { const tree = this.tree; const before = this.session.before; this.session = null; this.docCommit(same(tree, before) ? before : tree); return; }
    this.sessionCommit({ ...this.now, open: this.open.slice(0, keep) });
  }
  cancel() {
    if (!this.session) return;
    if (this.open.length === 1) { this.session = null; return; }
    const id = this.open.at(-1)!;
    this.sessionCommit({ ...this.now, tree: replace(this.tree, id, this.now.opened[id]), open: this.open.slice(0, -1) });
  }
  undo() { if (this.session) { if (this.session.index > 0) this.session.index -= 1; } else if (this.index > 0) this.index -= 1; }
  redo() { if (this.session) { if (this.session.index < this.session.history.length - 1) this.session.index += 1; } else if (this.index < this.doc.length - 1) this.index += 1; }
  view(): string { return showInner(this.tree, this.open); }
  chain(): string[] { return this.doc.slice(0, this.index + 1).reverse().map((tree) => showInner(tree, [])); }
}

// ---------------------------------------------------------------- the app
function solid(id: string, x: number, z: number): WorkplaneShape {
  return { ...box(id, { x }), z } as WorkplaneShape;
}
async function group(id: string, parts: WorkplaneShape[]) {
  const built = await buildGroupedShapeFromSelection(parts, 100_000, { keepNestedGroups: true });
  return { ...built.group!, id, name: id } as WorkplaneShape;
}
async function design(): Promise<Tree> {
  const h = await group("H", [solid("C", 0, 40), solid("D", 30, 40)]);
  const g = await group("G", [solid("A", 0, 0), solid("B", 30, 0), h]);
  const k = await group("K", [solid("E", 100, 0), solid("F", 130, 0)]);
  app = await App.open([g, k, solid("X", 200, 0)]);
  app.send("ribbon.native", { enabled: true });
  app.inspectorShown();
  await app.settle(600);
  // one ordinary step first (the first commit after opening canonicalizes the top-level objects once)
  app.rename((await app.ids()).X, "X0");
  await app.settle(300);
  const leaf = (id: string): N => ({ id, name: id, children: null });
  return [
    { id: "G", name: "G", children: [leaf("A"), leaf("B"), { id: "H", name: "H", children: [leaf("C"), leaf("D")] }] },
    { id: "K", name: "K", children: [leaf("E"), leaf("F")] },
    { id: "X", name: "X", children: null },
  ];
}

type Kind = "enter" | "rename" | "done" | "cancel" | "crumb" | "undo" | "redo";
const KINDS: readonly Kind[] = ["enter", "enter", "rename", "rename", "rename", "done", "cancel", "crumb", "undo", "undo", "redo"];

async function run(seed: number, length: number) {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const model = new Model(await design());
  model.rename("X", "X0");
  const log: string[] = [];
  let sessionObjects: WorkplaneShape[] | null = null;
  for (let step = 0; step < length; step += 1) {
    const kind = pick(KINDS);
    const ids = await app.ids();
    const all = (tree: Tree): N[] => tree.flatMap((n) => [n, ...(n.children ? all(n.children) : [])]);
    const nodes = all(model.tree);
    if (kind === "enter") {
      // mostly a group the context offers; sometimes any group (refused when it is outside the context)
      const groups = (random() < 0.75 ? model.members() : nodes).filter((n) => n.children?.length && !model.open.includes(n.id));
      if (!groups.length) { log.push("enter (none)"); continue; }
      const target = pick(groups);
      const starts = !model.session;
      const before = state().shapes;
      if (model.enter(target.id)) {
        if (starts) sessionObjects = before;
        log.push(`enter ${target.name}`);
        objects("openGroup", { rootId: ids[target.name], indices: [] });
        await app.settle(WAIT);
      } else {
        log.push(`enter ${target.name} (refused)`);
        // a group outside the context, or not a direct member: the app refuses too
        objects("openGroup", { rootId: ids[target.name], indices: [] });
        await app.settle(WAIT);
      }
    } else if (kind === "rename") {
      const target = pick(nodes.filter((n) => !model.open.includes(n.id)));
      const name = `${target.id}${step}`;
      log.push(`rename ${target.name} -> ${name}`);
      model.rename(target.id, name);
      app.rename(ids[target.name], name);
      await app.settle(300);
    } else if (kind === "done") {
      log.push("done");
      const wasOutermost = model.open.length === 1;
      const unchanged = wasOutermost && model.session && same(model.tree, model.session.before);
      model.done();
      objects("finishGroup");
      await app.settle(WAIT);
      if (unchanged && sessionObjects) expect(notSame(sessionObjects, state().shapes), `seed ${seed}: an unchanged Done hands back the same objects\n${log.join("\n")}`).toEqual([]);
    } else if (kind === "cancel") {
      log.push("cancel");
      const wasOutermost = model.open.length === 1;
      model.cancel();
      objects("cancelGroupConfirmed");
      await app.settle(WAIT);
      if (wasOutermost && sessionObjects) expect(notSame(sessionObjects, state().shapes), `seed ${seed}: Cancel hands back the same objects\n${log.join("\n")}`).toEqual([]);
    } else if (kind === "crumb") {
      if (model.open.length < 2) { log.push("crumb (none)"); continue; }
      const keep = 1 + Math.floor(random() * (model.open.length - 1));
      const groupId = model.open[keep - 1];
      log.push(`crumb to ${groupId}`);
      const name = find(model.tree, groupId)!.name;
      model.done(keep);
      // the open level's id: the group as the session holds it (a level's original keeps its id)
      objects("finishToLevel", { groupId: ids[name] });
      await app.settle(WAIT);
    } else if (kind === "undo") {
      log.push("undo");
      model.undo();
      await app.undo();
      await app.settle(200);
    } else {
      log.push("redo");
      model.redo();
      await app.redo();
      await app.settle(200);
    }
    expect(await app.outline(), `seed ${seed}, after:\n${log.join("\n")}`).toBe(model.view());
  }
  // End any session with Cancel, then the document's Undo chain.
  while (model.session) {
    model.cancel();
    objects("cancelGroupConfirmed");
    await app.settle(WAIT);
  }
  expect(await app.outline()).toBe(model.view());
  const chain: string[] = [await app.outline()];
  for (let i = 0; i < 40; i += 1) {
    await app.undo();
    const seen = await app.outline();
    if (seen === chain.at(-1)) break;
    chain.push(seen);
  }
  expect(chain, `seed ${seed}: the document's Undo chain\n${log.join("\n")}`).toEqual(model.chain());
}
const notSame = (before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]) => {
  const now = new Map(after.map((shape) => [shape.id, shape]));
  return before.filter((shape) => now.get(shape.id) !== shape).map((shape) => shape.name);
};

describe("L1-6b randomized transitions against an independent model", () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`seed ${seed}`, async () => { await run(seed, 18); }, 300_000);
  }
});
