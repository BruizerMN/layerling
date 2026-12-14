/**
 * Which linked instances an update would touch that a lock protects (brief §11, Bill's approved Option A).
 *
 * The ordinary lock checks compare an object's fields before and after; accepting a newer version of a linked document
 * changes what is inside the version, so they cannot judge it. This is the judgement that does: an instance is protected
 * if it, or any group or bundle above it, has Lock Object or Lock Properties, at any depth, hidden ones included. Nothing
 * here is cached: it is worked out from the objects as they are at the moment of asking.
 */
import type { WorkplaneShape } from "@/types/layerling";

export type ProtectedInstance = { id: string; name: string; holders: { id: string; name: string }[] };

/** Every linked instance at any depth, with the objects above it, outermost first. */
export function linkedInstances(shapes: readonly WorkplaneShape[], above: readonly WorkplaneShape[] = []): { shape: WorkplaneShape; above: readonly WorkplaneShape[] }[] {
  return shapes.flatMap((shape) => [
    ...(shape.linked ? [{ shape, above }] : []),
    ...(shape.groupedShapes?.length ? linkedInstances(shape.groupedShapes, [...above, shape]) : []),
  ]);
}

export function protectedInstances(shapes: readonly WorkplaneShape[], documentId: string): ProtectedInstance[] {
  return linkedInstances(shapes)
    .filter(({ shape }) => shape.linked!.version.documentId === documentId)
    .flatMap(({ shape, above }) => {
      const holders = [...above, shape].filter((object) => object.locked || object.shapeLocked).map((object) => ({ id: object.id, name: object.name }));
      return holders.length ? [{ id: shape.id, name: shape.name, holders }] : [];
    });
}

/** The same protected set: a confirmation given for one set does not cover another. */
export function sameProtection(a: readonly ProtectedInstance[], b: readonly ProtectedInstance[]): boolean {
  const key = (set: readonly ProtectedInstance[]) => set.map((entry) => `${entry.id}:${entry.holders.map((holder) => holder.id).sort().join(",")}`).sort().join("|");
  return key(a) === key(b);
}

/** Whether every instance and holder in `now` was already named in `confirmed`: unlocking afterwards needs no new question. */
export function coveredByConfirmation(confirmed: readonly ProtectedInstance[], now: readonly ProtectedInstance[]): boolean {
  const named = new Map(confirmed.map((entry) => [entry.id, new Set(entry.holders.map((holder) => holder.id))]));
  return now.every((entry) => {
    const holders = named.get(entry.id);
    return Boolean(holders) && entry.holders.every((holder) => holders!.has(holder.id));
  });
}
