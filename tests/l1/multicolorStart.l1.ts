// @vitest-environment jsdom
/*
 * 052 (G3): ordinary Group keeps the hierarchy of constituent groups, Multicolour ones included (before: a group showing several colours was opened into its parts).
 */
import manifoldModule from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { DocumentState } from "@/lib/document/store";
import { strFromU8, unzipSync } from "fflate";
import { placementOf } from "@/lib/visualGroups";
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


const box2 = (id: string, x: number, colour: string, extra: Partial<WorkplaneShape> = {}) => box(id, { x, color: colour, ...extra });
const grpOf = async (id: string, parts: WorkplaneShape[], extra: Partial<WorkplaneShape> = {}) => ({ ...(await buildGroupedShapeFromSelection(parts, 250000, { keepNestedGroups: true })).group!, id, name: id, ...extra }) as WorkplaneShape;
async function startWith(shapes: WorkplaneShape[]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  await app.settle(800);
}
const groupIt = async (...names: string[]) => { app.select(...names); await app.settle(300); app.send("ribbon.invoke", { toolId: "group" }); await app.settle(GEOMETRY); };
const newest = () => state().shapes.find((shape) => shape.groupedShapes?.length && shape.name === "Group")!;
describe("052 item 4: Multicolor starts on for a new group of different colours", () => {
  it("two solids of different colours: on", async () => {
    await startWith([box2("A", 0, "#d41721"), box2("B", 40, "#0098c7")]);
    await groupIt("A", "B");
    expect(newest().multicolor).toBe(true);
  });
  it("two solids of one colour: not turned on", async () => {
    await startWith([box2("A", 0, "#d41721"), box2("B", 40, "#d41721")]);
    await groupIt("A", "B");
    expect(newest().multicolor).not.toBe(true);
  });
  it("a Multicolour group and a plain solid: on", async () => {
    const mc = await grpOf("MC", [box2("r", 0, "#d41721"), box2("w", 40, "#ffffff")], { multicolor: true });
    await startWith([mc, box2("P", 100, "#2e9e4f")]);
    await groupIt("MC", "P");
    expect(newest().multicolor).toBe(true);
    expect(await app.outline()).toBe("Group(MC(r,w),P)");
  });
  it("a Multicolour group and a hole (Bill's case): on, constituents, ids and colours untouched", async () => {
    const mc = await grpOf("MC", [box2("r", 0, "#d41721"), box2("w", 40, "#ffffff")], { multicolor: true });
    await startWith([mc, box2("H", 20, "#888888", { hole: true, width: 10, depth: 10, height: 40, elevation: -10 })]);
    const before = JSON.stringify(state().shapes.find((shape) => shape.id === "MC")!.groupedShapes!.map((child) => [child.id, child.color]));
    await groupIt("MC", "H");
    const made = newest();
    expect(made.multicolor).toBe(true);
    expect(await app.outline()).toBe("Group(MC(r,w),H)");
    const kept = made.groupedShapes!.find((child) => child.name === "MC")!;
    expect(JSON.stringify(kept.groupedShapes!.map((child) => [child.id, child.color]))).toBe(before);
  });
  it("a plain one-colour group and a hole: not turned on", async () => {
    const one = await grpOf("ONE", [box2("x", 0, "#d41721"), box2("y", 40, "#d41721")]);
    await startWith([one, box2("H", 20, "#888888", { hole: true, width: 10, depth: 10, height: 40, elevation: -10 })]);
    await groupIt("ONE", "H");
    expect(newest().multicolor).not.toBe(true);
  });
  it("what the person switched off stays off: Multicolor off on the group, then grouping it with a same-colour solid leaves it off and the new group off", async () => {
    await startWith([box2("A", 0, "#d41721"), box2("B", 40, "#0098c7"), box2("C", 100, "#d41721")]);
    await groupIt("A", "B");
    const inner = newest();
    expect(inner.multicolor).toBe(true);
    app.select(inner.id); await app.settle(300);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "M", code: "KeyM", shiftKey: true, bubbles: true, cancelable: true }));
    await app.settle(1500);
    expect(state().shapes.find((shape) => shape.id === inner.id)!.multicolor).toBe(false);
    await groupIt(inner.id, "C");
    const outer = state().shapes.find((shape) => shape.groupedShapes?.some((child) => child.name === inner.name))!;
    expect(outer.multicolor).not.toBe(true);
    expect(outer.groupedShapes!.find((child) => child.name === inner.name)!.multicolor).toBe(false);
  });
});
