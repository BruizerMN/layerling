/**
 * A DECLARED LINKED CHANGE: an update or a relink, told to the command boundary as exactly what it is, so that the lock
 * rules can let a confirmed one reach a protected instance. It is not a way round them: the boundary works the change out
 * itself from the document, and only an object that comes out exactly so counts as unchanged. Locks, names, colours and
 * placement choices are never part of it. The confirmation is the command's (lso/commands.ts, lso/updates.ts).
 */
import { instanceWithVersion, reframed } from "@/lib/lso/replace";
import type { PublishedVersion } from "@/lib/lso/types";
import { changedFields } from "@/lib/document/asyncTicket";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

export type LinkedMove = { ids: readonly string[]; link: string; version: PublishedVersion };
export type LinkedChange = { moves: readonly LinkedMove[] };

/** Moves the named instances to a link and version; groups holding them are re-framed; everything else is untouched. */
export function movedInstances(shapes: readonly WorkplaneShape[], ids: ReadonlySet<string>, link: string, version: PublishedVersion): WorkplaneShape[] {
  let changed = false;
  const next = shapes.map((shape) => {
    if (shape.linked) {
      if (!ids.has(shape.id) || (shape.linked.link === link && shape.linked.version === version)) return shape;
      changed = true;
      return instanceWithVersion(shape, version, link);
    }
    if (!shape.groupedShapes?.length) return shape;
    const parts = movedInstances(shape.groupedShapes, ids, link, version);
    if (parts === shape.groupedShapes) return shape;
    changed = true;
    return reframed(shape, parts);
  });
  return changed ? next : (shapes as WorkplaneShape[]);
}

export function applyLinkedChange(shapes: readonly WorkplaneShape[], change: LinkedChange): WorkplaneShape[] {
  return change.moves.reduce((current, move) => movedInstances(current, new Set(move.ids), move.link, move.version), shapes as WorkplaneShape[]);
}

/** `next` as the lock rules should see it: an object that the declared change alone accounts for, as it was before. */
export function linkedChangeJudged(current: readonly WorkplaneShape[], next: readonly WorkplaneShape[], change: LinkedChange): WorkplaneShape[] {
  const was = new Map(current.map((shape) => [shape.id, shape]));
  const expected = new Map(applyLinkedChange(current, change).map((shape) => [shape.id, shape]));
  return next.map((shape) => {
    const old = was.get(shape.id);
    const want = expected.get(shape.id);
    if (!old || !want || want === old || shape === old) return shape;
    // Field by field, parts included: a re-framed group is a new object with new parts each time it is worked out.
    return changedFields(canonicalizeShape(want), shape).length === 0 ? old : shape;
  });
}
