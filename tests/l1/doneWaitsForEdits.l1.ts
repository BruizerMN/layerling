// @vitest-environment jsdom
/*
 * 052: Done and Done All of the page's Context Bar wait (bounded) for Inspector edits the page has received and not yet applied; Cancel and Cancel All never wait.
 */
import manifoldModule from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import { buildGroupedShapeFromSelection, groupedShape } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { DocumentState } from "@/lib/document/store";
import type { WorkplaneShape } from "@/types/layerling";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/geometryWorker", async (original) => {
  const actual = await original<typeof import("@/lib/geometryWorker")>();
  return {
    ...actual,
    buildGroupedShapeOffThread: async (...args: Parameters<typeof actual.buildGroupedShapeOffThread>) => {
      if (gate.wait) await gate.wait;
      return actual.buildGroupedShapeOffThread(...args);
    },
  };
});
const hold = () => { gate.wait = new Promise<void>((resolve) => { gate.open = () => { gate.wait = null; resolve(); }; }); };

let app: App;
afterEach(() => { gate.open?.(); gate.wait = null; app?.close(); });
beforeAll(async () => {
  App.mcp = true;
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});

const h = () => (window as any).__layerlingViewportHandlers.current;
const state = (): DocumentState => h().documentState();
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const GEOMETRY = 2500;
const byName = (name: string, shapes = state().shapes) => shapes.find((shape) => shape.name === name)!;
const key = (name: string, modifiers: { repeat?: boolean } = {}, type = "keydown") =>
  window.dispatchEvent(new KeyboardEvent(type, { key: name, code: name, repeat: Boolean(modifiers.repeat), bubbles: true, cancelable: true }));

function part(id: string, x: number, z: number, kind: string, color: string, more: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return { id, name: id, kind, color, x, z, elevation: 0, size: 12, width: 12, depth: 12, height: 10, rotation: 0, ...more } as unknown as WorkplaneShape;
}
async function cutGroup(name: string, x: number, z: number, held = false) {
  const built = await buildGroupedShapeFromSelection([
    part(`${name}-box`, x, z, "box", "#d41721", held ? { shapeLocked: true } : {}),
    part(`${name}-cyl`, x + 8, z, "cylinder", "#0098c7", { sides: 32 }),
  ], 100_000);
  return { ...built.group!, id: name, name, multicolor: true };
}
/** B holds B2 (a group) and a box. */
async function nested() {
  const inner = await cutGroup("B2", 0, 60);
  const outer = await buildGroupedShapeFromSelection([inner, part("B-box", 28, 60, "box", "#f2cf10")], 100_000, { keepNestedGroups: true });
  return { ...outer.group!, id: "B", name: "B", multicolor: true };
}
/** Groups A, B (holding B2), P (a part with Lock Properties), boxes X, Y; X and Y in a Visual Group. */
async function design() {
  const shapes = [await cutGroup("A", 0, 0), await nested(), await cutGroup("P", 0, 120, true), box("X", { x: 200 }), box("Y", { x: 240 })];
  app = await App.open(shapes as WorkplaneShape[]);
  app.send("ribbon.native", { enabled: true });
  app.inspectorShown();
  await app.settle(600);
  app.send("visualGroups.invoke", { op: "assign", args: { objectIds: [byName("X").id, byName("Y").id], newName: "Pair" } });
  await app.settle(500);
  app.select();
  await app.settle(300);
  // One ordinary step first: the first commit after a document opens canonicalizes its top-level objects once (their parts arrays and meshes are kept; the
  // history read from a file is materialized separately, the approved format-milestone item). The identities asserted below are those of a document in use.
  await rename("Y", "Y1");
}
async function open(name: string) {
  objects("openGroup", { rootId: byName(name).id, indices: [] });
  await app.settle(GEOMETRY);
}
const rename = async (from: string, to: string) => {
  app.rename(byName(from).id, to);
  await app.settle(300);
};
/** Every part of the document and its session, by identity. */
type Snap = Pick<DocumentState, "shapes" | "history" | "historyIndex" | "selectedIds" | "visualGroups" | "notes" | "workspace">;
const snap = (): Snap => { const s = state(); return { shapes: s.shapes, history: s.history, historyIndex: s.historyIndex, selectedIds: s.selectedIds, visualGroups: s.visualGroups, notes: s.notes, workspace: s.workspace }; };
const changedKeys = (a: Snap, b: Snap) => (Object.keys(a) as Array<keyof Snap>).filter((k) => a[k] !== b[k]);
/** Which top-level objects are not the very objects they were. */
const notSame = (before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]) => {
  const now = new Map(after.map((shape) => [shape.id, shape]));
  return before.filter((shape) => now.get(shape.id) !== shape).map((shape) => shape.name);
};



const B2 = () => byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!;

const sessionLevels = async () => ((await app.mcp("get_scene", {})).data as { openGroups: { name: string }[] }).openGroups;
const bar = (label: string) => [...document.querySelectorAll(".group-editing-context-bar button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const find = (list: readonly WorkplaneShape[], name: string): WorkplaneShape | undefined => { for (const s of list) { if (s.name === name) return s; const f = s.groupedShapes?.length ? find(s.groupedShapes, name) : undefined; if (f) return f; } return undefined; };
const dims = () => { const p = find(state().shapes, "Left post"); return p ? [p.height, p.width] : null; };
async function sessionWithOwedEdits(levels: 1 | 2 = 2) {
  await design();
  const base = state().history.length;
  if (levels === 2) { await open("B"); await open("B2"); } else await open("A");
  const name = levels === 2 ? "B2-box" : "A-box";
  const post = state().shapes.find((shape) => shape.name === name)!;
  app.select(post.id); await app.settle(400);
  const start = [post.height, post.width];
  app.hold();
  app.inspector(post.id, "height", "setValue", { text: "18" });
  app.inspector(post.id, "width", "setValue", { text: "30" });
  for (let i = 0; i < 20; i += 1) await null;
  return { post, start, name, base };
}
const now = (name: string) => { const p = find(state().shapes, name) ?? undefined; return p ? [p.height, p.width] : null; };

describe("052 Done and Done All wait for received Inspector edits", () => {
  it.each([["Done All", 2], ["Done", 1]] as const)("an edit received and not yet applied, then %s: kept, one history entry, Undo restores the old values", async (button, levels) => {
    const { start, name, base } = await sessionWithOwedEdits(levels);
    bar(button).click();
    app.release();
    await app.settle(5000);
    expect(await sessionLevels()).toHaveLength(0);
    expect(now(name)).toEqual([18, 30]);
    const length = state().history.length;
    await app.undo();
    expect(now(name)).toEqual(start);
    expect(state().history.length).toBe(length);
    expect(length).toBe(base + 1);                            // one entry for the whole session
  });
  it.each([["Cancel All", 2], ["Cancel", 1]] as const)("the same, then %s: discarded with the session, nothing is committed", async (button, levels) => {
    const { start, name, base } = await sessionWithOwedEdits(levels);
    bar(button).click();
    app.release();
    await app.settle(1500);
    if ((await sessionLevels()).length) objects("cancelGroupConfirmed");
    await app.settle(3000);
    expect(await sessionLevels()).toHaveLength(0);
    expect(now(name)).toEqual(start);
    expect(state().history.length).toBe(base);
  });
  it("nothing received and waiting: Done All runs at once and adds no entry (E1 holds)", async () => {
    await design();
    const index = state().historyIndex;
    const base = state().history.length;
    await open("B"); await open("B2");
    const started = Date.now();
    bar("Done All").click();
    await app.settle(300);
    expect(await sessionLevels()).toHaveLength(0);
    expect(Date.now() - started).toBeLessThan(2500);
    expect(state().historyIndex).toBe(index);
    expect(state().history.length).toBe(base);
  });
  it("an edit that never lands: Done All still ends the session, after the wait bound (3 s)", async () => {
    await sessionWithOwedEdits(2);
    const clicked = Date.now();
    bar("Done All").click();
    await new Promise((resolve) => setTimeout(resolve, 3600));
    expect(await sessionLevels()).toHaveLength(0);                 // React is still held, so the edit could not land; the session has ended all the same
    expect(Date.now() - clicked).toBeGreaterThanOrEqual(3000);
    app.release();
    await app.settle(1500);
  });
});
