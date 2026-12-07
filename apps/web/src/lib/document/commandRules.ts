/**
 * What a command may do to the document, decided from the DIFFERENCE between the current scene and the one it asks for
 * (L1-4). The command boundary (`editShapes` in the editor) applies these before anything is written or any editing
 * session is touched, so that no command has to remember them.
 *
 * Plain TypeScript. These are the rules the editor already has, gathered where every converted command passes; none of
 * them is wider than before.
 */
import { prepareContextCommit } from "@/lib/editingContext";
import { groupHeld, holdsShapeLock, patchFitsShapeLock, shapeLockBroken } from "@/lib/shapeLock";
import { workplaneShapesEqual } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/** What an object with Lock Object still takes: the locks themselves, its visibility and its name (and the display fields below). */
export const OBJECT_LOCK_KEYS: ReadonlySet<string> = new Set(["locked", "shapeLocked", "hidden", "name"]);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Display properties INSIDE a key that Lock Object otherwise holds (P17 decision 2): they change how the object is drawn, not what it is. A reference image's
 * see-through (`imagePlate.opacity`) is display; its picture and its size (calibration) are not. Nothing else is listed: a new entry is a product decision.
 */
export const OBJECT_LOCK_DISPLAY_FIELDS: Readonly<Record<string, readonly string[]>> = { imagePlate: ["opacity"] };

/** Whether `before` and `after` of key `key` differ only in display fields. */
function onlyDisplayChanged(key: string, before: unknown, after: unknown): boolean {
  const fields = OBJECT_LOCK_DISPLAY_FIELDS[key];
  if (!fields || !before || !after || typeof before !== "object" || typeof after !== "object") return false;
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((field) => fields.includes(field) || same(a[field], b[field]));
}

/**
 * The first object with Lock Object that `after` changes beyond what a lock allows, or null. An object whose lock goes
 * off in the same change is let through (that is how it is unlocked). An object that is GONE is judged by `removalRefused`.
 */
export function objectLockBroken(before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]): WorkplaneShape | null {
  if (!before.some((shape) => shape.locked)) return null;
  const next = new Map(after.map((shape) => [shape.id, shape]));
  for (const shape of before) {
    if (!shape.locked) continue;
    const now = next.get(shape.id);
    if (!now || now === shape || !now.locked) continue;
    const keys = new Set([...Object.keys(shape), ...Object.keys(now)]) as Set<keyof WorkplaneShape & string>;
    for (const key of keys) {
      if (!OBJECT_LOCK_KEYS.has(key) && !same(shape[key], now[key]) && !onlyDisplayChanged(key, shape[key], now[key])) return shape;
    }
  }
  return null;
}

/**
 * May this update of ONE object (an Inspector edit, a drag preview, a typed value) reach it, judged from the patch it asks for? Lock Object takes only the
 * locks, visibility and the name, or a change that unlocks it too; Lock Properties takes only what `patchFitsShapeLock` lists. The same rule
 * everywhere an object is updated by a patch (`applyShapeUpdate` and its previews); a command that builds a scene is judged by `reviewEdit` instead.
 */
export function patchRefusal(base: Pick<WorkplaneShape, "locked" | "shapeLocked"> | null | undefined, patch: Record<string, unknown>): "objectLocked" | "shapeLockRefused" | null {
  if (base?.locked && patch.locked !== false && Object.keys(patch).some((key) => !OBJECT_LOCK_KEYS.has(key))) return "objectLocked";
  if (base?.shapeLocked && !patchFitsShapeLock(patch)) return "shapeLockRefused";
  return null;
}

/**
 * May the objects that are in `before` and not in `after` be taken away? Not one with Lock Object, and not one that has
 * Lock Properties itself or holds a part that has: the rule Delete and Cut always had, with their two messages (Lock
 * Object is named first). Returns the first offender, or null. Objects are matched at the top level, where they are
 * removed. A command that REPLACES objects (ungroup, group, a Boolean) is not a removal in this sense and has its own
 * rules; when such a family moves behind the boundary it has to say which of its absences are replacements.
 */
export function removalRefused(before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]): { shape: WorkplaneShape; reason: "removeLocked" | "removeHeld" } | null {
  const stays = new Set(after.map((shape) => shape.id));
  const gone = before.filter((shape) => !stays.has(shape.id));
  const locked = gone.find((shape) => shape.locked);
  if (locked) return { shape: locked, reason: "removeLocked" };
  const held = gone.find((shape) => holdsShapeLock(shape));
  return held ? { shape: held, reason: "removeHeld" } : null;
}

/**
 * A DECLARED REPLACEMENT (L1-4 family 5): a structural command says which objects it takes out of the scene (`from`) and which objects it puts in, or rebuilds
 * under the same id (`to`), and of what kind. It is not a way round the locks: the kind is one of a closed set, each with its own rule judged HERE against
 * the document (never by the command), and everything the declaration does not name must come out of the change exactly as it went in.
 *  - group, bundle: the operands are taken into one object. Lock Object refuses. A part with Lock Properties goes in WITH its lock (the result holds it).
 *  - ungroup:       a group is taken into its parts. Lock Object refuses, so does a group with Lock Properties of its own; a part with Lock Properties inside
 *                   comes out with its lock.
 *  - merge:         operands are combined into a new body (Boolean, hull, loft, cut out, punch, separate by outline): Lock Object refuses.
 *  - regroup:       parts go into or out of a group that keeps its id (`to` names the group); the group's Lock Object refuses; its own Lock Properties refuse.
 */
export type ReplacementKind = "group" | "bundle" | "ungroup" | "merge" | "regroup";
export type Replacement = { kind: ReplacementKind; from: readonly string[]; to: readonly string[] };

/** How many parts in this object (itself and nested) have Lock Properties. Grouping gives a part's copy a new id, so what is kept is counted, not matched by id. */
const heldCount = (shape: WorkplaneShape): number => (shape.shapeLocked ? 1 : 0) + (shape.groupedShapes ?? []).reduce((sum, part) => sum + heldCount(part), 0);

/** Whether the declared replacements are legitimate, as a whole. Null when they are. */
export function replacementRefused(
  before: readonly WorkplaneShape[],
  after: readonly WorkplaneShape[],
  declared: readonly Replacement[],
): { reason: "replaceLocked" | "replaceHeld" | "replaceInvalid"; shape?: WorkplaneShape } | null {
  const was = new Map(before.map((shape) => [shape.id, shape]));
  const now = new Map(after.map((shape) => [shape.id, shape]));
  const from = new Set(declared.flatMap((entry) => entry.from));
  const to = new Set(declared.flatMap((entry) => entry.to));
  // what is named must be there to take, and be gone; what is put in must be there
  for (const id of from) if (!was.has(id) || (now.has(id) && !to.has(id))) return { reason: "replaceInvalid" };
  for (const id of to) if (!now.has(id)) return { reason: "replaceInvalid" };
  // nothing else changes
  for (const [id, shape] of was) {
    if (from.has(id) || to.has(id)) continue;
    const kept = now.get(id);
    if (!kept || (kept !== shape && !workplaneShapesEqual(shape, kept))) return { reason: "replaceInvalid" };
  }
  for (const entry of declared) {
    const taken = entry.from.map((id) => was.get(id)!).filter(Boolean);
    const put = entry.to.map((id) => now.get(id)!).filter(Boolean);
    const locked = taken.find((shape) => shape.locked) ?? (entry.kind === "regroup" ? entry.to.map((id) => was.get(id)).find((shape) => shape?.locked) : undefined);
    if (locked) return { reason: "replaceLocked", shape: locked };
    if (entry.kind === "ungroup") {
      const held = taken.find((shape) => groupHeld(shape));
      if (held) return { reason: "replaceHeld", shape: held };
    }
    if (entry.kind === "regroup") {
      const held = [...entry.to, ...entry.from].map((id) => was.get(id)).find((shape) => shape && groupHeld(shape));
      if (held) return { reason: "replaceHeld", shape: held };
    }
    if (entry.kind === "group" || entry.kind === "bundle" || entry.kind === "ungroup") {
      // what held its shape locked still holds it: the result has as many parts with Lock Properties as the operands had (the group's own, for ungroup, was refused above)
      const had = taken.reduce((sum, shape) => sum + heldCount(shape), 0);
      const has = put.reduce((sum, shape) => sum + heldCount(shape), 0);
      if (has < had) return { reason: "replaceHeld", shape: taken.find((shape) => heldCount(shape) > 0) ?? taken[0] };
    }
  }
  return null;
}

/** The first object that has Lock Object or Lock Properties in `before` and lost it in `after` (an object that is gone is judged by the removal rule). */
export function locksTakenOff(before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]): WorkplaneShape | null {
  const next = new Map(after.map((shape) => [shape.id, shape]));
  for (const shape of before) {
    if (!shape.locked && !shape.shapeLocked) continue;
    const now = next.get(shape.id);
    if (now && ((shape.locked && !now.locked) || (shape.shapeLocked && !now.shapeLocked))) return shape;
  }
  return null;
}

/** Whether two scenes differ: another number or order of objects, or an object that is not equal. */
export function sceneDiffers(before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]): boolean {
  return before.length !== after.length || after.some((shape, index) => shape !== before[index] && !workplaneShapesEqual(before[index], shape));
}

export type EditReview =
  | { outcome: "unchanged" }
  | { outcome: "apply" }
  | { outcome: "refused"; reason: "context" }
  | { outcome: "refused"; reason: "replaceLocked" | "replaceHeld" | "replaceInvalid"; shape?: WorkplaneShape }
  | { outcome: "refused"; reason: "shapeLock" | "objectLock" | "removeLocked" | "removeHeld"; shape: WorkplaneShape };

/**
 * May `next` replace `current`? `members` is the editing context's membership (null: no context). A change that changes
 * nothing is neither applied nor refused.
 */
export function reviewEdit(
  current: readonly WorkplaneShape[],
  next: readonly WorkplaneShape[],
  options: { members: ReadonlySet<string> | null; canonicalize: (shape: WorkplaneShape) => WorkplaneShape; replaces?: readonly Replacement[]; keepLocks?: boolean },
): EditReview {
  if (next === current) return { outcome: "unchanged" };
  const prepared = prepareContextCommit(options.members, current as WorkplaneShape[], next, options.canonicalize);
  if (!prepared.ok) return { outcome: "refused", reason: "context" };
  if (!sceneDiffers(current, prepared.shapes)) return { outcome: "unchanged" };
  // `keepLocks` (L1-4 family 6b): a write that is not an unlock (an asynchronous command's final write) may not take a lock off. Without it, a result built
  // from a copy taken BEFORE a lock would pass as "unlocked in the same change" and silently drop the lock (L1-V76).
  if (options.keepLocks) {
    const unlocked = locksTakenOff(current, prepared.shapes);
    if (unlocked) return { outcome: "refused", reason: unlocked.shapeLocked && !unlocked.locked ? "shapeLock" : "objectLock", shape: unlocked };
  }
  const held = shapeLockBroken(current as WorkplaneShape[], prepared.shapes);
  if (held) return { outcome: "refused", reason: "shapeLock", shape: held };
  const locked = objectLockBroken(current, prepared.shapes);
  if (locked) return { outcome: "refused", reason: "objectLock", shape: locked };
  // A declared replacement is judged as a whole (it names what leaves and what arrives); what it does not name is judged as before.
  const replaces = options.replaces ?? [];
  if (replaces.length) {
    const replaced = replacementRefused(current, prepared.shapes, replaces);
    if (replaced) return { outcome: "refused", ...replaced };
  }
  const declaredGone = new Set(replaces.flatMap((entry) => entry.from));
  const removal = removalRefused(declaredGone.size ? current.filter((shape) => !declaredGone.has(shape.id)) : current, prepared.shapes);
  if (removal) return { outcome: "refused", ...removal };
  return { outcome: "apply" };
}
