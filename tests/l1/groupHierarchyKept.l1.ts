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

const outline = async () => app.outline();
const colourful = (id: string, x: number, colour: string) => box(id, { x, color: colour });
async function nestedDoc(extra: WorkplaneShape[] = []) {
  const inner = { ...(await buildGroupedShapeFromSelection([colourful("A", 0, "#d41721"), colourful("B", 40, "#0098c7")], 250000, { keepNestedGroups: true })).group!, id: "Inner Group", name: "Inner Group" } as WorkplaneShape;
  const middle = { ...(await buildGroupedShapeFromSelection([colourful("Box C", 100, "#f2cf10"), inner], 250000, { keepNestedGroups: true })).group!, id: "Middle Group", name: "Middle Group" } as WorkplaneShape;
  app = await App.open([middle, colourful("Box D", 200, "#2e9e4f"), ...extra]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(800);
  return middle;
}
describe("052 G3: Group keeps constituent groups", () => {
  it("Group (ribbon) of a Multicolour group and an object keeps the group", async () => {
    await nestedDoc();
    app.select("Middle Group", "Box D");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(GEOMETRY);
    expect(await outline()).toBe("Group(Middle Group(Box C,Inner Group(A,B)),Box D)");
  });
  it("MCP group_objects keeps it too", async () => {
    await nestedDoc();
    const answer = await app.mcp("group_objects", { ids: ["Middle Group", "Box D"] });
    expect(answer.ok).toBe(true);
    await app.settle(GEOMETRY);
    expect(await outline()).toBe("Group(Middle Group(Box C,Inner Group(A,B)),Box D)");
  });
  it("Bundle keeps it", async () => {
    await nestedDoc();
    app.select("Middle Group", "Box D");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "bundle" });
    await app.settle(GEOMETRY);
    expect(await outline()).toBe("Bundle(Middle Group(Box C,Inner Group(A,B)),Box D)");
  });
  it("adding a Multicolour group to a group keeps it, and adding to a group that holds one keeps that one", async () => {
    const target = { ...(await buildGroupedShapeFromSelection([colourful("T1", 400, "#6e2786"), colourful("T2", 440, "#e8731a")], 250000, { keepNestedGroups: true })).group!, id: "Target", name: "Target" } as WorkplaneShape;
    await nestedDoc([target]);
    objects("addToGroup", { ids: ["Middle Group"], groupId: "Target" });
    await app.settle(GEOMETRY);
    expect(await outline()).toBe("Box D Target(T1,T2,Middle Group(Box C,Inner Group(A,B)))");
    objects("addToGroup", { ids: ["Box D"], groupId: "Target" });
    await app.settle(GEOMETRY);
    expect(await outline()).toBe("Target(T1,T2,Middle Group(Box C,Inner Group(A,B)),Box D)");
  });
  it("four levels: grouping again keeps every level", async () => {
    await nestedDoc([colourful("Box E", 300, "#808080")]);
    app.select("Middle Group", "Box D");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(GEOMETRY);
    const ids = await app.ids();
    app.select(ids.Group, "Box E");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(GEOMETRY);
    expect(await outline()).toBe("Group(Group(Middle Group(Box C,Inner Group(A,B)),Box D),Box E)");
  });
  it("a document that already holds nested Multicolour groups opens and saves back unchanged", async () => {
    await nestedDoc();
    const saved = await app.save("recovery", { documentId: "0e0e0e0e-0000-4000-8000-0000000000a1", revisionId: "0e0e0e0e-0000-4000-8000-0000000000a2" });
    const bytes = saved.bytes;
    app.close();
    app = await App.openBytes(bytes);
    app.send("ribbon.native", { enabled: true });
    await app.settle(600);
    expect(await outline()).toBe("Middle Group(Box C,Inner Group(A,B)) Box D");
    const again = await app.save("recovery", { documentId: "0e0e0e0e-0000-4000-8000-0000000000a1", revisionId: "0e0e0e0e-0000-4000-8000-0000000000a2" });
    const nodes = (b: Uint8Array) => { const d = JSON.parse(strFromU8(unzipSync(b)["project.json"])); return JSON.stringify(d.states.find((x: any) => x.id === d.sceneStateId).nodes); };
    expect(nodes(again.bytes)).toBe(nodes(bytes));
  });
  it("Visual Groups: the new group takes the place of the group that was kept inside it", async () => {
    await nestedDoc();
    app.send("visualGroups.invoke", { op: "assign", args: { objectIds: ["Middle Group"], newName: "Pair" } });
    await app.settle(500);
    const before = placementOf(state().visualGroups, "Middle Group");
    expect(before?.groupId).toBeTruthy();
    app.select("Middle Group", "Box D");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(GEOMETRY);
    const outer = state().shapes.find((shape) => shape.groupedShapes?.length)!;
    expect(placementOf(state().visualGroups, outer.id)?.groupId).toBe(before!.groupId);
  });
});
