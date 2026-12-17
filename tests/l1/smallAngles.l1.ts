// @vitest-environment jsdom
/*
 * An angle under half a degree is an angle. The engine used to set anything within 0.5 degrees of zero to exactly zero, on every object
 * and on the combined turn of a part inside a turned group: a 1 m wall at 0.4 degrees came out 3.5 mm off, on screen, in the STL, in what
 * the document publishes and after Ungroup, and renaming the part inside Edit Group saved it that way. Each path is checked here in the
 * real editor, with the document a 0.5.1 reader must not be given.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject, readLinkedFile } from "@/lib/lylProject";
import { groupedShape } from "@/lib/editorBooleans";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { App, box } from "./harness";

let app: App | undefined;
beforeAll(() => { App.mcp = true; });
afterEach(() => { app?.close(); app = undefined; });

const LENGTH = 1000, THICK = 6;
/** How far across a 1000 x 6 wall reaches when it is turned by `degrees` about the vertical. */
const across = (degrees: number) => THICK * Math.cos(degrees * Math.PI / 180) + LENGTH * Math.sin(degrees * Math.PI / 180);
const wall = (rotation: number) => box("wall", { width: LENGTH, depth: THICK, height: 40, size: LENGTH, rotation });

/** A bundle turned 30 degrees, holding the wall turned back by all but `net` of them. A hidden second part keeps it a bundle and out of the measurements. */
function bundle(net: number): WorkplaneShape {
  const made = groupedShape([wall(330 + net), box("anchor", { x: 140, z: 90, width: 6, depth: 6, height: 6, size: 6, hidden: true })])!;
  return { ...made, name: "G", groupOperation: "bundle", rotation: 30 };
}

async function pack(shapes: WorkplaneShape[], identity: "hundchen" | "layerling" = "hundchen"): Promise<Uint8Array> {
  const packed: unknown = await exportLylProject({
    ...(identity === "hundchen" ? { identity, writerVersion: "test", fileIdentity: { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "88888888-8888-4888-8888-888888888888", ancestors: [] } } : {}),
    projectId: "p", projectName: "P", createdAt: 1, modifiedAt: 1, shapes, notes: [], history: [editorHistoryEntry(shapes, [], [])], historyIndex: 0,
    assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
  } as never);
  return packed instanceof Blob ? new Uint8Array(await packed.arrayBuffer()) : new Uint8Array((packed as { bytes?: Uint8Array }).bytes ?? (packed as Uint8Array));
}
async function open(shapes: WorkplaneShape[]) {
  app = await App.openBytes(await pack(shapes));
  app.send("ribbon.native", { enabled: true });
  await app.settle(500);
  return app;
}
const shapes = async () => ((await app!.mcp("get_scene", { includeRawShapes: true })).data as { rawShapes: WorkplaneShape[] }).rawShapes;
const byName = async (name: string) => (await shapes()).find((shape) => shape.name === name)!;
const invoke = async (op: string, args: Record<string, unknown> = {}, wait = 3500) => { app!.send("objects.invoke", { op, args }); await app!.settle(wait); };

/** Extents of the exported STL, smallest first: height and reach along the wall do not interest us, the reach across it does. */
async function stlExtents(): Promise<number[]> {
  const stl = await app!.mcp("export_mesh", { format: "stl" });
  if (!stl.ok) throw new Error(stl.error);
  const bytes = Uint8Array.from(Buffer.from((stl.data as { base64: string }).base64, "base64"));
  const view = new DataView(bytes.buffer);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < view.getUint32(80, true); i += 1) for (let k = 0; k < 3; k += 1) for (let axis = 0; axis < 3; axis += 1) {
    const value = view.getFloat32(84 + i * 50 + 12 + k * 12 + axis * 4, true);
    min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value);
  }
  return max.map((value, axis) => value - min[axis]).sort((a, b) => a - b);
}
const features = (bytes: Uint8Array) => (JSON.parse(strFromU8(unzipSync(bytes)["project.json"])) as { requiredFeatures: string[] }).requiredFeatures;

describe.each([0.1, 0.4, 0.49])("a part that lies at %s degrees inside a turned bundle", (net) => {
  it("is exported at that angle", async () => {
    await open([bundle(net)]);
    const extents = await stlExtents();
    expect(extents[0]).toBeCloseTo(across(net), 1);
  }, 120_000);

  it("is published at that angle", async () => {
    await open([bundle(net)]);
    const read = await readLinkedFile((await app!.save("save")).bytes);
    if (read.status !== "ok") throw new Error(read.status);
    const size = [0, 1, 2].map((axis) => read.version.bounds.max[axis] - read.version.bounds.min[axis]).sort((a, b) => a - b);
    expect(size[0]).toBeCloseTo(across(net), 1);
  }, 120_000);

  it("stays at that angle through Ungroup", async () => {
    await open([bundle(net)]);
    app!.select((await byName("G")).id);
    await app!.settle(400);
    app!.send("ribbon.invoke", { toolId: "ungroup" });
    await app!.settle(3000);
    expect((await byName("wall")).rotation).toBeCloseTo(net, 6);
  }, 120_000);

  it("is presented at that angle by Edit Group, and renaming it there does not turn it", async () => {
    const group = bundle(net);
    await open([group]);
    await invoke("openGroup", { rootId: group.id, indices: [] });
    const part = await byName("wall");
    expect(part.rotation).toBeCloseTo(net, 6);
    app!.rename(part.id, "renamed");
    await app!.settle(600);
    await invoke("finishGroup", {}, 4500);
    const saved = (await importLylProject((await app!.save("save")).bytes)).shapes as WorkplaneShape[];
    const root = saved.find((shape) => shape.name === "G")!;
    const stored = root.groupedShapes!.find((shape) => shape.name === "renamed")!;
    expect(root.rotation + stored.rotation - 360).toBeCloseTo(net, 6);
  }, 120_000);
});

describe("angles that cancel exactly", () => {
  it("still give a part at exactly 0", async () => {
    await open([bundle(0)]);
    app!.select((await byName("G")).id);
    await app!.settle(400);
    app!.send("ribbon.invoke", { toolId: "ungroup" });
    await app!.settle(3000);
    expect((await byName("wall")).rotation).toBe(0);
  }, 120_000);
});

describe("a loose object", () => {
  it.each([[0.4, 0.4], [0.49, 0.49], [-0.4, 359.6], [0.01, 0.01], [0.004, 0], [0.5, 0.5]])("asked to turn by %s is stored at %s", async (asked, stored) => {
    await open([wall(0)]);
    const result = await app!.mcp("update_object", { id: (await byName("wall")).id, rotation: asked });
    expect(result.ok).toBe(true);
    await app!.settle(500);
    expect((await byName("wall")).rotation).toBe(stored);
  }, 120_000);

  it("keeps it through Save and reopening, and in a recovery snapshot", async () => {
    await open([wall(0)]);
    await app!.mcp("update_object", { id: (await byName("wall")).id, rotation: 0.4 });
    await app!.settle(500);
    for (const reason of ["save", "recovery"]) {
      const { bytes } = await app!.save(reason);
      expect(features(bytes)).toEqual(["exactAngles"]);
      expect(((await importLylProject(bytes)).shapes as WorkplaneShape[])[0].rotation).toBe(0.4);
    }
  }, 120_000);
});

describe("requiredFeatures", () => {
  it.each([0.01, 0.4, 0.49, -0.4, -0.5])("names exactAngles for a stored angle of %s", async (angle) => {
    expect(features(await pack([wall((angle + 360) % 360)]))).toEqual(["exactAngles"]);
  });

  it.each([0, 0.5, 1, 45, 90, 330.4, 359.49])("does not for %s: the document stays readable by 0.5.1", async (angle) => {
    expect(features(await pack([wall(angle)]))).toEqual([]);
  });

  it.each(["rotationX", "rotationZ"] as const)("looks at %s too", async (field) => {
    expect(features(await pack([{ ...wall(0), [field]: 0.3 }]))).toEqual(["exactAngles"]);
  });

  it("looks inside groups at any depth", async () => {
    const inner = groupedShape([wall(0.3), box("a", { x: 100 })])!;
    const outer = groupedShape([{ ...inner, groupOperation: "bundle" }, box("b", { x: 300 })])!;
    expect(features(await pack([{ ...outer, groupOperation: "bundle" }]))).toEqual(["exactAngles"]);
  });

  it("does not name it for a group whose turns only combine to a small angle: nothing stored would be changed by an older reader", async () => {
    expect(features(await pack([bundle(0.4)]))).toEqual([]);
  });

  it("goes by the current state: an angle that has been undone is not in the file", async () => {
    await open([wall(0)]);
    await app!.mcp("update_object", { id: (await byName("wall")).id, rotation: 0.4 });
    await app!.settle(700);
    expect(features((await app!.save("save")).bytes)).toEqual(["exactAngles"]);
    await app!.undo();
    expect(features((await app!.save("save")).bytes)).toEqual([]);
  }, 120_000);

  it("refuses to write a Layerling file that would open straightened", async () => {
    await expect(pack([wall(0.4)], "layerling")).rejects.toThrow(/less than half a degree/);
    await expect(pack([wall(0.5)], "layerling")).resolves.toBeInstanceOf(Uint8Array);
  });
});
