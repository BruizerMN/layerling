/**
 * An independent judge of Multicolor ownership. It uses neither the viewport's object builder nor the ownership core:
 * every source is the solid the modelling path makes of it (a plain group: the kernel's union of its parts), and a
 * point of the merged body belongs to the first source, in tree order, whose outward surface passes through it, or,
 * on a face that no source has (one a hole cut), to the first source whose solid holds the material behind it.
 */
import * as THREE from "three";
import { buildPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import { restoreGroupedChildren } from "@/lib/editorBooleans";
import { meshForShape } from "@/lib/editorMeshCore";
import { groupShowsPartColors } from "@/lib/groupColors";
import { loadedManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

type Solid = { color: THREE.Color; triangles: THREE.Triangle[]; normals: THREE.Vector3[] };

const trianglesOf = (shape: WorkplaneShape) => {
  const mesh = meshForShape(shape);
  return mesh.faces.map(([a, b, c]) => new THREE.Triangle(new THREE.Vector3(...mesh.vertices[a]), new THREE.Vector3(...mesh.vertices[b]), new THREE.Vector3(...mesh.vertices[c])));
};

/** The union of several bodies, as triangles, by the geometry kernel alone. */
function union(bodies: THREE.Triangle[][]): THREE.Triangle[] {
  const runtime = loadedManifoldRuntime()!;
  const solids = bodies.map((body) => {
    const corners: number[] = [];
    const keys = new Map<string, number>();
    const faces: number[] = [];
    for (const triangle of body) {
      for (const point of [triangle.a, triangle.b, triangle.c]) {
        const key = `${Math.round(point.x * 1000)},${Math.round(point.y * 1000)},${Math.round(point.z * 1000)}`; // welds -0.000 with 0.000
        let index = keys.get(key);
        if (index === undefined) {
          index = keys.size;
          keys.set(key, index);
          corners.push(point.x, point.y, point.z);
        }
        faces.push(index);
      }
    }
    return new runtime.Manifold(new runtime.Mesh({ numProp: 3, vertProperties: new Float32Array(corners), triVerts: new Uint32Array(faces) }));
  });
  const mesh = runtime.Manifold.union(solids).getMesh();
  const point = (index: number) => new THREE.Vector3(mesh.vertProperties[index * mesh.numProp], mesh.vertProperties[index * mesh.numProp + 1], mesh.vertProperties[index * mesh.numProp + 2]);
  return Array.from({ length: mesh.triVerts.length / 3 }, (_, face) => new THREE.Triangle(point(mesh.triVerts[face * 3]), point(mesh.triVerts[face * 3 + 1]), point(mesh.triVerts[face * 3 + 2])));
}

/** The sources in tree order: nested Multicolor groups are opened, any other group is the one solid it makes. */
function sources(parts: WorkplaneShape[]): Solid[] {
  return parts.flatMap((part): Solid[] => {
    if (part.hole || part.hidden) return [];
    if (part.groupedShapes?.length && part.groupOperation !== "bundle" && groupShowsPartColors(part)) return sources(restoreGroupedChildren(part));
    const triangles = part.groupedShapes?.length && !part.importedMesh ? union(restoreGroupedChildren(part).map(trianglesOf)) : trianglesOf(part);
    return [{ color: new THREE.Color(part.color), triangles, normals: triangles.map((triangle) => triangle.getNormal(new THREE.Vector3())) }];
  });
}

const closest = new THREE.Vector3();
const hasSurface = (solid: Solid, point: THREE.Vector3, normal: THREE.Vector3) =>
  solid.triangles.some((triangle, index) => solid.normals[index].dot(normal) > 0.99 && triangle.closestPointToPoint(point, closest).distanceToSquared(point) < 0.02 ** 2);

const direction = new THREE.Vector3(0.43, 0.77, 0.47).normalize();
const hit = new THREE.Vector3();
function holds(solid: Solid, point: THREE.Vector3) {
  const ray = new THREE.Ray(point, direction);
  return solid.triangles.filter((triangle) => ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)).length % 2 === 1;
}

/** The share of the coloured body's area whose colour is not the one the rules give. */
export function wrongShare(group: WorkplaneShape, geometry = buildPartColoredMeshGeometry(group.importedMesh!, group.groupedShapes!)!): number {
  const solids = sources(group.groupedShapes!);
  const position = geometry.getAttribute("position");
  const color = geometry.getAttribute("color");
  let lowest = Number.POSITIVE_INFINITY;
  for (let index = 1; index < group.importedMesh!.positions.length; index += 3) lowest = Math.min(lowest, group.importedMesh!.positions[index]);
  const triangle = new THREE.Triangle();
  const normal = new THREE.Vector3();
  const point = new THREE.Vector3();
  let total = 0;
  let wrong = 0;
  const samples = [[1 / 3, 1 / 3], [0.15, 0.15], [0.7, 0.15], [0.15, 0.7], [0.45, 0.45], [0.1, 0.45], [0.45, 0.1]];
  for (let offset = 0; offset < position.count; offset += 3) {
    triangle.a.fromBufferAttribute(position, offset);
    triangle.b.fromBufferAttribute(position, offset + 1);
    triangle.c.fromBufferAttribute(position, offset + 2);
    for (const corner of [triangle.a, triangle.b, triangle.c]) corner.y += lowest;
    const area = triangle.getArea();
    if (area < 1e-6) continue;
    triangle.getNormal(normal);
    const drawn = new THREE.Color(color.getX(offset), color.getY(offset), color.getZ(offset));
    for (const [u, v] of samples) {
      point.copy(triangle.a).multiplyScalar(1 - u - v).addScaledVector(triangle.b, u).addScaledVector(triangle.c, v);
      const owner = solids.find((solid) => hasSurface(solid, point, normal)) ?? solids.find((solid) => holds(solid, point.clone().addScaledVector(normal, -0.02)));
      if (!owner) continue;
      total += area / samples.length;
      // The drawn colour is kept in 32 bits.
      if (Math.abs(owner.color.r - drawn.r) + Math.abs(owner.color.g - drawn.g) + Math.abs(owner.color.b - drawn.b) > 1e-4) wrong += area / samples.length;
    }
  }
  return total ? wrong / total : 0;
}
