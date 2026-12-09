/*
 * L1-6b (P21, L1-6 plan §1): the rule a SESSION TRANSITION is judged by (`transitionRefused`, lib/document/commandRules.ts) and what the end of a session
 * writes when it restores the document (`sessionRestoration`, lib/historyFrames.ts). Pure; the editor's transitions are tested in tests/l1/l16b*.l1.ts.
 */
import { describe, expect, it } from "vitest";
import { transitionRefused } from "@/lib/document/commandRules";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { sessionRestoration } from "@/lib/historyFrames";
import type { WorkplaneShape } from "@/types/layerling";

const shape = (id: string, more: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id, name: id, kind: "box", x: 0, z: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0, ...more } as unknown as WorkplaneShape);
const a = shape("a");
const b = shape("b");
const group = shape("g", { groupedShapes: [a, b] });
const x = shape("x");
const y = shape("y");

describe("transitionRefused: enter", () => {
  const next = [x, a, b, y];
  it("a group replaced by its parts where it stood, nothing else touched: allowed", () => {
    expect(transitionRefused([x, group, y], next, { kind: "enter", from: ["g"], to: ["a", "b"] })).toBeNull();
  });
  it("Lock Object or Lock Properties of the group itself refuses", () => {
    expect(transitionRefused([x, { ...group, locked: true }, y], next, { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionLocked");
    expect(transitionRefused([x, { ...group, shapeLocked: true }, y], next, { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionHeld");
  });
  it("a part holding Lock Properties does not refuse (the group opens; the part keeps its lock)", () => {
    const held = shape("a", { shapeLocked: true });
    expect(transitionRefused([x, { ...group, groupedShapes: [held, b] }, y], [x, held, b, y], { kind: "enter", from: ["g"], to: ["a", "b"] })).toBeNull();
  });
  it("anything outside the declaration changed, added, gone or reordered refuses", () => {
    expect(transitionRefused([x, group, y], [{ ...x, name: "x1" }, a, b, y], { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionInvalid");
    expect(transitionRefused([x, group, y], [x, a, b, y, shape("z")], { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionInvalid");
    expect(transitionRefused([x, group, y], [x, a, b], { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionInvalid");
    expect(transitionRefused([x, group, y], [y, a, b, x], { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionInvalid");
  });
  it("an equal copy of an object outside the declaration refuses too: a transition hands every other object on as it is (A2)", () => {
    expect(transitionRefused([x, group, y], [{ ...x }, a, b, y], { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionInvalid");
  });
  it("what is declared must be there: a missing group, or a part that does not arrive, refuses", () => {
    expect(transitionRefused([x, y], [x, a, b, y], { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionInvalid");
    expect(transitionRefused([x, group, y], [x, a, y], { kind: "enter", from: ["g"], to: ["a", "b"] })?.reason).toBe("transitionInvalid");
  });
});

describe("transitionRefused: done and cancel", () => {
  it("Done: the parts replaced by the rebuilt group, Lock Object of a part does not refuse", () => {
    const locked = shape("a", { locked: true });
    expect(transitionRefused([x, locked, b, y], [x, shape("g", { groupedShapes: [a, b] }), y], { kind: "done", from: ["a", "b"], to: ["g"] })).toBeNull();
  });
  it("Done: a rebuilt group that lost a part's Lock Properties refuses", () => {
    const held = shape("a", { shapeLocked: true });
    expect(transitionRefused([x, held, b, y], [x, shape("g", { groupedShapes: [a, b] }), y], { kind: "done", from: ["a", "b"], to: ["g"] })?.reason).toBe("transitionHeld");
    expect(transitionRefused([x, held, b, y], [x, shape("g", { groupedShapes: [held, b] }), y], { kind: "done", from: ["a", "b"], to: ["g"] })).toBeNull();
  });
  it("Cancel: only the level's own original object may come back", () => {
    expect(transitionRefused([x, a, b, y], [x, group, y], { kind: "cancel", from: ["a", "b"], to: ["g"], original: group })).toBeNull();
    expect(transitionRefused([x, a, b, y], [x, { ...group }, y], { kind: "cancel", from: ["a", "b"], to: ["g"], original: group })?.reason).toBe("transitionInvalid");
  });
});

describe("transitionRefused: the end of a held key's run", () => {
  it("writes the state the run holds: the very same objects; any other change refuses", () => {
    expect(transitionRefused([x, a, y], [x, a, y], { kind: "keyRunEnd", from: [], to: [] })).toBeNull();
    expect(transitionRefused([x, a, y], [x, { ...a, x: 3 }, y], { kind: "keyRunEnd", from: [], to: [] })?.reason).toBe("transitionInvalid");
  });
});

describe("sessionRestoration: the document's own entry, as it was before the session", () => {
  const entry = editorHistoryEntry([x, group, y], ["x"]);
  const other = editorHistoryEntry([x], []);
  const stash = { entries: [other, entry], index: 1 };
  it("the entry's own objects (A2), its notes and workplane, the stash position", () => {
    const plan = sessionRestoration(stash);
    expect(plan.index).toBe(1);
    expect(plan.shapes.length).toBe(3);
    plan.shapes.forEach((restored, i) => expect(restored).toBe(entry.shapes[i]));
    expect(plan.selectedIds).toEqual(["x"]);
  });
  it("selects the group the session was for when it is there; writes no Visual Groups change and no plate layout", () => {
    const plan = sessionRestoration(stash, "g");
    expect(plan.selectedIds).toEqual(["g"]);
    expect(plan.membership).toBeNull();
    expect(plan.plateLayout).toBeUndefined();
    expect(sessionRestoration(stash, "gone").selectedIds).toEqual(["x"]);
  });
});
