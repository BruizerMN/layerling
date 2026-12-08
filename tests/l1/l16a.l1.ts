// @vitest-environment jsdom
/*
 * L1-6a (P20): history transactions and step amendment, through the editor's production paths (the native host's commands, the Inspector bridge, the Objects
 * Sidebar's operations, the plates bar's handlers), with the group-building worker gated so that a step lands DURING an amendment's wait.
 *
 * Written BEFORE the change, on the accepted 0163 baseline (web 378d397b0). What the baseline did, and what these tests hold:
 *  - Undo and Redo restore each part of a step by hand, in two copies (one per direction). The restoration tests hold what a step restores and that nothing
 *    else changes; they must pass before and after (the refactoring may not change behaviour).
 *  - A command that AMENDS the step it finishes (keep parts, the thread recut, Add to group after Take out) guarded its wait with a fingerprint of the SHAPES:
 *    a step that changes no shape (the plates: Add plate) made during the wait was AMENDED in its place (one Undo then took back the plate AND the rebuild),
 *    and after an Undo of such a step the amendment was written as a NEW step, which threw the Redo away. The amendment tests hold the precise rule: a step
 *    is amended only while it is still the step the command finishes; otherwise the command refuses, as it did for an edit to a shape (P20: approved, L1-6
 *    plan §3), and the history is left exactly as the person made it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import type { DocumentState } from "@/lib/document/store";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null, calls: 0, from: 1 }));
vi.mock("@/lib/geometryWorker", async (original) => {
  const actual = await original<typeof import("@/lib/geometryWorker")>();
  return {
    ...actual,
    buildGroupedShapeOffThread: async (...args: Parameters<typeof actual.buildGroupedShapeOffThread>) => {
      gate.calls += 1;
      // `from`: the first build call that is held (1: every call; 2: the second and later, to let a first build through).
      if (gate.wait && gate.calls >= gate.from) await gate.wait;
      return actual.buildGroupedShapeOffThread(...args);
    },
  };
});

let app: App;
afterEach(() => { gate.open?.(); gate.wait = null; gate.from = 1; gate.calls = 0; app?.close(); });

const h = () => (window as any).__layerlingViewportHandlers.current;
const state = (): DocumentState => h().documentState();
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });
const GEOMETRY = 2500;
function arm() { gate.wait = new Promise<void>((resolve) => { gate.open = resolve; }); }
async function release(ms = GEOMETRY) { gate.open!(); gate.wait = null; await app.settle(ms); }
const named = (name: string) => state().shapes.find((shape) => String(shape.name).split(" ")[0] === name);
const plates = () => (state().workspace.plates ?? []).length;
const lengthOf = (name: string) => Math.round(Number(named(name)?.width ?? NaN));
/** What a step of the document is, for comparisons by value: everything persistent, and where the history stands. */
const PERSISTENT = ["shapes", "notes", "placementWorkplane", "placementElevation", "snapGrid", "workspace", "assets", "attachments", "visualGroups"] as const;
/** JSON with object keys sorted: a value, not the order its keys were written in. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
}
function persistent(s: DocumentState) {
  return stable(Object.fromEntries(PERSISTENT.map((key) => [key, s[key]])));
}
/** The persistent keys in which two states differ, with the first differing field of a shape (for a readable failure). */
function differs(a: string, b: string): string[] {
  const x = JSON.parse(a), y = JSON.parse(b);
  return PERSISTENT.filter((key) => JSON.stringify(x[key]) !== JSON.stringify(y[key])).map((key) => {
    if (key !== "shapes" && key !== "workspace") return key;
    if (key === "workspace") return `workspace.${Object.keys({ ...x.workspace, ...y.workspace }).filter((k) => JSON.stringify(x.workspace[k]) !== JSON.stringify(y.workspace[k])).join(",")}`;
    const ids = [...new Set([...x.shapes, ...y.shapes].map((shape: any) => shape.id))];
    return `shapes:${ids.map((id) => { const p = x.shapes.find((s: any) => s.id === id), q = y.shapes.find((s: any) => s.id === id); if (!p || !q) return `${id} ${p ? "only before" : "only after"}`; const f = Object.keys({ ...p, ...q }).filter((k) => JSON.stringify(p[k]) !== JSON.stringify(q[k])); return f.length ? `${id}.${f.join(",")}` : ""; }).filter(Boolean).join(";")}`;
  });
}

async function opened(shapes = [box("A", { x: -40 }), box("B"), box("C", { x: 40 })], selected: string[] = []) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  app.inspectorShown();
  await app.settle(400);
  if (selected.length) { app.select(...selected); await app.settle(300); }
}

/** A plate with four corner holes, grouped by the editor and set to keep its holes on a resize (Discussion #526). */
async function keepPartsPlate() {
  const hole = (name: string, x: number, z: number) => box(name, { x, z, hole: true, size: 6, width: 6, depth: 6, height: 4 });
  await opened([box("P", { width: 100, size: 100, depth: 60, height: 4 }), hole("H1", -42, -22), hole("H2", 42, -22), hole("H3", -42, 22), hole("H4", 42, 22), box("X", { x: 120 })], ["P", "H1", "H2", "H3", "H4"]);
  ribbon("group");
  await app.settle(GEOMETRY);
  const group = state().shapes.find((shape) => shape.groupedShapes?.length)!;
  objects("rename", { id: group.id, name: "K" });
  await app.settle(300);
  // The group's resize rule, as the Inspector's control sets it.
  app.inspector(group.id, "groupResize", "setValue", { value: "keepParts" });
  await app.settle(400);
  expect(named("K")?.groupResize).toBe("keepParts");
  return named("K")!.id;
}

describe("Undo and Redo restore exactly the step (one restoration, both directions)", () => {
  it("after each Undo the document is what it was after the step before; after each Redo what the step made", async () => {
    await opened();
    const steps: string[] = [persistent(state())];
    const take = async (act: () => void | Promise<void>) => { await act(); await app.settle(400); steps.push(persistent(state())); };
    const ids = await app.ids();
    await take(() => app.inspector(ids.A, "positionX", "setValue", { text: "-55" }));
    await take(() => app.rename(ids.B, "B2"));
    await take(() => h().plateAdd());
    await take(() => app.setLocked(ids.C, true));
    await take(() => app.setHidden(ids.A, true));
    await take(() => h().plateRename(1, "Second"));
    await take(() => { app.select(ids.A, ids.B); ribbon("group"); });
    await app.settle(GEOMETRY);
    steps[steps.length - 1] = persistent(state());
    // Every step made a step (no two the same).
    expect(new Set(steps).size).toBe(steps.length);
    for (let index = steps.length - 2; index >= 0; index -= 1) {
      await app.undo();
      expect(differs(persistent(state()), steps[index]), `after Undo back to step ${index}`).toEqual([]);
      expect(state().historyIndex).toBe(index);
    }
    for (let index = 1; index < steps.length; index += 1) {
      await app.redo();
      expect(differs(persistent(state()), steps[index]), `after Redo to step ${index}`).toEqual([]);
    }
  });

  it("Undo and Redo bring back the very objects of the step (unchanged groups and their parts arrays keep their identity)", async () => {
    await opened([box("A", { x: -40 }), box("B"), box("C", { x: 40 }), box("D", { x: 80 })], ["A", "B"]);
    ribbon("group");
    await app.settle(GEOMETRY);
    const atGroup = state().shapes;
    const ids = await app.ids();
    app.inspector(ids.C, "positionX", "setValue", { text: "44" });
    await app.settle(400);
    const atMove = state().shapes;
    const group = atMove.find((shape) => shape.groupedShapes?.length)!;
    // An ordinary commit keeps every object it did not change: the group and its parts array.
    expect(atGroup.find((shape) => shape.id === group.id)).toBe(group);
    await app.undo();
    const undone = state().shapes.find((shape) => shape.id === group.id)!;
    expect(undone.groupedShapes).toBe(group.groupedShapes);
    await app.redo();
    const redone = state().shapes;
    expect(redone.find((shape) => shape.id === group.id)!.groupedShapes).toBe(group.groupedShapes);
    // The objects themselves, not equal copies (P20: restored historical objects, distinguished from new ones).
    expect(redone.find((shape) => shape.id === group.id)).toBe(group);
    expect(redone.find((shape) => shape.id === ids.D)).toBe(atMove.find((shape) => shape.id === ids.D));
  });
});

describe("keep parts: the rebuild amends the resize only while the resize is still the step it finishes", () => {
  it("nothing in between: the rebuild finishes the resize, and one Undo takes both back", async () => {
    const id = await keepPartsPlate();
    const before = persistent(state());
    const steps = state().history.length;
    arm();
    app.inspector(id, "width", "setValue", { text: "140" });
    await app.settle(400);
    await release();
    expect(lengthOf("K")).toBe(140);
    expect(state().history.length).toBe(steps + 1);
    await app.undo();
    expect(persistent(state())).toBe(before);
  });

  it("a plate added during the wait is a step of its own: the rebuild does not amend it, and one Undo takes back only the plate", async () => {
    const id = await keepPartsPlate();
    arm();
    app.inspector(id, "width", "setValue", { text: "140" });
    await app.settle(400);
    h().plateAdd();
    await app.settle(400);
    await release();
    const afterRelease = state();
    expect(plates()).toBe(2);
    await app.undo();
    // Undo of the plate step: the plates go back, and NOTHING else changes (the shapes are as they were after the release).
    expect(plates()).toBeLessThan(2);
    expect(stable(state().shapes)).toBe(stable(afterRelease.shapes));
  });

  it("an Undo during the wait (of a plate step) leaves the Redo: the rebuild is not written as a new step after it", async () => {
    const id = await keepPartsPlate();
    arm();
    app.inspector(id, "width", "setValue", { text: "140" });
    await app.settle(400);
    h().plateAdd();
    await app.settle(400);
    await app.undo();
    expect(plates()).toBeLessThan(2);
    await release();
    await app.redo();
    expect(plates()).toBe(2);
  });

  it("an unrelated rename during the wait is its own step: the rebuild does not amend it (as before)", async () => {
    const id = await keepPartsPlate();
    arm();
    app.inspector(id, "width", "setValue", { text: "140" });
    await app.settle(400);
    app.rename((await app.ids()).X, "X2");
    await app.settle(400);
    const afterRename = JSON.stringify(state().shapes.filter((shape) => shape.id !== id));
    await release();
    await app.undo();
    // The rename's Undo takes back the rename only.
    expect(named("X")).toBeTruthy();
    expect(JSON.stringify(state().shapes.filter((shape) => shape.id !== id && String(shape.name).split(" ")[0] !== "X"))).toBe(JSON.stringify(JSON.parse(afterRename).filter((shape: any) => String(shape.name).split(" ")[0] !== "X2")));
  });
});

describe("Take out and into another group: Add to group amends the take-out only while it is the step it finishes", () => {
  async function twoGroups() {
    await opened([box("A", { x: -60 }), box("B", { x: -40 }), box("C", { x: 40 }), box("D", { x: 60 })], ["A", "B"]);
    ribbon("group");
    await app.settle(GEOMETRY);
    app.select(...["C", "D"].map((name) => state().shapes.find((shape) => shape.name === name)!.id));
    await app.settle(300);
    ribbon("group");
    await app.settle(GEOMETRY);
    const groups = state().shapes.filter((shape) => shape.groupedShapes?.length);
    return { from: groups[0], into: groups[1] };
  }

  it("nothing in between: one Undo step for both", async () => {
    const { from, into } = await twoGroups();
    const before = persistent(state());
    objects("takeOutOfGroup", { groupId: from.id, partId: from.groupedShapes![0].id, intoGroupId: into.id, beforeId: null });
    await app.settle(GEOMETRY * 2);
    expect(state().shapes.find((shape) => shape.id === into.id)!.groupedShapes!.length).toBe(3);
    await app.undo();
    expect(persistent(state())).toBe(before);
  });

  it("a plate added while the part is being added is a step of its own: it is not amended", async () => {
    const { from, into } = await twoGroups();
    // A group left with one part is that part: the take-out builds nothing, and the add's build is the first call: held.
    gate.calls = 0;
    arm();
    objects("takeOutOfGroup", { groupId: from.id, partId: from.groupedShapes![0].id, intoGroupId: into.id, beforeId: null });
    for (let tries = 0; tries < 200 && gate.calls < 1; tries += 1) await app.settle(50);
    expect(gate.calls).toBe(1);
    await app.settle(400);
    h().plateAdd();
    await app.settle(400);
    await release(GEOMETRY * 2);
    const afterRelease = stable(state().shapes);
    await app.undo();
    expect(stable(state().shapes)).toBe(afterRelease);
  });
});

describe("thread recut: the recut amends the resize only while the resize is still the step it finishes", () => {
  /** A plate with a tapped hole (a thread made a hole), grouped: resizing the group cuts it again from its parts (Discussion #1066). */
  async function threadedPlate() {
    await opened([box("P", { width: 60, size: 60, depth: 40, height: 6 }), box("T", { kind: "thread", hole: true, threadDiameter: 6, threadPitch: 1, width: 6, depth: 6, size: 6, height: 6 }), box("X", { x: 120 })], ["P", "T"]);
    ribbon("group");
    await app.settle(GEOMETRY);
    const group = state().shapes.find((shape) => shape.groupedShapes?.length)!;
    objects("rename", { id: group.id, name: "G" });
    await app.settle(300);
    return named("G")!.id;
  }
  it("nothing in between: the recut finishes the resize, and one Undo takes both back", async () => {
    const id = await threadedPlate();
    const before = persistent(state());
    const steps = state().history.length;
    arm();
    gate.calls = 0;
    app.inspector(id, "width", "setValue", { text: "90" });
    await app.settle(600);
    expect(gate.calls).toBeGreaterThan(0);
    await release();
    expect(state().history.length).toBe(steps + 1);
    await app.undo();
    expect(persistent(state())).toBe(before);
  });
  it("a plate added during the wait: the recut does not amend it, and one Undo takes back only the plate", async () => {
    const id = await threadedPlate();
    arm();
    app.inspector(id, "width", "setValue", { text: "90" });
    await app.settle(600);
    h().plateAdd();
    await app.settle(400);
    await release();
    const afterRelease = stable(state().shapes);
    await app.undo();
    expect(plates()).toBeLessThan(2);
    expect(stable(state().shapes)).toBe(afterRelease);
  });
});
