import { describe, expect, it } from "vitest";
import { needsExactAngles } from "@/lib/exactAngles";
import { grabbedAngleLabel, snappedToZeroAfterDrag } from "@/lib/geometryRotation";
import { canSketchLoft } from "@/lib/sketchLoft";
import { canonicalizeShape, cleanRotationDegrees } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const box = (patch: Partial<WorkplaneShape> = {}) => ({ id: "b", name: "b", kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, width: 20, depth: 20, height: 20, size: 20, rotation: 0, ...patch }) as WorkplaneShape;

describe("a stored angle", () => {
  it.each([[0.01, 0.01], [0.4, 0.4], [0.49, 0.49], [-0.4, 359.6], [-0.01, 359.99], [359.51, 359.51], [0.004, 0], [-0.004, 0], [359.999, 0], [720, 0], [-0, 0]])("%s is kept as %s", (value, stored) => {
    expect(Object.is(cleanRotationDegrees(value), stored)).toBe(true);
  });
  it("is kept on every axis by canonicalizeShape, which runs on create, edit and load", () => {
    expect(canonicalizeShape(box({ rotation: 0.3, rotationX: -0.2, rotationZ: 0.07 }))).toMatchObject({ rotation: 0.3, rotationX: 359.8, rotationZ: 0.07 });
  });
});

describe("the rotate handle", () => {
  const still = { rotation: 0, rotationX: 0, rotationZ: 0 };
  it("lets a body go straight when a drag ends within half a degree of straight", () => {
    expect(snappedToZeroAfterDrag({ ...still, rotation: 0.4 }, { rotation: 10.4 }, "y")).toEqual(still);
    expect(snappedToZeroAfterDrag({ ...still, rotationX: 359.7 }, { rotationX: 19.7 }, "x")).toEqual(still);
  });
  it("leaves an angle the drag did not change", () => {
    expect(snappedToZeroAfterDrag({ ...still, rotation: 0.4 }, { rotation: 0.4 }, "y").rotation).toBe(0.4);
  });
  it("leaves every other axis alone, and a body that is turned about another axis too", () => {
    expect(snappedToZeroAfterDrag({ ...still, rotation: 0.4 }, { rotation: 10.4 }, "x").rotation).toBe(0.4);
    expect(snappedToZeroAfterDrag({ ...still, rotation: 0.4, rotationX: 30 }, { rotation: 10.4, rotationX: 30 }, "y").rotation).toBe(0.4);
  });
  it("does nothing from half a degree up", () => {
    expect(snappedToZeroAfterDrag({ ...still, rotation: 0.5 }, { rotation: 10.5 }, "y").rotation).toBe(0.5);
  });
  it.each([[0, "0°"], [0.4, "0.4°"], [359.6, "-0.4°"], [0.07, "0.07°"], [12.3, "12°"], [45, "45°"]])("names %s as %s when it is grabbed", (value, label) => {
    expect(grabbedAngleLabel(value)).toBe(label);
  });
});

describe("a loft", () => {
  const sketch = (patch: Partial<WorkplaneShape>) => box({ kind: "mesh", sketchProfile: { paths: [] }, ...patch } as never);
  it.each([{ rotationX: 0.4 }, { rotationZ: 0.4 }, { rotationX: 359.6 }])("does not take a section tipped by %o: the tilt would be lost in it", (tilt) => {
    expect(canSketchLoft([sketch({}), sketch({ elevation: 40, ...tilt })])).toBe(false);
  });
});

describe("needsExactAngles", () => {
  it("looks into what a fillet or chamfer keeps of the body before it", () => {
    const entry = { id: "e", createdAt: 1, feature: {}, before: box({ rotationZ: 0.3 }) };
    expect(needsExactAngles([box({ edgeTreatmentHistory: [entry] as never })])).toBe(true);
    expect(needsExactAngles([box({ edgeTreatmentHistory: [{ ...entry, before: box() }] as never })])).toBe(false);
  });
  it("looks at the frame a fillet or chamfer was applied in", () => {
    const entry = { id: "e", createdAt: 1, feature: {}, before: box(), appliedFrame: { rotation: 0.2, rotationX: 0, rotationZ: 0 } };
    expect(needsExactAngles([box({ edgeTreatmentHistory: [entry] as never })])).toBe(true);
  });
});
