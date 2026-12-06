import { describe, expect, it } from "vitest";
import { patchRefusal } from "@/lib/document/commandRules";
import { colorPlan, holeModePlan, multicolorPlan, propertyPatchChangesNothing, samePropertyState, selectionHoldRefusal, transparencyPlan } from "@/lib/document/propertyCommands";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/* L1-4 family 2: the selection-property rules as a table, independent of the editor. */

const box = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({ id, name: id, kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra });
const group = (id: string, parts: WorkplaneShape[]): WorkplaneShape => canonicalizeShape({ ...box(id), kind: "group", groupedShapes: parts });

describe("the scene and the selection are the ones passed in", () => {
  it("an id that is not in the scene is not selected: nothing selected is a refusal with a hint", () => {
    const scene = [box("A")];
    expect(holeModePlan(scene, ["gone"], true)).toEqual({ refused: "selectFirst" });
    expect(transparencyPlan(scene, [])).toEqual({ refused: "selectFirst" });
    expect(colorPlan(scene, [], "#112233")).toEqual({ refused: "selectFirst" });
    expect(multicolorPlan(scene, [])).toEqual({ refused: "selectFirst" });
  });
  it("only the selected objects change, and the others are the very same objects", () => {
    const scene = [box("A"), box("B"), box("C")];
    const plan = holeModePlan(scene, ["B"], true);
    expect(plan && "shapes" in plan && plan.shapes.map((s) => Boolean(s.hole))).toEqual([false, true, false]);
    expect(plan && "shapes" in plan && plan.shapes[0]).toBe(scene[0]);
    expect(plan && "shapes" in plan && plan.shapes[2]).toBe(scene[2]);
  });
});

describe("what a lock refuses", () => {
  const locked = [box("A", { locked: true }), box("B")];
  const protectedShape = [box("A", { shapeLocked: true }), box("B")];
  it("Lock Object anywhere in the selection refuses every command, as a whole", () => {
    for (const plan of [holeModePlan(locked, ["A", "B"], true), transparencyPlan(locked, ["A", "B"]), colorPlan(locked, ["A", "B"], "#112233")]) expect(plan).toEqual({ refused: "objectLocked" });
  });
  it("Lock Properties refuses Solid/Hole and colour, and lets transparency through", () => {
    expect(holeModePlan(protectedShape, ["A", "B"], true)).toEqual({ refused: "shapeLockRefused" });
    expect(colorPlan(protectedShape, ["A", "B"], "#112233")).toEqual({ refused: "shapeLockRefused" });
    const plan = transparencyPlan(protectedShape, ["A", "B"]);
    expect(plan && "shapes" in plan && plan.shapes.map((s) => Boolean(s.transparent))).toEqual([true, true]);
  });
  it("a group holding a part with Lock Properties is held too", () => {
    const scene = [group("G", [box("p", { shapeLocked: true }), box("q")])];
    expect(holeModePlan(scene, ["G"], true)).toEqual({ refused: "shapeLockRefused" });
    expect(selectionHoldRefusal(scene, ["G"])).toBe("shapeLockRefused");
    expect(selectionHoldRefusal(scene, [])).toBeNull();
  });
});

describe("no change is no plan", () => {
  it("Solid on a solid, Hole on a hole, a colour already worn", () => {
    expect(holeModePlan([box("A")], ["A"], false)).toBeNull();
    expect(holeModePlan([box("A", { hole: true })], ["A"], true)).toBeNull();
    expect(colorPlan([box("A", { color: "#112233" })], ["A"], "#112233")).toBeNull();
  });
  it("transparency of a selection of holes (nothing to change)", () => {
    expect(transparencyPlan([box("A", { hole: true })], ["A"])).toBeNull();
  });
  it("a flag that is false and one that is missing are the same", () => {
    expect(samePropertyState(box("A"), { ...box("A"), hole: false, transparent: false })).toBe(true);
    expect(propertyPatchChangesNothing(box("A"), { ...box("A"), hole: false }, { hole: false })).toBe(true);
    expect(propertyPatchChangesNothing(box("A"), { ...box("A"), hole: false, x: 3 }, { hole: false, x: 3 })).toBe(false);
  });
});

describe("transparency toggles for the whole selection", () => {
  it("any already see-through: all opaque; none: all see-through; holes and locked parts are left alone", () => {
    const some = [box("A", { transparent: true }), box("B")];
    const off = transparencyPlan(some, ["A", "B"]);
    expect(off && "shapes" in off && off.shapes.map((s) => Boolean(s.transparent))).toEqual([false, false]);
    const on = transparencyPlan([box("A"), box("B", { hole: true })], ["A", "B"]);
    expect(on && "shapes" in on && on.shapes.map((s) => Boolean(s.transparent))).toEqual([true, false]);
  });
});

describe("colour", () => {
  it("turns a hole into a solid of that colour", () => {
    const plan = colorPlan([box("A", { hole: true }), box("B")], ["A", "B"], "#112233");
    expect(plan && "shapes" in plan && plan.shapes.map((s) => [Boolean(s.hole), s.color])).toEqual([[false, "#112233"], [false, "#112233"]]);
  });
});

describe("Lock rules of a patch (the one function)", () => {
  it("Lock Object takes the locks, visibility and the name, or a change that unlocks it", () => {
    const base = { locked: true, shapeLocked: undefined };
    expect(patchRefusal(base, { hidden: true })).toBeNull();
    expect(patchRefusal(base, { name: "x" })).toBeNull();
    expect(patchRefusal(base, { color: "#000000" })).toBe("objectLocked");
    expect(patchRefusal(base, { locked: false, color: "#000000" })).toBeNull();
  });
  it("Lock Properties takes position and the locks, and transparency, not colour or size", () => {
    const base = { locked: undefined, shapeLocked: true };
    expect(patchRefusal(base, { x: 3, transparent: true })).toBeNull();
    expect(patchRefusal(base, { color: "#000000" })).toBe("shapeLockRefused");
    expect(patchRefusal(base, { width: 3 })).toBe("shapeLockRefused");
    expect(patchRefusal(base, { shapeLocked: false, width: 3 })).toBeNull();
    expect(patchRefusal(undefined, { width: 3 })).toBeNull();
  });
});
