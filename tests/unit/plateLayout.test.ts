import { describe, expect, it } from "vitest";
import { lockedAnywhere, plateLayoutJudged, reviewEdit, type PlateLayoutDeclaration } from "@/lib/document/commandRules";
import { appendEditorHistorySnapshot, editorHistoryEntry, hydrateEditorHistoryState, samePlateLayout, withPlateLayout } from "@/lib/editorHistory";
import { platesMoved, shapesAfterPlateResize } from "@/lib/buildPlates";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/* L1-4 (P18 decision 1): the plate-layout declaration is NARROW, and the history records the plate layout for the session. */

const box = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({ id, name: id, kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra });
const two = { width: 200, depth: 200, plates: ["", ""] };
const three = { width: 200, depth: 200, plates: ["", "", ""] };
const review = (before: WorkplaneShape[], after: WorkplaneShape[], plateLayout: PlateLayoutDeclaration) => reviewEdit(before, after, { members: null, canonicalize: canonicalizeShape, plateLayout });

describe("the plate-layout declaration (lock rules)", () => {
  it("a locked body that rides EXACTLY with its plate passes; the same body moved any other way is refused", () => {
    const shapes = [box("A", { locked: true }), box("B", { x: 230 })];
    const swapped = platesMoved(two, shapes, 1, 0);
    expect(review(shapes, swapped.shapes, { before: two, after: { ...two, plates: swapped.plates }, map: [1, 0] }).outcome).toBe("apply");
    const tooFar = swapped.shapes.map((shape) => (shape.id === "A" ? canonicalizeShape({ ...shape, x: shape.x + 1 }) : shape));
    expect(review(shapes, tooFar, { before: two, after: two, map: [1, 0] })).toMatchObject({ outcome: "refused", reason: "objectLock" });
    // a map that does not move the plate does not excuse the move
    expect(review(shapes, swapped.shapes, { before: two, after: two, map: [0, 1] })).toMatchObject({ outcome: "refused", reason: "objectLock" });
  });
  it("only the move: a locked body that rides with its plate but also changes (a size) is refused", () => {
    const shapes = [box("A"), box("B", { x: 230, locked: true })];
    const resized = shapesAfterPlateResize(two, { ...two, width: 250 }, shapes).map((shape) => (shape.id === "B" ? canonicalizeShape({ ...shape, height: 30 }) : shape));
    expect(review(shapes, resized, { before: two, after: { ...two, width: 250 }, map: [0, 1] })).toMatchObject({ outcome: "refused", reason: "objectLock" });
    const plain = shapesAfterPlateResize(two, { ...two, width: 250 }, shapes);
    expect(review(shapes, plain, { before: two, after: { ...two, width: 250 }, map: [0, 1] }).outcome).toBe("apply");
  });
  it("a removed plate that holds a locked object refuses the whole operation, also a locked part inside a group; unlocked bodies do not", () => {
    const nested = canonicalizeShape({ ...box("G", { x: 230 }), kind: "group", groupedShapes: [box("P", { locked: true })] } as WorkplaneShape);
    expect(lockedAnywhere(nested)).toBe(true);
    expect(plateLayoutJudged([box("A"), nested], [box("A")], { before: two, after: { ...two, plates: undefined }, map: [0, null] })).toMatchObject({ plate: 1 });
    expect(plateLayoutJudged([box("A"), box("B", { x: 230 })], [box("A"), box("B", { x: 10 })], { before: two, after: { ...two, plates: undefined }, map: [0, null] })).toHaveProperty("judged");
    // a locked body on ANOTHER plate than the removed one does not refuse
    expect(plateLayoutJudged([box("A", { locked: true }), box("B", { x: 230 }), box("C", { x: 440 })], [box("A", { locked: true })], { before: three, after: two, map: [0, null, 1] })).toHaveProperty("judged");
  });
  it("unlocked bodies are judged as every edit is (the declaration excuses nothing for them and refuses nothing)", () => {
    const shapes = [box("A"), box("B", { x: 230 })];
    expect(review(shapes, [box("A", { x: 5 }), box("B", { x: 7 })], { before: two, after: two, map: [0, 1] }).outcome).toBe("apply");
  });
});

describe("the plate layout in the history (session only)", () => {
  const one = { plates: [""], width: 200 };
  it("names decide; with several plates the width too; with one plate the width is a setting", () => {
    expect(samePlateLayout(one, { plates: [""], width: 250 })).toBe(true);
    expect(samePlateLayout({ plates: ["", ""], width: 200 }, { plates: ["", ""], width: 250 })).toBe(false);
    expect(samePlateLayout({ plates: ["", ""], width: 200 }, { plates: ["", "Lid"], width: 200 })).toBe(false);
    expect(samePlateLayout(undefined, { plates: ["", "Lid"], width: 200 })).toBe(true);
  });
  it("a step that changes only the plates is a step; one that changes nothing is not", () => {
    const a = withPlateLayout(editorHistoryEntry([box("A")], []), one);
    const b = withPlateLayout(editorHistoryEntry([box("A")], []), { plates: ["", ""], width: 200 });
    expect(appendEditorHistorySnapshot([a], 0, b).changed).toBe(true);
    expect(appendEditorHistorySnapshot([a], 0, withPlateLayout(editorHistoryEntry([box("A")], []), one)).changed).toBe(false);
  });
  it("hydration keeps the layout of a session's entries (same objects), and a file's entries have none", () => {
    const entry = withPlateLayout(editorHistoryEntry([box("A")], []), { plates: ["", "Lid"], width: 200 });
    const kept = hydrateEditorHistoryState([box("A")], [entry], 0);
    expect(kept.entries[0]).toBe(entry);
    const fromFile = hydrateEditorHistoryState([box("A")], [JSON.parse(JSON.stringify({ shapes: entry.shapes, selectedIds: [], fingerprint: entry.fingerprint, estimatedBytes: 1 }))], 0);
    expect(fromFile.entries[0].plateLayout).toBeUndefined();
  });
});
