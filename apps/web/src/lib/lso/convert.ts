/**
 * Convert to Linked Smart Object: a group becomes the content of a document of its own, and an instance of that document takes the
 * group's place. Pure steps; lib/lso/convertHost.ts writes the document, and the editor hands the replacement to its command boundary.
 *
 * The new document holds the SAME group (same parts, stretch, colours and settings) with only its POSE taken off: no rotation, tilt or mirror,
 * and its box standing on the document's origin, which is the middle of the box's footprint at its foot. The pose goes to the instance, which is
 * turned and mirrored exactly as the group was and stands where the new document's origin appears: where the group's foot-middle stood. The
 * group's own stretch stays inside the new document's group, so the instance's scale is 1 and an unevenly stretched group is carried exactly.
 *
 * Nothing here depends on the origin being the foot-middle except the one choice made in `groupFoot`: a later adjustable origin changes only the
 * frame the published positions are stored in (see lso/placement.ts), for every instance alike.
 */
import * as THREE from "three";
import { quaternionForShape } from "@/lib/editorBooleans";
import { projectShapesFingerprint } from "@/lib/editorHistory";
import { boundsForShapes } from "@/lib/editorMeshCore";
import { groupedContentScale } from "@/lib/groupScale";
import { linkedInstanceShape, newLinkKey } from "@/lib/lso/commands";
import { lacksGeometry } from "@/lib/lso/condition";
import { circleRefusal } from "@/lib/lso/dependencies";
import { noteAnchorFromWorld, noteAnchorWorld } from "@/lib/noteAnchoring";
import { placedAtOrigin, sourceOrigin } from "@/lib/lso/placement";
import { LinkedUpdateRefused, reframed } from "@/lib/lso/replace";
import type { PublishedVersion } from "@/lib/lso/types";
import { notesAttachedToShapes, notesSignature } from "@/lib/workplaneNotes";
import { carryShapePivot } from "@/lib/rotationPivot";
import { shapeHasShapeDeform } from "@/lib/workplaneShapes";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";

/** Why a group cannot be converted. The words are the editor's (`convert.problem.<code>` in the messages). */
export type ConvertProblem =
  | "gone" | "not-group" | "linked" | "hole" | "locked" | "bundle-locked" | "bundle-stretched" | "bundle-frame" | "tape";

/** The reasons a conversion can be refused at the write, beyond those above. */
export type ConvertRefusal = "gone" | "ineligible" | "changed" | "circle" | "self" | "incomplete";

export type Located = { group: WorkplaneShape; bundle: WorkplaneShape | null };

/** A top-level group, or a group directly in a top-level bundle (D1). */
export function locateGroup(shapes: readonly WorkplaneShape[], id: string): Located | null {
  const top = shapes.find((shape) => shape.id === id);
  if (top) return { group: top, bundle: null };
  for (const shape of shapes) {
    if (shape.groupOperation !== "bundle") continue;
    const part = shape.groupedShapes?.find((entry) => entry.id === id);
    if (part) return { group: part, bundle: shape };
  }
  return null;
}

/** Every id inside a group, at any depth (not the group's own). */
export function containedIds(group: WorkplaneShape, into = new Set<string>()): Set<string> {
  for (const part of group.groupedShapes ?? []) {
    into.add(part.id);
    containedIds(part, into);
  }
  return into;
}

const UNEVEN = 1e-6;

/**
 * The first reason this shape cannot be converted now, or null. `tapeShapeIds`: the bodies a tape measurement of this design is fixed to. A tape
 * lives beside the document (not in its history) and so cannot go with the conversion's one transaction: one fixed to the group or anything in it
 * has to be removed first.
 */
export function conversionProblem(shapes: readonly WorkplaneShape[], id: string, tapeShapeIds: ReadonlySet<string> = new Set()): ConvertProblem | null {
  const located = locateGroup(shapes, id);
  if (!located) return "gone";
  const { group, bundle } = located;
  if (!group.groupedShapes?.length) return "not-group";
  if (group.linked) return "linked";
  if (group.hole) return "hole";
  if (group.locked) return "locked";
  if (bundle) {
    if (bundle.locked) return "bundle-locked";
    // A bundle holding a linked object takes no uneven stretch (lso/rules.ts) and has to be re-framed around its parts (lso/replace.ts).
    const [sx, sy, sz] = groupedContentScale(bundle, boundsForShapes(bundle.groupedShapes!));
    if (Math.max(sx, sy, sz) - Math.min(sx, sy, sz) > UNEVEN * Math.max(sx, sy, sz)) return "bundle-stretched";
    if (bundle.importedMesh || shapeHasShapeDeform(bundle)) return "bundle-frame";
  }
  const inside = containedIds(group);
  inside.add(group.id);
  for (const shapeId of tapeShapeIds) if (inside.has(shapeId)) return "tape";
  return null;
}

/** The pose an instance takes over from the group. */
const POSE = ["rotation", "rotationX", "rotationZ", "mirrorX", "mirrorY", "mirrorZ"] as const;

const mirrorOf = (group: WorkplaneShape) => new THREE.Vector3(group.mirrorX ? -1 : 1, group.mirrorY ? -1 : 1, group.mirrorZ ? -1 : 1);

/** Where the group's foot-middle stands, in the frame the group is posed in: the point that becomes the new document's origin. */
export function groupFoot(group: WorkplaneShape): THREE.Vector3 {
  return new THREE.Vector3(group.x, (group.elevation ?? 0) + group.height / 2, group.z)
    .add(new THREE.Vector3(0, -group.height / 2, 0).multiply(mirrorOf(group)).applyQuaternion(quaternionForShape(group)));
}

/** The group as the new document holds it: unposed, standing on its origin, visible and free to edit. Its identity and name stay. */
export function extractedGroup(group: WorkplaneShape): WorkplaneShape {
  return { ...group, x: 0, z: 0, elevation: 0, rotation: 0, rotationX: 0, rotationZ: 0, mirrorX: false, mirrorY: false, mirrorZ: false, locked: false, hidden: false } as WorkplaneShape;
}

type Point = { x: number; y: number; z: number };

/** A point of the frame the group is posed in, as it is in the new document (whose frame is the group's own, standing on its foot). */
function intoGroupFrame(group: WorkplaneShape, point: THREE.Vector3): THREE.Vector3 {
  const mirror = mirrorOf(group);
  const centre = new THREE.Vector3(group.x, (group.elevation ?? 0) + group.height / 2, group.z);
  const u = point.clone().sub(centre).applyQuaternion(quaternionForShape(group).invert());
  return new THREE.Vector3(u.x * mirror.x, u.y * mirror.y + group.height / 2, u.z * mirror.z);
}

/** A world point as the new document has it: through the bundle's frame first, when the group stands in one. */
export function worldToSource(located: Located, point: Point): Point {
  let local = new THREE.Vector3(point.x, point.y, point.z);
  if (located.bundle) {
    const [sx, sy, sz] = groupedContentScale(located.bundle, boundsForShapes(located.bundle.groupedShapes!));
    const inBundle = intoGroupFrame(located.bundle, local);
    local = new THREE.Vector3(inBundle.x / sx, inBundle.y / sy, inBundle.z / sz);
  }
  const found = intoGroupFrame(located.group, local);
  return { x: found.x, y: found.y, z: found.z };
}

const clean = (value: number) => (Math.abs(value) < 1e-9 ? 0 : Math.round(value * 1e6) / 1e6);

/**
 * The notes pinned to something INSIDE the group (D4), as they go into the new document: the pin and its place on the part stay (the part is the
 * same part there), and the spot the note was last at is put into the new document's frame. A note on the group itself, or free, is not one of them.
 */
export function notesToTransfer(notes: readonly WorkplaneNote[], located: Located): WorkplaneNote[] {
  const inside = notesAttachedToShapes(notes, located.group.groupedShapes ?? []);
  return inside.map((note) => {
    const at = worldToSource(located, note);
    return { ...note, x: clean(at.x), y: clean(at.y), z: clean(at.z) };
  });
}

/** What says the group, and the notes that go with it, are the ones that were extracted: their content as the history sees it (an edit of another object may make new shape objects, never other content). */
export function conversionFingerprint(shapes: readonly WorkplaneShape[], notes: readonly WorkplaneNote[], id: string): string | null {
  const located = locateGroup(shapes, id);
  if (!located) return null;
  const moved = notesToTransfer(notes, located);
  return `${projectShapesFingerprint([located.group])}|${moved.length ? notesSignature(moved) : ""}`;
}

const sameBox = (a: WorkplaneShape, b: WorkplaneShape) =>
  [a.x - b.x, a.z - b.z, (a.elevation ?? 0) - (b.elevation ?? 0), a.width - b.width, a.height - b.height, a.depth - b.depth].every((difference) => Math.abs(difference) < 1e-7);

export type Converted = { shapes: WorkplaneShape[]; notes: WorkplaneNote[]; id: string; select: string; link: string };

/**
 * The document with the group replaced, in place (same place in the object order, same id, so selection, Visual Group membership and the notes
 * pinned to it stay), by an instance of `version`; the notes pinned to something inside it have gone to the new document. `expected` is what the
 * group and those notes were when they were extracted: anything else means they changed meanwhile and nothing is replaced.
 */
export function convertGroup(
  shapes: readonly WorkplaneShape[],
  notes: readonly WorkplaneNote[],
  input: { expected: { id: string; fingerprint: string }; version: PublishedVersion; masterId: string; tapeShapeIds?: ReadonlySet<string> },
): Converted | { refused: ConvertRefusal; problem?: ConvertProblem } {
  const located = locateGroup(shapes, input.expected.id);
  if (!located) return { refused: "gone" };
  if (conversionFingerprint(shapes, notes, input.expected.id) !== input.expected.fingerprint) return { refused: "changed" };
  const problem = conversionProblem(shapes, input.expected.id, input.tapeShapeIds);
  if (problem) return { refused: "ineligible", problem };
  const circle = circleRefusal(input.masterId, input.version);
  if (circle) return { refused: circle };
  if (lacksGeometry(input.version) || input.version.bodies.some((body) => body.appearance !== "ok")) return { refused: "incomplete" };
  const { group, bundle } = located;
  const link = newLinkKey();
  const origin = groupFoot(group);
  const base = linkedInstanceShape(link, input.version, group.name ?? "Group", { x: 0, y: 0, z: 0 });
  const posed = { ...base, id: group.id, ...Object.fromEntries(POSE.map((key) => [key, group[key]])), hidden: group.hidden, shapeLocked: group.shapeLocked } as WorkplaneShape;
  // A pivot of the group's own stays on the same physical point, whatever the instance's box is.
  const instance = carryShapePivot(group, { ...posed, ...placedAtOrigin(posed as never, posed.linked!, origin) } as WorkplaneShape);
  // The guard against a silent deviation: the new document's origin must stand where the group's foot-middle stood.
  if (sourceOrigin(instance as never, instance.linked!).distanceTo(origin) > 1e-6) return { refused: "ineligible", problem: "bundle-frame" };
  let next: WorkplaneShape[];
  let framed: WorkplaneShape | null = null;
  if (bundle) {
    try {
      const parts = bundle.groupedShapes!.map((part) => (part.id === group.id ? instance : part));
      framed = carryShapePivot(bundle, reframed(bundle, parts));
    } catch (error) {
      if (error instanceof LinkedUpdateRefused) return { refused: "ineligible", problem: "bundle-frame" };
      throw error;
    }
    // A tape fixed to the bundle is measured against the bundle's box and cannot be re-fixed in this transaction.
    if (input.tapeShapeIds?.has(bundle.id) && !sameBox(bundle, framed)) return { refused: "ineligible", problem: "tape" };
    const placed = framed;
    next = shapes.map((shape) => (shape === bundle ? placed : shape));
  } else {
    next = shapes.map((shape) => (shape === group ? instance : shape));
  }
  const gone = new Set(notesToTransfer(notes, located).map((note) => note.id));
  let notesChanged = gone.size > 0;
  // A pin is a share of its body's box. A note on the group itself, or on a bundle that is re-framed, keeps its physical place in the new box.
  const reboxed = new Map<string, { from: WorkplaneShape; to: WorkplaneShape }>([[group.id, { from: group, to: instance }]]);
  if (bundle && framed && !sameBox(bundle, framed)) reboxed.set(bundle.id, { from: bundle, to: framed });
  const nextNotes = notes.filter((note) => !gone.has(note.id)).map((note) => {
    const change = note.anchor ? reboxed.get(note.anchor.shapeId) : undefined;
    if (!note.anchor || !change) return note;
    notesChanged = true;
    const place = noteAnchorWorld(change.from, note.anchor.normalized);
    return { ...note, anchor: { shapeId: note.anchor.shapeId, normalized: noteAnchorFromWorld(change.to, place) } };
  });
  return { shapes: next, notes: notesChanged ? nextNotes : (notes as WorkplaneNote[]), id: group.id, select: bundle ? bundle.id : group.id, link };
}
