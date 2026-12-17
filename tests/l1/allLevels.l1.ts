// @vitest-environment jsdom
/*
 * Stage B (052): `all` on finishGroup and cancelGroup. Without it the ops act on the innermost level (unchanged); with it they act on the whole session.
 */
import manifoldModule from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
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


describe("052 Stage B: finishGroup / cancelGroup with `all`", () => {
  it("finishGroup without `all` completes the innermost level only", async () => {
    await design();
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).toContain("*");
  });
  it("finishGroup {all} completes every level in ONE history step", async () => {
    await design();
    const index = state().historyIndex;
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(state().historyIndex).toBe(index + 1);
    expect(JSON.stringify(state().shapes)).toContain("B2-box1");
  });
  it("cancelGroup {all} restores the pre-session objects", async () => {
    await design();
    const before = state().shapes;
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    objects("cancelGroup", { all: true });
    await app.settle(GEOMETRY);
    if ((await app.outline()).includes("*")) objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(notSame(before, state().shapes)).toEqual([]);
  });
  it("B2: the parts of an opened group show under their stored ids, and Done after an edit gives them back unchanged", async () => {
    await design();
    const stored = byName("A").groupedShapes!.map((child) => child.id);
    await open("A");
    expect(state().shapes.filter((shape) => stored.includes(shape.id)).map((shape) => shape.id).sort()).toEqual([...stored].sort());
    await rename("A-box", "A-box1");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(byName("A").groupedShapes!.map((child) => child.id)).toEqual(stored);
  });
  it("B2: nested levels: Done All keeps the ids of both levels", async () => {
    await design();
    const outer = byName("B").groupedShapes!;
    const outerIds = outer.map((child) => child.id);
    const innerIds = outer.find((child) => child.id === outerIds.find((id) => id.startsWith("B2")))?.groupedShapes?.map((child) => child.id) ?? [];
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    const after = byName("B").groupedShapes!;
    expect(after.map((child) => child.id)).toEqual(outerIds);
    expect(after.find((child) => child.id === outerIds.find((id) => id.startsWith("B2")))?.groupedShapes?.map((child) => child.id) ?? []).toEqual(innerIds);
  });
  it("E1: a session that changed nothing leaves no history step, at any depth", async () => {
    await design();
    const index = state().historyIndex;
    const length = state().history.length;
    await open("B");
    await open("B2");
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(state().historyIndex).toBe(index);
    expect(state().history.length).toBe(length);
  });
  it("E1: an untouched inner level completed one at a time, the outer level edited: one step in all", async () => {
    await design();
    const index = state().historyIndex;
    await open("B");
    await open("B2");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    await rename("B-box", "B-box1");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(state().historyIndex).toBe(index + 1);
  });
  it("E1: Cancel All leaves the history as it was", async () => {
    await design();
    const index = state().historyIndex;
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    objects("cancelGroup", { all: true });
    await app.settle(GEOMETRY);
    if ((await app.outline()).includes("*")) objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(state().historyIndex).toBe(index);
  });
});
