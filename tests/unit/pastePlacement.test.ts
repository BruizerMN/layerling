import { describe, expect, it } from "vitest";
import { readFields, referenceOfPasted, shownFields, translationBetween } from "@/lib/pastePlacement";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

const ws = DEFAULT_WORKPLANE_WORKSPACE;
const box = (id: string, extra: Partial<WorkplaneShape> = {}) => ({ id, name: id, kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra }) as unknown as WorkplaneShape;

describe("paste placement", () => {
  it("one object: the Inspector's three numbers; several: middle of the union box, lowest point", () => {
    expect(referenceOfPasted([box("a", { x: 30, z: -45, elevation: 7 })], ws, false)).toEqual({ x: 30, y: 45, z: 7 });
    const two = referenceOfPasted([box("a", { x: 100, z: 40 }), box("b", { x: 140, z: 40, elevation: 5 })], ws, false)!;
    expect(two).toEqual({ x: 120, y: -40, z: 0 });
  });
  it("edge mode names the left and front edges", () => {
    const one = referenceOfPasted([box("a", { x: 30, z: -45, elevation: 0 })], ws, true)!;
    expect(one.x).toBeCloseTo(20, 6);
    expect(one.y).toBeCloseTo(35, 6);
    const two = referenceOfPasted([box("a", { x: 100, z: 40 }), box("b", { x: 140, z: 40 })], ws, true)!;
    expect(two.x).toBeCloseTo(90, 6);
  });
  it("reads typed fields like the Inspector (fractions, calculations), keeps an untouched field exact, refuses non-numbers", () => {
    const ref = { x: 12.3456789, y: 1, z: 0 };
    const shown = shownFields(ref, ws);
    const same = readFields({ x: shown.x, y: "2 + 3", z: "20/4" }, ref, ws);
    expect(same.ok && same.target).toEqual({ x: expect.closeTo(12.35, 2), y: 5, z: 5 });
    expect(readFields({ x: "", y: "0", z: "0" }, ref, ws)).toMatchObject({ ok: false });
    expect(readFields({ x: "abc", y: "0", z: "0" }, ref, ws)).toMatchObject({ ok: false });
  });
  it("the move is a translation in the stored axes (z = -Y)", () => {
    expect(translationBetween({ x: 1, y: 2, z: 3 }, { x: 11, y: 12, z: 3 })).toEqual({ dx: 10, dz: -10, delevation: 0 });
  });
});
