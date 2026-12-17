// @vitest-environment jsdom
/*
 * 052 precise angles: the flag, the Layerling refusal, and Save then Reopen keep an angle of four decimals; a file without such an angle is not flagged.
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


const features = (bytes: Uint8Array) => (JSON.parse(strFromU8(unzipSync(bytes)["project.json"])) as { requiredFeatures: string[] }).requiredFeatures;

describe("preciseAngles", () => {
  it("is named for an angle with more than two decimals, and only then", async () => {
    expect(features(await pack([wall(33.1234)]))).toEqual(["preciseAngles"]);
    expect(features(await pack([wall(33.12)]))).toEqual([]);
    expect(features(await pack([{ ...wall(0), rotationX: 7.0001 }]))).toEqual(["preciseAngles"]);
  });
  it("is named with exactAngles when both apply", async () => {
    expect(features(await pack([wall(0.4), box("other", { rotationZ: 12.3456 })]))).toEqual(["exactAngles", "preciseAngles"]);
  });
  it("a Layerling file cannot hold it: refused, with the reason", async () => {
    await expect(pack([wall(33.1234)], "layerling")).rejects.toThrow(/finer than a hundredth of a degree/);
  });
  it("Save then Reopen keeps the four decimals", async () => {
    const first = await open([wall(33.1234), { ...box("tilt"), rotationX: 7.0001, rotationZ: 359.9876 }]);
    const saved = (await first.save("save")).bytes;
    first.close();
    const again = await App.openBytes(saved);
    app = again;
    again.send("ribbon.native", { enabled: true });
    await again.settle(500);
    const wallNow = await byName("wall"), tilt = await byName("tilt");
    expect([wallNow.rotation, tilt.rotationX, tilt.rotationZ]).toEqual([33.1234, 7.0001, 359.9876]);
  });
  it("inspecting and renaming something else never takes a decimal from the angle", async () => {
    await open([wall(33.1234)]);
    const id = (await byName("wall")).id;
    app!.rename(id, "wall renamed");
    await app!.settle(400);
    expect((await byName("wall renamed")).rotation).toBe(33.1234);
  });
});
