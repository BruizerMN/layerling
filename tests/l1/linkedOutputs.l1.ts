// @vitest-environment jsdom
/*
 * LSO fidelity of the other outputs, end to end in the real editor: STL, OBJ and the drawing (views and bores) of a linked copy standing at the origin against what its source itself writes.
 *
 * The 2D outputs (SVG top view, DXF) are not here: their outline code loads a module by URL, which this jsdom runner cannot do.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { WorkplaneShape } from "@/types/layerling";
import { App, box } from "./harness";
import { readLinkedFile } from "@/lib/lylProject";

let app: App | null = null;
// The export is the editor's own, asked for over the development bridge the harness answers.
beforeAll(() => { App.mcp = true; });
afterEach(() => { app?.close(); app = null; });

const SOURCE = "33333333-3333-4333-8333-333333333333";
const REVISION = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Mesh = { corners: number[][] }[];

const bytesOf = (data: { base64: string }) => Uint8Array.from(Buffer.from(data.base64, "base64"));

/** Binary STL (or ASCII) as triangles. */
function stlTriangles(bytes: Uint8Array): Mesh {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  if (bytes.byteLength !== 84 + 50 * count) {
    const numbers = [...new TextDecoder().decode(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
    return Array.from({ length: numbers.length / 3 }, (_, i) => ({ corners: numbers.slice(i * 3, i * 3 + 3) }));
  }
  return Array.from({ length: count }, (_, i) => ({ corners: [0, 1, 2].map((k) => [0, 1, 2].map((axis) => view.getFloat32(84 + i * 50 + 12 + k * 12 + axis * 4, true))) }));
}

/** An OBJ's faces as triangles (fans), all objects together. */
function objTriangles(bytes: Uint8Array): Mesh {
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

/** Extent, surface area and enclosed volume: the same however the surfaces are cut into triangles. */
function measure(list: Mesh) {
  const extent = [0, 1, 2].flatMap((axis) => {
    let [low, high] = [Infinity, -Infinity];
    for (const { corners } of list) for (const corner of corners) { low = Math.min(low, corner[axis]); high = Math.max(high, corner[axis]); }
    return [low, high];
  });
  let area = 0;
  let volume = 0;
  for (const { corners: [a, b, c] } of list) {
    const u = b.map((value, i) => value - a[i]);
    const v = c.map((value, i) => value - a[i]);
    area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return { extent, area, volume, count: list.length };
}

type Outputs = { stl: Mesh; obj: Mesh; drawing: Record<string, any> };

async function outputs(running: App): Promise<Outputs> {
  const ask = async (action: string, params: Record<string, unknown>) => {
    const answer = await running.mcp(action, params);
    if (!answer.ok) throw new Error(`${action} ${JSON.stringify(params)}: ${answer.error}`);
    return answer.data;
  };
  const [stl, obj, drawing] = await Promise.all([
    ask("export_mesh", { format: "stl" }), ask("export_mesh", { format: "obj" }), ask("export_drawing", { format: "svg" }),
  ]);
  return { stl: stlTriangles(bytesOf(stl)), obj: objTriangles(bytesOf(obj)), drawing };
}

function expectSame(copy: Outputs, source: Outputs) {
  for (const kind of ["stl", "obj"] as const) {
    const [a, b] = [measure(copy[kind]), measure(source[kind])];
    expect(b.count, `${kind} has triangles`).toBeGreaterThan(0);
    a.extent.forEach((value, i) => expect(Math.abs(value - b.extent[i]), `${kind} extent ${i}: ${value} against ${b.extent[i]}`).toBeLessThan(1e-2));
    expect(Math.abs(a.area - b.area), `${kind} area ${a.area} against ${b.area}`).toBeLessThan(Math.max(0.05, b.area * 1e-4));
    expect(Math.abs(a.volume - b.volume), `${kind} volume ${a.volume} against ${b.volume}`).toBeLessThan(Math.max(0.05, Math.abs(b.volume) * 1e-4));
  }
  // The drawing: the sheet, each view's size, and every round bore with its place.
  const sheet = (d: Record<string, any>) => ({ sheet: d.sheet, widthMm: d.widthMm, heightMm: d.heightMm, views: d.views.map((v: any) => [v.name, v.widthMm, v.heightMm, v.bores]), bores: d.bores.map((r: any) => [r.view, r.diameterMm, r.xMm, r.yMm]) });
  expect(sheet(copy.drawing)).toEqual(sheet(source.drawing));
}

async function group(running: App, ids: string[], toolId: "group" | "bundle" = "group") {
  running.send("ribbon.native", { enabled: true });
  await running.settle(400);
  running.select(...ids);
  await running.settle(400);
  running.send("ribbon.invoke", { toolId });
  await running.settle(3000);
}

async function sourceDocument(shapes: WorkplaneShape[], arrange: (running: App) => Promise<void> = async () => undefined, revision = 1) {
  app = await App.open(shapes);
  await app.settle(800);
  await arrange(app);
  const looks = await outputs(app);
  const identity = { documentId: SOURCE, revisionId: REVISION(revision), ancestors: Array.from({ length: revision - 1 }, (_, i) => REVISION(revision - 1 - i)) };
  const { bytes } = await app.save("save", identity as never);
  app.close();
  app = null;
  return { looks, bytes };
}

let counter = 0;
const answerTo = async (type: string, requestId: string) => {
  const find = () => app!.posts.filter((post) => post.type === type).map((post) => post.payload as any).find((payload) => payload.requestId === requestId);
  for (let i = 0; i < 400 && !find(); i += 1) await app!.settle(50);
  return find();
};

async function hand(bytes: Uint8Array) {
  const requestId = `o${(counter += 1)}`;
  const token = `FidelityToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrSt`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`)
    ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } })
    : before(input, init))) as typeof fetch;
  app!.send("linked.open", { requestId, file: { kind: "file", documentId: SOURCE, fileName: "S.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
  const opened = await answerTo("linked.opened", requestId);
  globalThis.fetch = before;
  return { requestId, opened };
}

async function apply(operation: Record<string, unknown>, opened: string) {
  const requestId = `a${(counter += 1)}`;
  app!.send("linked.apply", { requestId, operation, opened });
  const result = await answerTo("linked.result", requestId);
  await app!.settle(800);
  return result;
}

/** A document holding one linked instance of `bytes` at the origin, and nothing else that exports. */
async function linkedDocument(bytes: Uint8Array) {
  app = await App.open([box("Hidden", { hidden: true } as never)]);
  const { requestId, opened } = await hand(bytes);
  expect(opened.status).toBe("ok");
  const result = await apply({ kind: "insert", name: "Linked" }, requestId);
  expect(result.outcome).toBe("applied");
  return { opened, link: result.link as string };
}

async function roundTrip(shapes: WorkplaneShape[], arrange?: (running: App) => Promise<void>) {
  const source = await sourceDocument(shapes, arrange);
  const { opened } = await linkedDocument(source.bytes);
  return { source, copy: await outputs(app!), opened };
}

const cube = (id: string, patch: Partial<WorkplaneShape>) => box(id, { width: 10, depth: 10, height: 10, size: 10, elevation: 0, x: 0, z: 0, color: "#d41721", ...patch } as never);

describe("a linked copy writes the outputs its source writes", () => {
  it("a plate with a round through-hole, a second colour and a turned wedge: STL, OBJ and the drawing", async () => {
    const { source, copy } = await roundTrip(
      [cube("A", { width: 40, depth: 40, size: 40, height: 12 }), box("H", { kind: "cylinder", hole: true, width: 12, depth: 12, size: 12, height: 40, elevation: -5 } as never), cube("B", { x: 45, color: "#0098c7" }), box("W", { kind: "wedge", x: -45, color: "#6e2786", rotation: 25 } as never)],
      async (running) => { await group(running, ["A", "H"]); },
    );
    expectSame(copy, source.looks);
    expect(source.looks.drawing.views.length).toBeGreaterThan(0);
  }, 180_000);

  it("a body that floats above the others stays where it is, also in the publication of a document that links it (it used to be lowered to the base)", async () => {
    const { source, copy } = await roundTrip([cube("A", { width: 30, depth: 30, size: 30, height: 10 }), cube("B", { width: 8, depth: 8, size: 8, height: 8, elevation: 40, color: "#0098c7" })]);
    expectSame(copy, source.looks);
    // What a third document that links this one would show: the publication of the linking document.
    const saved = await app!.save("save", { documentId: SOURCE.replace(/3/g, "4"), revisionId: REVISION(9), ancestors: [] } as never);
    const published = await readLinkedFile(saved.bytes);
    expect(published.status).toBe("ok");
    expect((published as { version: { bounds: { max: number[] } } }).version.bounds.max[1]).toBeCloseTo(48, 2);
  }, 180_000);

  it("a link of a link, held in a bundle", async () => {
    const inner = await sourceDocument([cube("I", { width: 16, depth: 16, size: 16, height: 16 }), box("C", { kind: "cylinder", x: 22, color: "#0098c7" } as never)]);
    app = await App.open([box("Hidden", { hidden: true } as never)]);
    const { requestId } = await hand(inner.bytes);
    expect((await apply({ kind: "insert", name: "Inner" }, requestId)).outcome).toBe("applied");
    const middle = await outputs(app);
    const identity = { documentId: SOURCE, revisionId: REVISION(2), ancestors: [REVISION(1)] };
    const { bytes } = await app.save("save", identity as never);
    app.close();
    app = null;
    await linkedDocument(bytes);
    expectSame(await outputs(app!), middle);
  }, 180_000);
});
