/** Convert to Linked Smart Object: the pure steps. What the geometry does is checked in the editor and on real designs (tests/l1/convertGroup.l1.ts, tests/perf/convertGroup.perf.ts). */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { quaternionForShape } from "@/lib/editorBooleans";
import { containedIds, convertGroup, conversionFingerprint, conversionProblem, extractedGroup, groupFoot, locateGroup, notesToTransfer, worldToSource } from "@/lib/lso/convert";
import { hintsForNewFile } from "@/lib/lso/convertHost";
import { sourceOrigin } from "@/lib/lso/placement";
import { shapePivotWorld } from "@/lib/rotationPivot";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";
import { DOC_A, MASTER, version } from "./fixtures";

const part = (id: string, patch: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id, name: id, kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0, ...patch }) as WorkplaneShape;
const group = (id: string, patch: Partial<WorkplaneShape> = {}): WorkplaneShape => part(id, {
  kind: "group", groupedShapes: [part(`${id}-a`), part(`${id}-b`, { x: 15, groupedShapes: [part(`${id}-b1`)] } as never)],
  width: 25, depth: 10, height: 10, size: 25, groupedBaseWidth: 25, groupedBaseDepth: 10, groupedBaseHeight: 10, ...patch,
} as never);
const bundle = (id: string, children: WorkplaneShape[], patch: Partial<WorkplaneShape> = {}) => part(id, { kind: "group", groupOperation: "bundle", groupedShapes: children, width: 60, depth: 20, height: 12, size: 60, groupedBaseWidth: 60, groupedBaseDepth: 20, groupedBaseHeight: 12, ...patch } as never);
const note = (id: string, shapeId: string | null, patch: Partial<WorkplaneNote> = {}): WorkplaneNote => ({ id, text: id, x: 0, y: 0, z: 0, ...(shapeId ? { anchor: { shapeId, normalized: [0.1, 0.2, -0.3] as [number, number, number] } } : {}), ...patch }) as WorkplaneNote;

const poses: Partial<WorkplaneShape>[] = [
  {},
  { rotation: 37 },
  { rotation: 37, rotationX: 15, rotationZ: -20 },
  { mirrorX: true, rotation: 90 },
  { x: 5000, z: -3000, elevation: 120, rotation: 17, rotationX: 9, mirrorY: true, width: 32.5, depth: 11, height: 8 },
];

/** The world point of a point of the new document: the foot-middle is where its origin stands, and the pose turns and mirrors about it. */
function sourceToWorld(g: WorkplaneShape, p: { x: number; y: number; z: number }) {
  const mirror = new THREE.Vector3(g.mirrorX ? -1 : 1, g.mirrorY ? -1 : 1, g.mirrorZ ? -1 : 1);
  return groupFoot(g).add(new THREE.Vector3(p.x, p.y, p.z).multiply(mirror).applyQuaternion(quaternionForShape(g)));
}

describe("a group's pose, taken off and given to the instance", () => {
  it.each(poses)("puts a world point into the new document's frame and back, to the nanometre: %j", (pose) => {
    const g = group("g", pose);
    for (const world of [{ x: 1, y: 2, z: 3 }, { x: -400, y: 77, z: 1200 }, { x: 5000, y: 120, z: -3000 }]) {
      const back = sourceToWorld(g, worldToSource({ group: g, bundle: null }, world));
      expect(back.distanceTo(new THREE.Vector3(world.x, world.y, world.z))).toBeLessThan(1e-6);
    }
  });

  it("stands the new document's origin at the group's foot-middle, whatever the pose", () => {
    for (const pose of poses) {
      const g = group("g", pose);
      expect(worldToSource({ group: g, bundle: null }, groupFoot(g).toArray().reduce((_, __, i, a) => ({ x: a[0], y: a[1], z: a[2] }), { x: 0, y: 0, z: 0 }))).toEqual({ x: expect.closeTo(0, 9), y: expect.closeTo(0, 9), z: expect.closeTo(0, 9) });
    }
  });

  it("takes off only the pose: the stretch, the parts and the name stay, and the group shows and is free to edit", () => {
    const g = group("g", { rotation: 30, mirrorX: true, x: 40, z: -8, elevation: 3, width: 31, locked: false, hidden: true, name: "Example Group" });
    const out = extractedGroup(g);
    expect([out.x, out.z, out.elevation, out.rotation, out.rotationX, out.rotationZ, Boolean(out.mirrorX), Boolean(out.mirrorY), Boolean(out.mirrorZ), out.hidden, out.locked]).toEqual([0, 0, 0, 0, 0, 0, false, false, false, false, false]);
    expect([out.width, out.depth, out.height, out.groupedBaseWidth, out.name, out.groupedShapes]).toEqual([31, g.depth, g.height, g.groupedBaseWidth, "Example Group", g.groupedShapes]);
  });
});

describe("which groups can be converted", () => {
  const top = [group("g"), group("locked", { locked: true }), group("hole", { hole: true }), part("plain"), bundle("b", [group("c")]), bundle("lockedBundle", [group("d")], { locked: true }), bundle("uneven", [group("e")], { width: 90 }), bundle("held", [group("held-part", { locked: true })])];
  it("accepts a top-level group, and a group directly in a bundle", () => {
    expect([conversionProblem(top, "g"), conversionProblem(top, "c"), locateGroup(top, "c")?.bundle?.id]).toEqual([null, null, "b"]);
  });
  it("refuses with a reason: locked, a hole, no group, gone, a locked or unevenly stretched bundle, a tape fixed inside", () => {
    expect(["locked", "hole", "plain", "nowhere", "d", "e", "held-part"].map((id) => conversionProblem(top, id))).toEqual(["locked", "hole", "not-group", "gone", "bundle-locked", "bundle-stretched", "locked"]);
    expect(conversionProblem(top, "g", new Set(["g-b1"]))).toBe("tape");
    expect(conversionProblem(top, "g", new Set(["elsewhere"]))).toBeNull();
  });
  it("does not look deeper than a bundle's own parts", () => {
    const deeper = [bundle("outer", [bundle("inner", [group("deep")])])];
    expect(conversionProblem(deeper, "deep")).toBe("gone");
  });
  it("lists everything inside a group, at any depth", () => {
    expect([...containedIds(group("g"))].sort()).toEqual(["g-a", "g-b", "g-b1"]);
  });
});

describe("the replacement", () => {
  const converted = async (shapes: WorkplaneShape[], notes: WorkplaneNote[], id: string, patch: { version?: Awaited<ReturnType<typeof version>>; masterId?: string; fingerprint?: string } = {}) => {
    const accepted = patch.version ?? (await version([{ at: [0, 0, 0], size: [25, 10, 10] }]));
    return convertGroup(shapes, notes, { expected: { id, fingerprint: patch.fingerprint ?? conversionFingerprint(shapes, notes, id)! }, version: accepted, masterId: patch.masterId ?? MASTER });
  };

  it("replaces the group in place: same place in the order, same id and name, the pose, visibility and shape lock; scale 1", async () => {
    const g = group("g", { name: "Example Group", rotation: 33, rotationX: 5, mirrorZ: true, hidden: true, shapeLocked: true, x: 70, z: -20, elevation: 4 });
    const shapes = [part("first"), g, part("last")];
    const out = await converted(shapes, [], "g");
    if ("refused" in out) throw new Error(out.refused);
    expect(out.shapes.map((shape) => shape.id)).toEqual(["first", "g", "last"]);
    const instance = out.shapes[1];
    expect([instance.name, instance.rotation, instance.rotationX, instance.mirrorZ, instance.hidden, instance.shapeLocked, instance.linked!.scale, Boolean(instance.hole), Boolean(instance.locked)]).toEqual(["Example Group", 33, 5, true, true, true, 1, false, false]);
    expect(out.shapes[0]).toBe(shapes[0]);
    expect(out.shapes[2]).toBe(shapes[2]);
    expect(sourceOrigin(instance as never, instance.linked!).distanceTo(groupFoot(g))).toBeLessThan(1e-6);
  });

  it("refuses what changed since the extraction, what is gone, what is no longer eligible, a circle and an incomplete file", async () => {
    const g = group("g");
    const fingerprint = conversionFingerprint([g], [], "g")!;
    expect(await converted([{ ...g, rotation: 1 }], [], "g", { fingerprint })).toEqual({ refused: "changed" });
    expect(await converted([part("x")], [], "g", { fingerprint })).toEqual({ refused: "gone" });
    expect(await converted([{ ...g, locked: true }], [], "g", { fingerprint: conversionFingerprint([{ ...g, locked: true }], [], "g")! })).toEqual({ refused: "ineligible", problem: "locked" });
    const circular = await version([{ at: [0, 0, 0], size: [25, 10, 10] }], { documentId: DOC_A, dependencies: [{ documentId: MASTER, designContentHash: "a".repeat(64), publishedContentHash: "b".repeat(64) }] });
    expect(await converted([g], [], "g", { version: circular })).toEqual({ refused: "circle" });
    expect(await converted([g], [], "g", { version: await version([{ at: [0, 0, 0], size: [25, 10, 10], geometry: "unavailable" }]) })).toEqual({ refused: "incomplete" });
    expect(await converted([g], [], "g", { masterId: DOC_A })).toEqual({ refused: "self" });
  });

  it("is not stopped by an edit of another object, and is by an edit of the group", async () => {
    const g = group("g");
    const fingerprint = conversionFingerprint([part("other"), g], [], "g")!;
    expect("refused" in (await converted([part("other", { x: 99 }), g], [], "g", { fingerprint }))).toBe(false);
    expect(await converted([part("other"), { ...g, name: "Renamed" }], [], "g", { fingerprint })).toEqual({ refused: "changed" });
  });

  it("re-frames a bundle around the instance and leaves its other parts where they were", async () => {
    const siblings = [part("s1", { x: -20 }), part("s2", { x: 20, z: 3 })];
    const b = bundle("b", [...siblings, group("c", { x: 2, z: -1 })]);
    const out = await converted([b], [], "c");
    if ("refused" in out) throw new Error(out.refused);
    const framed = out.shapes[0];
    expect(framed.id).toBe("b");
    expect(framed.groupedShapes!.map((entry) => entry.id)).toEqual(["s1", "s2", "c"]);
    expect(framed.groupedShapes![2].linked).toBeDefined();
    // The siblings keep their distances to one another.
    const [one, two] = framed.groupedShapes!;
    expect([two.x - one.x, two.z - one.z]).toEqual([40, 3]);
    expect(out.select).toBe("b");
  });
});

describe("what is pinned to a box that changes", () => {
  const stale = () => bundle("b", [part("s1", { x: -20 }), group("c", { x: 2, z: -1 })], { width: 75, groupedBaseWidth: 75, size: 75, rotation: 25, x: 300, z: -40 });
  const convert = async (shapes: WorkplaneShape[], notes: WorkplaneNote[], tape: string[] = []) => convertGroup(shapes, notes, { expected: { id: "c", fingerprint: conversionFingerprint(shapes, notes, "c")! }, version: await version([{ at: [0, 0, 0], size: [25, 10, 10] }]), masterId: MASTER, tapeShapeIds: new Set(tape) });

  it("keeps a note on a re-framed bundle at the same physical spot", async () => {
    const b = stale();
    const notes = [note("onBundle", "b")];
    const out = await convert([b], notes);
    if ("refused" in out) throw new Error(out.refused);
    expect(out.shapes[0].width).not.toBeCloseTo(b.width, 3);
    const [before, after] = [noteAnchorWorld(b, notes[0].anchor!.normalized), noteAnchorWorld(out.shapes[0], out.notes[0].anchor!.normalized)];
    for (const axis of ["x", "y", "z"] as const) expect(after[axis], axis).toBeCloseTo(before[axis], 6);
  });

  it("refuses for a tape on a bundle whose box would change", async () => {
    expect(await convert([stale()], [], ["b"])).toEqual({ refused: "ineligible", problem: "tape" });
  });

  it("keeps a group's own rotation pivot on the same physical point", async () => {
    const g = group("g", { rotation: 40, mirrorX: true, x: 90, rotationPivot: [0.5, -0.5, 0.25] } as never);
    const out = convertGroup([g], [], { expected: { id: "g", fingerprint: conversionFingerprint([g], [], "g")! }, version: await version([{ at: [0, 0, 0], size: [19, 7, 8] }]), masterId: MASTER });
    if ("refused" in out) throw new Error(out.refused);
    const [before, after] = [shapePivotWorld(g)!, shapePivotWorld(out.shapes[0])!];
    for (const axis of ["x", "y", "z"] as const) expect(after[axis], axis).toBeCloseTo(before[axis], 6);
  });
});

describe("notes", () => {
  const g = group("g", { x: 100, z: 50, rotation: 20, elevation: 2 });
  const notes = [note("onGroup", "g"), note("onPart", "g-a", { x: 100, y: 7, z: 50 }), note("onNested", "g-b1", { x: 110, y: 5, z: 52 }), note("elsewhere", "other"), note("free", null, { x: 1, y: 2, z: 3 })];

  it("sends the notes pinned INSIDE the group to the new document, in its frame, and leaves the others", () => {
    const moved = notesToTransfer(notes, { group: g, bundle: null });
    expect(moved.map((entry) => entry.id)).toEqual(["onPart", "onNested"]);
    expect(moved.map((entry) => entry.anchor!.shapeId)).toEqual(["g-a", "g-b1"]);
    const world = sourceToWorld(g, moved[0]);
    expect([world.x, world.y, world.z].map((value) => Math.round(value * 1e4) / 1e4)).toEqual([100, 7, 50]);
  });

  it("takes them out of the parent with the replacement, keeps the note on the group pinned to the instance, and touches no other", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [25, 10, 10] }]);
    const out = convertGroup([g, part("other")], notes, { expected: { id: "g", fingerprint: conversionFingerprint([g, part("other")], notes, "g")! }, version: accepted, masterId: MASTER });
    if ("refused" in out) throw new Error(out.refused);
    expect(out.notes.map((entry) => entry.id)).toEqual(["onGroup", "elsewhere", "free"]);
    expect(out.notes.find((entry) => entry.id === "onGroup")!.anchor!.shapeId).toBe("g");
    expect(out.notes.find((entry) => entry.id === "elsewhere")).toBe(notes[3]);
    expect(out.notes.find((entry) => entry.id === "free")).toBe(notes[4]);
  });

  it("keeps a note on the group at the same physical place when the instance's box differs from the group's", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [20, 8, 9] }]);
    const out = convertGroup([g], notes, { expected: { id: "g", fingerprint: conversionFingerprint([g], notes, "g")! }, version: accepted, masterId: MASTER });
    if ("refused" in out) throw new Error(out.refused);
    const before = new THREE.Vector3(...Object.values(notePlace(g, notes[0])));
    const instance = out.shapes[0];
    const after = notePlace(instance, out.notes.find((entry) => entry.id === "onGroup")!);
    expect(before.distanceTo(new THREE.Vector3(after.x, after.y, after.z))).toBeLessThan(1e-6);
  });

  it("stops the conversion when a note that is to go changes, and not when a free one does", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [25, 10, 10] }]);
    const fingerprint = conversionFingerprint([g], notes, "g")!;
    const edited = notes.map((entry) => (entry.id === "onPart" ? { ...entry, text: "edited" } : entry));
    expect(convertGroup([g], edited, { expected: { id: "g", fingerprint }, version: accepted, masterId: MASTER })).toEqual({ refused: "changed" });
    const freeEdited = notes.map((entry) => (entry.id === "free" ? { ...entry, text: "edited" } : entry));
    expect("refused" in convertGroup([g], freeEdited, { expected: { id: "g", fingerprint }, version: accepted, masterId: MASTER })).toBe(false);
  });
});

import { noteAnchorWorld } from "@/lib/noteAnchoring";
const notePlace = (shape: WorkplaneShape, entry: WorkplaneNote) => noteAnchorWorld(shape, entry.anchor!.normalized);

describe("the links inside the new document", () => {
  const parent = { "link-1": { relativePath: "../Parts/Window.hly", absolutePath: "/Users/example/Parts/Window.hly", bookmark: "b64", folder: "f" }, "link-2": { relativePath: "Door.hly", absolutePath: "/Users/example/Door.hly" } };
  it("takes the host's word for a link, and without it only where the source physically is: never a path relative to the parent's folder", () => {
    const out = hintsForNewFile(["link-1", "link-2", "link-3"], parent, { "link-2": { relativePath: "../Door.hly", absolutePath: "/Users/example/Door.hly" } });
    expect(out).toEqual({ "link-1": { absolutePath: "/Users/example/Parts/Window.hly", bookmark: "b64" }, "link-2": { relativePath: "../Door.hly", absolutePath: "/Users/example/Door.hly" } });
  });
});
