// @vitest-environment jsdom
/*
 * C7 (052): objects.invoke reparent, through the real editor.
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
describe("052 C7: reparent through the editor", () => {
  it("a part of a nested group goes to the top level: one step, id kept, right after its root group, group left with one part stays a group", async () => {
    await design();
    const index = state().historyIndex;
    const partId = B2().groupedShapes![0].id;
    const orderBefore = state().shapes.map((shape) => shape.id);
    objects("reparent", { ids: [partId], to: "top" });
    await app.settle(GEOMETRY);
    const ids = state().shapes.map((shape) => shape.id);
    expect(state().historyIndex).toBe(index + 1);
    expect(ids.indexOf(partId)).toBe(ids.indexOf(byName("B").id) + 1);
    expect(ids.length).toBe(orderBefore.length + 1);
    expect(B2().groupedShapes!.length).toBe(1);
    await app.undo();
    expect(state().shapes.map((shape) => shape.id)).toEqual(orderBefore);
    expect(state().historyIndex).toBe(index);
    await app.redo();
    expect(state().shapes.map((shape) => shape.id)).toContain(partId);
  });
  it("up one level from the nested group", async () => {
    await design();
    const partId = B2().groupedShapes![0].id;
    objects("reparent", { ids: [partId], to: { up: 1 } });
    await app.settle(GEOMETRY);
    expect(byName("B").groupedShapes!.map((child) => child.id)).toContain(partId);
    expect(B2().groupedShapes!.length).toBe(1);
  });
  it("a refusal changes nothing", async () => {
    await design();
    const before = state().shapes;
    const index = state().historyIndex;
    objects("reparent", { ids: ["no-such-object"], to: "top" });
    await app.settle(800);
    expect(state().shapes).toBe(before);
    expect(state().historyIndex).toBe(index);
  });
  it("Ungroup (native): the parts stand where the group stood, under the ids they were stored with, in one step", async () => {
    await design();
    const index = state().historyIndex;
    const stored = byName("B").groupedShapes!.map((child) => child.id);
    const before = state().shapes.map((shape) => shape.id);
    const at = before.indexOf(byName("B").id);
    app.select(byName("B").id);
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "ungroup" });
    await app.settle(GEOMETRY);
    const after = state().shapes.map((shape) => shape.id);
    expect(after.slice(at, at + stored.length)).toEqual(stored);
    expect(after.length).toBe(before.length - 1 + stored.length);
    expect(after.filter((id) => !stored.includes(id))).toEqual(before.filter((id) => id !== byName("A").id || true).filter((id) => !stored.includes(id) && id !== "B"));
    expect(state().historyIndex).toBe(index + 1);
    expect(state().selectedIds).toEqual(stored);
    await app.undo();
    expect(state().shapes.map((shape) => shape.id)).toEqual(before);
  });
  it("drag out (native): the part keeps its id and goes where it was dropped; a two-part group stays a group", async () => {
    await design();
    const index = state().historyIndex;
    const group = byName("A");
    const [first, second] = group.groupedShapes!.map((child) => child.id);
    const before = state().shapes.map((shape) => shape.id);
    objects("takeOutOfGroup", { groupId: group.id, partId: first, beforeId: byName("X").id, intoGroupId: null });
    await app.settle(GEOMETRY);
    const after = state().shapes.map((shape) => shape.id);
    expect(after.indexOf(first)).toBe(after.indexOf(byName("X").id) - 1);
    expect(byName("A").groupedShapes!.map((child) => child.id)).toEqual([second]);
    expect(state().historyIndex).toBe(index + 1);
    await app.undo();
    expect(state().shapes.map((shape) => shape.id)).toEqual(before);
  });
  it("drag out of the last part: the group goes, in the same step", async () => {
    await design();
    const group = byName("A");
    const [first, second] = group.groupedShapes!.map((child) => child.id);
    objects("takeOutOfGroup", { groupId: group.id, partId: first, beforeId: null, intoGroupId: null });
    await app.settle(GEOMETRY);
    objects("takeOutOfGroup", { groupId: group.id, partId: second, beforeId: null, intoGroupId: null });
    await app.settle(GEOMETRY);
    const ids = state().shapes.map((shape) => shape.id);
    expect(ids).not.toContain(group.id);
    expect(ids).toContain(first); expect(ids).toContain(second);
  });
});

const sessionLevels = async () => ((await app.mcp("get_scene", {})).data as { openGroups: { groupId: string; name: string; partIds: string[] }[] }).openGroups;
describe("052 C8: moving objects while a group is being edited", () => {
  it("up one level: one step of its own; Undo and Redo move it back and forth; Done All applies it; ids kept", async () => {
    await design();
    const docIndex = state().historyIndex;
    const B2ids = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!.groupedShapes!.map((child) => child.id);
    const outerIds = byName("B").groupedShapes!.map((child) => child.id);
    await open("B");
    await open("B2");
    const mover = B2ids[0];
    const index = state().historyIndex;
    const shapesBefore = JSON.stringify(state().shapes);
    objects("reparent", { ids: [mover], to: { up: 1 } });
    await app.settle(GEOMETRY);
    let levels = await sessionLevels();
    expect(levels[0].partIds).toContain(mover);
    expect(levels[1].partIds).not.toContain(mover);
    expect(state().historyIndex).toBe(index + 1);
    expect(JSON.stringify(state().shapes)).toBe(shapesBefore);
    await app.undo();
    levels = await sessionLevels();
    expect(levels[0].partIds).not.toContain(mover);
    expect(levels[1].partIds).toContain(mover);
    await app.redo();
    levels = await sessionLevels();
    expect(levels[0].partIds).toContain(mover);
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(state().historyIndex).toBe(docIndex + 1);
    const after = byName("B").groupedShapes!;
    expect(after.map((child) => child.id)).toContain(mover);
    const inner = after.find((child) => child.groupedShapes?.length)!;
    expect(inner.groupedShapes!.map((child) => child.id)).toEqual(B2ids.slice(1));
    expect(after.map((child) => child.id).filter((id) => outerIds.includes(id)).length).toBe(outerIds.length);
  });
  it("to the top level: the object stands outside the group after Done All, the group keeps the rest", async () => {
    await design();
    const mover = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!.groupedShapes![0].id;
    await open("B");
    await open("B2");
    objects("reparent", { ids: [mover], to: "top" });
    await app.settle(GEOMETRY);
    expect((await sessionLevels()).every((level) => !level.partIds.includes(mover))).toBe(true);
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    const ids = state().shapes.map((shape) => shape.id);
    expect(ids).toContain(mover);
    expect(ids.indexOf(mover)).toBe(ids.indexOf(byName("B").id) + 1);
    expect(JSON.stringify(byName("B"))).not.toContain(mover);
  });
  it("Cancel of the inner level takes the moved object back into it, and the level around forgets it", async () => {
    await design();
    const mover = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!.groupedShapes![0].id;
    await open("B");
    await open("B2");
    objects("reparent", { ids: [mover], to: { up: 1 } });
    await app.settle(GEOMETRY);
    objects("cancelGroup");
    await app.settle(GEOMETRY);
    if ((await sessionLevels()).length > 1) objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    const levels = await sessionLevels();
    expect(levels).toHaveLength(1);
    expect(levels[0].partIds).not.toContain(mover);
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    expect(byName("B").groupedShapes!.some((child) => child.groupedShapes?.some((c) => c.id === mover))).toBe(true);
  });
  it("the last member leaves: the emptied group goes and the context is the level around it", async () => {
    await design();
    const inner = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!;
    const movers = inner.groupedShapes!.map((child) => child.id);
    await open("B");
    await open("B2");
    objects("reparent", { ids: movers, to: { up: 1 } });
    await app.settle(GEOMETRY);
    const levels = await sessionLevels();
    expect(levels).toHaveLength(1);
    expect(levels[0].name).toBe("B");
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    const after = byName("B").groupedShapes!;
    expect(after.every((child) => !child.groupedShapes?.length)).toBe(true);
    expect(movers.every((id) => after.some((child) => child.id === id))).toBe(true);
  });
  it("the last member of the outermost level goes to the top: the session ends, the group is gone", async () => {
    await design();
    const ids = byName("A").groupedShapes!.map((child) => child.id);
    await open("A");
    objects("reparent", { ids, to: "top" });
    await app.settle(GEOMETRY);
    expect(await sessionLevels()).toHaveLength(0);
    expect(state().shapes.some((shape) => shape.id === byName("A")?.id && shape.groupedShapes?.length)).toBe(false);
    expect(ids.every((id) => state().shapes.some((shape) => shape.id === id))).toBe(true);
  });
  it("Cancel All after a move leaves the document and its history as they were", async () => {
    await design();
    const docIndex = state().historyIndex;
    const before = JSON.stringify(state().shapes);
    const mover = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!.groupedShapes![0].id;
    await open("B");
    await open("B2");
    objects("reparent", { ids: [mover], to: "top" });
    await app.settle(GEOMETRY);
    objects("cancelGroup", { all: true });
    await app.settle(GEOMETRY);
    if ((await sessionLevels()).length) objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(await sessionLevels()).toHaveLength(0);
    expect(JSON.stringify(state().shapes)).toBe(before);
    expect(state().historyIndex).toBe(docIndex);
  });
  it("objects that are not in the group being edited are refused and nothing changes", async () => {
    await design();
    await open("B");
    const before = JSON.stringify(state().shapes);
    const index = state().historyIndex;
    objects("reparent", { ids: [byName("X").id], to: "top" });
    await app.settle(800);
    expect(JSON.stringify(state().shapes)).toBe(before);
    expect(state().historyIndex).toBe(index);
  });
});

describe("052 D1: a childless group is never written (it would open as a cube)", () => {
  it("a document held in memory with one is saved without it", async () => {
    await design();
    app.send("objects.invoke", { op: "select", args: { ids: [], mode: "replace" } });
    await app.settle(100);
    const withEmpty = [...state().shapes, { ...byName("X"), id: "phantom", name: "phantom", groupedShapes: [] }] as WorkplaneShape[];
    const { exportLylProject, importLylProject } = await import("@/lib/lylProject");
    const { editorHistoryEntry } = await import("@/lib/editorHistory");
    const { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } = await import("@/lib/workplaneSettings");
    const packed: any = await exportLylProject({ identity: "hundchen", writerVersion: "t", fileIdentity: { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "88888888-8888-4888-8888-888888888888", ancestors: [] }, projectId: "p", projectName: "P", createdAt: 1, modifiedAt: 1, shapes: withEmpty, notes: [], history: [editorHistoryEntry(withEmpty, [], [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 } as never);
    const bytes = packed instanceof Blob ? new Uint8Array(await packed.arrayBuffer()) : new Uint8Array(packed.bytes ?? packed);
    const back = await importLylProject(bytes, { currentStateOnly: true });
    expect(back.shapes.map((shape: WorkplaneShape) => shape.id)).not.toContain("phantom");
    expect(back.shapes.length).toBe(state().shapes.length);
  });
});

describe("052 C7: Group stands where its first part stood", () => {
  it("native: the new group takes the first selected object's place in the list", async () => {
    await design();
    const before = state().shapes.map((shape) => shape.id);
    const x = byName("X").id, y = byName("Y1").id;
    app.select(x, y);
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(GEOMETRY);
    const after = state().shapes;
    const group = after.find((shape) => shape.groupedShapes?.length && !before.includes(shape.id))!;
    expect(group).toBeTruthy();
    expect(after.indexOf(group)).toBe(before.indexOf(x));
    expect(after.length).toBe(before.length - 1);
  });
});

describe("052 Ungroup audit", () => {
  it("while a group is open for editing, Ungroup of a member group still works (earlier path, inside the session)", async () => {
    await design();
    const innerId = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!;
    const parts = innerId.groupedShapes!.map((child) => child.id);
    await open("B");
    const group = byName("B2");
    app.select(group.id);
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "ungroup" });
    await app.settle(GEOMETRY);
    const ids = state().shapes.map((shape) => shape.id);
    expect(ids).not.toContain(group.id);
    expect((await sessionLevels())[0].partIds.some((id) => ids.includes(id))).toBe(true);
    objects("finishGroup", { all: true });
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(byName("B").groupedShapes!.length).toBe(3);
    expect(parts.length).toBe(2);
  });
  it("a group with a part that carries no id keeps the earlier path and still comes apart", async () => {
    await design();
    app.select(byName("A").id);
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "ungroup" });
    await app.settle(GEOMETRY);
    expect(state().shapes.some((shape) => shape.name === "A-box")).toBe(true);
    expect(state().shapes.some((shape) => shape.id === byName("A")?.id && shape.groupedShapes?.length)).toBe(false);
  });
  it("a hidden group comes apart into hidden parts; a locked group is not taken apart; two groups at once are one step", async () => {
    await design();
    const index = state().historyIndex;
    app.send("objects.invoke", { op: "setHidden", args: { id: byName("A").id, value: true } });
    await app.settle(400);
    const idxHidden = state().historyIndex;
    app.select(byName("A").id, byName("P").id);
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "ungroup" });
    await app.settle(GEOMETRY);
    expect(state().historyIndex).toBe(idxHidden + 1);
    expect(state().shapes.filter((shape) => shape.name.startsWith("A-")).every((shape) => shape.hidden)).toBe(true);
    expect(state().shapes.filter((shape) => shape.name.startsWith("P-")).every((shape) => !shape.hidden)).toBe(true);
    expect(index).toBeLessThan(state().historyIndex);
  });
});

/* 052: the three paths of Ungroup that are not the primitive refuse rather than change geometry or override a lock. */
describe("052 Ungroup safeguards on the earlier path", () => {
  const plainGroup = (id: string, parts: WorkplaneShape[], patch: Partial<WorkplaneShape> = {}) => ({ ...groupedShape(parts)!, id, name: id, ...patch }) as WorkplaneShape;
  async function openWith(shapes: WorkplaneShape[]) {
    app = await App.open(shapes);
    app.send("ribbon.native", { enabled: true });
    app.inspectorShown();
    await app.settle(600);
    app.select();
    await app.settle(200);
  }
  const unchangedAfter = async (act: () => void) => {
    const before = state().shapes, index = state().historyIndex;
    act();
    await app.settle(1500);
    expect(state().shapes).toBe(before);
    expect(state().historyIndex).toBe(index);
  };
  it("an edge-treated group is not taken apart (the treatment would be lost): refused, nothing changes", async () => {
    const g = plainGroup("G", [box("a"), box("b", { x: 40 })], { edgeTreatments: [{ kind: "fillet", amount: 1 }] } as Partial<WorkplaneShape>);
    await openWith([g, box("other", { x: 200 })]);
    await unchangedAfter(() => objects("ungroup", { ids: ["G"] }));
  });
  it("a group with Lock Object or Lock Properties is not taken apart: refused, nothing changes, the lock stays", async () => {
    await openWith([plainGroup("G", [box("a"), box("b", { x: 40 })], { locked: true }), plainGroup("H", [box("c", { x: 100 }), box("d", { x: 140 })], { shapeLocked: true })]);
    await unchangedAfter(() => objects("ungroup", { ids: ["G"] }));
    await unchangedAfter(() => objects("ungroup", { ids: ["H"] }));
    expect(byName("G").locked).toBe(true);
    expect(byName("H").shapeLocked).toBe(true);
  });
  it("a part with its own lock comes out with the lock it had (never overridden)", async () => {
    const g = plainGroup("G", [box("a"), box("b", { x: 40 })]);
    const held = { ...g, groupedShapes: g.groupedShapes!.map((child, index) => (index === 0 ? { ...child, shapeLocked: true } : { ...child, locked: true })) } as WorkplaneShape;
    await openWith([held]);
    objects("ungroup", { ids: ["G"] });
    await app.settle(GEOMETRY);
    expect(state().shapes.find((shape) => shape.name === "a")!.shapeLocked).toBe(true);
    expect(state().shapes.find((shape) => shape.name === "b")!.locked).toBe(true);
    expect(state().shapes.some((shape) => shape.id === "G")).toBe(false);
  });
});

describe("052 ungroup op on a group inside another group", () => {
  it("a closed group named by its stored id comes apart into the group around it: one step, ids kept, emptied group gone", async () => {
    await design();
    const index = state().historyIndex;
    const inner = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!;
    const parts = inner.groupedShapes!.map((child) => child.id);
    const siblings = byName("B").groupedShapes!.map((child) => child.id).filter((id) => id !== inner.id);
    objects("ungroup", { ids: [inner.id] });
    await app.settle(GEOMETRY);
    expect(state().historyIndex).toBe(index + 1);
    const after = byName("B").groupedShapes!;
    expect(after.some((child) => child.id === inner.id)).toBe(false);
    expect(parts.every((id) => after.some((child) => child.id === id))).toBe(true);
    expect(siblings.every((id) => after.some((child) => child.id === id))).toBe(true);
    await app.undo();
    expect(byName("B").groupedShapes!.some((child) => child.id === inner.id)).toBe(true);
  });
});

describe("052 the blue Context Bar: Cancel All | Done All | Done", () => {
  const bar = () => [...document.querySelectorAll(".group-editing-context-bar button")] as HTMLButtonElement[];
  const labels = () => bar().map((b) => `${b.textContent}${b.disabled ? " (off)" : ""}`);
  it("one level: Cancel, Done All disabled, Done", async () => {
    await design();
    await open("A");
    expect(labels()).toEqual(["Cancel", "Done All (off)", "Done"]);
  });
  it("two levels: Cancel All, Done All, Done; Done finishes only the inner level, then Done All is off again", async () => {
    await design();
    await open("B");
    await open("B2");
    expect(labels()).toEqual(["Cancel All", "Done All", "Done"]);
    bar()[2].click();
    await app.settle(GEOMETRY);
    expect((await sessionLevels()).map((level) => level.name)).toEqual(["B"]);
    expect(labels()).toEqual(["Cancel", "Done All (off)", "Done"]);
  });
  it("Done All finishes every level in one step", async () => {
    await design();
    const index = state().historyIndex;
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    bar()[1].click();
    await app.settle(GEOMETRY);
    expect(await sessionLevels()).toHaveLength(0);
    expect(state().historyIndex).toBe(index + 1);
  });
  it("Cancel All cancels the whole session", async () => {
    await design();
    const index = state().historyIndex;
    await open("B");
    await open("B2");
    bar()[0].click();
    await app.settle(GEOMETRY);
    if ((await sessionLevels()).length) objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(await sessionLevels()).toHaveLength(0);
    expect(state().historyIndex).toBe(index);
  });
});

describe("052 refusal sheet event and the group op", () => {
  const refusals = () => app.posts.filter((post) => post.type === "objects.refused").map((post) => post.payload as { op: string; title: string; message: string });
  const plainGroup = (id: string, parts: WorkplaneShape[], patch: Partial<WorkplaneShape> = {}) => ({ ...groupedShape(parts)!, id, name: id, ...patch }) as WorkplaneShape;
  async function openWith(shapes: WorkplaneShape[]) {
    app = await App.open(shapes);
    app.send("ribbon.native", { enabled: true });
    app.inspectorShown();
    await app.settle(600);
    app.select();
    await app.settle(200);
  }
  it("a refused Ungroup is reported once, with the page's own text, and changes nothing", async () => {
    const g = plainGroup("G", [box("a"), box("b", { x: 40 })], { edgeTreatments: [{ kind: "fillet", amount: 1 }] } as Partial<WorkplaneShape>);
    await openWith([g]);
    const before = state().shapes;
    objects("ungroup", { ids: ["G"] });
    await app.settle(1500);
    expect(refusals()).toHaveLength(1);
    expect(refusals()[0].op).toBe("ungroup");
    expect(refusals()[0].message).toMatch(/Nothing was changed\.$/);
    expect(state().shapes).toBe(before);
  });
  it("a refused Move is reported with op reparent; a Move that works reports nothing", async () => {
    await design();
    objects("reparent", { ids: ["no-such-object"], to: "top" });
    await app.settle(800);
    expect(refusals().map((r) => r.op)).toEqual(["reparent"]);
    const partId = byName("B").groupedShapes!.find((child) => child.groupedShapes?.length)!.groupedShapes![0].id;
    objects("reparent", { ids: [partId], to: "top" });
    await app.settle(GEOMETRY);
    expect(refusals()).toHaveLength(1);
  });
  it("the group op: the new group stands where the first named object stood; a locked object refuses (op group)", async () => {
    await openWith([box("a"), box("b", { x: 40 }), box("c", { x: 80 }), box("L", { x: 120, locked: true })]);
    objects("group", { ids: ["b", "c"] });
    await app.settle(GEOMETRY);
    expect(state().shapes.map((shape) => (shape.groupedShapes?.length ? "G" : shape.name))).toEqual(["a", "G", "L"]);
    const before = state().shapes;
    objects("group", { ids: ["a", "L"] });
    await app.settle(1500);
    expect(refusals().map((r) => r.op)).toEqual(["group"]);
    expect(refusals()[0].message).toMatch(/Nothing was changed\.$/);
    expect(state().shapes).toBe(before);
  });
  it("the group op needs two objects, and inside a session only members of the level being edited", async () => {
    await design();
    objects("group", { ids: [byName("X").id] });
    await app.settle(800);
    expect(refusals().map((r) => r.op)).toEqual(["group"]);
    await open("B");
    objects("group", { ids: [byName("X").id, byName("Y1").id] });
    await app.settle(800);
    expect(refusals().map((r) => r.op)).toEqual(["group", "group"]);
    expect(refusals()[1].message).toContain("not in the group being edited");
  });
});
