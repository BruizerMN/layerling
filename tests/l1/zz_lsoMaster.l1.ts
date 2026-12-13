// @vitest-environment jsdom
/* RESEARCH (LSO): a master holding linked instances, in the real editor as the native app runs it. */
import { strFromU8, unzipSync } from "fflate";
import manifoldModule from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { createShapeObject } from "@/components/workplane/viewportShapeObjects";
import { disposeObject } from "@/components/workplane/ViewportOverlays";
import { linkedInstance } from "@/lib/lso/linked";
import { compilePublication } from "@/lib/lso/publication";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());
beforeAll(async () => {
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});

const master = async () => {
  const publication = compilePublication([box("wall", { width: 60, depth: 4, height: 30 }), box("pier", { x: 34, width: 8, depth: 8, height: 36 })], { create: (shape) => createShapeObject(shape, false, undefined, false), dispose: disposeObject });
  const one = { ...linkedInstance(publication, { id: "one", name: "Wall 1", x: 0, z: 0 }), linkKey: "wall" } as WorkplaneShape;
  app = await App.open([one, box("loose", { x: 200 })]);
};
const definitions = (saved: Saved) => {
  const document = JSON.parse(strFromU8(unzipSync(saved.bytes)["project.json"]));
  const state = document.states.find((entry: { id: string }) => entry.id === document.sceneStateId) ?? document.states.at(-1);
  return { roots: state.rootNodeIds.length, nodes: state.nodes as { definition: Record<string, unknown>; groupedShapeNodeIds?: string[] }[], assets: Object.keys(unzipSync(saved.bytes)).filter((path) => path.startsWith("assets/")).length };
};
const linkedOnes = (saved: Saved) => definitions(saved).nodes.filter((node) => node.definition.linkKey).map((node) => `${node.definition.name}|${node.definition.x}|${node.definition.locked ?? false}`);

describe("linked instances in the editor", () => {
  it("duplicate, move, lock, undo, redo, save and reopen keep the link and one stored mesh", async () => {
    await master();
    app.select("one");
    app.command("edit.duplicate");
    await app.settle(600);
    let saved = await app.save();
    expect(linkedOnes(saved)).toHaveLength(2);
    expect(definitions(saved).assets).toBe(1);
    app.rename("one", "West wall");
    app.setLocked("one", true);
    await app.settle(400);
    const locked = await app.save();
    expect(linkedOnes(locked).filter((row) => row.startsWith("West wall|") && row.endsWith("|true"))).toHaveLength(1);
    await app.undo();
    await app.undo();
    await app.undo();
    saved = await app.save();
    expect(linkedOnes(saved)).toHaveLength(1);
    await app.redo();
    saved = await app.save();
    expect(linkedOnes(saved)).toHaveLength(2);
    app.close();
    app = await App.openBytes(saved.bytes);
    expect(linkedOnes(await app.save())).toEqual(linkedOnes(saved));
  });

  it("records what today's grouping would do to a linked instance if nothing refused it", async () => {
    const publication = compilePublication([box("wall", { width: 60, depth: 4, height: 30 })], { create: (shape) => createShapeObject(shape, false, undefined, false), dispose: disposeObject });
    const instance = { ...linkedInstance(publication, { id: "one", name: "Wall 1", x: 0, z: 0 }), linkKey: "wall" } as WorkplaneShape;
    const cut = await buildGroupedShapeFromSelection([instance, box("hole", { hole: true, width: 10, depth: 40, height: 10 })], 100_000);
    const part = cut.group!.groupedShapes!.find((shape) => (shape as { linkKey?: string }).linkKey);
    // The engine cuts it like any mesh: a frozen copy of the linked geometry goes into the group's own mesh.
    expect([Boolean(cut.group?.importedMesh), Boolean(part), cut.group!.importedMesh!.triangleCount > publication.positions.length / 9]).toEqual([true, true, true]);
  });
});
