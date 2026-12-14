/**
 * Putting a newer version of a linked document into every instance of it: one pure step from one list of objects to the
 * next. Objects that hold no such instance are the same objects afterwards. An instance keeps its scale, rotation,
 * mirroring, colour choice, name, visibility and locks, and the linked document's origin does not move. A bundle that
 * holds one is given its new box around its parts, with every other part where it was.
 */
import * as THREE from "three";
import { boundsForShapes } from "@/lib/editorMeshCore";
import { groupedContentScale } from "@/lib/groupScale";
import { placedAtOrigin, sourceOrigin } from "@/lib/lso/placement";
import type { PublishedVersion } from "@/lib/lso/types";
import { shapeDepth, shapeHasShapeDeform, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

export class LinkedUpdateRefused extends Error {
  constructor(
    readonly reason: "group-shape",
    readonly objectId: string,
  ) {
    super("A group holding a linked object cannot take the update as it is shaped");
  }
}

/** The instance showing `version`. */
export function instanceWithVersion(shape: WorkplaneShape, version: PublishedVersion, link = shape.linked!.link): WorkplaneShape {
  const before = shape.linked!;
  const linked = { link, version, scale: before.scale };
  return { ...shape, linked, ...placedAtOrigin(shape, linked, sourceOrigin(shape, before)) };
}

const settle = (value: number) => {
  const rounded = Math.round(value * 1e9) / 1e9;
  return rounded === 0 ? 0 : rounded;
};

/**
 * The bundle with these parts in place of its own. Its parts live in its own frame, centred and standing on y = 0, so a
 * part that grew moves that frame's middle: the parts are shifted back to it and the bundle is moved by the same amount
 * the other way, through its stretch, mirroring and rotation.
 */
export function reframed(group: WorkplaneShape, parts: WorkplaneShape[]): WorkplaneShape {
  // A cut body, a hull or a deformed group is computed from its parts; it cannot be re-framed here (lso/rules.ts keeps such groups from holding links).
  if (group.groupOperation !== "bundle" || group.importedMesh || shapeHasShapeDeform(group)) throw new LinkedUpdateRefused("group-shape", group.id);
  const [sx, sy, sz] = groupedContentScale(group, boundsForShapes(group.groupedShapes!));
  const box = boundsForShapes(parts);
  const centre = { x: (box.minX + box.maxX) / 2, y: box.minY, z: (box.minZ + box.maxZ) / 2 };
  const moved = parts.map((part) => ({ ...part, x: settle(part.x - centre.x), z: settle(part.z - centre.z), elevation: settle((part.elevation ?? 0) - centre.y) }));
  const baseWidth = box.maxX - box.minX;
  const baseHeight = box.maxY - box.minY;
  const baseDepth = box.maxZ - box.minZ;
  const width = settle(baseWidth * sx);
  const height = settle(baseHeight * sy);
  const depth = settle(baseDepth * sz);
  const mirrored = (flag: boolean | undefined) => (flag ? -1 : 1);
  // Where the new frame's origin stands now, seen from the group's centre, and then the new centre above it.
  const offset = new THREE.Vector3(centre.x * sx, centre.y * sy - group.height / 2, centre.z * sz).add(new THREE.Vector3(0, height / 2, 0));
  offset.multiply(new THREE.Vector3(mirrored(group.mirrorX), mirrored(group.mirrorY), mirrored(group.mirrorZ)));
  offset.applyEuler(new THREE.Euler(THREE.MathUtils.degToRad(group.rotationX ?? 0), THREE.MathUtils.degToRad(group.rotation), THREE.MathUtils.degToRad(group.rotationZ ?? 0)));
  const middle = new THREE.Vector3(group.x, (group.elevation ?? 0) + group.height / 2, group.z).add(offset);
  return {
    ...group,
    groupedShapes: moved,
    groupedBaseWidth: baseWidth,
    groupedBaseHeight: baseHeight,
    groupedBaseDepth: baseDepth,
    width,
    height,
    depth,
    size: Math.max(width || shapeWidth(group), depth || shapeDepth(group)),
    x: settle(middle.x),
    z: settle(middle.z),
    elevation: settle(middle.y - height / 2),
  };
}

/** Every instance of one link showing `version`. */
export function withLinkedVersion(shapes: readonly WorkplaneShape[], link: string, version: PublishedVersion): WorkplaneShape[] {
  let changed = false;
  const next = shapes.map((shape) => {
    if (shape.linked) {
      if (shape.linked.link !== link || shape.linked.version === version) return shape;
      changed = true;
      return instanceWithVersion(shape, version);
    }
    if (!shape.groupedShapes?.length) return shape;
    const parts = withLinkedVersion(shape.groupedShapes, link, version);
    if (parts === shape.groupedShapes) return shape;
    changed = true;
    return reframed(shape, parts);
  });
  return changed ? next : (shapes as WorkplaneShape[]);
}
