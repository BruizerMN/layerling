// @vitest-environment jsdom
/*
 * Convert to Linked Smart Object, transaction safety in the real editor: what must be known BEFORE a file is written, what must not move, and
 * what a cancel means after the extraction has already answered.
 */
import { afterEach, describe, expect, it } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { noteAnchorWorld } from "@/lib/noteAnchoring";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const PARENT = "77777777-7777-4777-8777-777777777777";
const NEW = "55555555-5555-4555-8555-555555555555";
const REV = "66666666-6666-4666-8666-666666666666";
let counter = 0;
const posted = (type: string) => app.posts.filter((post) => post.type === type).map((post) => post.payload as any);
async function answer(type: string, requestId: string) {
  for (let i = 0; i < 400 && !posted(type).some((payload) => payload.requestId === requestId); i += 1) await app.settle(50);
  const found = posted(type).find((payload) => payload.requestId === requestId);
  if (!found) throw new Error(`no ${type} for ${requestId}`);
  return found;
}
async function extract(groupId: string) {
  const requestId = `x${(counter += 1)}`;
  const token = `SafetyToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWx`;
  app.send("linked.extract", { requestId, groupId, uploadToken: token, fileIdentity: { documentId: NEW, revisionId: REV } });
  return { requestId, token, result: await answer("linked.extracted", requestId) };
}
async function open(bytes: Uint8Array) {
  const requestId = `o${(counter += 1)}`;
  const token = `SafetyOpen${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWxYz`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`) ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } }) : before(input, init))) as typeof fetch;
  app.send("linked.open", { requestId, file: { kind: "file", documentId: NEW, fileName: "Group.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
  const opened = await answer("linked.opened", requestId);
  globalThis.fetch = before;
  expect(opened.status).toBe("ok");
  return requestId;
}
async function apply(groupId: string, extractId: string, opened: string) {
  const requestId = `a${(counter += 1)}`;
  app.send("linked.apply", { requestId, opened, operation: { kind: "convert", groupId, extract: extractId } });
  const result = await answer("linked.result", requestId);
  await app.settle(600);
  return result;
}
const project = async () => importLylProject((await app.save()).bytes);
const shapesNow = async () => (await project()).shapes as WorkplaneShape[];

/** A document as the editor itself makes it: boxes, grouped and bundled with its own commands, then read back as shapes. */
async function built(withBundle: boolean): Promise<WorkplaneShape[]> {
  app = await App.open([box("A"), box("B", { x: 15, height: 12 }), box("C", { x: 60, z: 25 })]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
  app.select("A", "B");
  await app.settle(400);
  app.send("ribbon.invoke", { toolId: "group" });
  await app.settle(3000);
  if (withBundle) {
    const group = (await shapesNow()).find((shape) => shape.groupedShapes?.length)!;
    app.select(group.id, "C");
    await app.settle(400);
    app.send("ribbon.invoke", { toolId: "bundle" });
    await app.settle(3000);
  }
  const shapes = await shapesNow();
  app.close();
  return shapes;
}
async function openWith(shapes: WorkplaneShape[], notes: WorkplaneNote[] = [], tape?: unknown) {
  app = await App.openBytes(await exportLylProject({
    identity: "hundchen", writerVersion: "convert", projectId: "parent", projectName: "Parent", createdAt: 1, modifiedAt: 1, shapes, notes, ...(tape ? { tapeMeasurements: tape as never } : {}),
    history: [editorHistoryEntry(shapes, [], notes)], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    fileIdentity: { documentId: PARENT, revisionId: REV, ancestors: [] },
  } as never));
}
const theGroup = (shapes: WorkplaneShape[]) => shapes.find((shape) => shape.groupedShapes?.length && shape.groupOperation !== "bundle")!;
const theBundle = (shapes: WorkplaneShape[]) => shapes.find((shape) => shape.groupOperation === "bundle")!;

describe("what is decided before a file is written", () => {
  it("a locked part beside the group, in its bundle: an accepted extraction can be applied", async () => {
    const shapes = await built(true);
    const bundle = theBundle(shapes);
    const group = theGroup(bundle.groupedShapes!);
    await openWith(shapes.map((shape) => (shape === bundle ? { ...bundle, groupedShapes: bundle.groupedShapes!.map((part) => (part.id === group.id ? part : { ...part, locked: true })) } : shape)));
    const { requestId, token, result } = await extract(group.id);
    if (result.status === "refused") {
      expect(result.reason).toBe("ineligible");
      expect(app.uploaded(token).byteLength).toBe(0);
      return;
    }
    expect(await apply(group.id, requestId, await open(app.uploaded(token)))).toMatchObject({ outcome: "applied" });
  }, 240_000);

  it("a locked part inside the group: an accepted extraction can be applied, and the part is locked in the new document", async () => {
    const shapes = await built(false);
    const group = theGroup(shapes);
    await openWith(shapes.map((shape) => (shape === group ? { ...group, groupedShapes: group.groupedShapes!.map((part, at) => (at === 0 ? { ...part, locked: true } : part)) } : shape)));
    const { requestId, token, result } = await extract(group.id);
    if (result.status === "refused") {
      expect(result.reason).toBe("ineligible");
      expect(app.uploaded(token).byteLength).toBe(0);
      return;
    }
    const written = (await importLylProject(app.uploaded(token))).shapes as WorkplaneShape[];
    expect(written[0].groupedShapes![0].locked).toBe(true);
    expect(await apply(group.id, requestId, await open(app.uploaded(token)))).toMatchObject({ outcome: "applied" });
  }, 240_000);
});

describe("a tape measurement fixed to the group", () => {
  // Only the group itself here: the editor does not keep a tape fixed to a part once the part is inside a closed group (the pure rule for that is in the unit tests).
  it("refuses the conversion in words, writes nothing, and leaves the measurement unchanged", async () => {
    const shapes = await built(false);
    const group = theGroup(shapes);
    const tape = {
      points: [
        { id: "p1", x: 0, y: 10, z: 0, attachment: { shapeId: group.id, normalized: [0, 0.5, 0] } },
        { id: "p2", x: 80, y: 0, z: 40 },
      ],
      segments: [{ id: "s1", startId: "p1", endId: "p2" }],
    };
    await openWith(shapes, [], tape);
    const before = ((await project()) as any).tapeMeasurements;
    expect(before?.points).toHaveLength(2);
    app.inspectorShown();
    app.select(group.id);
    await app.settle(800);
    const row = app.row(group.id, "convertToLinked");
    expect(row.enabled).toBe(false);
    expect(row.hint).toBe("A tape measurement is attached to this group, something in it or its bundle, and converting could not keep that measurement as it is. Remove the measurement first, then convert.");
    const { token, result } = await extract(group.id);
    expect(result).toMatchObject({ status: "refused", reason: "ineligible", problem: "tape" });
    expect(app.uploaded(token).byteLength).toBe(0);
    expect(theGroup(await shapesNow()).id).toBe(group.id);
    expect(((await project()) as any).tapeMeasurements).toEqual(before);
  }, 240_000);
});

describe("a cancel", () => {
  it("that arrives after the extraction has answered withdraws it: the replacement is refused", async () => {
    const shapes = await built(false);
    const group = theGroup(shapes);
    await openWith(shapes);
    const { requestId, token, result } = await extract(group.id);
    expect(result.status).toBe("ok");
    const opened = await open(app.uploaded(token));
    app.send("linked.extractCancel", { requestId });
    await app.settle(300);
    expect(await apply(group.id, requestId, opened)).toMatchObject({ outcome: "refused", reason: "stale" });
    expect(theGroup(await shapesNow()).id).toBe(group.id);
  }, 240_000);
});

describe("a note put on a part before the part was grouped", () => {
  it("is pinned to the group by the editor's Group command, so it counts as a note on the group: it stays in the parent, on the linked object", async () => {
    const note = { id: "n-wall", text: "check this wall", x: 0, y: 22, z: 0, anchor: { shapeId: "A", normalized: [0, 0.5, 0] } } as unknown as WorkplaneNote;
    await openWith([box("A"), box("B", { x: 15, height: 12 })], [note]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    app.select("A", "B");
    await app.settle(400);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(3000);
    const grouped = await project() as any;
    const group = theGroup(grouped.shapes);
    expect(grouped.notes.map((entry: WorkplaneNote) => [entry.id, entry.anchor?.shapeId])).toEqual([["n-wall", group.id]]);
    const { requestId, token, result } = await extract(group.id);
    expect(result).toMatchObject({ status: "ok", notesTransferred: 0 });
    expect(await apply(group.id, requestId, await open(app.uploaded(token)))).toMatchObject({ outcome: "applied" });
    expect(((await project()) as any).notes.map((entry: WorkplaneNote) => [entry.id, entry.anchor?.shapeId])).toEqual([["n-wall", group.id]]);
  }, 240_000);
});

describe("what must not move", () => {
  it("a note pinned to the bundle stays at the same physical spot when a group in the bundle is converted", async () => {
    const shapes = await built(true);
    const bundle = theBundle(shapes);
    const group = theGroup(bundle.groupedShapes!);
    // A bundle whose recorded box is 10 mm wider than what its parts occupy, so that re-framing it around the instance changes the box a pin is measured against.
    const grown = { ...bundle, width: bundle.width + 10, size: bundle.width + 10, groupedBaseWidth: (bundle.groupedBaseWidth ?? bundle.width) + 10 };
    const note = { id: "n-bundle", text: "on the bundle", x: 0, y: 0, z: 0, anchor: { shapeId: bundle.id, normalized: [0.4, 0.3, -0.2] } } as WorkplaneNote;
    await openWith(shapes.map((shape) => (shape === bundle ? grown : shape)), [note]);
    const before = theBundle(await shapesNow());
    const spotBefore = noteAnchorWorld(before, ((await project()) as any).notes[0].anchor.normalized);
    const { requestId, token, result } = await extract(group.id);
    expect(result.status).toBe("ok");
    expect(await apply(group.id, requestId, await open(app.uploaded(token)))).toMatchObject({ outcome: "applied" });
    const after = theBundle(await shapesNow());
    const box_ = (shape: WorkplaneShape) => [shape.width, shape.height, shape.depth, shape.x, shape.z].map((value) => Math.round(value * 1000) / 1000);
    process.stdout.write(`bundle box before ${box_(before)} after ${box_(after)}\n`);
    const spotAfter = noteAnchorWorld(after, ((await project()) as any).notes[0].anchor.normalized);
    for (const axis of ["x", "y", "z"] as const) expect(spotAfter[axis], axis).toBeCloseTo(spotBefore[axis], 3);
  }, 240_000);
});
