import { describe, expect, it } from "vitest";
import { locksTakenOff, objectLockBroken, removalRefused, replacementRefused, reviewEdit, sceneDiffers, type Replacement } from "@/lib/document/commandRules";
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
  // P17 decision 2: a reference image's see-through is display; its picture and size are not.
  const image = (extra: Partial<WorkplaneShape> = {}) => box("I", { locked: true, imagePlate: { dataUrl: "data:image/png;base64,AA==", mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, opacity: 1 }, ...extra });
  it("allows a reference image's see-through (display), and refuses its picture and its size", () => {
    const shapes = [image(), box("B")];
    const plate = shapes[0].imagePlate!;
    expect(review(shapes, patch(shapes, "I", { imagePlate: { ...plate, opacity: 0.4 } })).outcome).toBe("apply");
    expect(review(shapes, patch(shapes, "I", { imagePlate: { ...plate, dataUrl: "data:image/png;base64,BB==" } }))).toMatchObject({ outcome: "refused", reason: "objectLock" });
    expect(review(shapes, patch(shapes, "I", { imagePlate: { ...plate, opacity: 0.4, pixelWidth: 2 } }))).toMatchObject({ outcome: "refused", reason: "objectLock" });
    expect(review(shapes, patch(shapes, "I", { width: 40 }))).toMatchObject({ outcome: "refused", reason: "objectLock" });
  });
  // L1-4 family 6b: a write that is not an unlock may not take a lock off (an asynchronous result built before the lock, L1-V76).
  it("keepLocks: refuses a write that takes Lock Object or Lock Properties off, as an ordinary write may", () => {
    const shapes = [box("A", { locked: true }), box("H", { shapeLocked: true }), box("B")];
    const unlockAndMove = patch(shapes, "A", { locked: false, x: 5 });
    expect(review(shapes, unlockAndMove).outcome).toBe("apply");
    expect(reviewEdit(shapes, unlockAndMove, { members: null, canonicalize: canonicalizeShape, keepLocks: true })).toMatchObject({ outcome: "refused", reason: "objectLock" });
    expect(reviewEdit(shapes, patch(shapes, "H", { shapeLocked: undefined }), { members: null, canonicalize: canonicalizeShape, keepLocks: true })).toMatchObject({ outcome: "refused", reason: "shapeLock" });
    expect(reviewEdit(shapes, patch(shapes, "B", { x: 9 }), { members: null, canonicalize: canonicalizeShape, keepLocks: true }).outcome).toBe("apply");
    expect(locksTakenOff(shapes, shapes)).toBeNull();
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


/* L1-4 family 5: a DECLARED replacement is judged as a whole against the document, and is not a way round the locks. */
describe("declared replacements", () => {
  const group = (id: string, parts: WorkplaneShape[], extra: Partial<WorkplaneShape> = {}) => canonicalizeShape({ ...box(id), kind: "group", groupedShapes: parts, ...extra });
  const judged = (before: WorkplaneShape[], after: WorkplaneShape[], declared: Replacement[]) => review2(before, after, declared);
  function review2(before: WorkplaneShape[], after: WorkplaneShape[], replaces: Replacement[]) {
    return reviewEdit(before, after, { members: null, canonicalize: canonicalizeShape, replaces });
  }
  it("a group of two objects replaces them: allowed, and nothing else may change", () => {
    const a = box("A"), b = box("B"), c = box("C");
    const g = group("G", [a, b]);
    expect(judged([a, b, c], [c, g], [{ kind: "group", from: ["A", "B"], to: ["G"] }]).outcome).toBe("apply");
    // an undeclared change to C is not part of the declaration
    expect(judged([a, b, c], [{ ...c, name: "C2" }, g], [{ kind: "group", from: ["A", "B"], to: ["G"] }]).outcome).toBe("refused");
  });
  it("without the declaration the same removal is a removal: it is judged as before", () => {
    const a = box("A", { shapeLocked: true }), b = box("B");
    expect(reviewEdit([a, b], [group("G", [a, b])], { members: null, canonicalize: canonicalizeShape }).outcome).toBe("refused");
  });
  it("Lock Object is never replaced, whatever is declared", () => {
    const a = box("A", { locked: true }), b = box("B");
    const result = judged([a, b], [group("G", [a, b])], [{ kind: "group", from: ["A", "B"], to: ["G"] }]);
    expect(result).toMatchObject({ outcome: "refused", reason: "replaceLocked" });
    for (const kind of ["merge", "bundle"] as const) expect(judged([a, b], [group("G", [b])], [{ kind, from: ["A", "B"], to: ["G"] }])).toMatchObject({ outcome: "refused", reason: "replaceLocked" });
  });
  it("a part with Lock Properties goes into a group with its lock, and is not allowed to lose it", () => {
    const a = box("A", { shapeLocked: true }), b = box("B");
    const kept = group("G", [{ ...a, id: "A2" }, b]);
    expect(judged([a, b], [kept], [{ kind: "group", from: ["A", "B"], to: ["G"] }]).outcome).toBe("apply");
    const lost = group("G", [{ ...a, id: "A2", shapeLocked: undefined }, b]);
    expect(judged([a, b], [lost], [{ kind: "group", from: ["A", "B"], to: ["G"] }])).toMatchObject({ outcome: "refused", reason: "replaceHeld" });
  });
  it("Ungroup: a group holding a part with Lock Properties comes apart and the part keeps its lock; a group with Lock Properties of its own does not", () => {
    const held = box("p", { shapeLocked: true }), q = box("q");
    const g = group("G", [held, q]);
    expect(judged([g], [{ ...held, id: "p2" }, { ...q, id: "q2" }], [{ kind: "ungroup", from: ["G"], to: ["p2", "q2"] }]).outcome).toBe("apply");
    expect(judged([g], [{ ...held, id: "p2", shapeLocked: undefined }, { ...q, id: "q2" }], [{ kind: "ungroup", from: ["G"], to: ["p2", "q2"] }])).toMatchObject({ reason: "replaceHeld" });
    const own = group("G", [held, q], { shapeLocked: true });
    expect(judged([own], [held, q], [{ kind: "ungroup", from: ["G"], to: ["p", "q"] }])).toMatchObject({ reason: "replaceHeld" });
  });
  it("what is named must be there: an operand that is gone or an arrival that did not arrive is refused", () => {
    const a = box("A"), b = box("B");
    expect(judged([a], [group("G", [a, b])], [{ kind: "group", from: ["A", "B"], to: ["G"] }])).toMatchObject({ reason: "replaceInvalid" });
    expect(judged([a, b], [a], [{ kind: "group", from: ["B"], to: ["G"] }])).toMatchObject({ reason: "replaceInvalid" });
  });
  it("a declaration cannot cover a removal it does not name", () => {
    const a = box("A"), b = box("B", { locked: true }), c = box("C");
    const result = judged([a, b, c], [group("G", [a, c])], [{ kind: "group", from: ["A", "C"], to: ["G"] }]);
    expect(result.outcome).toBe("refused"); // B is gone and was not declared: an object with Lock Object is not removed
  });
  it("an object kept under the same id (add to group) may be rebuilt, and its group's Lock Object refuses", () => {
    const a = box("A"), p = box("p"), g = group("G", [p]);
    expect(judged([a, g], [group("G", [p, a])], [{ kind: "regroup", from: ["A"], to: ["G"] }]).outcome).toBe("apply");
    const locked = group("G", [p], { locked: true });
    // refused by the rule that holds every locked object still, before the declaration is even read
    expect(judged([a, locked], [group("G", [p, a], { locked: true })], [{ kind: "regroup", from: ["A"], to: ["G"] }]).outcome).toBe("refused");
  });
  it("the plain functions agree", () => {
    const a = box("A"), g = group("G", [a]);
    expect(replacementRefused([a], [g], [{ kind: "group", from: ["A"], to: ["G"] }])).toBeNull();
  });
});
