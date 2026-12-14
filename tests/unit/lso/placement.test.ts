/** The view, export and updates agree about where a linked object is, and an update leaves the linked document's origin where it was. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createShapeObject } from "@/components/workplane/viewportShapeObjects";
import { boundsForShapes, meshForShape } from "@/lib/editorMeshCore";
import { sourceOrigin } from "@/lib/lso/placement";
import { withLinkedVersion } from "@/lib/lso/replace";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { instance, linkOf, version } from "./fixtures";

const corner = new THREE.Vector3();
/** Every corner the view draws for these objects, in the document's frame. */
function drawn(shapes: WorkplaneShape[]): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  for (const shape of shapes) {
    const object = createShapeObject(shape, false, undefined, false);
    object.updateMatrixWorld(true);
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
      const position = node.geometry.getAttribute("position");
      for (let index = 0; index < position.count; index += 1) points.push(corner.fromBufferAttribute(position as THREE.BufferAttribute, index).applyMatrix4(node.matrixWorld).clone());
    });
  }
  return points;
}
const exported = (shapes: WorkplaneShape[]) => shapes.flatMap((shape) => meshForShape(shape).vertices.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
const cloud = (points: THREE.Vector3[]) => [...new Set(points.map((point) => point.toArray().map((value) => (Math.round(value * 1e4) / 1e4 || 0).toFixed(4)).join(",")))].sort();

// A body 10 x 20 x 4 standing at the document's origin, then the same with a part added off one side.
const before = () => version([{ at: [3, 0, -2], size: [10, 20, 4] }]);
const after = () => version([{ at: [3, 0, -2], size: [10, 20, 4] }, { at: [-30, 5, 6], size: [5, 5, 5], color: "#0098c7" }], { revision: 2 });

const poses: [string, Partial<WorkplaneShape> & { scale?: number; origin?: [number, number, number] }][] = [
  ["plain", { origin: [40, 0, 25] }],
  ["turned, scaled and raised", { origin: [-12, 7, 3], rotation: 37, scale: 2.5 }],
  ["tipped on all axes", { origin: [5, 11, -9], rotation: 30, rotationX: 45, rotationZ: -20, scale: 0.4 }],
  ["mirrored", { origin: [8, 2, 8], rotation: 90, mirrorX: true }],
  ["mirrored twice and tipped", { origin: [1, 1, 1], rotationX: 90, mirrorY: true, mirrorZ: true, scale: 1.5 }],
];

describe("where a linked object is", () => {
  it.each(poses)("is drawn where it is exported: %s", async (_name, pose) => {
    const shape = instance(await after(), pose);
    expect(cloud(drawn([shape]))).toEqual(cloud(exported([shape])));
  });

  it.each(poses)("keeps the linked document's origin, and everything that did not change, where it was: %s", async (_name, pose) => {
    const [old, next] = [await before(), await after()];
    const shape = instance(old, pose);
    const [updated] = withLinkedVersion([shape], linkOf(next), next);
    expect(updated.linked!.version).toBe(next);
    expect(sourceOrigin(updated, updated.linked!).distanceTo(sourceOrigin(shape, shape.linked!))).toBeLessThan(1e-6);
    const now = new Set(cloud(drawn([updated])));
    for (const point of cloud(drawn([shape]))) expect(now).toContain(point);
  });

  it("agrees with the engine's own tidying of a shape, which leaves it alone", async () => {
    const shape = instance(await after(), { rotation: 30, scale: 2 });
    const tidy = canonicalizeShape(shape);
    expect([tidy.width, tidy.height, tidy.depth, tidy.x, tidy.z, tidy.elevation]).toEqual([shape.width, shape.height, shape.depth, shape.x, shape.z, shape.elevation]);
    expect(tidy.linked).toBe(shape.linked);
  });

  it("shares one geometry between instances and between Multicolor on and off", async () => {
    const accepted = await after();
    const meshOf = (shape: WorkplaneShape) => createShapeObject(shape, false, undefined, false).children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && Boolean(child.userData.shapeSurface))!;
    const on = meshOf(instance(accepted));
    const off = meshOf(instance(accepted, { multicolor: false, color: "#123456", scale: 3 }));
    expect(off.geometry).toBe(on.geometry);
    expect((on.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
    expect((off.material as THREE.MeshStandardMaterial).vertexColors).toBe(false);
    expect((off.material as THREE.MeshStandardMaterial).color.getHexString()).toBe("123456");
  });
});

describe("a bundle holding a linked object", () => {
  async function bundled(pose: Partial<WorkplaneShape>) {
    const old = await before();
    const link = instance(old, { origin: [-15, 0, 0] });
    const box = { id: "box", name: "Box", kind: "box", color: "#d97813", x: 20, z: 5, elevation: 0, width: 6, depth: 6, height: 6, size: 6, rotation: 0 } as WorkplaneShape;
    const parts = [link, box];
    const bounds = boundsForShapes(parts);
    const centre = [(bounds.minX + bounds.maxX) / 2, bounds.minY, (bounds.minZ + bounds.maxZ) / 2];
    const local = parts.map((part) => ({ ...part, x: part.x - centre[0], z: part.z - centre[2], elevation: (part.elevation ?? 0) - centre[1] }));
    const [width, height, depth] = [bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ];
    return {
      id: "bundle", name: "Bundle", kind: "box", color: "#808080", groupOperation: "bundle", groupedShapes: local,
      groupedBaseWidth: width, groupedBaseHeight: height, groupedBaseDepth: depth, width, height, depth, size: Math.max(width, depth),
      x: 50, z: -20, elevation: 2, rotation: 0, ...pose,
    } as WorkplaneShape;
  }

  it.each([
    ["plain", {}],
    ["turned and tipped", { rotation: 25, rotationX: 15 }],
    ["mirrored", { mirrorX: true, mirrorY: true, rotation: 90 }],
  ] as [string, Partial<WorkplaneShape>][])("takes an update with every other part where it was: %s", async (_name, pose) => {
    const group = await bundled(pose);
    const [updated] = withLinkedVersion([group], linkOf(await after()), await after());
    expect(updated).not.toBe(group);
    const now = new Set(cloud(drawn([updated])));
    for (const point of cloud(drawn([group]))) expect(now).toContain(point);
    expect(cloud(drawn([updated]))).toEqual(cloud(exported([updated])));
  });

  it("leaves objects that hold no instance as the very same objects", async () => {
    const other = { id: "o", name: "Other", kind: "box", color: "#000000", x: 0, z: 0, width: 1, depth: 1, height: 1, size: 1, rotation: 0 } as WorkplaneShape;
    const shapes = [other];
    expect(withLinkedVersion(shapes, linkOf(await after()), await after())).toBe(shapes);
  });
});
