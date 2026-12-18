import * as THREE from "three";
import { quaternionForShape, restoreGroupedChildren } from "@/lib/editorBooleans";
import { finishChain, type ChainLevel, type ChainRebuild } from "@/lib/groupFinishChain";
import { replaceAtFirst } from "@/lib/openGroupParts";
import { frameOf, resizedAtAll, SUPPORTED_KINDS } from "@/lib/groupPose";
import { groupHeld } from "@/lib/shapeLock";
import { displayShapeName } from "@/lib/shapeCatalog";
import { withStoredIds } from "@/lib/groupReconstruction";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * 052 C7: the ONE reparent primitive (Move to Parent, Move to Top Level, Ungroup of a nested object, drag out of a group), as a pure function over the document.
 *
 * The groups from the top-level one down to the parent of the objects are opened IN MEMORY (as Edit Group opens them), the objects are given their new place, and the chain is completed with
 * the same transactional `finishChain` Done uses (the strict, pose-keeping reconstruction, an emptied group removed, an unchanged level restored exactly). The result is verified against the
 * world as it was: every object that was in the tree must come back in the same place, size and turn, within 0.01 mm (D2); if anything cannot, nothing is changed and the refusal names the object.
 * The document is never written here: the caller commits the returned list once.
 */
export type ReparentTarget =
  | { to: "top" }
  /** n levels above the objects' parent: 1 is the parent's own parent (the top level when the parent is a top-level group). */
  | { up: number }
  | { ancestor: string };

export type ReparentRefusalCode = "notInGroup" | "differentParents" | "ambiguous" | "locked" | "notAncestor" | "same" | "refused" | "changed";
export type ReparentPlan =
  | { ok: true; shapes: WorkplaneShape[]; moved: string[]; rootId: string; rootAfter: string | null }
  | { ok: false; code: ReparentRefusalCode; message: string };

/** Millimetres. The tolerance of the verification, not of the stored geometry. */
export const REPARENT_TOLERANCE_MM = 0.01;

const refuse = (code: ReparentRefusalCode, message: string): ReparentPlan => ({ ok: false, code, message });

/** The chain of stored ids from the top-level group down to the group that holds `id`, or null when there is none; `ambiguous` when the id is stored in more than one place. */
function chainTo(shapes: readonly WorkplaneShape[], id: string): { chain: string[] } | "ambiguous" | null {
  const found: string[][] = [];
  const walk = (group: WorkplaneShape, trail: string[]) => {
    (group.groupedShapes ?? []).forEach((child) => {
      if (child.id === id) found.push(trail);
      if (child.groupedShapes?.length) walk(child, [...trail, child.id]);
    });
  };
  shapes.forEach((shape) => { if (shape.groupedShapes?.length) walk(shape, [shape.id]); });
  if (found.length === 0) return null;
  return found.length > 1 ? "ambiguous" : { chain: found[0] };
}

/** The map from a group's content frame to the frame it stands in (what `restoreGroupedChildren` and the group's own mesh apply): stretch, then the mirror about its middle, the turn, the move. */
function frameMatrix(group: WorkplaneShape): THREE.Matrix4 {
  const { S, Rg, m, C0 } = frameOf(group);
  return new THREE.Matrix4().makeTranslation(C0.x, C0.y, C0.z)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(Rg))
    .multiply(new THREE.Matrix4().makeScale(m[0], m[1], m[2]))
    .multiply(new THREE.Matrix4().makeTranslation(0, -group.height / 2, 0))
    .multiply(new THREE.Matrix4().makeScale(S[0], S[1], S[2]));
}

/** The corners of a leaf's box in its own frame. */
function localCorners(shape: WorkplaneShape): THREE.Vector3[] {
  const q = quaternionForShape(shape);
  const centre = new THREE.Vector3(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
  const half = [(shape.width ?? shape.size) / 2, shape.height / 2, (shape.depth ?? shape.size) / 2];
  return [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((c) => new THREE.Vector3(a * half[0], b * half[1], c * half[2]).applyQuaternion(q).add(centre))));
}

type Placed = { shape: WorkplaneShape; corners: THREE.Vector3[]; stretched: boolean };

/**
 * Every leaf of a tree where the document's own mathematics puts it: its box corners carried through the groups' stretch, mirror, turn and move, exactly (an uneven stretch of a part at an angle is a
 * parallelepiped here, as it is in the body), by the id it is stored with. This is the truth that a moved object is verified against, not what a placement from `restoreGroupedChildren` makes of it.
 */
function trueLeaves(shape: WorkplaneShape, parent: THREE.Matrix4, stretched: boolean, out: Map<string, Placed>): void {
  const children = shape.groupedShapes ?? [];
  if (!children.length) { out.set(shape.id, { shape, corners: localCorners(shape).map((corner) => corner.applyMatrix4(parent)), stretched }); return; }
  const here = parent.clone().multiply(frameMatrix(shape));
  const stretchedHere = stretched || resizedAtAll(frameOf(shape).S);
  children.forEach((child) => trueLeaves(child, here, stretchedHere, out));
}

/** How far the same leaf moved, as the largest distance any corner of its box travelled (the boxes are compared as sets of corners: a mirrored box and its twin are the same box); Infinity when it is another kind of object. */
function leafDeviation(before: Placed, after: Placed): number {
  if (before.shape.kind !== after.shape.kind) return Number.POSITIVE_INFINITY;
  return Math.max(...before.corners.map((corner) => Math.min(...after.corners.map((other) => corner.distanceTo(other)))));
}

/** Where a request's objects stand: their top-level group, and the chain of groups from it down to their parent (ids). */
function locate(shapes: readonly WorkplaneShape[], ids: readonly string[]): { chain: string[] } | ReparentPlan {
  let chain: string[] | null = null;
  for (const id of ids) {
    const found = chainTo(shapes, id);
    if (found === null) return refuse("notInGroup", "That object is not inside a group.");
    if (found === "ambiguous") return refuse("ambiguous", "More than one object in the design has this id inside a group, so it cannot be told which one is meant.");
    if (chain && JSON.stringify(chain) !== JSON.stringify(found.chain)) return refuse("differentParents", "These objects are in different groups. Move them one group at a time.");
    chain = found.chain;
  }
  return chain ? { chain } : refuse("notInGroup", "There is nothing to move.");
}

/**
 * Plans the move of `ids` (stored ids of objects inside one group) to `to`. `rebuild` is the strict reconstruction the editor's Done uses.
 */
export async function planReparent(shapes: readonly WorkplaneShape[], ids: readonly string[], to: ReparentTarget, rebuild: ChainRebuild, beforeId?: string): Promise<ReparentPlan> {
  const located = locate(shapes, ids);
  if (!("chain" in located)) return located;
  const { chain } = located;
  const parentIndex = chain.length - 1;
  const rootId = chain[0];
  const byId = new Map(shapes.map((shape) => [shape.id, shape]));

  // Where the objects are going: an index into the chain (-1: the top level).
  let destination: number;
  if ("to" in to) destination = -1;
  else if ("up" in to) {
    if (!Number.isInteger(to.up) || to.up < 1) return refuse("same", "The objects are already in that group.");
    destination = Math.max(-1, parentIndex - to.up);
  } else {
    const at = chain.indexOf(to.ancestor);
    if (at < 0 || at >= parentIndex) return refuse(at === parentIndex ? "same" : "notAncestor", at === parentIndex ? "The objects are already in that group." : "That group does not contain these objects.");
    destination = at;
  }
  if (destination === parentIndex) return refuse("same", "The objects are already in that group.");

  // Open the chain in memory, as Edit Group does: each group's parts take its place, under the ids they are stored with.
  let current: WorkplaneShape[] = [...shapes];
  const levels: ChainLevel[] = [];
  for (const groupId of chain) {
    const group = current.find((shape) => shape.id === groupId);
    if (!group?.groupedShapes?.length) return refuse("changed", "The group changed. Try again.");
    if (groupHeld(group)) return refuse("locked", `“${displayShapeName(group)}” is locked. Unlock it to move objects out of it or into it.`);
    const parts = withStoredIds(group, restoreGroupedChildren(group, undefined, { keepPartVisibility: true }), current);
    levels.push({ original: group, childIds: parts.map((part) => part.id), openedParts: parts });
    current = replaceAtFirst(current, [group.id], parts);
  }
  const moving = ids.map((id) => current.find((shape) => shape.id === id));
  if (moving.some((shape) => !shape)) return refuse("ambiguous", "An object kept for a group could not be told apart from another with the same id.");
  // A part with Lock Properties of its own may leave or enter a group: the lock stays with it (only a group's own lock stops its parts from being taken out or put in).
  const wanted = new Set(ids);

  // What was in the tree, where, before (exact).
  const before = new Map<string, Placed>();
  const root = byId.get(rootId)!;
  trueLeaves(root, new THREE.Matrix4(), false, before);
  // A part whose shape does not follow a stretch (a tube's wall, a rounded box's radius) cannot be carried out of a stretched group without changing: refused by name.
  for (const id of ids) {
    const leaves = new Map<string, Placed>();
    const stored = (function find(group: WorkplaneShape): WorkplaneShape | undefined { for (const child of group.groupedShapes ?? []) { if (child.id === id) return child; const inner = child.groupedShapes?.length ? find(child) : undefined; if (inner) return inner; } return undefined; })(root);
    if (stored) trueLeaves(stored, new THREE.Matrix4(), false, leaves);
    const unfit = [...leaves.values()].find((leaf) => before.get(leaf.shape.id)?.stretched && !SUPPORTED_KINDS.has(leaf.shape.kind) && leaf.shape.kind !== "star");
    if (unfit) return refuse("refused", `“${displayShapeName(unfit.shape)}” is a ${unfit.shape.kind.replace(/([A-Z])/g, " $1").toLowerCase()}, whose shape does not follow a stretch, and it is in a group that has been resized. Nothing was changed.`);
  }

  // The new membership: out of the parent, into the destination level (right after the member that held them) or, for the top level, left loose.
  const moved = levels.map((level, index) => {
    let childIds = index === parentIndex ? level.childIds.filter((id) => !wanted.has(id)) : level.childIds;
    if (index === destination) {
      const after = childIds.indexOf(levels[index + 1].original.id);
      const at = beforeId && childIds.includes(beforeId) ? childIds.indexOf(beforeId) : after + 1;
      childIds = [...childIds.slice(0, at), ...ids.filter((id) => !childIds.includes(id)), ...childIds.slice(at)];
    }
    return { ...level, childIds };
  });
  const rootIndexBefore = current.findIndex((shape) => levels[0].childIds.includes(shape.id));

  const outcome = await finishChain(current, moved, 0, rebuild);
  if (!outcome.ok) return refuse("refused", outcome.message);

  // The top level: the objects stand right after the group they came out of (in their own order), never at the end of the list.
  let result = outcome.shapes;
  if (destination === -1) {
    const loose = result.filter((shape) => wanted.has(shape.id));
    const rest = result.filter((shape) => !wanted.has(shape.id));
    const anchor = rest.findIndex((shape) => shape.id === rootId);
    const named = beforeId ? rest.findIndex((shape) => shape.id === beforeId) : -1;
    const at = named >= 0 ? named : anchor >= 0 ? anchor + 1 : Math.min(Math.max(0, rootIndexBefore), rest.length);
    result = [...rest.slice(0, at), ...loose, ...rest.slice(at)];
  }

  // Verify: every object that was in the tree is where it was.
  const after = new Map<string, Placed>();
  const rootAfter = result.find((shape) => shape.id === rootId) ?? null;
  if (rootAfter) trueLeaves(rootAfter, new THREE.Matrix4(), false, after);
  result.filter((shape) => wanted.has(shape.id)).forEach((shape) => trueLeaves(shape, new THREE.Matrix4(), false, after));
  for (const [key, leaf] of before) {
    const now = after.get(key);
    if (!now) return refuse("refused", `“${displayShapeName(leaf.shape)}” would be lost by this move. Nothing was changed.`);
    const deviation = leafDeviation(leaf, now);
    if (!(deviation <= REPARENT_TOLERANCE_MM)) return refuse("refused", `“${displayShapeName(leaf.shape)}” would not keep its place and shape (it would move ${Number.isFinite(deviation) ? `${deviation.toFixed(2)} mm` : "and change"}). Nothing was changed.`);
  }
  return { ok: true, shapes: result, moved: ids.slice(), rootId, rootAfter: rootAfter ? rootAfter.id : null };
}

/** The top-level group the objects are in (for guarding it while the plan is computed), or null. */
export function reparentRoot(shapes: readonly WorkplaneShape[], ids: readonly string[]): string | null {
  const located = locate(shapes, ids);
  return "chain" in located ? located.chain[0] : null;
}

/** Whether every id is stored in exactly one place inside a group (so a request for it cannot mean two objects). */
export function reparentable(shapes: readonly WorkplaneShape[], ids: readonly string[]): boolean {
  return "chain" in locate(shapes, ids);
}

/**
 * Objects released to the top level during a Group Editing session stand in the list wherever the session left them; when the session's outermost group is back, they belong right after it
 * (in their own order), as they do when they are moved out of a closed group. The same list when the group is not there or nothing was released.
 */
export function placeAfterGroup<T extends { id: string }>(shapes: readonly T[], groupId: string, released: readonly string[]): T[] {
  if (!released.length) return [...shapes];
  const wanted = new Set(released);
  const loose = shapes.filter((shape) => wanted.has(shape.id));
  const rest = shapes.filter((shape) => !wanted.has(shape.id));
  const anchor = rest.findIndex((shape) => shape.id === groupId);
  if (!loose.length || anchor < 0) return [...shapes];
  return [...rest.slice(0, anchor + 1), ...loose, ...rest.slice(anchor + 1)];
}

/** The leaves of a group by their place in it (the path of positions), exactly placed, for judging an Ungroup whose parts cannot be told apart by id. */
function pathLeaves(shape: WorkplaneShape, parent: THREE.Matrix4, stretched: boolean, prefix: string, out: Map<string, Placed>): void {
  const here = parent.clone().multiply(frameMatrix(shape));
  const stretchedHere = stretched || resizedAtAll(frameOf(shape).S);
  (shape.groupedShapes ?? []).forEach((child, index) => {
    const key = `${prefix}${index}`;
    if (child.groupedShapes?.length) pathLeaves(child, here, stretchedHere, `${key}/`, out);
    else out.set(key, { shape: child, corners: localCorners(child).map((corner) => corner.applyMatrix4(here)), stretched: stretchedHere });
  });
}

/**
 * Whether Ungroup of `group` into `parts` (what `restoreGroupedChildren` makes of it, in order) keeps every body where it is, as a refusal text, or null when it does. Used by the paths of Ungroup that do not go
 * through `planReparent` (inside a session, parts whose ids are not unique): the same exact comparison, by position instead of by id, and the same rule for kinds that do not follow a stretch.
 */
export function ungroupProblem(group: WorkplaneShape, parts: readonly WorkplaneShape[]): string | null {
  const before = new Map<string, Placed>();
  pathLeaves(group, new THREE.Matrix4(), false, "", before);
  const after = new Map<string, Placed>();
  parts.forEach((part, index) => {
    if (part.groupedShapes?.length) pathLeaves(part, new THREE.Matrix4(), false, `${index}/`, after);
    else after.set(`${index}`, { shape: part, corners: localCorners(part), stretched: false });
  });
  for (const [key, leaf] of before) {
    const now = after.get(key);
    if (!now) return `“${displayShapeName(leaf.shape)}” would be lost by Ungroup.`;
    if (leaf.stretched && !SUPPORTED_KINDS.has(leaf.shape.kind) && leaf.shape.kind !== "star") {
      return `“${displayShapeName(leaf.shape)}” is a ${leaf.shape.kind.replace(/([A-Z])/g, " $1").toLowerCase()}, whose shape does not follow a stretch, and it is in a group that has been resized.`;
    }
    const deviation = leafDeviation(leaf, now);
    if (!(deviation <= REPARENT_TOLERANCE_MM)) return `“${displayShapeName(leaf.shape)}” would not keep its place and shape (it would move ${Number.isFinite(deviation) ? `${deviation.toFixed(2)} mm` : "and change"}).`;
  }
  return null;
}
