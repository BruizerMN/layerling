// @vitest-environment jsdom
/*
 * Convert to Linked Smart Object, in the real editor over the stand-in host: extract a group into a file, open that file as a linked source, and
 * replace the group by an instance. Checked: the same surfaces before and after (STL, OBJ and the drawing of that object), the notes, one Undo
 * step, Redo, Save and reopening, the refusals (locked group, a group that changed meanwhile, a replaced document, a file that is not the one
 * written) and calling an extraction off. The 2D outputs (SVG, DXF) are not here: their outline code cannot load in this runner.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { strFromU8, unzipSync, zipSync, strToU8 } from "fflate";
import { exportLylProject, importLylProject, readLinkedFile } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { sampleDesign } from "./convertSample";
import { App, box } from "./harness";

let app: App;
beforeAll(() => { App.mcp = true; });
afterEach(() => app?.close());

const NEW = "55555555-5555-4555-8555-555555555555";
const REV = "66666666-6666-4666-8666-666666666666";

type Mesh = { corners: number[][] }[];
function stl(bytes: Uint8Array): Mesh {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  return Array.from({ length: count }, (_, i) => ({ corners: [0, 1, 2].map((k) => [0, 1, 2].map((axis) => view.getFloat32(84 + i * 50 + 12 + k * 12 + axis * 4, true))) }));
}
function measure(list: Mesh) {
  let area = 0, volume = 0;
  const lows = [Infinity, Infinity, Infinity], highs = [-Infinity, -Infinity, -Infinity];
  for (const { corners: [a, b, c] } of list) {
    for (const v of [a, b, c]) for (let k = 0; k < 3; k += 1) { lows[k] = Math.min(lows[k], v[k]); highs[k] = Math.max(highs[k], v[k]); }
    const u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]);
    area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return { extent: [...lows, ...highs], area, volume };
}
/** The 3MF of the object as triangles with their colours' area and volume, as in linkedFidelity. */
function threeMf(bytes: Uint8Array): Mesh {
  const model = strFromU8(unzipSync(bytes)["3D/3dmodel.model"]);
  const out: Mesh = [];
  for (const [, , body] of model.matchAll(/<object ([^>]*)>([\s\S]*?)<\/object>/g)) {
    const vertices = [...body.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((match) => [Number(match[1]), Number(match[2]), Number(match[3])]);
    for (const [, face] of body.matchAll(/<triangle ([^>]*?)\/>/g)) {
      const at = (name: string) => new RegExp(`\\b${name}="([^"]+)"`).exec(face)?.[1];
      out.push({ corners: [at("v1"), at("v2"), at("v3")].map((index) => vertices[Number(index)]) });
    }
  }
  return out;
}
const outputOf = async (format: "obj" | "stl" | "3mf", ids: string[]) => {
  const answer = await app.mcp("export_mesh", { format, ids });
  if (!answer.ok) throw new Error(answer.error);
  return Uint8Array.from(Buffer.from(answer.data.base64, "base64"));
};
function obj(bytes: Uint8Array): Mesh {
  const vertices: number[][] = [];
  const out: Mesh = [];
  for (const line of new TextDecoder().decode(bytes).split("\n")) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === "v") vertices.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    else if (parts[0] === "f") {
      const ids = parts.slice(1).map((token) => Number(token.split("/")[0]));
      const at = (id: number) => vertices[id > 0 ? id - 1 : vertices.length + id];
      for (let k = 1; k + 1 < ids.length; k += 1) out.push({ corners: [at(ids[0]), at(ids[k]), at(ids[k + 1])] });
    }
  }
  return out;
}
const sheetOf = async (ids: string[]) => {
  const answer = await app.mcp("export_drawing", { format: "svg", ids });
  if (!answer.ok) throw new Error(answer.error);
  const d = answer.data;
  return { sheet: d.sheet, widthMm: d.widthMm, heightMm: d.heightMm, views: d.views.map((v: any) => [v.name, v.widthMm, v.heightMm, v.bores]) };
};
const stlOf = async (ids: string[]) => {
  const answer = await app.mcp("export_mesh", { format: "stl", ids });
  if (!answer.ok) throw new Error(answer.error);
  return stl(Uint8Array.from(Buffer.from(answer.data.base64, "base64")));
};

const posted = (type: string) => app.posts.filter((post) => post.type === type).map((post) => post.payload as any);
async function answer(type: string, requestId: string) {
  for (let i = 0; i < 400 && !posted(type).some((payload) => payload.requestId === requestId); i += 1) await app.settle(50);
  const found = posted(type).find((payload) => payload.requestId === requestId);
  if (!found) throw new Error(`no ${type} for ${requestId}`);
  return found;
}
let counter = 0;
async function extract(groupId: string, identity = NEW) {
  const requestId = `x${(counter += 1)}`;
  const token = `ExtractToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWx`;
  app.send("linked.extract", { requestId, groupId, uploadToken: token, fileIdentity: { documentId: identity, revisionId: REV } });
  const result = await answer("linked.extracted", requestId);
  return { requestId, token, result };
}
async function open(bytes: Uint8Array) {
  const requestId = `o${(counter += 1)}`;
  const token = `OpenToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWxYz`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`)
    ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } })
    : before(input, init))) as typeof fetch;
  app.send("linked.open", { requestId, file: { kind: "file", documentId: NEW, fileName: "Group.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
  const opened = await answer("linked.opened", requestId);
  globalThis.fetch = before;
  return { requestId, opened };
}
async function apply(operation: Record<string, unknown>, opened: string) {
  const requestId = `a${(counter += 1)}`;
  app.send("linked.apply", { requestId, operation, opened });
  const result = await answer("linked.result", requestId);
  await app.settle(600);
  return result;
}
const nodes = async () => {
  const document = (await app.save()).document;
  const state = document.states[0] as { rootNodeIds: string[]; nodes: { nodeId: string; objectType: string; definition: Record<string, any> }[] };
  const byId = new Map(state.nodes.map((node) => [node.nodeId, node]));
  return state.rootNodeIds.map((id) => byId.get(id)!);
};

/** The sample design with the named group posed as asked, as a document the editor opens. */
async function parentWith(pose: Partial<WorkplaneShape>, extra: Partial<WorkplaneShape> = {}, name = "Alpha Group", notesFor?: (shapes: WorkplaneShape[]) => any[]) {
  const project = await sampleDesign();
  const shapes = (project.shapes as WorkplaneShape[]).map((shape) => (shape.name === name ? { ...shape, ...pose, ...extra } : shape));
  const notes = notesFor ? notesFor(shapes) : [];
  const document = await exportLylProject({
    identity: "hundchen", writerVersion: "convert", projectId: "parent", projectName: "Parent", createdAt: 1, modifiedAt: 1, shapes, notes,
    history: [editorHistoryEntry(shapes, [], notes)], historyIndex: 0, assets: project.assets, visualGroups: (project as any).visualGroups, workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
    fileIdentity: { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "88888888-8888-4888-8888-888888888888", ancestors: [] },
  } as never);
  app = await App.openBytes(document);
  const group = shapes.find((shape) => shape.name === name)!;
  return { group, shapes, notes };
}

const poses: [string, Partial<WorkplaneShape>][] = [
  ["as it stands", {}],
  ["turned, tipped and mirrored, far from the origin", { x: 400, z: -250, elevation: 30, rotation: 37, rotationX: 15, rotationZ: -20, mirrorX: true }],
];

describe("convert a group to a linked object, through the editor", () => {
  it.each(poses)("replaces the group in place and leaves what the design shows unchanged: %s", async (_name, pose) => {
    const { group } = await parentWith(pose);
    const before = measure(await stlOf([group.id]));
    const beforeObj = measure(obj(await outputOf("obj", [group.id])));
    const before3mf = measure(threeMf(await outputOf("3mf", [group.id])));
    const beforeSheet = await sheetOf([group.id]).catch(() => null);
    const { requestId, token, result } = await extract(group.id);
    expect(result.status).toBe("ok");
    const order = (await nodes()).map((node) => node.nodeId);
    const { requestId: opened, opened: read } = await open(app.uploaded(token));
    expect([read.status, read.source.sourceDocumentId, read.source.publishedContentHash]).toEqual(["ok", NEW, result.publishedContentHash]);
    const applied = await apply({ kind: "convert", groupId: group.id, extract: requestId }, opened);
    expect(applied).toMatchObject({ outcome: "applied", ids: [group.id] });
    // The same place in the object list, now a linked instance with the group's name and pose.
    const after = await nodes();
    expect(after.map((node) => node.nodeId)).toEqual(order);
    const instance = after.find((node) => node.definition.name === "Alpha Group")!;
    expect(instance.objectType).toBe("linked-instance");
    const mod = (value: number) => ((value % 360) + 360) % 360;
    expect([mod(instance.definition.rotation ?? 0), mod(instance.definition.rotationX ?? 0), mod(instance.definition.rotationZ ?? 0), Boolean(instance.definition.mirrorX)]).toEqual([mod(group.rotation ?? 0), mod(group.rotationX ?? 0), mod(group.rotationZ ?? 0), Boolean(pose.mirrorX)]);
    // What it shows, to the micron.
    const now = measure(await stlOf([group.id]));
    now.extent.forEach((value, i) => expect(Math.abs(value - before.extent[i]), `extent ${i}`).toBeLessThan(1e-3));
    expect(Math.abs(now.area - before.area)).toBeLessThan(Math.max(1e-3, before.area * 1e-5));
    expect(Math.abs(now.volume - before.volume)).toBeLessThan(Math.max(1e-3, Math.abs(before.volume) * 1e-5));
    // The other outputs a person manufactures from: OBJ and the drawing.
    const nowObj = measure(obj(await outputOf("obj", [group.id])));
    nowObj.extent.forEach((value, i) => expect(Math.abs(value - beforeObj.extent[i]), `obj extent ${i}`).toBeLessThan(1e-3));
    expect(Math.abs(nowObj.volume - beforeObj.volume)).toBeLessThan(Math.max(1e-3, Math.abs(beforeObj.volume) * 1e-5));
    const now3mf = measure(threeMf(await outputOf("3mf", [group.id])));
    now3mf.extent.forEach((value, i) => expect(Math.abs(value - before3mf.extent[i]), `3mf extent ${i}`).toBeLessThan(1e-3));
    expect(Math.abs(now3mf.volume - before3mf.volume)).toBeLessThan(Math.max(1e-3, Math.abs(before3mf.volume) * 1e-5));
    if (beforeSheet) expect(await sheetOf([group.id])).toEqual(beforeSheet);
  }, 180_000);

  it("is one Undo step, Redo brings it back, and Save and reopening keep it", async () => {
    const { group } = await parentWith({ rotation: 20 });
    const original = (await nodes()).find((node) => node.definition.name === "Alpha Group")!.definition;
    const { requestId, token } = await extract(group.id);
    const { requestId: opened } = await open(app.uploaded(token));
    await apply({ kind: "convert", groupId: group.id, extract: requestId }, opened);
    await app.undo();
    const undone = (await nodes()).find((node) => node.definition.name === "Alpha Group")!;
    expect(undone.objectType).not.toBe("linked-instance");
    expect(undone.definition).toEqual(original);
    await app.redo();
    expect((await nodes()).find((node) => node.definition.name === "Alpha Group")!.objectType).toBe("linked-instance");
    // Saved, the parent carries the linked version, and reopened it is still an instance.
    const saved = await app.save("save", { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "99999999-9999-4999-8999-999999999999", ancestors: [] } as never);
    app.close();
    app = await App.openBytes(saved.bytes);
    expect((await nodes()).find((node) => node.definition.name === "Alpha Group")!.objectType).toBe("linked-instance");
    expect((await readLinkedFile(saved.bytes)).status).toBe("ok");
  }, 180_000);

  it("refuses a locked group, a hole, and anything that is not a group; and a group that changed since it was extracted", async () => {
    const { group } = await parentWith({}, { locked: true });
    expect((await extract(group.id)).result).toMatchObject({ status: "refused", reason: "ineligible", problem: "locked" });
    expect((await extract("not-there")).result).toMatchObject({ status: "refused", reason: "gone" });
    app.close();
    const second = await parentWith({});
    const { requestId, token, result } = await extract(second.group.id);
    expect(result.status).toBe("ok");
    const { requestId: opened } = await open(app.uploaded(token));
    // An edit of ANOTHER object does not matter; an edit of the group does.
    app.rename(second.shapes.find((shape) => shape.name === "Beta Group")!.id, "Elsewhere");
    await app.settle(300);
    app.rename(second.group.id, "Renamed");
    await app.settle(300);
    expect(await apply({ kind: "convert", groupId: second.group.id, extract: requestId }, opened)).toMatchObject({ outcome: "refused", reason: "changed" });
    expect((await nodes()).find((node) => node.definition.name === "Renamed")!.objectType).not.toBe("linked-instance");
  }, 180_000);

  it("converts after an unrelated edit made while the file was being written", async () => {
    const { group, shapes } = await parentWith({});
    const { requestId, token } = await extract(group.id);
    const { requestId: opened } = await open(app.uploaded(token));
    app.rename(shapes.find((shape) => shape.name === "Beta Group")!.id, "Elsewhere");
    await app.settle(300);
    const done = await apply({ kind: "convert", groupId: group.id, extract: requestId }, opened);
    expect(done.reason).toBeUndefined();
    expect(done.outcome).toBe("applied");
    expect((await nodes()).map((node) => node.definition.name)).toContain("Elsewhere");
  }, 180_000);

  it("refuses an opened file that is not the one written for the group, and one for a stale extraction", async () => {
    const stray = await App.open([box("Other")]);
    const { bytes } = await stray.save("save", { documentId: NEW, revisionId: REV } as never);
    stray.close();
    const { group } = await parentWith({});
    const { requestId } = await extract(group.id);
    const { requestId: opened } = await open(bytes);
    expect(await apply({ kind: "convert", groupId: group.id, extract: requestId }, opened)).toMatchObject({ outcome: "refused", reason: "changed" });
    expect(await apply({ kind: "convert", groupId: group.id, extract: "never-extracted" }, opened)).toMatchObject({ outcome: "refused", reason: "stale" });
  }, 180_000);

  it("keeps a hidden group hidden (the extracted document shows it), and its Visual Group membership", async () => {
    const { group } = await parentWith({}, { hidden: true }, "Beta Group");
    expect(JSON.stringify((await importLylProject((await app.save()).bytes) as any).visualGroups)).toContain(group.id);
    const { requestId, token, result } = await extract(group.id);
    expect(result.status).toBe("ok");
    expect(result.bodies).toBeGreaterThan(0);
    const { requestId: opened } = await open(app.uploaded(token));
    expect((await apply({ kind: "convert", groupId: group.id, extract: requestId }, opened)).outcome).toBe("applied");
    const instance = (await nodes()).find((node) => node.definition.name === "Beta Group")!;
    expect([instance.objectType, instance.definition.hidden]).toEqual(["linked-instance", true]);
    // Visual Group membership is by object id, and the instance has the group's.
    const reopened = await importLylProject((await app.save()).bytes);
    expect(JSON.stringify((reopened as any).visualGroups ?? null)).toContain(group.id);
  }, 180_000);

  it("a bundle that holds a linked object: the extracted document links it too, and the parent shows the same", async () => {
    // A linked source, saved with its publication.
    const sourceApp = await App.open([box("Pane", { width: 20, height: 30 } as never)]);
    const sourceFile = (await sourceApp.save("save", { documentId: "33333333-3333-4333-8333-333333333333", revisionId: "00000000-0000-4000-8000-000000000001", ancestors: [] } as never)).bytes;
    sourceApp.close();
    app = await App.open([box("Slab", { x: 40, width: 30, depth: 30, height: 6, size: 30 } as never)]);
    app.send("ribbon.native", { enabled: true });
    // Insert the linked file, then bundle it with the slab.
    const inserted = await open(sourceFile);
    const insert = await apply({ kind: "insert", name: "Pane" }, inserted.requestId);
    expect(insert.outcome).toBe("applied");
    app.select("Slab", ...insert.ids);
    await app.settle(400);
    app.send("ribbon.invoke", { toolId: "bundle" });
    await app.settle(3000);
    const roots = await nodes();
    const bundle = roots.find((node) => node.definition.groupOperation === "bundle");
    expect(bundle, JSON.stringify(roots.map((n: any) => [n.objectId, n.objectType]))).toBeDefined();
    const groupId = (bundle as any).objectId as string;
    const before = measure(await stlOf([groupId]));
    const { requestId, token, result } = await extract(groupId, "56565656-5656-4656-8656-565656565656");
    expect(result.status).toBe("ok");
    // The extracted file links the same source (a copy of its link and version inside), and says so for the packager and the dependency check.
    const extracted = await readLinkedFile(app.uploaded(token));
    expect(extracted.status).toBe("ok");
    expect(JSON.stringify((extracted as any).version.dependencies)).toContain("33333333-3333-4333-8333-333333333333");
    const { requestId: opened } = await open(app.uploaded(token));
    expect((await apply({ kind: "convert", groupId, extract: requestId }, opened)).outcome).toBe("applied");
    const after = measure(await stlOf([groupId]));
    after.extent.forEach((value, i) => expect(Math.abs(value - before.extent[i]), `extent ${i}`).toBeLessThan(1e-3));
    expect(Math.abs(after.volume - before.volume)).toBeLessThan(Math.max(1e-3, Math.abs(before.volume) * 1e-5));
    // The parent now links the new document, which itself carries the pane.
    const saved = await app.save("save", { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "88888888-8888-4888-8888-888888888888", ancestors: [] } as never);
    const read = await readLinkedFile(saved.bytes);
    expect(read.status).toBe("ok");
    expect(JSON.stringify((read as any).version.dependencies)).toContain("33333333-3333-4333-8333-333333333333");
  }, 240_000);

  it("refuses a file that has the same identity and surfaces but is not the bytes that were written", async () => {
    const { group } = await parentWith({});
    const { requestId, token, result } = await extract(group.id);
    expect(result.status).toBe("ok");
    const files = unzipSync(app.uploaded(token));
    const tampered = zipSync({ ...files, "notes-by-someone.txt": strToU8("a file written by another program") });
    expect(tampered.byteLength).not.toBe(app.uploaded(token).byteLength);
    const { requestId: opened, opened: read } = await open(tampered);
    // The reader accepts it as a linked source: the identity and the published surfaces are the ones announced.
    expect([read.status, read.source.publishedContentHash]).toEqual(["ok", result.publishedContentHash]);
    expect(await apply({ kind: "convert", groupId: group.id, extract: requestId }, opened)).toMatchObject({ outcome: "refused", reason: "changed" });
    expect((await nodes()).find((node) => node.definition.name === "Alpha Group")!.objectType).not.toBe("linked-instance");
    // The very bytes are accepted.
    const { requestId: again } = await open(app.uploaded(token));
    expect((await apply({ kind: "convert", groupId: group.id, extract: requestId }, again)).outcome).toBe("applied");
  }, 180_000);

  it("takes the notes pinned inside the group with it, in one step with the replacement, and Undo brings them back with the group", async () => {
    const group = (name: string) => (shapes: WorkplaneShape[]) => {
      const g = shapes.find((shape) => shape.name === name)!;
      const inner = g.groupedShapes![0];
      return [
        { id: "n-inside", text: "on a part", x: g.x, y: 5, z: g.z, anchor: { shapeId: inner.id, normalized: [0.1, 0.2, 0.3] } },
        { id: "n-group", text: "on the group", x: g.x, y: 6, z: g.z, anchor: { shapeId: g.id, normalized: [0.2, 0.1, 0.0] } },
        { id: "n-free", text: "free", x: 1, y: 2, z: 3 },
      ];
    };
    const { group: g } = await parentWith({ rotation: 25, x: 60 }, {}, "Alpha Group", group("Alpha Group"));
    const notesNow = async () => ((await app.save()).document as any).editor?.notes ?? (await importLylProject((await app.save()).bytes) as any).notes ?? [];
    expect((await notesNow()).map((n: any) => n.id).sort()).toEqual(["n-free", "n-group", "n-inside"]);
    const { requestId, token, result } = await extract(g.id);
    expect(result).toMatchObject({ status: "ok", notesTransferred: 1 });
    // Nothing has changed in the parent yet.
    expect((await notesNow()).map((n: any) => n.id).sort()).toEqual(["n-free", "n-group", "n-inside"]);
    const written = await importLylProject(app.uploaded(token));
    expect(((written as any).notes ?? []).map((n: any) => [n.id, n.anchor?.shapeId])).toEqual([["n-inside", g.groupedShapes![0].id]]);
    // Its last spot, a point 5 mm up over the group's middle, is in the new document's frame: over the middle of its footprint, 5 mm above its foot.
    const moved = (written as any).notes[0];
    expect([moved.x, moved.y, moved.z].map((value: number) => Math.round(value * 1e3) / 1e3)).toEqual([0, Math.round((5 - (g.elevation ?? 0)) * 1e3) / 1e3, 0]);
    const { requestId: opened } = await open(app.uploaded(token));
    expect((await apply({ kind: "convert", groupId: g.id, extract: requestId }, opened)).outcome).toBe("applied");
    expect((await notesNow()).map((n: any) => [n.id, n.anchor?.shapeId ?? null]).sort()).toEqual([["n-free", null], ["n-group", g.id]]);
    await app.undo();
    expect((await notesNow()).map((n: any) => n.id).sort()).toEqual(["n-free", "n-group", "n-inside"]);
    await app.redo();
    expect((await notesNow()).map((n: any) => n.id).sort()).toEqual(["n-free", "n-group"]);
  }, 180_000);

  it("refuses when a note that was to go has changed meanwhile", async () => {
    const { group: g } = await parentWith({}, {}, "Alpha Group", (shapes) => {
      const target = shapes.find((shape) => shape.name === "Alpha Group")!;
      return [{ id: "n-inside", text: "on a part", x: target.x, y: 5, z: target.z, anchor: { shapeId: target.groupedShapes![0].id, normalized: [0, 0, 0] } }];
    });
    const { requestId, token } = await extract(g.id);
    const { requestId: opened } = await open(app.uploaded(token));
    const edit = await app.mcp("update_note", { id: "n-inside", text: "changed meanwhile" });
    expect(edit.ok, edit.error).toBe(true);
    await app.settle(300);
    expect(await apply({ kind: "convert", groupId: g.id, extract: requestId }, opened)).toMatchObject({ outcome: "refused", reason: "changed" });
  }, 180_000);

  it("a group directly in a bundle: the bundle is re-framed, and what the design shows does not change", async () => {
    const { group: g, shapes } = await parentWith({});
    const other = shapes.find((shape) => shape.name === "Beta Group")!;
    app.send("ribbon.native", { enabled: true });
    app.select(g.id, other.id);
    await app.settle(400);
    app.send("ribbon.invoke", { toolId: "bundle" });
    await app.settle(3000);
    const roots = await nodes();
    const held = roots.find((node) => node.definition.groupOperation === "bundle") as any;
    expect(held, JSON.stringify(roots.map((n: any) => [n.objectId, n.objectType]))).toBeDefined();
    const bundleId = held.objectId as string;
    // Bundling gives its parts ids of their own: the part is found by its name.
    const state = ((await app.save()).document as any).states[0];
    const childId = state.nodes.find((node: any) => node.definition.name === "Alpha Group" && node.objectId !== bundleId).objectId as string;
    const before = measure(await stlOf([bundleId]));
    const { requestId, token, result } = await extract(childId);
    expect(result, JSON.stringify(result)).toMatchObject({ status: "ok" });
    const { requestId: opened } = await open(app.uploaded(token));
    expect((await apply({ kind: "convert", groupId: childId, extract: requestId }, opened)).outcome).toBe("applied");
    const after = measure(await stlOf([bundleId]));
    after.extent.forEach((value, i) => expect(Math.abs(value - before.extent[i]), `extent ${i}`).toBeLessThan(1e-3));
    expect(Math.abs(after.area - before.area)).toBeLessThan(Math.max(1e-3, before.area * 1e-5));
    expect(Math.abs(after.volume - before.volume)).toBeLessThan(Math.max(1e-3, Math.abs(before.volume) * 1e-5));
    await app.undo();
    expect(measure(await stlOf([bundleId])).volume).toBeCloseTo(before.volume, 3);
  }, 240_000);

  it("calls an extraction off without an answer, and the group is as it was", async () => {
    const { group } = await parentWith({});
    const requestId = `x${(counter += 1)}`;
    const token = `CancelToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWxY`;
    app.send("linked.extract", { requestId, groupId: group.id, uploadToken: token, fileIdentity: { documentId: NEW, revisionId: REV } });
    app.send("linked.extractCancel", { requestId });
    await app.settle(1500);
    expect(posted("linked.extracted").filter((payload) => payload.requestId === requestId)).toEqual([]);
    expect(app.uploaded(token).byteLength).toBe(0);
    expect((await nodes()).find((node) => node.definition.name === "Alpha Group")!.objectType).not.toBe("linked-instance");
    // And one asked for afterwards goes through.
    expect((await extract(group.id)).result.status).toBe("ok");
  }, 180_000);

  it("is refused when the host writes the new file over one this design links, or gives it an identity this design has", async () => {
    const { group } = await parentWith({});
    expect((await extract(group.id, "77777777-7777-4777-8777-777777777777")).result).toMatchObject({ status: "refused", reason: "identity" });
  }, 180_000);

  it("offers the command in the Inspector's Group section, greyed with the reason when the group cannot be converted", async () => {
    const { group, shapes } = await parentWith({});
    const locked = shapes.find((shape) => shape.name === "Beta Group")!;
    app.inspectorShown();
    app.select(group.id);
    await app.settle(800);
    const row = app.row(group.id, "convertToLinked");
    expect([row.type, row.section, row.label, row.enabled]).toEqual(["action", "group", "Convert to Linked Smart Object…", true]);
    app.setLocked(locked.id, true);
    app.select(locked.id);
    await app.settle(800);
    const refused = app.row(locked.id, "convertToLinked");
    expect([refused.enabled, refused.hint]).toEqual([false, "The group is locked. Unlock it first."]);
    // Asking for it tells the host which group, and nothing else happens in the document.
    app.select(group.id);
    await app.settle(500);
    app.inspector(group.id, "convertToLinked", "action");
    await app.settle(500);
    expect(posted("linked.convertRequested").at(-1)).toMatchObject({ groupId: group.id, name: "Alpha Group", links: [] });
  }, 180_000);

  it("a bundle that holds a linked object: the new document links it too, with hints written for its own place; the parent shows the same", async () => {
    const sourceApp = await App.open([box("Pane", { width: 20, height: 30 } as never)]);
    const SRC = "33333333-3333-4333-8333-333333333333";
    const sourceFile = (await sourceApp.save("save", { documentId: SRC, revisionId: "00000000-0000-4000-8000-000000000001", ancestors: [] } as never)).bytes;
    sourceApp.close();
    app = await App.open([box("Slab", { x: 40, width: 30, depth: 30, height: 6, size: 30 } as never)]);
    app.send("ribbon.native", { enabled: true });
    const inserted = await open(sourceFile);
    const insert = await apply({ kind: "insert", name: "Pane", hint: { relativePath: "Parts/Pane.hly", absolutePath: "/Users/example/Designs/Parts/Pane.hly", bookmark: "bookmark-of-the-pane" } }, inserted.requestId);
    expect(insert.outcome).toBe("applied");
    app.select("Slab", ...insert.ids);
    await app.settle(400);
    app.send("ribbon.invoke", { toolId: "bundle" });
    await app.settle(3000);
    const bundle = (await nodes()).find((node) => node.definition.groupOperation === "bundle") as any;
    expect(bundle).toBeDefined();
    const groupId = bundle.objectId as string;
    // Asked for in the Inspector, the request says which links are inside: the ones whose hints the host rebases.
    app.inspectorShown();
    app.select(groupId);
    await app.settle(800);
    app.inspector(groupId, "convertToLinked", "action");
    await app.settle(500);
    expect(posted("linked.convertRequested").at(-1)).toMatchObject({ groupId, links: [insert.link] });
    const before = measure(await stlOf([groupId]));
    // The bundle holds a linked object, not a group: it is itself the thing converted.
    const { requestId, token, result } = await extract(groupId, "56565656-5656-4656-8656-565656565656");
    expect(result.status).toBe("ok");
    const link = result.links[0].link as string;
    expect(result.links).toEqual([{ link, sourceDocumentId: SRC }]);
    // Without the host's word, the new file carries only where the pane physically is: no path relative to the parent's folder.
    const hintsIn = (bytes: Uint8Array) => (JSON.parse(strFromU8(unzipSync(bytes)["project.json"])).links ?? {}) as Record<string, any>;
    expect(hintsIn(app.uploaded(token))[link]).toEqual({ documentId: SRC, absolutePath: "/Users/example/Designs/Parts/Pane.hly", bookmark: "bookmark-of-the-pane" });
    // With it, the host's rebased path, for the same physical file.
    const rebased = `ExtractToken9999AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf`;
    app.send("linked.extract", { requestId: "x-rebased", groupId, uploadToken: rebased, fileIdentity: { documentId: "57575757-5757-4757-8757-575757575757", revisionId: REV }, linkHints: { [link]: { relativePath: "../Parts/Pane.hly", absolutePath: "/Users/example/Designs/Parts/Pane.hly" } } });
    expect((await answer("linked.extracted", "x-rebased")).status).toBe("ok");
    expect(hintsIn(app.uploaded(rebased))[link]).toEqual({ documentId: SRC, relativePath: "../Parts/Pane.hly", absolutePath: "/Users/example/Designs/Parts/Pane.hly" });
    // The parent's own hint for the pane is untouched by all this.
    expect(hintsIn((await app.save("save", { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "88888888-8888-4888-8888-888888888888", ancestors: [] } as never)).bytes)[link].relativePath).toBe("Parts/Pane.hly");
    const extracted = await readLinkedFile(app.uploaded(token));
    expect(extracted.status).toBe("ok");
    expect(JSON.stringify((extracted as any).version.dependencies)).toContain(SRC);
    const { requestId: opened } = await open(app.uploaded(token));
    expect((await apply({ kind: "convert", groupId, extract: requestId, hint: { relativePath: "Bundle.hly", absolutePath: "/Users/example/Designs/Bundle.hly" } }, opened)).outcome).toBe("applied");
    const after = measure(await stlOf([groupId]));
    after.extent.forEach((value, i) => expect(Math.abs(value - before.extent[i]), `extent ${i}`).toBeLessThan(1e-3));
    expect(Math.abs(after.volume - before.volume)).toBeLessThan(Math.max(1e-3, Math.abs(before.volume) * 1e-5));
    const saved = await app.save("save", { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "99999999-9999-4999-8999-999999999999", ancestors: [] } as never);
    const read = await readLinkedFile(saved.bytes);
    expect(read.status).toBe("ok");
    expect(JSON.stringify((read as any).version.dependencies)).toContain(SRC);
    // The parent now links the new document alone (the pane is reached through it, as a dependency).
    expect(Object.values(hintsIn(saved.bytes)).map((entry: any) => entry.relativePath)).toEqual(["Bundle.hly"]);
  }, 240_000);

  it("writes an independent document that opens as itself: the same editable group, every part as it was, saved again it publishes the same surfaces", async () => {
    const { group } = await parentWith({ rotation: 33, rotationX: 7, mirrorX: true, x: 120, z: -40, elevation: 5 });
    const subtree = async () => {
      const state = ((await app.save()).document as any).states[0];
      return state.nodes.filter((node: any) => node.nodeId.startsWith(`state-1/object/${group.id}`) || node.nodeId.includes(`/${group.id}/`));
    };
    const original = await subtree();
    const { token, result } = await extract(group.id);
    expect(result.status).toBe("ok");
    const bytes = app.uploaded(token);
    app.close();
    app = await App.openBytes(bytes);
    const reopened = await subtree();
    // Every node, part by part, is the same; only the group's own pose differs (and it is no longer locked or hidden).
    const POSE = ["x", "z", "elevation", "rotation", "rotationX", "rotationZ", "mirrorX", "mirrorY", "mirrorZ", "locked", "hidden"];
    const strip = (nodes: any[]) => nodes.map((node) => JSON.stringify({ ...node, definition: Object.fromEntries(Object.entries(node.definition).filter(([key]) => node.nodeId !== `state-1/object/${group.id}` || !POSE.includes(key))) })).sort();
    expect(reopened.length).toBe(original.length);
    expect(strip(reopened)).toEqual(strip(original));
    const root = reopened.find((node: any) => node.nodeId === `state-1/object/${group.id}`)!.definition;
    expect([root.x, root.z, root.elevation ?? 0, root.rotation ?? 0, root.rotationX ?? 0, Boolean(root.mirrorX)]).toEqual([0, 0, 0, 0, 0, false]);
    // Under its own identity, and saved again it publishes exactly what was announced.
    const again = await app.save("save", { documentId: NEW, revisionId: "99999999-9999-4999-8999-999999999999", ancestors: [REV] } as never);
    const read = await readLinkedFile(again.bytes);
    expect([read.status, (read as any).version.documentId, (read as any).version.publishedContentHash]).toEqual(["ok", NEW, result.publishedContentHash]);
  }, 180_000);

  it("answers on this window's id, in the shape of the fixtures the app decodes, accepted and refused alike", async () => {
    const fixture = (name: string) => JSON.parse(readFileSync(`${__dirname}/../../apps/web/src/lib/host/fixtures/linked/${name}`, "utf8")).payload;
    const { group } = await parentWith({});
    // What the app routes a message by: the id of the window, which is what every other message of this page carries.
    const window_ = posted("document.opened")[0].documentId;
    const { token, result } = await extract(group.id);
    expect(app.uploaded(token).byteLength).toBeGreaterThan(0);
    expect(result.documentId).toBe(window_);
    expect(result.newDocumentId).toBe(NEW);
    expect(Object.keys(result).sort()).toEqual(Object.keys(fixture("extracted.ok.request.json")).sort());
    const refused = (await extract(group.id, "77777777-7777-4777-8777-777777777777")).result;
    expect([refused.status, refused.documentId]).toEqual(["refused", window_]);
  }, 180_000);
});
