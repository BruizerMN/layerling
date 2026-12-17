import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { quaternionForShape, rotationFromQuaternion } from "@/lib/editorBooleans";
import { needsExactAngles, needsPreciseAngles, PRECISE_ANGLES_FEATURE } from "@/lib/exactAngles";
import { canonicalizeShape, cleanRotationDegrees } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const box = (extra: Partial<WorkplaneShape> = {}) => ({ id: "b", name: "b", kind: "box", color: "#888888", x: 0, z: 0, elevation: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0, ...extra }) as WorkplaneShape;

describe("0.5.2 precise angles", () => {
  it("canonicalizing never takes precision from a stored angle, however often it runs", () => {
    let shape = box({ rotation: 12.3456, rotationX: 0.0004, rotationZ: 359.9876 });
    for (let i = 0; i < 5; i += 1) shape = canonicalizeShape({ ...shape, name: `renamed ${i}` });
    expect([shape.rotation, shape.rotationX, shape.rotationZ]).toEqual([12.3456, 0.0004, 359.9876]);
  });
  it("a person's own angle is still set to a hundredth", () => {
    expect(cleanRotationDegrees(33.123456)).toBe(33.12);
  });
  it("the flag is for angles with more than two decimals only", () => {
    expect(needsPreciseAngles([box({ rotation: 33.12, rotationX: 0.4 })])).toBe(false);
    expect(needsPreciseAngles([box({ rotation: 33.1234 })])).toBe(true);
    expect(needsPreciseAngles([box({ groupedShapes: [box({ rotationZ: 1.0001 })] })])).toBe(true);
    expect(needsPreciseAngles([])).toBe(false);
    expect(PRECISE_ANGLES_FEATURE).toBe("preciseAngles");
    // a design with only an angle under half a degree needs the other flag, not this one
    expect(needsExactAngles([box({ rotation: 0.4 })])).toBe(true);
    expect(needsPreciseAngles([box({ rotation: 0.4 })])).toBe(false);
  });
  it("composed rotations: 20,000 random compound turns of a 1 m part stay within 0.01 mm at four decimals, and the old two decimals did not", () => {
    let seed = 20261217;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    let worst4 = 0, over2 = 0;
    const corners = [-500, 500].flatMap((x) => [-500, 500].flatMap((y) => [-500, 500].map((z) => new THREE.Vector3(x, y, z))));
    const dev = (exact: THREE.Quaternion, stored: THREE.Quaternion) => Math.max(...corners.map((c) => c.clone().applyQuaternion(exact).distanceTo(c.clone().applyQuaternion(stored))));
    for (let i = 0; i < 20_000; i += 1) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28, "XYZ"));
      const four = quaternionForShape(box(rotationFromQuaternion(q)));
      worst4 = Math.max(worst4, dev(q, four));
      const e = new THREE.Euler().setFromQuaternion(q, "XYZ");
      const two = quaternionForShape(box({ rotationX: cleanRotationDegrees(THREE.MathUtils.radToDeg(e.x)), rotation: cleanRotationDegrees(THREE.MathUtils.radToDeg(e.y)), rotationZ: cleanRotationDegrees(THREE.MathUtils.radToDeg(e.z)) }));
      if (dev(q, two) > 0.01) over2 += 1;
    }
    expect(worst4).toBeLessThan(0.01);
    expect(over2 / 20_000).toBeGreaterThan(0.9);
  });
});
