// @vitest-environment jsdom
/*
 * LSO fidelity, end to end in the real editor: a source document is saved (its publication compiled on the way), linked
 * into another document, and both are exported as 3MF. The linked copy standing at the origin must export what the source
 * itself exports: the same extent, and per colour the same surface area and the same enclosed volume.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import type { WorkplaneShape } from "@/types/layerling";
import { App, box } from "./harness";
import { readLinkedFile } from "@/lib/lylProject";
import { instance, version } from "../unit/lso/fixtures";

let app: App | null = null;
// The export is the editor's own, asked for over the development bridge the harness answers.
beforeAll(() => { App.mcp = true; });
afterEach(() => { app?.close(); app = null; });

const SOURCE = "33333333-3333-4333-8333-333333333333";
const REVISION = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Triangle = { color: string; corners: number[][] };

/** Every triangle of a 3MF with the colour it names. */
function triangles(bytes: Uint8Array): Triangle[] {
  const model = strFromU8(unzipSync(bytes)["3D/3dmodel.model"]);
  const groups = new Map<string, string[]>();
  for (const [, id, body] of model.matchAll(/<(?:basematerials|m:colorgroup) id="(\d+)"[^>]*>([\s\S]*?)<\/(?:basematerials|m:colorgroup)>/g)) {
    groups.set(id, [...body.matchAll(/(?:displaycolor|color)="(#[0-9A-Fa-f]{6})/g)].map((match) => match[1].toUpperCase()));
  }
  const out: Triangle[] = [];
  for (const [, attributes, body] of model.matchAll(/<object ([^>]*)>([\s\S]*?)<\/object>/g)) {
    const objectGroup = /pid="(\d+)"/.exec(attributes)?.[1];
    const objectIndex = Number(/pindex="(\d+)"/.exec(attributes)?.[1] ?? 0);
    const vertices = [...body.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((match) => [Number(match[1]), Number(match[2]), Number(match[3])]);
    for (const [, face] of body.matchAll(/<triangle ([^>]*?)\/>/g)) {
      const at = (name: string) => new RegExp(`\\b${name}="([^"]+)"`).exec(face)?.[1];
      const group = at("pid") ?? objectGroup;
      const color = group ? groups.get(group)![Number(at("p1") ?? objectIndex)] : "none";
      out.push({ color, corners: [at("v1"), at("v2"), at("v3")].map((index) => vertices[Number(index)]) });
    }
  }
  return out;
}

/** Extent, and area and signed volume per colour: the same however the surfaces are cut into triangles. */
function measure(list: Triangle[]) {
  const extent = [0, 1, 2].flatMap((axis) => {
    let [low, high] = [Infinity, -Infinity];
    for (const { corners } of list) for (const corner of corners) { low = Math.min(low, corner[axis]); high = Math.max(high, corner[axis]); }
    return [low, high];
  });
  const colors = new Map<string, { area: number; volume: number }>();
  for (const { color, corners: [a, b, c] } of list) {
    const u = b.map((value, i) => value - a[i]);
    const v = c.map((value, i) => value - a[i]);
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const entry = colors.get(color) ?? { area: 0, volume: 0 };
    entry.area += Math.hypot(...cross) / 2;
    entry.volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    colors.set(color, entry);
  }
  return { extent, colors };
}

function expectSame(linked: Triangle[], source: Triangle[], tolerance = 1e-2) {
  const [a, b] = [measure(linked), measure(source)];
  a.extent.forEach((value, i) => expect(Math.abs(value - b.extent[i]), `extent ${i}: ${value} against ${b.extent[i]}`).toBeLessThan(tolerance));
  expect([...a.colors.keys()].sort()).toEqual([...b.colors.keys()].sort());
  for (const [color, entry] of b.colors) {
    const got = a.colors.get(color)!;
    expect(Math.abs(got.area - entry.area), `area of ${color}: ${got.area} against ${entry.area}`).toBeLessThan(Math.max(0.05, entry.area * 1e-4));
    expect(Math.abs(got.volume - entry.volume), `volume of ${color}: ${got.volume} against ${entry.volume}`).toBeLessThan(Math.max(0.05, Math.abs(entry.volume) * 1e-4));
  }
}

async function exported(running: App) {
  const answer = await running.mcp("export_mesh", { format: "3mf" });
  if (!answer.ok) throw new Error(answer.error);
  return triangles(Uint8Array.from(Buffer.from(answer.data.base64, "base64")));
}

/** Groups the named objects in the running editor, as the ribbon does. */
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
  const looks = await exported(app);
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

async function roundTrip(shapes: WorkplaneShape[], arrange?: (running: App) => Promise<void>, tolerance?: number) {
  const source = await sourceDocument(shapes, arrange);
  const { opened } = await linkedDocument(source.bytes);
  const copy = await exported(app!);
  expectSame(copy, source.looks, tolerance);
  return { source, copy, opened };
}

const cube = (id: string, patch: Partial<WorkplaneShape>) => box(id, { width: 10, depth: 10, height: 10, size: 10, elevation: 0, x: 0, z: 0, color: "#d41721", ...patch } as never);
const colours = (list: Triangle[]) => [...new Set(list.map((triangle) => triangle.color))].sort();

describe("a linked copy exports what its source exports", () => {
  it("separate coloured bodies, turned and mirrored", async () => {
    await roundTrip([
      cube("A", { x: -20, rotation: 30 }),
      box("B", { kind: "cylinder", x: 20, color: "#0098c7", rotationX: 20, elevation: 4 } as never),
      box("C", { kind: "wedge", z: 30, color: "#6e2786", mirrorX: true, rotation: 15 } as never),
    ]);
  }, 120_000);

  it("a multicolour cut body and a group around it", async () => {
    const { source } = await roundTrip(
      [cube("A", { x: -4 }), cube("B", { x: 4, color: "#0098c7" }), cube("H", { hole: true, width: 4, depth: 4, size: 4, height: 30 }), cube("C", { x: 30, color: "#6e2786" })],
      async (running) => {
        await group(running, ["A", "B", "H"]);
        const made = (await running.save()).document.states.at(-1).rootNodeIds as string[];
        await group(running, [...made]);
      },
    );
    expect(colours(source.looks).length).toBeGreaterThan(1);
  }, 180_000);

  it("a painted body", async () => {
    const { source } = await roundTrip([cube("P", { width: 20, depth: 20, size: 20, height: 20, paint: [{ mode: "fill", color: "#00ff00", size: [20, 20, 20], point: [0, 20, 0], normal: [0, 1, 0] }] } as never)]);
    expect(colours(source.looks)).toEqual(expect.arrayContaining(["#00FF00"]));
  }, 120_000);

  it("a text body", async () => {
    await roundTrip([box("T", { kind: "text", text: "LSO 1972", width: 60, depth: 12, height: 3, size: 60, x: 5, z: -5, color: "#112233" } as never)]);
  }, 180_000);

  it("small details far from the origin", async () => {
    await roundTrip([
      cube("Fin", { x: 5000, z: -3000, width: 0.2, depth: 12, height: 8 }),
      cube("Pin", { x: 5004.05, z: -3000, width: 0.4, depth: 0.4, size: 0.4, height: 0.3, color: "#0098c7" }),
    ], undefined, 2e-3);
  }, 120_000);

  it("a wall with windows, mullions and columns that run into it", async () => {
    const windows = Array.from({ length: 8 }, (_, i) => cube(`W${i}`, { hole: true, x: -42 + i * 12, width: 7, depth: 20, height: 12, size: 7, elevation: 6 }));
    const mullions = Array.from({ length: 8 }, (_, i) => cube(`M${i}`, { x: -42 + i * 12, width: 0.8, depth: 1.2, height: 12, size: 1.2, elevation: 6, color: "#222222" }));
    await roundTrip(
      [cube("Wall", { width: 100, depth: 4, size: 100, height: 24, color: "#cccccc" }), ...windows, ...mullions,
        box("Col1", { kind: "cylinder", x: -50, width: 8, depth: 8, size: 8, height: 28, color: "#884422" } as never),
        box("Col2", { kind: "cylinder", x: 50, width: 8, depth: 8, size: 8, height: 28, color: "#884422" } as never)],
      async (running) => group(running, ["Wall", ...windows.map((entry) => entry.id)]),
    );
  }, 240_000);

  it("a link of a link whose bodies run into each other, held in a bundle", async () => {
    const inner = await sourceDocument([cube("A", {}), cube("B", { x: 6, color: "#0098c7" }), cube("C", { x: 12 })]);
    app = await App.open([cube("Own", { x: 40, color: "#6e2786" })]);
    const handed = await hand(inner.bytes);
    expect((await apply({ kind: "insert", name: "Inner" }, handed.requestId)).outcome).toBe("applied");
    const looks = await exported(app!);
    const { bytes } = await app!.save("save", { documentId: "55555555-5555-4555-8555-555555555555", revisionId: REVISION(1) } as never);
    app!.close();
    await linkedDocument(bytes);
    expectSame(await exported(app!), looks);
    // And inside a bundle it goes out the same.
    await apply({ kind: "insert", name: "Again", existingLink: undefined }, (await hand(bytes)).requestId);
    const loose = await exported(app!);
    const names = (await app!.save()).document.states.at(-1).rootNodeIds as string[];
    await group(app!, names.slice(1), "bundle");
    expectSame(await exported(app!), loose);
  }, 240_000);

  it("is not exported when the source never published part of it, and says so when the source cannot be checked", async () => {
    const whole = await sourceDocument([cube("A", {}), cube("B", { x: 20 })]);
    // The same file with one body's geometry recorded as never published, hashes made to match.
    const read = await readLinkedFile(whole.bytes);
    if (read.status !== "ok") throw new Error("unavailable");
    const broken = await version([{ at: [-5, 0, -5], size: [10, 10, 10] }, { at: [15, 0, -5], size: [10, 10, 10], geometry: "unavailable" }]);
    app = await App.open([instance(broken, { id: "Window", name: "Window" })]);
    const refused = await app.mcp("export_mesh", { format: "3mf" });
    expect([refused.ok, refused.error]).toEqual([false, expect.stringContaining("Window")]);
    app.close();

    app = await App.open([instance(read.version, { id: "Window", name: "Window", link: "lost" })]);
    expect((await app.mcp("export_mesh", { format: "3mf" })).data.linkedSourcesUnchecked).toBeUndefined();
    app.send("linked.state", { link: "lost", status: "missing" });
    await app.settle(300);
    const answer = await app.mcp("export_mesh", { format: "3mf" });
    expect([answer.ok, answer.data.linkedSourcesUnchecked]).toEqual([true, ["Window"]]);
    // The Inspector says what is wrong, and the file export says it in the person's words.
    app.select("Window");
    app.inspectorShown();
    await app.settle(600);
    expect(JSON.stringify(app.posts.filter((post) => post.type === "inspector.context").at(-1)?.payload)).toContain("linked source file could not be verified");
    // The hatch is for the screen: the file is the same as ever.
    expectSame(triangles(Uint8Array.from(Buffer.from(answer.data.base64, "base64"))), whole.looks);
  }, 180_000);

  it("takes a colour-only change through the editor", async () => {
    const first = await sourceDocument([cube("A", {})]);
    const second = await sourceDocument([cube("A", { color: "#0098c7" })], undefined, 2);
    const { opened, link } = await linkedDocument(first.bytes);
    expectSame(await exported(app!), first.looks);
    const newer = await hand(second.bytes);
    const result = await apply({ kind: "update", link, showing: [opened.source.publishedContentHash], sourceRevisionId: REVISION(2), byPerson: true, establishedSource: true, descends: true }, newer.requestId);
    expect(result.outcome).toBe("applied");
    expectSame(await exported(app!), second.looks);
    await app!.undo();
    expectSame(await exported(app!), first.looks);
  }, 180_000);
});
