/**
 * What may be done to a Linked Smart Object, in one place.
 *
 * Its surfaces belong to the linked document. Here it may be moved, turned, mirrored, scaled evenly, recoloured, hidden,
 * locked, copied, deleted and put into bundles. It may not be cut, hollowed, filleted, split, painted or otherwise made
 * into geometry of this document, because that copy would silently stop following its document. The check is on what an
 * edit leaves behind, not on which tool asked, so a tool added later is covered without knowing about links.
 */
import { clampLinkScale, linkedSize, versionBox } from "@/lib/lso/placement";
import { linkedInstances } from "@/lib/lso/protection";
import type { WorkplaneShape } from "@/types/layerling";

const TOLERANCE = 1e-6;
const close = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE * Math.max(1, Math.abs(b));

/**
 * A linked object's size is its version's size times one scale. Whatever set its box (a handle, a typed width, a
 * proportional resize) is read as a new scale: the dimension moved furthest from the old scale says which.
 * Returns the shape itself when there is nothing to put right.
 */
export function normalizeLinked(shape: WorkplaneShape): WorkplaneShape {
  const linked = shape.linked;
  if (!linked) return shape;
  const [w, h, d] = versionBox(linked.version).size;
  const asked = [shape.width / w, shape.height / h, shape.depth / d].filter((ratio) => Number.isFinite(ratio) && ratio > 0);
  const furthest = asked.reduce((best, ratio) => (Math.abs(ratio - linked.scale) > Math.abs(best - linked.scale) ? ratio : best), linked.scale);
  const scale = close(furthest, linked.scale) ? linked.scale : clampLinkScale(furthest);
  const next = scale === linked.scale ? linked : { link: linked.link, version: linked.version, scale };
  const size = linkedSize(next);
  if (next === linked && close(shape.width, size.width) && close(shape.height, size.height) && close(shape.depth, size.depth) && !shape.hole) return shape;
  return { ...shape, ...size, linked: next, hole: undefined };
}

/** Fields that would give a linked object geometry or a finish of its own. */
const OWN_GEOMETRY = [
  "importedMesh", "groupedShapes", "paint", "edgeTreatments", "surfaceTexture", "cylinderWrap", "vase", "cadBrep", "imagePlate", "sketchProfile",
  "taper", "taperWidth", "taperDepth", "extrudeTwist", "extrudeOffsetX", "extrudeOffsetZ", "slopeAlong",
] as const;

const holdsLink = (shape: WorkplaneShape): boolean => Boolean(shape.linked) || Boolean(shape.groupedShapes?.some(holdsLink));

function faulty(shape: WorkplaneShape): WorkplaneShape | null {
  if (shape.linked) {
    const fields = shape as unknown as Record<string, unknown>;
    if (shape.kind !== "linked" || shape.hole || OWN_GEOMETRY.some((key) => fields[key] !== undefined && fields[key] !== 0)) return shape;
    return null;
  }
  if (!shape.groupedShapes?.length || !holdsLink(shape)) return null;
  // Only a bundle holds its parts as they are. Every other group computes a body from them.
  const fields = shape as unknown as Record<string, unknown>;
  if (shape.groupOperation !== "bundle" || shape.hole || OWN_GEOMETRY.some((key) => key !== "groupedShapes" && fields[key] !== undefined && fields[key] !== 0)) return shape;
  // Stretched unevenly, a linked part inside could only follow by becoming another shape.
  const stretch = [shape.groupedBaseWidth && shape.width / shape.groupedBaseWidth, shape.groupedBaseHeight && shape.height / shape.groupedBaseHeight, shape.groupedBaseDepth && shape.depth / shape.groupedBaseDepth].filter((value): value is number => Boolean(value));
  if (stretch.some((value) => Math.abs(value - stretch[0]) > 1e-4 * stretch[0])) return shape;
  for (const part of shape.groupedShapes) {
    const found = faulty(part);
    if (found) return shape;
  }
  return null;
}

function ids(shapes: readonly WorkplaneShape[], into = new Set<string>()) {
  for (const shape of shapes) {
    into.add(shape.id);
    if (shape.groupedShapes) ids(shape.groupedShapes, into);
  }
  return into;
}

/**
 * The first object an edit from `before` to `after` may not leave that way, or null. Two rules:
 *  - a linked object, and every group around it, stays in a form that models nothing from it;
 *  - an edit that makes new objects does not also make linked objects disappear (that is a tool turning one into a copy).
 *    Deleting linked objects, which adds nothing, is an ordinary delete.
 */
export function linkedEditRefused(before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]): WorkplaneShape | null {
  if (before === after) return null;
  const unchanged = new Set<WorkplaneShape>(before);
  for (const shape of after) {
    if (unchanged.has(shape)) continue;
    const found = faulty(shape);
    if (found) return found;
  }
  const was = linkedInstances(before);
  if (!was.length) return null;
  const now = linkedInstances(after);
  if (now.length >= was.length) return null;
  const known = ids(before);
  const added = [...ids(after)].some((id) => !known.has(id));
  if (!added) return null;
  const kept = new Set(now.map(({ shape }) => shape.id));
  return was.find(({ shape }) => !kept.has(shape.id))?.shape ?? was[0].shape;
}
