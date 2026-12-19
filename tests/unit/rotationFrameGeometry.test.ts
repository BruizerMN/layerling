import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { selectionFrameForShapes } from "@/components/workplane/viewportShapeObjects";
import { quaternionForShape } from "@/lib/editorBooleans";
import { meshAabb, meshForShape } from "@/lib/editorMeshCore";
import { readableEulerDegrees, rotatedGeometryShapePatch, rotationPatchFromQuaternion, snappedToZeroAfterDrag, typedTurnAboutAxis } from "@/lib/geometryRotation";
import type { PlacementWorkplane } from "@/lib/placementWorkplane";
import type { WorkplaneShape } from "@/types/layerling";

const box = (o: Partial<WorkplaneShape> = {}) => ({ id: "s", name: "Box", kind: "box", color: "#cf101b", x: 30, z: -20, elevation: 0, rotation: 0, width: 10, depth: 10, size: 10, height: 60, locked: false, hidden: false, ...o } as WorkplaneShape);
const centre = (s: WorkplaneShape) => new THREE.Vector3(s.x, (s.elevation ?? 0) + s.height / 2, s.z);
const worldFrame = (s: WorkplaneShape, workplane?: PlacementWorkplane) => selectionFrameForShapes([s], [s.id], workplane, true)!;
const ownFrame = (s: WorkplaneShape, workplane?: PlacementWorkplane) => selectionFrameForShapes([s], [s.id], workplane)!;
const near = (a: THREE.Vector3, b: THREE.Vector3, eps = 1e-6) => a.distanceTo(b) <= eps;

/** What the rotate handle's drag does about a world axis through the shape's centre (or a pivot): the same maths as updateTransform's rotate branch. */
function turnAbout(shape: WorkplaneShape, axis: THREE.Vector3, degrees: number, pivot: THREE.Vector3 | null = null) {
  const delta = new THREE.Quaternion().setFromAxisAngle(axis.clone().normalize(), THREE.MathUtils.degToRad(degrees));
  return { ...shape, ...rotatedGeometryShapePatch(shape, delta, pivot) } as WorkplaneShape;
}
const verts = (s: WorkplaneShape) => meshForShape(s).vertices.map((v) => new THREE.Vector3(...v));
const WORLD_X = new THREE.Vector3(1, 0, 0), WORLD_Y = new THREE.Vector3(0, 1, 0), WORLD_Z = new THREE.Vector3(0, 0, 1);

describe("Global rotation frame: equivalent upright bodies get the same arrangement", () => {
  const upright = box();
  it("a body built upright and one rotated into upright (all quarter-turn compounds)", () => {
    const reference = worldFrame(upright);
    let matched = 0;
    const quarter = [0, 90, 180, 270];
    for (const [w, d, h] of [[60, 10, 10], [10, 60, 10], [10, 10, 60]]) {
      for (const rotationX of quarter) for (const rotation of quarter) for (const rotationZ of quarter) {
        const s = box({ width: w, depth: d, height: h, size: Math.max(w, d), elevation: 30 - h / 2, rotationX, rotation, rotationZ });
        const a = meshAabb(s);
        const size = [a.maxX - a.minX, a.maxY - a.minY, a.maxZ - a.minZ].map((n) => Math.round(n * 1e6) / 1e6);
        if (size[0] !== 10 || size[1] !== 60 || size[2] !== 10) continue;
        const f = worldFrame(s);
        expect(near(f.xAxis, WORLD_X) && near(f.yAxis, WORLD_Y) && near(f.zAxis, WORLD_Z)).toBe(true);
        expect([f.width, f.height, f.depth].map((n) => +n.toFixed(6))).toEqual([reference.width, reference.height, reference.depth].map((n) => +n.toFixed(6)));
        expect(near(f.center, reference.center, 1e-6)).toBe(true);
        matched += 1;
      }
    }
    expect(matched).toBeGreaterThan(8);
  });
  it("Local differs for the same bodies, which is why they looked different", () => {
    const b = box({ width: 60, depth: 10, height: 10, size: 60, rotationZ: 90 });
    const f = ownFrame(b);
    // 90 degrees about z turns the body's own y onto the world -x, and its own x onto +y: its axes are not the world's.
    expect(near(f.xAxis, WORLD_X)).toBe(false);
    expect(near(f.yAxis, WORLD_Y)).toBe(false);
    expect(near(worldFrame(b).xAxis, WORLD_X)).toBe(true);
  });
  it("Local is exactly what the editor drew before (no argument and false are the same frame)", () => {
    const s = box({ rotationX: 20, rotation: 30, rotationZ: 40 });
    const a = ownFrame(s), b = selectionFrameForShapes([s], [s.id], undefined, false)!;
    expect(near(a.xAxis, b.xAxis, 0) && near(a.yAxis, b.yAxis, 0) && near(a.zAxis, b.zAxis, 0) && near(a.center, b.center, 0)).toBe(true);
    expect(a.width).toBe(b.width);
  });
  it("a selection of several, and a picked workplane, are unchanged by the option", () => {
    const a = box({ id: "a" }), b = box({ id: "b", x: -40, rotation: 33 });
    const m1 = selectionFrameForShapes([a, b], ["a", "b"])!, m2 = selectionFrameForShapes([a, b], ["a", "b"], undefined, true)!;
    expect(near(m1.xAxis, m2.xAxis, 0) && near(m1.center, m2.center, 0) && m1.width === m2.width).toBe(true);
    const wp: PlacementWorkplane = { origin: { x: 0, y: 5, z: 0 }, normal: { x: 0, y: 1, z: 0 }, xAxis: { x: 0, y: 0, z: -1 }, zAxis: { x: 1, y: 0, z: 0 } };
    const s = box({ width: 10, depth: 10, height: 60 });
    expect(near(ownFrame(s, wp).xAxis, worldFrame(s, wp).xAxis, 0)).toBe(true);
  });
});

describe("a world-axis turn through the Global handles", () => {
  const cases: Array<[string, WorkplaneShape]> = [
    ["compound X 90 + vertical 30", box({ rotationX: 90, rotation: 30 })],
    ["all three tilted", box({ rotationX: 20, rotation: 30, rotationZ: 40 })],
    ["an asymmetric wedge", box({ kind: "wedge" as WorkplaneShape["kind"], width: 40, depth: 20, height: 30, size: 40, rotationX: 15, rotation: 50 })],
  ];
  for (const [name, start] of cases) {
    for (const [axisName, axis] of [["world X", WORLD_X], ["world vertical", WORLD_Y], ["world Y (depth)", WORLD_Z]] as const) {
      it(`${name}: about ${axisName} is rigid, about the centre, and exactly the turn asked for`, () => {
        const before = verts(start);
        const c = centre(start);
        const next = turnAbout(start, axis, 37);
        const after = verts(next);
        expect(after.length).toBe(before.length);
        // The body's own mesh centre is where it was: the centre point of the box is the pivot.
        expect(near(centre(next), c, 0.006)).toBe(true);
        // What a perfect turn of the old world mesh about the world axis through the centre gives (the Euler storage rounds to 0.01 degree).
        let worst = 0;
        before.forEach((p, i) => { worst = Math.max(worst, p.clone().sub(c).applyAxisAngle(axis.clone().normalize(), THREE.MathUtils.degToRad(37)).add(c).distanceTo(after[i])); });
        expect(worst).toBeLessThan(0.05);
        // Congruent: pairwise distances of a sample are unchanged.
        for (let i = 0; i < before.length; i += Math.max(1, Math.floor(before.length / 7))) for (let j = i + 1; j < before.length; j += Math.max(1, Math.floor(before.length / 5))) {
          expect(Math.abs(before[i].distanceTo(before[j]) - after[i].distanceTo(after[j]))).toBeLessThan(1e-6);
        }
      });
    }
  }
  it("a custom pivot: the body swings about it, the pivot point stays", () => {
    const start = box({ rotationX: 90, rotation: 30 });
    const pivot = new THREE.Vector3(60, 10, 5);
    const before = verts(start);
    const next = turnAbout(start, WORLD_Y, 45, pivot);
    const after = verts(next);
    let worst = 0;
    before.forEach((p, i) => { worst = Math.max(worst, p.clone().sub(pivot).applyAxisAngle(WORLD_Y, THREE.MathUtils.degToRad(45)).add(pivot).distanceTo(after[i])); });
    expect(worst).toBeLessThan(0.05);
  });
  it("the Global frame of an asymmetric turned body has a different centre from the body: the turn must not use it", () => {
    const wedge = box({ kind: "wedge" as WorkplaneShape["kind"], width: 40, depth: 20, height: 30, size: 40, rotationX: 15, rotation: 50, rotationZ: 25 });
    const f = worldFrame(wedge);
    // Documented, not asserted as a bug: the world-aligned box need not be centred on the body's own centre.
    console.log("CENTRE offset of world frame vs own centre (mm):", f.center.distanceTo(centre(wedge)).toFixed(4));
  });
});

describe("what is stored after a drag (documents today's behaviour for both frames)", () => {
  it("snap to zero: a body turned about one axis only snaps within half a degree, a tilted body does not", () => {
    expect(snappedToZeroAfterDrag({ rotation: 0.3, rotationX: 0, rotationZ: 0 }, { rotation: 20 }, "y").rotation).toBe(0);
    expect(snappedToZeroAfterDrag({ rotation: 0.3, rotationX: 40, rotationZ: 0 }, { rotation: 20 }, "y").rotation).toBe(0.3);
  });
  it("the twin case: (180, 45, 180) is the same turn as the readable triple", () => {
    const q = quaternionForShape({ rotationX: 180, rotation: 45, rotationZ: 180 });
    const e = readableEulerDegrees(q);
    const back = quaternionForShape({ rotationX: e.x, rotation: e.y, rotationZ: e.z });
    expect(Math.abs(q.dot(back))).toBeCloseTo(1, 9);
    console.log("TWIN readable triple:", JSON.stringify(e));
  });
  it("an untouched slot with a precise angle is rounded to 0.01 degree after any drag (current behaviour, Local too)", () => {
    const s = box({ rotationX: 33.1234 });
    const next = turnAbout(s, WORLD_Y, 10);
    console.log("PRECISE rotationX 33.1234 after a 10 degree vertical turn:", next.rotationX, next.rotation, next.rotationZ);
    const none = rotationPatchFromQuaternion(quaternionForShape(s));
    console.log("PRECISE rotationX 33.1234 re-extracted with no turn:", none.rotationX);
  });
  it("a turn does not touch anything but the three angles and the centre (no size, no kind)", () => {
    const s = box({ rotationX: 20, rotation: 30, rotationZ: 40 });
    const next = turnAbout(s, WORLD_X, 12);
    for (const key of ["width", "depth", "height", "size", "kind", "color", "mirrorX"] as const) expect(next[key]).toEqual(s[key]);
  });
});

describe("an angle typed for a rotate arrow turns about the arrow's axis, as a drag of it does (0.5.4)", () => {
  const typed = (shape: WorkplaneShape, axis: THREE.Vector3, degrees: number) => {
    const turn = typedTurnAboutAxis(quaternionForShape(shape), axis);
    return { opening: turn.opening, shape: { ...shape, ...rotatedGeometryShapePatch(shape, turn.delta(degrees), null) } as WorkplaneShape };
  };
  const sameBody = (a: WorkplaneShape, b: WorkplaneShape) => {
    const va = verts(a), vb = verts(b);
    return va.every((p, i) => p.distanceTo(vb[i]) < 0.02);
  };

  it("a body turned about one axis alone: the box opens at that angle and typing stands the body at the typed angle (as before)", () => {
    for (const [slot, axis] of [["rotationX", WORLD_X], ["rotation", WORLD_Y], ["rotationZ", WORLD_Z]] as const) {
      const s = box({ [slot]: 30 } as Partial<WorkplaneShape>);
      const { opening, shape } = typed(s, axis, 75);
      expect(opening).toBe(30);
      expect(sameBody(shape, box({ [slot]: 75 } as Partial<WorkplaneShape>))).toBe(true);
    }
  });

  it("an upright body: 0 and the typed angle, in both frames, is the stored angle of that letter", () => {
    const s = box();
    expect(typed(s, WORLD_Y, 45).opening).toBe(0);
    expect(sameBody(typed(s, WORLD_Y, 45).shape, box({ rotation: 45 }))).toBe(true);
  });

  it("a compound body: the box opens at 0 and the typed angle is a further turn about the arrow's axis, the same body a drag of that many degrees gives", () => {
    const s = box({ rotationX: 90, rotation: 30 });
    for (const axis of [WORLD_X, WORLD_Y, WORLD_Z]) {
      const { opening, shape } = typed(s, axis, 20);
      expect(opening).toBe(0);
      expect(sameBody(shape, turnAbout(s, axis, 20))).toBe(true);
    }
  });

  it("the Local arrows of a tilted body: the typed angle is about the body's own axis, not about the stored angle's world axis", () => {
    const s = box({ rotationX: 20, rotation: 30, rotationZ: 40 });
    const own = ownFrame(s);
    for (const axis of [own.xAxis, own.yAxis, own.zAxis]) {
      const { shape } = typed(s, axis, 25);
      expect(sameBody(shape, turnAbout(s, axis, 25))).toBe(true);
    }
    // and it is not what setting the stored X angle would do
    const slot = { ...s, rotationX: 25 } as WorkplaneShape;
    expect(sameBody(typed(s, own.xAxis, 25).shape, slot)).toBe(false);
  });

  it("a negative angle, and a body turned the other way about the axis alone", () => {
    const s = box({ rotation: 300 });
    const { opening, shape } = typed(s, WORLD_Y, -10);
    expect(opening).toBe(300);
    expect(sameBody(shape, box({ rotation: 350 }))).toBe(true);
  });
});
