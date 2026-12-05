/**
 * What a command may do to the document, decided from the DIFFERENCE between the current scene and the one it asks for
 * (L1-4). The command boundary (`editShapes` in the editor) applies these before anything is written or any editing
 * session is touched, so that no command has to remember them.
 *
 * Plain TypeScript. These are the rules the editor already has, gathered where every converted command passes; none of
 * them is wider than before.
 */
import { prepareContextCommit } from "@/lib/editingContext";
import { shapeLockBroken } from "@/lib/shapeLock";
import { workplaneShapesEqual } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/** What an object with Lock Object still takes: the locks themselves, its visibility and its name. */
export const OBJECT_LOCK_KEYS: ReadonlySet<string> = new Set(["locked", "shapeLocked", "hidden", "name"]);

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The first object with Lock Object that `after` changes beyond what a lock allows, or null. An object whose lock goes
 * off in the same change is let through (that is how it is unlocked). An object that is GONE is not looked at here: the
 * commands that remove objects refuse locked ones themselves until their family moves behind the boundary.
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
      if (!OBJECT_LOCK_KEYS.has(key) && !same(shape[key], now[key])) return shape;
    }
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
  | { outcome: "refused"; reason: "shapeLock" | "objectLock"; shape: WorkplaneShape };

/**
 * May `next` replace `current`? `members` is the editing context's membership (null: no context). A change that changes
 * nothing is neither applied nor refused.
 */
export function reviewEdit(
  current: readonly WorkplaneShape[],
  next: readonly WorkplaneShape[],
  options: { members: ReadonlySet<string> | null; canonicalize: (shape: WorkplaneShape) => WorkplaneShape },
): EditReview {
  if (next === current) return { outcome: "unchanged" };
  const prepared = prepareContextCommit(options.members, current as WorkplaneShape[], next, options.canonicalize);
  if (!prepared.ok) return { outcome: "refused", reason: "context" };
  if (!sceneDiffers(current, prepared.shapes)) return { outcome: "unchanged" };
  const held = shapeLockBroken(current as WorkplaneShape[], prepared.shapes);
  if (held) return { outcome: "refused", reason: "shapeLock", shape: held };
  const locked = objectLockBroken(current, prepared.shapes);
  if (locked) return { outcome: "refused", reason: "objectLock", shape: locked };
  return { outcome: "apply" };
}
