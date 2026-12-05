import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Canonical form without re-copying what is already canonical: an object this function has handed out comes back as
 * itself, so an edit to one object leaves every other object of the document the very same one. Safe because stored
 * objects are never changed in place (a change is a new object, which is not known here and is canonicalized).
 */
const canonical = new WeakSet<WorkplaneShape>();

export function canonicalizeChanged(shape: WorkplaneShape): WorkplaneShape {
  if (canonical.has(shape)) return shape;
  const next = canonicalizeShape(shape);
  canonical.add(next);
  return next;
}
