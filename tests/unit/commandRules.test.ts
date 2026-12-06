import { describe, expect, it } from "vitest";
import { objectLockBroken, removalRefused, reviewEdit, sceneDiffers } from "@/lib/document/commandRules";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/* L1-4: the safeguards every converted command passes, in one table, independent of which commands use them. */

const box = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({ id, name: id, kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra });
const review = (before: WorkplaneShape[], after: WorkplaneShape[], members: ReadonlySet<string> | null = null) => reviewEdit(before, after, { members, canonicalize: canonicalizeShape });
const patch = (shapes: WorkplaneShape[], id: string, change: Partial<WorkplaneShape>) => shapes.map((shape) => (shape.id === id ? canonicalizeShape({ ...shape, ...change }) : shape));

describe("no change", () => {
  it("is neither applied nor refused: the same array, an equal copy, or a value set to what it is", () => {
    const shapes = [box("A", { locked: true }), box("B")];
    expect(review(shapes, shapes).outcome).toBe("unchanged");
    expect(review(shapes, shapes.map((shape) => ({ ...shape }))).outcome).toBe("unchanged");
    expect(review(shapes, patch(shapes, "B", { name: "B" })).outcome).toBe("unchanged");
  });
  it("order and presence are changes", () => {
    const shapes = [box("A"), box("B")];
    expect(sceneDiffers(shapes, [shapes[1], shapes[0]])).toBe(true);
    expect(sceneDiffers(shapes, [shapes[0]])).toBe(true);
  });
});

describe("Lock Object", () => {
  const locked = [box("A", { locked: true }), box("B")];
  it.each([
    ["unlocking", { locked: false }],
    ["hiding", { hidden: true }],
    ["renaming", { name: "A9" }],
    ["locking its properties", { shapeLocked: true }],
    ["unlocking and moving in one change", { locked: false, x: 5 }],
  ] as const)("allows %s", (_what, change) => {
    expect(review(locked, patch(locked, "A", change)).outcome).toBe("apply");
  });
  it.each([
    ["moving", { x: 5 }],
    ["resizing", { width: 30 }],
    ["recolouring", { color: "#000000" }],
    ["turning into a hole", { hole: true }],
    ["turning", { rotation: 45 }],
  ] as const)("refuses %s", (_what, change) => {
    expect(review(locked, patch(locked, "A", change))).toMatchObject({ outcome: "refused", reason: "objectLock" });
  });
  it("leaves other objects free; a removal is judged by the removal rule, not this one", () => {
    expect(review(locked, patch(locked, "B", { x: 5 })).outcome).toBe("apply");
    expect(objectLockBroken(locked, [locked[1]])).toBeNull();
  });
});

describe("Lock Properties", () => {
  const held = [box("A", { shapeLocked: true })];
  it("refuses a new name or size, allows hiding, locking and moving", () => {
    expect(review(held, patch(held, "A", { name: "A9" }))).toMatchObject({ outcome: "refused", reason: "shapeLock" });
    expect(review(held, patch(held, "A", { width: 30 }))).toMatchObject({ outcome: "refused", reason: "shapeLock" });
    for (const change of [{ hidden: true }, { locked: true }, { x: 5 }]) expect(review(held, patch(held, "A", change)).outcome).toBe("apply");
  });
});

describe("editing context", () => {
  const shapes = [box("A"), box("B")];
  it("refuses any change of an object outside it, even visibility and name", () => {
    for (const change of [{ hidden: true }, { locked: true }, { name: "B9" }]) {
      expect(review(shapes, patch(shapes, "B", change), new Set(["A"]))).toEqual({ outcome: "refused", reason: "context" });
    }
    expect(review(shapes, patch(shapes, "A", { hidden: true }), new Set(["A"])).outcome).toBe("apply");
  });
});

describe("removal (family 3)", () => {
  const part = box("inner", { shapeLocked: true });
  const shapes = [box("A", { locked: true }), box("B"), box("C", { shapeLocked: true }), box("G", { groupedShapes: [part, box("x")], groupOperation: "group" } as Partial<WorkplaneShape>), box("H", { hidden: true })];
  const without = (...ids: string[]) => shapes.filter((shape) => !ids.includes(shape.id));

  it.each([["A", "removeLocked"], ["C", "removeHeld"], ["G", "removeHeld"]] as const)("refuses taking away %s", (id, reason) => {
    expect(review(shapes, without(id))).toMatchObject({ outcome: "refused", reason, shape: { id } });
  });
  it("allows taking away what no lock protects, hidden objects included", () => {
    expect(review(shapes, without("B", "H")).outcome).toBe("apply");
  });
  it("refuses the whole change when one of several is protected, naming Lock Object first", () => {
    expect(review(shapes, without("B", "C", "A"))).toMatchObject({ outcome: "refused", reason: "removeLocked" });
    expect(removalRefused(shapes, without("B", "C"))).toMatchObject({ reason: "removeHeld" });
  });
  it("does not mind additions, reordering or changes of what stays", () => {
    expect(removalRefused(shapes, [...shapes, box("D")])).toBeNull();
    expect(removalRefused(shapes, [...shapes].reverse())).toBeNull();
    expect(removalRefused(shapes, patch(shapes, "A", { hidden: true }))).toBeNull();
  });
  it("outside the editing context, the context is the reason", () => {
    expect(review(shapes, without("B"), new Set(["H"]))).toEqual({ outcome: "refused", reason: "context" });
  });
});

