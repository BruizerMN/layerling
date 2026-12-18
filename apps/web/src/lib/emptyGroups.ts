import type { WorkplaneShape } from "@/types/layerling";

/**
 * 052 (Bill, D1): there is no empty group at rest. A group is what it holds; one that holds nothing is nothing, and written down as it is it would come back as a solid 20 mm cube (a childless group has no
 * geometry of its own, and a reader that does not know the object falls back to a cube). The editor never makes one: Done and moves remove the group that lost its last part in the same step. This is the
 * protection against the ones that are not made by the editor (a file, an import, a tool, a defect): they are taken out wherever they stand, a group that only held such groups with them.
 */
export const isEmptyGroup = (shape: Pick<WorkplaneShape, "groupedShapes">): boolean => Array.isArray(shape.groupedShapes) && shape.groupedShapes.length === 0;

/** The shapes without any empty group, at any depth; the same array (and the same objects) when there is none. */
export function withoutEmptyGroups<T extends WorkplaneShape>(shapes: readonly T[]): T[] {
  let changed = false;
  const kept: T[] = [];
  for (const shape of shapes) {
    if (isEmptyGroup(shape)) { changed = true; continue; }
    if (shape.groupedShapes?.length) {
      const inner = withoutEmptyGroups(shape.groupedShapes);
      if (inner.length !== shape.groupedShapes.length) {
        changed = true;
        if (inner.length === 0) continue;
        kept.push({ ...shape, groupedShapes: inner });
        continue;
      }
    }
    kept.push(shape);
  }
  return changed ? kept : (shapes as T[]);
}
