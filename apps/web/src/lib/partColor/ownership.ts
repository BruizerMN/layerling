/**
 * The ownership core of Multicolor: which source part each triangle of a group's merged body takes its colour from.
 * It reads only its arguments (the merged body, how far the sources stand above it, and one probe solid per source
 * surface), so it can later run away from the page's main thread. Display only: nothing here touches the document.
 */
import * as THREE from "three";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";

/** Raise whenever the same input could give different colours or triangles: this file, the choice of sources, or a library under them. */
export const PART_COLOUR_ALGORITHM = 3;

export const PART_COLOR_PROBE_DIRECTION = new THREE.Vector3(0.5774, 0.5773, 0.5775).normalize();

/** `order` is the source's place in the group's tree, parents before later siblings; surfaces of one part share it. */
export type PartColorSolid = { probe: THREE.Mesh; box: THREE.Box3; color: THREE.Color; order: number; mirrored: boolean };

/** A source surface already placed in the merged body's frame, as a solid the ownership probes can ask. Takes over the geometry. */
export function partColorProbe(geometry: THREE.BufferGeometry, color: THREE.Color, order: number, mirrored: boolean): PartColorSolid {
  geometry.computeBoundingBox();
  computeBoundsTree.call(geometry, { targetLeafSize: 12 });
  const probe = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  probe.raycast = acceleratedRaycast;
  return { probe, box: geometry.boundingBox ?? new THREE.Box3(), color, order, mirrored };
}

/** Triangles worked out between two pauses of `ownershipSteps`. */
const TRIANGLES_PER_STEP = 64;

/**
 * The merged body with a colour per corner. `solids` must not be empty; their probe geometries are released here.
 * Where no triangle had to be cut, the result shares `base`'s position and normal attributes and owns only its colours.
 */
export function colorByOwnership(base: THREE.BufferGeometry, offsetY: number, solids: PartColorSolid[]): THREE.BufferGeometry {
  const steps = ownershipSteps(base, offsetY, solids);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * The same computation with pauses, for a caller that has to stay responsive or may give up: it yields every few
 * triangles, and releases the probes also when it is abandoned (`return()`).
 */
export function* ownershipSteps(base: THREE.BufferGeometry, offsetY: number, solids: PartColorSolid[]): Generator<void, THREE.BufferGeometry> {
  const positions = base.getAttribute("position");
  const triangleCount = Math.floor(positions.count / 3);
  const colors = new Float32Array(positions.count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const edge = new THREE.Vector3();
  const probePoint = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const size = new THREE.Box3().setFromBufferAttribute(positions as THREE.BufferAttribute).getSize(new THREE.Vector3()).length();
  const inset = Math.min(0.05, Math.max(1e-4, size * 1e-4));
  // When the same point lies inside several parts, prefer the part whose actual surface
  // contributes the rendered boundary. Where parts have an equal claim, the first in the
  // group's tree (list) order takes it (see PartColorSolid.order). Ids play no part.
  const stablePartOrder = (left: (typeof solids)[number], right: (typeof solids)[number]) => left.order - right.order;
  const insideOf = (point: THREE.Vector3) => {
    const containing = solids.filter((solid) => {
      if (!solid.box.containsPoint(point)) return false;
      raycaster.set(point, PART_COLOR_PROBE_DIRECTION);
      return raycaster.intersectObject(solid.probe, false).length % 2 === 1;
    });
    return containing.sort(stablePartOrder)[0] ?? null;
  };
  const nearestTo = (point: THREE.Vector3) => solids.reduce((best, solid) => {
    const distance = solid.box.distanceToPoint(point);
    const bestDistance = best.box.distanceToPoint(point);
    return distance < bestDistance - 1e-8 || (Math.abs(distance - bestDistance) <= 1e-8 && stablePartOrder(solid, best) < 0) ? solid : best;
  }, solids[0]);
  const surfaceOwnerOf = (point: THREE.Vector3, faceNormal: THREE.Vector3) => {
    const probeOffset = Math.max(1e-3, inset * 2);
    const origin = point.clone().addScaledVector(faceNormal, probeOffset);
    raycaster.set(origin, faceNormal.clone().negate());
    let best: (typeof solids)[number] | null = null;
    let bestError = Number.POSITIVE_INFINITY;
    for (const solid of solids) {
      if (!solid.box.containsPoint(point) && solid.box.distanceToPoint(point) > probeOffset * 2) continue;
      const hit = raycaster.intersectObject(solid.probe, false)[0];
      if (!hit) continue;
      const error = Math.abs(hit.distance - probeOffset);
      if (error < bestError - 1e-7 || (Math.abs(error - bestError) <= 1e-7 && best && stablePartOrder(solid, best) < 0)) {
        best = solid;
        bestError = error;
      }
    }
    // A genuine contributor should have a source surface at the output triangle. If mesh tolerances
    // prevent that match, fall back to a stable geometric probe rather than source triangle IDs.
    return best && bestError <= Math.max(0.01, probeOffset * 1.5) ? best : insideOf(point.clone().addScaledVector(faceNormal, -inset)) ?? nearestTo(point);
  };
  const planeTolerance = Math.max(1e-3, size * 2e-5);
  const baseNormals = base.getAttribute("normal");
  const aP = new THREE.Vector3();
  const bP = new THREE.Vector3();
  const cP = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const rel = new THREE.Vector3();
  const triangleBox = new THREE.Box3();
  // Triangles whose face is shared by parts of different colours, cut along the edges of those parts' own faces.
  const splitPieces = new Map<number, Array<{ corners: number[]; normals: number[]; color: THREE.Color }>>();
  try {
    for (let triangle = 0; triangle < triangleCount; triangle += 1) {
      if (triangle % TRIANGLES_PER_STEP === TRIANGLES_PER_STEP - 1) yield;
      const offset = triangle * 3;
      a.fromBufferAttribute(positions, offset);
      b.fromBufferAttribute(positions, offset + 1);
      c.fromBufferAttribute(positions, offset + 2);
      // Outward normal, then a step back from the face into the material.
      normal.subVectors(b, a).cross(edge.subVectors(c, a)).normalize();
      probePoint.addVectors(a, b).add(c).multiplyScalar(1 / 3);
      probePoint.y += offsetY;
      // Where two parts have faces in the same plane, the kernel merges them and re-triangulates the joint face, so one
      // triangle can cover ground that belongs to one part and ground that belongs to another. A single colour per
      // triangle cannot be right there: cut it along the edges of those faces first.
      aP.copy(a); aP.y += offsetY;
      bP.copy(b); bP.y += offsetY;
      cP.copy(c); cP.y += offsetY;
      let solid: PartColorSolid | null = null;
      if (solids.length > 1) {
        const pieces = splitTriangleByPartFaces(solids, aP, bP, cP, normal, planeTolerance, triangleBox, e1, e2, rel, stablePartOrder, (point) => surfaceOwnerOf(point, normal));
        if (pieces?.uniform) solid = pieces.uniform;
        else if (pieces) {
          const pieceNormals = (point: THREE.Vector3) => {
            if (!baseNormals) return [normal.x, normal.y, normal.z];
            const [la, lb, lc] = barycentricWeights(point, aP, bP, cP);
            const x = baseNormals.getX(offset) * la + baseNormals.getX(offset + 1) * lb + baseNormals.getX(offset + 2) * lc;
            const y = baseNormals.getY(offset) * la + baseNormals.getY(offset + 1) * lb + baseNormals.getY(offset + 2) * lc;
            const z = baseNormals.getZ(offset) * la + baseNormals.getZ(offset + 1) * lb + baseNormals.getZ(offset + 2) * lc;
            const length = Math.hypot(x, y, z) || 1;
            return [x / length, y / length, z / length];
          };
          splitPieces.set(triangle, pieces.cells.map((cell) => ({
            corners: cell.corners.flatMap((corner) => [corner.x, corner.y - offsetY, corner.z]),
            normals: cell.corners.flatMap((corner) => pieceNormals(corner)),
            color: cell.solid.color,
          })));
          solid = pieces.cells[0].solid;
        }
      }
      solid ??= surfaceOwnerOf(probePoint, normal);
      for (let corner = 0; corner < 3; corner += 1) {
        colors[(offset + corner) * 3] = solid.color.r;
        colors[(offset + corner) * 3 + 1] = solid.color.g;
        colors[(offset + corner) * 3 + 2] = solid.color.b;
      }
    }
  } finally {
    solids.forEach(({ probe }) => {
      disposeBoundsTree.call(probe.geometry);
      probe.geometry.dispose();
      (probe.material as THREE.Material).dispose();
    });
  }

  const geometry = new THREE.BufferGeometry();
  const normals = base.getAttribute("normal");
  if (splitPieces.size === 0) {
    geometry.setAttribute("position", positions);
    if (normals) geometry.setAttribute("normal", normals);
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  } else {
    // Rebuilt triangle by triangle: the untouched ones are copied, the cut ones become their pieces.
    const outPositions: number[] = [];
    const outNormals: number[] = [];
    const outColors: number[] = [];
    for (let triangle = 0; triangle < triangleCount; triangle += 1) {
      const offset = triangle * 3;
      const pieces = splitPieces.get(triangle);
      if (!pieces) {
        for (let corner = 0; corner < 3; corner += 1) {
          outPositions.push(positions.getX(offset + corner), positions.getY(offset + corner), positions.getZ(offset + corner));
          if (normals) outNormals.push(normals.getX(offset + corner), normals.getY(offset + corner), normals.getZ(offset + corner));
          outColors.push(colors[(offset + corner) * 3], colors[(offset + corner) * 3 + 1], colors[(offset + corner) * 3 + 2]);
        }
        continue;
      }
      for (const piece of pieces) {
        const cornerCount = piece.corners.length / 3;
        for (let fan = 1; fan < cornerCount - 1; fan += 1) {
          for (const index of [0, fan, fan + 1]) {
            outPositions.push(piece.corners[index * 3], piece.corners[index * 3 + 1], piece.corners[index * 3 + 2]);
            outNormals.push(piece.normals[index * 3], piece.normals[index * 3 + 1], piece.normals[index * 3 + 2]);
            outColors.push(piece.color.r, piece.color.g, piece.color.b);
          }
        }
      }
    }
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(outPositions, 3));
    if (normals) geometry.setAttribute("normal", new THREE.Float32BufferAttribute(outNormals, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(outColors, 3));
    // The cuts only add corners along the edges of the joint face: the neighbouring triangles do not have them. The
    // edge lines keep reading the uncut mesh, or every such corner would show as a stray stroke.
    geometry.userData.edgesSource = base;
    geometry.userData.splitTriangleCount = splitPieces.size;
  }
  geometry.boundingBox = base.boundingBox?.clone() ?? null;
  geometry.boundingSphere = base.boundingSphere?.clone() ?? null;
  geometry.userData.cached = true;
  return geometry;
}

type Point2 = [number, number];

/** Weights of a point in the plane of a triangle, for the corners a, b and c. */
function barycentricWeights(point: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): [number, number, number] {
  const triangle = new THREE.Triangle(a, b, c);
  const target = new THREE.Vector3();
  triangle.getBarycoord(point, target);
  return [target.x, target.y, target.z];
}

function polygonArea(polygon: Point2[]) {
  let area = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const [x1, y1] = polygon[index];
    const [x2, y2] = polygon[(index + 1) % polygon.length];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/** A convex polygon cut by the line through (px, py) and (qx, qy). Corners on the line belong to both halves. */
function splitConvexPolygon(polygon: Point2[], px: number, py: number, qx: number, qy: number, tolerance: number): [Point2[], Point2[]] {
  const length = Math.hypot(qx - px, qy - py);
  const side = (point: Point2) => ((qx - px) * (point[1] - py) - (qy - py) * (point[0] - px)) / length;
  const left: Point2[] = [];
  const right: Point2[] = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const from = polygon[index];
    const to = polygon[(index + 1) % polygon.length];
    const fromSide = side(from);
    const toSide = side(to);
    if (fromSide >= -tolerance) left.push(from);
    if (fromSide <= tolerance) right.push(from);
    if ((fromSide > tolerance && toSide < -tolerance) || (fromSide < -tolerance && toSide > tolerance)) {
      const t = fromSide / (fromSide - toSide);
      const crossing: Point2 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      left.push(crossing);
      right.push(crossing);
    }
  }
  return [left, right];
}

const PART_COLOR_CELL_LIMIT = 96;
const PART_COLOR_LINE_LIMIT = 72;

/**
 * Cuts one triangle of the merged mesh along the edges of every part face lying in the same plane, facing the same
 * way. Each piece then sits wholly inside or outside each of those faces, so one colour is true for all of it.
 * Returns null when no part other than the triangle's own colour shares its plane (nothing to cut), a `uniform`
 * part when every piece comes out as the same part, and otherwise the pieces with their colours.
 */
function splitTriangleByPartFaces(
  solids: PartColorSolid[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  normal: THREE.Vector3,
  planeTolerance: number,
  triangleBox: THREE.Box3,
  e1: THREE.Vector3,
  e2: THREE.Vector3,
  rel: THREE.Vector3,
  stableOrder: (left: PartColorSolid, right: PartColorSolid) => number,
  fallbackOwner: (point: THREE.Vector3) => PartColorSolid,
): { uniform?: PartColorSolid; cells: Array<{ corners: THREE.Vector3[]; solid: PartColorSolid }> } | null {
  triangleBox.setFromPoints([a, b, c]).expandByScalar(planeTolerance);
  // Cheap exit: a triangle only one part reaches has nothing to share.
  const reaching = solids.filter((solid) => solid.box.intersectsBox(triangleBox));
  if (reaching.length < 2) return null;

  e1.subVectors(b, a).normalize();
  e2.crossVectors(normal, e1);
  const project = (point: THREE.Vector3): Point2 => {
    rel.subVectors(point, a);
    return [rel.dot(e1), rel.dot(e2)];
  };
  const lift = (point: Point2) => a.clone().addScaledVector(e1, point[0]).addScaledVector(e2, point[1]);

  const faces: Array<{ solid: PartColorSolid; corners: [Point2, Point2, Point2] }> = [];
  const corner = new THREE.Vector3();
  const faceNormal = new THREE.Vector3();
  for (const solid of reaching) {
    const tree = solid.probe.geometry.boundsTree;
    if (!tree) continue;
    tree.shapecast({
      intersectsBounds: (box) => box.intersectsBox(triangleBox),
      intersectsTriangle: (triangle) => {
        triangle.getNormal(faceNormal);
        if (solid.mirrored) faceNormal.negate();
        if (faceNormal.dot(normal) < 0.999) return false;
        for (const vertex of [triangle.a, triangle.b, triangle.c]) {
          corner.copy(vertex).sub(a);
          if (Math.abs(corner.dot(normal)) > planeTolerance) return false;
        }
        faces.push({ solid, corners: [project(triangle.a), project(triangle.b), project(triangle.c)] });
        return false;
      },
    });
  }
  if (new Set(faces.map((face) => face.solid)).size < 2) return null;

  const cornerA = project(a);
  const cornerB = project(b);
  const cornerC = project(c);
  let cells: Point2[][] = [[cornerA, cornerB, cornerC]];
  const cuts = new Set<string>();
  const lineTolerance = planeTolerance * 0.01;
  for (const face of faces) {
    for (let index = 0; index < 3; index += 1) {
      const [px, py] = face.corners[index];
      const [qx, qy] = face.corners[(index + 1) % 3];
      const length = Math.hypot(qx - px, qy - py);
      if (length < 1e-9) continue;
      // The same line comes from every face that shares the edge: cut once.
      let nx = -(qy - py) / length;
      let ny = (qx - px) / length;
      if (nx < -1e-9 || (Math.abs(nx) <= 1e-9 && ny < 0)) { nx = -nx; ny = -ny; }
      const key = `${Math.round(nx * 1e4)}:${Math.round(ny * 1e4)}:${Math.round((nx * px + ny * py) * 1e3)}`;
      if (cuts.has(key)) continue;
      cuts.add(key);
      if (cuts.size > PART_COLOR_LINE_LIMIT) return null;
      const next: Point2[][] = [];
      for (const cell of cells) {
        const [left, right] = splitConvexPolygon(cell, px, py, qx, qy, lineTolerance);
        const halves = [left, right].filter((half) => half.length >= 3 && polygonArea(half) > 1e-10);
        // A cell the line only touches stays as it was.
        if (halves.length === 2) next.push(...halves);
        else next.push(cell);
      }
      cells = next;
      if (cells.length > PART_COLOR_CELL_LIMIT) return null;
    }
  }

  const inside = (point: Point2, face: [Point2, Point2, Point2]) => {
    let sign = 0;
    for (let index = 0; index < 3; index += 1) {
      const [px, py] = face[index];
      const [qx, qy] = face[(index + 1) % 3];
      const cross = (qx - px) * (point[1] - py) - (qy - py) * (point[0] - px);
      if (Math.abs(cross) < 1e-12) continue;
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) return false;
    }
    return true;
  };
  const owned = cells.map((cell) => {
    const centre: Point2 = [0, 0];
    for (const point of cell) { centre[0] += point[0] / cell.length; centre[1] += point[1] / cell.length; }
    const owners = faces.filter((face) => inside(centre, face.corners)).map((face) => face.solid);
    const solid = owners.length > 0 ? owners.reduce((best, candidate) => (stableOrder(candidate, best) < 0 ? candidate : best)) : fallbackOwner(lift(centre));
    return { corners: cell.map(lift), solid };
  });
  const first = owned[0].solid;
  if (owned.every((cell) => cell.solid === first || cell.solid.color.equals(first.color))) return { uniform: first, cells: owned };
  return { cells: owned };
}
