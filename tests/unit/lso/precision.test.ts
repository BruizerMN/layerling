/**
 * Single-precision positions (P48 B): how far a linked copy can stand from its source, on architectural sizes, small
 * details, content far from the document's origin, and transformed instances. The reference is double precision.
 */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createShapeObject, publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { meshForShape } from "@/lib/editorMeshCore";
import { compilePublication } from "@/lib/lso/compile";
import { decodeGeometry, encodeGeometry } from "@/lib/lso/publication";
import type { WorkplaneShape } from "@/types/layerling";
import { DOC_B, instance } from "./fixtures";

const part = (id: string, x: number, y: number, z: number, width: number, height: number, depth: number, patch: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  ({ id, name: id, kind: "box", color: "#d41721", x, z, elevation: y, width, depth, height, size: Math.max(width, depth), rotation: 0, ...patch }) as WorkplaneShape;

/** A wall 6 m long and 3 m high, with a 0.4 mm bead, a 0.05 mm shim and a turned post. */
const design = (offset: number) => [
  part("wall", offset, 0, offset, 6000, 3000, 140),
  part("bead", offset + 2900.3, 1200.7, offset + 70.2, 0.4, 0.4, 0.4),
  part("shim", offset - 1500.125, 3000, offset, 80, 0.05, 40),
  part("post", offset + 1000, 0, offset + 400, 89.9, 2440, 89.9, { rotation: 33.3, rotationX: 7 }),
];

/** Every corner as the engine computes it in double precision, from single-precision unit geometry as the view draws it. */
function reference(shapes: WorkplaneShape[]) {
  const points: THREE.Vector3[] = [];
  for (const shape of shapes) {
    const object = createShapeObject(shape, false, undefined, false);
    object.updateMatrixWorld(true);
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
      const position = node.geometry.getAttribute("position") as THREE.BufferAttribute;
      const index = node.geometry.index;
      for (let at = 0; at < (index ? index.count : position.count); at += 1) points.push(new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(at) : at).applyMatrix4(node.matrixWorld));
    });
  }
  return points;
}

async function worst(offset: number, pose: Parameters<typeof instance>[1]) {
  const shapes = design(offset);
  const published = await compilePublication({ shapes, documentId: DOC_B, revisionId: "00000000-0000-4000-8000-000000000001", designContentHash: "a".repeat(64), algorithm: "test" }, publicationBuilder);
  // Through the stored bytes, as a saved and reopened document would have it.
  const geometry = decodeGeometry(encodeGeometry(published.geometry));
  expect(geometry.positions).toEqual(published.geometry.positions);
  const copy = instance(published, pose);
  const truth = reference(shapes);
  // The instance applies the same move, turn, mirroring and scale to the true points.
  const transform = new THREE.Matrix4().compose(
    new THREE.Vector3(...(pose?.origin ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(pose?.rotationX ?? 0), THREE.MathUtils.degToRad(pose?.rotation ?? 0), THREE.MathUtils.degToRad(pose?.rotationZ ?? 0))),
    new THREE.Vector3(pose?.mirrorX ? -1 : 1, 1, 1).multiplyScalar(pose?.scale ?? 1),
  );
  const got = meshForShape(copy).vertices;
  expect(got).toHaveLength(truth.length);
  const mirrored = Boolean(pose?.mirrorX);
  let error = 0;
  got.forEach((vertex, index) => {
    // A mirrored object's triangles are wound back when baked and again when placed; compare within the triangle.
    const triangle = index - (index % 3);
    const distance = Math.min(...[0, 1, 2].map((corner) => new THREE.Vector3(...vertex).distanceTo(truth[triangle + corner].clone().applyMatrix4(transform))));
    error = Math.max(error, distance);
  });
  return { error, mirrored };
}

describe("single-precision fidelity", () => {
  it.each([
    ["at the document's origin", 0, {}, 0.001],
    ["10 m away", 10_000, {}, 0.001],
    ["1 km away", 1_000_000, {}, 0.001],
    ["turned, tipped, scaled up and mirrored", 0, { origin: [1234.5, 10, -987.6] as [number, number, number], rotation: 37, rotationX: 12, rotationZ: -5, scale: 4, mirrorX: true }, 0.004],
    ["10 m away and scaled down", 10_000, { scale: 0.01, rotation: 90 }, 0.0001],
  ])("holds %s", async (name, offset, pose, limit) => {
    const { error } = await worst(offset, pose);
    process.stdout.write(`PRECISION ${name}: ${error.toExponential(2)} mm\n`);
    expect(error).toBeLessThan(limit);
  });
});
