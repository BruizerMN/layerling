/** RESEARCH (LSO): whether "changed" means changed, whether a refresh leaves unchanged parts in place, what a master stores. */
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { createShapeObject } from "@/components/workplane/viewportShapeObjects";
import { disposeObject } from "@/components/workplane/ViewportOverlays";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { linkedInstance, refreshedInstance } from "@/lib/lso/linked";
import { compilePublication, publishedContentHash, type ShapeBuilder } from "@/lib/lso/publication";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { loadTextFonts } from "@/lib/textFonts";
import { cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";

const builder: ShapeBuilder = { create: (shape) => createShapeObject(shape, false, undefined, false), dispose: disposeObject };
const hashOf = (shapes: WorkplaneShape[]) => publishedContentHash(compilePublication(shapes, builder));
const save = (shapes: WorkplaneShape[]) => exportLylProject({ identity: "hundchen", writerVersion: "research", projectId: "p", projectName: "p", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, compressionLevel: 1 } as never);

/** World positions of the corners an instance draws. */
const drawn = (shape: WorkplaneShape) => {
  const object = builder.create(shape);
  object.updateMatrixWorld(true);
  const points: string[] = [];
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
    const position = node.geometry.getAttribute("position") as THREE.BufferAttribute;
    const at = new THREE.Vector3();
    for (let index = 0; index < position.count; index += 1) {
      at.fromBufferAttribute(position, index).applyMatrix4(node.matrixWorld);
      points.push([at.x, at.y, at.z].map((value) => (Math.round(value * 1000) / 1000 || 0).toFixed(3)).join(" "));
    }
  });
  builder.dispose(object);
  return new Set(points);
};

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  await loadTextFonts();
}, 300_000);

const source = () => [
  primitive("a", "box", { color: "#ff0000", width: 20, depth: 10, height: 8, x: 30 }),
  primitive("b", "cylinder", { color: "#00ff00", x: -20 }),
] as WorkplaneShape[];

describe("what counts as a change", () => {
  it("nothing that linked copies do not show: recompiling, renaming, fresh ids, hiding more, saving and reopening", async () => {
    const shapes = source();
    const first = await hashOf(shapes);
    expect(await hashOf(shapes)).toBe(first);
    expect(await hashOf(shapes.map((shape) => ({ ...shape, name: `${shape.name} renamed` })))).toBe(first);
    expect(await hashOf(shapes.map((shape) => cloneWorkplaneShapeTreeWithFreshIds(shape, "copy")))).toBe(first);
    expect(await hashOf([...shapes, primitive("h", "box", { hidden: true, x: 200 }) as WorkplaneShape])).toBe(first);
    expect(await hashOf((await importLylProject(await save(shapes))).shapes)).toBe(first);
  });

  it("anything they do show: a colour, a move by a micron, an added part", async () => {
    const shapes = source();
    const first = await hashOf(shapes);
    expect(await hashOf([{ ...shapes[0], color: "#ff0100" }, shapes[1]])).not.toBe(first);
    expect(await hashOf([{ ...shapes[0], x: 30.001 }, shapes[1]])).not.toBe(first);
    expect(await hashOf([...shapes, primitive("c", "box", { x: 0, z: 40 }) as WorkplaneShape])).not.toBe(first);
  });

  it.skipIf(!process.env.LSO_FILES)("real assemblies: stable across recompiling and a save and reopen", async () => {
    const read = readFileSync(process.env.LSO_FILES!.split(",")[0]);
    const project = await importLylProject(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
    const count = (shape: WorkplaneShape): number => 1 + (shape.groupedShapes ?? []).reduce((n, child) => n + count(child), 0);
    const roots = project.shapes.filter((shape) => shape.importedMesh && count(shape) >= 100);
    expect(roots.length).toBeGreaterThan(0);
    const reopened = (await importLylProject(await save(roots))).shapes;
    for (let index = 0; index < roots.length; index += 1) {
      const first = await hashOf([roots[index]]);
      expect([roots[index].name, await hashOf([roots[index]])]).toEqual([roots[index].name, first]);
      expect([roots[index].name, await hashOf([reopened[index]])]).toEqual([roots[index].name, first]);
    }
  }, 900_000);
});

describe("a refresh", () => {
  it.each([
    ["as placed", {}],
    ["turned, half size", { rotation: 37, scale: 0.5 }],
    ["mirrored and lifted", { mirror: true, rotation: 90 }],
  ])("leaves what the source did not move exactly where it was (%s)", (_name, how: { rotation?: number; scale?: number; mirror?: boolean }) => {
    const before = compilePublication(source(), builder);
    // The source grows on one side only: its content bounds and centre change.
    const after = compilePublication([...source(), primitive("c", "box", { x: 120, z: 50, width: 10, depth: 10, height: 40 }) as WorkplaneShape], builder);
    let instance = linkedInstance(before, { id: "i", name: "i", x: 200, z: -50, rotation: how.rotation, scale: how.scale });
    if (how.mirror) instance = { ...instance, mirrorX: true, elevation: 12 };
    const old = drawn(instance);
    const next = drawn(refreshedInstance(instance, before, after, builder));
    const lost = [...old].filter((point) => !next.has(point));
    expect([old.size > 0, lost.length]).toEqual([true, 0]);
    expect(next.size).toBeGreaterThan(old.size);
  });
});

describe("what a master stores", () => {
  it("one mesh for two instances, the link field kept through save and reopen", async () => {
    const publication = compilePublication(source(), builder);
    const instances = [0, 1].map((index) => ({ ...linkedInstance(publication, { id: `i${index}`, name: `i${index}`, x: index * 100, z: 0, scale: index ? 0.5 : 1 }), linkKey: "link-1" }) as WorkplaneShape);
    const bytes = await save(instances);
    const entries = unzipSync(bytes);
    const meshes = Object.keys(entries).filter((path) => path.startsWith("assets/"));
    expect(meshes.length).toBe(1);
    const document = JSON.parse(strFromU8(entries["project.json"]));
    expect(document.states[0].nodes.map((node: { definition: { linkKey?: string } }) => node.definition.linkKey)).toEqual(["link-1", "link-1"]);
    const reopened = (await importLylProject(bytes)).shapes as (WorkplaneShape & { linkKey?: string })[];
    expect(reopened.map((shape) => shape.linkKey)).toEqual(["link-1", "link-1"]);
    expect(reopened[1].importedMesh).toBe(reopened[0].importedMesh);
  });
});
