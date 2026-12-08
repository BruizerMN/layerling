import { describe, expect, it } from "vitest";
import { faithfulHoneycombParts, honeycombKeptBefore, honeycombPartsFaithful, honeycombUpgradeHolds, legacyHoneycombCells, upgradedHoneycomb } from "@/lib/honeycombUpgrade";
import { honeycombReplacementParts } from "@/lib/honeycombMigration";
import { reviewEdit } from "@/lib/document/commandRules";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/* P18 decision 2: the legacy Honeycomb upgrade is faithful or it does not happen. */

const honeycomb = (width: number, depth: number, frame: number, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  ({ id: "H", name: "H", kind: "honeycomb", color: "#888888", x: 12, z: -7, elevation: 2, size: width, width, depth, height: 3, rotation: 0, honeycombCellSize: 8, honeycombWallThickness: 1.6, honeycombFrameWidth: frame, ...extra } as WorkplaneShape);
const group = (shape: WorkplaneShape, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  ({ id: "G", name: "group", kind: "box", color: "#888888", x: shape.x, z: shape.z, elevation: shape.elevation, size: shape.width, width: shape.width, depth: shape.depth, height: shape.height, rotation: 0, groupedShapes: [{ ...shape, id: "body", kind: "box" }], ...extra } as WorkplaneShape);

describe("what the hole-pattern tool made (measured on 0161: why the upgrade places the holes itself)", () => {
  it.each([[60, 60, 3], [40, 30, 2], [100, 80, 4], [50, 50, 1]])("%i x %i, frame %i: the tool's cells do not stand on the legacy cells", (w, d, f) => {
    const shape = honeycomb(w, d, f);
    const legacy = legacyHoneycombCells(shape);
    const tool = honeycombReplacementParts(shape)!;
    expect(honeycombPartsFaithful(shape, tool)).toBe(false);
    expect(legacy.half + legacy.full.length).toBeGreaterThan(0);
  });
});

describe("the faithful upgrade", () => {
  it("puts one hexagonal hole on each legacy cell, and the independent check accepts exactly that", () => {
    const shape = honeycomb(10, 62, 1);
    const parts = faithfulHoneycombParts(shape);
    expect("kept" in parts).toBe(false);
    if ("kept" in parts) return;
    expect(parts.holes.length).toBe(legacyHoneycombCells(shape).full.length);
    expect(honeycombPartsFaithful(shape, parts)).toBe(true);
    // negative controls: one hole moved a hundredth of a millimetre, one hole missing, one too many, another cell size
    const moved = { ...parts, holes: parts.holes.map((hole, index) => (index === 0 ? { ...hole, x: hole.x + 0.01 } : hole)) };
    expect(honeycombPartsFaithful(shape, moved)).toBe(false);
    expect(honeycombPartsFaithful(shape, { ...parts, holes: parts.holes.slice(1) })).toBe(false);
    expect(honeycombPartsFaithful(shape, { ...parts, holes: [...parts.holes, parts.holes[0]] })).toBe(false);
    expect(honeycombPartsFaithful(shape, { ...parts, holes: parts.holes.map((hole) => ({ ...hole, width: 7 })) })).toBe(false);
    expect(honeycombPartsFaithful(shape, { ...parts, body: { ...parts.body, height: 4 } })).toBe(false);
  });
  it.each([
    ["halfCells", honeycomb(60, 60, 3)],
    ["orientation", honeycomb(10, 62, 1, { rotation: 30 })],
    ["orientation", honeycomb(10, 62, 1, { rotationX: 90 })],
    ["orientation", honeycomb(10, 62, 1, { mirrorX: true })],
    ["metadata", honeycomb(10, 62, 1, { paint: { regions: [] } } as never)],
    ["metadata", honeycomb(10, 62, 1, { formulas: { width: "10" } } as never)],
  ])("keeps a honeycomb it cannot reproduce: %s", (reason, shape) => {
    expect(honeycombKeptBefore(shape)).toBe(reason);
    expect(faithfulHoneycombParts(shape)).toEqual({ kept: reason });
  });
  it("carries identity, appearance, locks and visibility; the written object is checked again", () => {
    const shape = honeycomb(10, 62, 1, { locked: true, shapeLocked: true, hidden: true, transparent: true, color: "#123456", name: "Vent" });
    const up = upgradedHoneycomb(shape, group(shape));
    expect(up).toMatchObject({ id: "H", name: "Vent", color: "#123456", locked: true, shapeLocked: true, hidden: true, transparent: true });
    expect(honeycombUpgradeHolds(shape, up)).toBe(true);
    for (const change of [{ locked: false }, { shapeLocked: false }, { hidden: false }, { name: "x" }, { color: "#000000" }, { x: 13 }, { height: 4 }, { rotation: 10 }]) {
      expect(honeycombUpgradeHolds(shape, { ...up, ...change } as WorkplaneShape)).toBe(false);
    }
    expect(honeycombUpgradeHolds({ ...shape, kind: "box" } as WorkplaneShape, up)).toBe(false);
  });
});

describe("the declared upgrade at the boundary (rules)", () => {
  const locked = honeycomb(10, 62, 1, { locked: true, shapeLocked: true });
  const up = canonicalizeShape(upgradedHoneycomb(locked, group(locked)));
  const run = (after: WorkplaneShape, ids?: string[]) => reviewEdit([locked], [after], { members: null, canonicalize: canonicalizeShape, keepLocks: true, upgrade: ids ? { kind: "honeycomb", ids } : undefined });
  it("a locked honeycomb passes only as a declared, holding upgrade", () => {
    expect(run(up, ["H"]).outcome).toBe("apply");
    expect(run(up).outcome).toBe("refused");                                     // not declared
    expect(run({ ...up, locked: false } as WorkplaneShape, ["H"]).outcome).toBe("refused"); // takes the lock off
    expect(run({ ...up, x: 40 } as WorkplaneShape, ["H"]).outcome).toBe("refused");         // not in its place
    expect(run(up, ["other"]).outcome).toBe("refused");                           // another object declared
  });
});
