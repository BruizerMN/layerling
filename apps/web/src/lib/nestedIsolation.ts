import * as THREE from "three";
import { quaternionForShape, restoreGroupedChildren } from "@/lib/editorBooleans";
import { localGroupBounds } from "@/lib/editorMeshCore";
import { groupedContentScale } from "@/lib/groupScale";
import type { NestedFocusPath } from "@/lib/objectsFocus";
import { shapeHasShapeDeform } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Build 0138: which nested constituents Workspace View Isolation may show, and where. A constituent is placed by composing `restoreGroupedChildren` down its path (the placement Group Editing itself uses). That placement was
 * verified against the true surface by surface distance (docs/WORKSPACE-VIEW-ISOLATION-HARNESS/results-exactness.txt): exact for plain, uniformly and unevenly stretched, MIRRORED, rotated and deeply nested groups (at most 0.021 %
 * of the diagonal, the tessellation of a re-sized primitive), and inexact by construction ONLY where an unevenly stretched group scales a part that is turned off the axes: a SHEAR, which a stretched primitive cannot represent.
 * That case, and every shape whose own geometry the placement cannot reproduce, is REFUSED with a plain reason: never approximated, never an ancestor body, never a bounding box.
 */
export type NestedIsolationSupport = { kind: "exact"; placed: WorkplaneShape } | { kind: "refused"; reason: string };

const refused = (reason: string): NestedIsolationSupport => ({ kind: "refused", reason });

/** Whether a rotation matrix maps the axes onto axes (a signed permutation): then an uneven stretch keeps it a box-like stretch instead of a shear. */
function mapsAxesToAxes(q: THREE.Quaternion): boolean {
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
  return [0, 1, 2].every((row) => {
    const entries = [0, 1, 2].map((column) => Math.abs(m[column * 4 + row]));
    return entries.filter((value) => value > 1e-6).length === 1 && entries.some((value) => Math.abs(value - 1) < 1e-6);
  });
}

const groupsOwnGeometryIsNotItsParts = (group: WorkplaneShape) => Boolean(
  shapeHasShapeDeform(group) || group.edgeTreatments?.length || group.surfaceTexture || group.cylinderWrap || group.vase,
);

/**
 * The answer is a pure function of the root group (as an immutable object: the editor replaces a shape only when it changes) and the path, so it is remembered per root OBJECT: a document change elsewhere re-asks
 * nothing (the placement chain costs up to a few hundred milliseconds in the deepest groups of Foshay), and the placed shape keeps its identity (so the viewport does not rebuild it).
 */
const supportCache = new WeakMap<WorkplaneShape, Map<string, NestedIsolationSupport>>();

export function nestedIsolationSupport(shapes: readonly WorkplaneShape[], path: NestedFocusPath): NestedIsolationSupport {
  const root = shapes.find((shape) => shape.id === path.rootId);
  if (!root) return refused("The object is no longer inside that group.");
  const key = path.indices.join(".");
  let byPath = supportCache.get(root);
  if (!byPath) {
    byPath = new Map();
    supportCache.set(root, byPath);
  }
  let known = byPath.get(key);
  if (!known) {
    known = computeSupport(root, path);
    byPath.set(key, known);
  }
  return known;
}

function computeSupport(root: WorkplaneShape, path: NestedFocusPath): NestedIsolationSupport {
  if (!root.groupedShapes?.length || path.indices.length === 0) return refused("The object is no longer inside that group.");
  let stored: WorkplaneShape = root;
  let placed: WorkplaneShape = root;
  const uneven: boolean[] = [];
  const turns: THREE.Quaternion[] = [];
  let stretched = false;
  for (let step = 0; step < path.indices.length; step += 1) {
    if (stored.hidden) return refused("The group is hidden, so nothing of it can be shown.");
    if (stored.groupOperation && stored.groupOperation !== "group" && stored.groupOperation !== "bundle") return refused("The group is one combined body (hull, intersection or loft); its parts are not shapes of their own.");
    if (groupsOwnGeometryIsNotItsParts(stored)) return refused("The group has its own deformation, edge treatment, texture or wrap, so its parts are not drawn where the group's geometry is.");
    const part = stored.groupedShapes?.[path.indices[step]];
    if (!part) return refused("The object is no longer inside that group.");
    const [sx, sy, sz] = groupedContentScale(stored, localGroupBounds(stored.groupedShapes ?? []));
    const lo = Math.min(sx, sy, sz);
    const hi = Math.max(sx, sy, sz);
    uneven.push(hi / lo > 1 + 1e-6);
    if (Math.abs(hi - 1) > 1e-6 || Math.abs(lo - 1) > 1e-6) stretched = true;
    turns.push(quaternionForShape(part));
    const restored = restoreGroupedChildren(placed)[path.indices[step]];
    if (!restored) return refused("The object cannot be placed.");
    stored = part;
    placed = restored;
  }
  if (stored.hidden) return refused("The object is hidden, so nothing of it can be shown.");
  if (stored.kind === "thread" && stretched) return refused("A thread inside a resized group is rebuilt at its stretched size; it cannot be shown as stored.");
  for (let level = 0; level < uneven.length; level += 1) {
    if (!uneven[level]) continue;
    const composite = new THREE.Quaternion();
    for (let below = level; below < turns.length; below += 1) composite.multiply(turns[below]);
    if (!mapsAxesToAxes(composite)) return refused("It sits inside an unevenly stretched group and is turned off the axes: showing it would be inexact (the stretch shears it).");
  }
  // A STABLE id for the presentation object (the restored one is minted anew on every call): the viewport's display-mesh cache is keyed by id, so a changing id would never find its merge ready. Distinct from every live id.
  return { kind: "exact", placed: { ...placed, id: `isolated:${path.rootId}:${path.indices.join(".")}`, hidden: false } };
}

/** The placed constituent (world position and size, inherited turns and mirrors), or null when isolation cannot show it exactly. */
export function placeNestedForIsolation(shapes: readonly WorkplaneShape[], path: NestedFocusPath): WorkplaneShape | null {
  const support = nestedIsolationSupport(shapes, path);
  return support.kind === "exact" ? support.placed : null;
}
