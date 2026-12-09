// @vitest-environment jsdom
/*
 * L1-6b (P21): SESSION TRANSITIONS through one validated boundary (L1-6 plan §1), through the real L1 commit funnel (the editor as the native app runs it).
 *
 * Written FIRST, on the accepted Build 0164 code. What each group shows there:
 *  - A2 (P20, P21): Cancel and an unchanged Done hand back the ORIGINAL immutable objects (top level, parts arrays, meshes), at the outermost level and
 *    nested. On 0164 the outermost restore hands back equal copies (the two `it.fails` pins of identity.l1.ts).
 *  - A refused transition changes NOTHING: document, history (and its frames), open levels, selection, Visual Groups, notes. On 0164 a group opened while the
 *    History view is open is refused by the commit AFTER the session and the level were set (expected to fail here first).
 *  - Lock Properties: entering and finishing a group that holds a part with Lock Properties keeps that lock.
 *  - Undo and Redo after each transition restore exactly (the same objects), and Cancel keeps the document's Redo.
 *  - The end of a held key's run, inside and outside a session, is one step; Undo restores exactly.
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

describe("L1-6b A2: Cancel and an unchanged Done hand back the original objects", () => {
  it("Cancel of the whole session after an edit: every object is the very object it was, in the same order", async () => {
    await design();
    const before = state().shapes;
    await open("A");
    await rename("A-box", "A-box1");
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(notSame(before, state().shapes)).toEqual([]);
    expect(state().shapes.map((shape) => shape.id)).toEqual(before.map((shape) => shape.id));
  });
  it("an unchanged Done: every object is the very object it was", async () => {
    await design();
    const before = state().shapes;
    await open("A");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(notSame(before, state().shapes)).toEqual([]);
  });
  it("L1-V91: an edit undone inside the session, then Done: nothing was changed, so the original objects come back (no rebuild)", async () => {
    await design();
    const before = state().shapes;
    await open("A");
    await rename("A-box", "A-box1");
    await app.undo();
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(notSame(before, state().shapes)).toEqual([]);
  });
  it("nested: Cancel of the inner level gives back the inner group as the very object it was when that level opened", async () => {
    await design();
    await open("B");
    const inner = byName("B2");
    await open("B2");
    await rename("B2-box", "B2-box1");
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(byName("B2")).toBe(inner);
    expect(await app.outline()).toContain("B*(");
    objects("finishGroup");
    await app.settle(GEOMETRY);
  });
  it("nested: an unchanged inner Done, then an unchanged outer Done, hand back every original object", async () => {
    await design();
    const before = state().shapes;
    await open("B");
    await open("B2");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(notSame(before, state().shapes)).toEqual([]);
  });
});

describe("L1-6b: a refused transition changes nothing at all", () => {
  it("entering a group while the History view is open is refused: document, history, levels, selection and Visual Groups unchanged", async () => {
    await design();
    await rename("X", "X1");
    app.command("edit.history");
    await app.settle(400);
    const before = snap();
    const outline = await app.outline();
    objects("openGroup", { rootId: byName("A").id, indices: [] });
    await app.settle(GEOMETRY);
    expect(changedKeys(before, snap())).toEqual([]);
    expect(await app.outline()).toBe(outline);
    expect(outline).not.toContain("*");
    // And nothing was left half done: after the History view closes, the group opens and Cancel leaves the document as it was.
    app.command("edit.history");
    await app.settle(400);
    const closed = snap();
    await open("A");
    expect(await app.outline()).toContain("A*(");
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(notSame(closed.shapes, state().shapes)).toEqual([]);
    expect(state().history.map((entry) => entry.fingerprint)).toEqual(closed.history.map((entry) => entry.fingerprint));
  });
  it("Done refused because a part changed during its rebuild: everything stays as it was after that change", async () => {
    await design();
    await open("A");
    await rename("A-box", "A-box1");
    hold();
    objects("finishGroup");
    await app.settle(200);
    await rename("A-cyl", "A-cyl1");
    const before = snap();
    const outline = await app.outline();
    gate.open!();
    await app.settle(GEOMETRY);
    expect(changedKeys(before, snap())).toEqual([]);
    expect(await app.outline()).toBe(outline);
    expect(outline).toContain("A*(");
  });
  it("a breadcrumb refused because a part changed during the rebuild: nothing changes, both levels stay open", async () => {
    await design();
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    hold();
    objects("finishToLevel", { groupId: "B" });
    await app.settle(200);
    await rename("B2-cyl", "B2-cyl1");
    const before = snap();
    const outline = await app.outline();
    gate.open!();
    await app.settle(GEOMETRY);
    expect(changedKeys(before, snap())).toEqual([]);
    expect(await app.outline()).toBe(outline);
  });
  it("entering a group with Lock Properties of its own is refused and changes nothing", async () => {
    await design();
    app.send("objects.invoke", { op: "setShapeLocked", args: { id: byName("A").id, value: true } });
    await app.settle(400);
    const before = snap();
    objects("openGroup", { rootId: byName("A").id, indices: [] });
    await app.settle(GEOMETRY);
    expect(changedKeys(before, snap())).toEqual([]);
    expect(await app.outline()).not.toContain("*");
  });
});

describe("L1-6b: Lock Properties through the transitions", () => {
  const heldParts = (shape: WorkplaneShape): string[] => [...(shape.shapeLocked ? [shape.name ?? ""] : []), ...(shape.groupedShapes ?? []).flatMap(heldParts)];
  it("a group holding a part with Lock Properties opens, and an unchanged Done hands it back as it was", async () => {
    await design();
    const before = byName("P");
    await open("P");
    expect(await app.outline()).toContain("P*(");
    expect(byName("P-box").shapeLocked).toBe(true);
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(byName("P")).toBe(before);
  });
  it("Done after a change of the other part keeps the part's Lock Properties in the rebuilt group", async () => {
    await design();
    await open("P");
    await rename("P-cyl", "P-cyl1");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("*");
    expect(heldParts(byName("P"))).toEqual(["P-box"]);
  });
});

describe("L1-6b: Undo and Redo after each transition restore exactly", () => {
  it("Done after a change: Undo brings back the document before the session (the same objects); Redo the finished state (the same objects)", async () => {
    await design();
    const before = state().shapes;
    await open("A");
    await rename("A-box", "A-box1");
    objects("finishGroup");
    await app.settle(GEOMETRY);
    const done = state().shapes;
    await app.undo();
    expect(notSame(before, state().shapes)).toEqual([]);
    expect(state().shapes.length).toBe(before.length);
    await app.redo();
    expect(notSame(done, state().shapes)).toEqual([]);
  });
  it("Cancel keeps the document's Redo: a step undone before the session can still be redone after it", async () => {
    await design();
    await rename("X", "X1");
    const renamed = state().shapes;
    await app.undo();
    const { history, historyIndex } = state();
    await open("A");
    await rename("A-box", "A-box1");
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(state().history.map((entry) => entry.fingerprint)).toEqual(history.map((entry) => entry.fingerprint));
    expect(state().historyIndex).toBe(historyIndex);
    await app.redo();
    expect(notSame(renamed, state().shapes)).toEqual([]);
  });
  it("inside a session, Undo of an inner Done reopens the inner level exactly as it was", async () => {
    await design();
    await open("B");
    await open("B2");
    await rename("B2-box", "B2-box1");
    const inner = state().shapes;
    const outline = await app.outline();
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(await app.outline()).not.toContain("B2*");
    await app.undo();
    expect(await app.outline()).toBe(outline);
    expect(notSame(inner, state().shapes)).toEqual([]);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
  });
});

describe("L1-6b: the end of a held key's run", () => {
  const run = async (presses = 3) => {
    key("ArrowRight");
    await app.settle(100);
    for (let i = 0; i < presses; i += 1) { key("ArrowRight", { repeat: true }); await app.settle(60); }
    key("ArrowRight", {}, "keyup");
    await app.settle(400);
  };
  it("outside a session: one step; Undo restores exactly the objects before it", async () => {
    await design();
    app.select(byName("X").id);
    await app.settle(300);
    const before = state().shapes;
    const index = state().historyIndex;
    await run();
    const ran = byName("X");
    expect(ran.x).toBeGreaterThan(before.find((shape) => shape.name === "X")!.x);
    expect(state().historyIndex).toBe(index + 1);
    // the step records where the WHOLE run ended (not only the first press)
    expect(state().history[state().historyIndex].shapes.find((shape) => shape.name === "X")!.x).toBe(ran.x);
    await app.undo();
    expect(notSame(before, state().shapes)).toEqual([]);
    await app.redo();
    expect(byName("X").x).toBe(ran.x);
  });
  it("inside a session: the run is one session step, Done makes one document step, Undo restores the document before the session", async () => {
    await design();
    const before = state().shapes;
    const index = state().historyIndex;
    await open("A");
    app.select(byName("A-box").id);
    await app.settle(300);
    const sessionIndex = state().historyIndex;
    await run();
    expect(state().historyIndex).toBe(sessionIndex + 1);
    const ranTo = byName("A-box").x;
    expect(state().history[state().historyIndex].shapes.find((shape) => shape.name === "A-box")!.x).toBe(ranTo);
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(state().historyIndex).toBe(index + 1);
    await app.undo();
    expect(notSame(before, state().shapes)).toEqual([]);
  });
});
