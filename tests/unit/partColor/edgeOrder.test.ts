/**
 * The edge lines of a cut Multicolor group do not depend on whether it was drawn without colours first.
 *
 * Building the picking tree of a geometry with no index gives it one, in the tree's order. A body drawn while its colours
 * were on the way used the merged mesh's own geometry, which was left indexed; the finished body's edge lines are read from
 * that geometry, so they came out in the tree's order, and in the mesh's own order when the colours were there for the first
 * draw. The lines were the same set in a different order, which three.js blends differently where they overlap.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import * as THREE from "three";
import { asyncPartColorStats, BVH_PICKING_TRIANGLE_THRESHOLD, NORMAL_IMPORTED_SELECTION_EDGE_ANGLE, configureAsyncPartColors, getImportedMeshGeometry, rebuildShapes, setPartColorDocument } from "@/components/workplane/viewportShapeObjects";
import { disposeChildren, type ThreeState } from "@/components/workplane/ViewportOverlays";
import { fastEdgesGeometry } from "@/lib/fastEdgesGeometry";
import { buildImportedMeshGeometry, computeImportedBoundsTree } from "@/lib/importedMeshDisplay";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { partColorCache } from "@/lib/partColor/contentCache";
import { slicedRunner } from "@/lib/partColor/runners";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";
import { group } from "./harness";
import { bodyOf, heldWorker, turns, viewState } from "./viewCheck";

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
}, 300_000);

let view: ThreeState;
afterEach(() => {
  disposeChildren(view.shapeLayer);
  configureAsyncPartColors({ enabled: false });
});

/** A cylinder and a box of different colours, overlapping, with a bore: the colour boundary cuts triangles (about 40), and the mesh is above the picking-tree threshold (668 triangles). */
let variants = 0;
/** Each call has content of its own, so that none is served by the colours an earlier test left in the content cache. */
const roundGroup = (name: string) => group([
  primitive(`${name}-a`, "cylinder", { color: "#ff0000", sides: 96, width: 20, depth: 20, height: 20 }),
  primitive(`${name}-b`, "box", { color: "#0000ff", x: 10 + (variants += 1) * 0.07, width: 16, depth: 16, height: 20 }),
  primitive(`${name}-h`, "cylinder", { hole: true, sides: 96, x: 4, width: 6, depth: 6, height: 60, elevation: -10 }),
], name);

const overlayOf = (state: ThreeState, id: string): Float32Array => {
  let found: Float32Array | null = null;
  state.shapeRecords.get(id)!.object.traverse((node) => {
    if (!found && node.type === "LineSegments" && node.userData.shapeEdge) found = Float32Array.from((node as THREE.LineSegments).geometry.getAttribute("position").array as Float32Array);
  });
  if (!found) throw new Error("no edge lines");
  return found;
};

describe("edge lines of a cut Multicolor group", () => {
  it("run in the merged mesh's own order whether or not the group was drawn without colours first", async () => {
    view = viewState();
    const worker = heldWorker();
    configureAsyncPartColors({ enabled: true, runner: worker.factory, fallback: slicedRunner() });
    setPartColorDocument(() => "one");
    const shape: WorkplaneShape = await roundGroup("E");
    const mesh = shape.importedMesh!;
    expect(mesh.triangleCount, "above the picking-tree threshold, or there is nothing to test").toBeGreaterThanOrEqual(BVH_PICKING_TRIANGLE_THRESHOLD);

    rebuildShapes(view, [shape], []);
    await turns();
    expect(bodyOf(view, shape.id)!.geometry.getAttribute("color"), "drawn without colours first").toBeUndefined();
    // The merged mesh's own geometry stays as it was made: no index.
    expect(getImportedMeshGeometry(mesh).getIndex(), "the shared geometry is not given the picking tree's index").toBeNull();

    while (worker.answer()) await turns();
    rebuildShapes(view, [shape], []);
    await turns();
    const body = bodyOf(view, shape.id)!;
    expect(body.geometry.getAttribute("color"), "now coloured").toBeDefined();
    expect(body.geometry.userData.edgesSource, "triangles were cut, so the lines follow the plain mesh").toBeDefined();

    // What the lines are when nothing was drawn before: the plain mesh's own order, from a copy that nothing touched.
    const reference = fastEdgesGeometry(buildImportedMeshGeometry(structuredClone(mesh)), 14).getAttribute("position").array as Float32Array;
    const lines = overlayOf(view, shape.id);
    expect(lines.length).toBe(reference.length);
    expect(Array.from(lines)).toEqual(Array.from(reference));
  });

  const hash = (array: ArrayLike<number>) => { let h = 0x811c9dc5; for (let i = 0; i < array.length; i += 1) h = Math.imul(h ^ (Math.fround(array[i]) * 1e4 | 0), 0x01000193); return h >>> 0; };
  const startWaiting = async (shape: WorkplaneShape, selected: string[] = []) => {
    view = viewState();
    const worker = heldWorker();
    configureAsyncPartColors({ enabled: true, runner: worker.factory, fallback: slicedRunner() });
    setPartColorDocument(() => "one");
    rebuildShapes(view, [shape], selected);
    await turns();
    return worker;
  };
  const surfaceOf = (id: string) => bodyOf(view, id)!;

  it("leaves the shared geometry as it was made: same attributes, no index, no tree, nothing recorded on it", async () => {
    const shape = await roundGroup("U");
    const base = getImportedMeshGeometry(shape.importedMesh!);
    const before = { attributes: Object.keys(base.attributes), position: hash(base.getAttribute("position").array), normal: hash(base.getAttribute("normal").array), userData: JSON.stringify(base.userData), groups: base.groups.length };
    const worker = await startWaiting(shape);
    const waiting = surfaceOf(shape.id).geometry;
    // The body drawn while waiting is not the shared geometry but a view that owns only its index and tree.
    expect(waiting).not.toBe(base);
    for (const name of Object.keys(base.attributes)) expect(waiting.getAttribute(name), `attribute ${name} is the shared object, not a copy`).toBe(base.getAttribute(name));
    expect(waiting.getIndex(), "the picking tree's index is on the view").not.toBeNull();
    expect((base as unknown as { boundsTree?: unknown }).boundsTree).toBeUndefined();
    while (worker.answer()) await turns();
    rebuildShapes(view, [shape], []);
    await turns();
    expect(Object.keys(base.attributes)).toEqual(before.attributes);
    expect(hash(base.getAttribute("position").array)).toBe(before.position);
    expect(hash(base.getAttribute("normal").array)).toBe(before.normal);
    expect(JSON.stringify(base.userData)).toBe(before.userData);
    expect(base.groups.length).toBe(before.groups);
    expect(base.getIndex()).toBeNull();
  });

  it("picks the waiting body: the same hit as an unwrapped plain mesh, through the view's own tree", async () => {
    const shape = await roundGroup("P");
    await startWaiting(shape);
    const body = surfaceOf(shape.id);
    const plain = new THREE.Mesh(buildImportedMeshGeometry(structuredClone(shape.importedMesh!)), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    body.updateWorldMatrix(true, false);
    plain.matrixAutoUpdate = false; plain.matrixWorldAutoUpdate = false;
    plain.matrix.copy(body.matrixWorld); plain.matrixWorld.copy(body.matrixWorld);
    const box = new THREE.Box3().setFromObject(body);
    let hits = 0;
    for (let i = 0; i < 6; i += 1) for (let j = 0; j < 6; j += 1) {
      const origin = new THREE.Vector3(box.min.x + ((i + 0.5) / 6) * (box.max.x - box.min.x), box.max.y + 40, box.min.z + ((j + 0.5) / 6) * (box.max.z - box.min.z));
      const ray = new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0));
      ray.layers.enableAll(); // the bodies are on a render layer of their own
      const onBody = ray.intersectObject(body, false);
      const onPlain = ray.intersectObject(plain, false);
      expect(onBody.length, `ray ${i},${j}`).toBe(onPlain.length);
      if (onBody.length) { hits += 1; expect(onBody[0].distance).toBeCloseTo(onPlain[0].distance, 3); }
    }
    expect(hits, "the waiting body can be picked").toBeGreaterThan(5);
  });

  it("selection and highlighting: outline lines for the waiting and the finished body come from the plain mesh, in its own order", async () => {
    const shape = await roundGroup("H");
    const worker = await startWaiting(shape, [shape.id]);
    expect(overlayOf(view, shape.id).length).toBeGreaterThan(0); // the selected outline exists while waiting
    expect(getImportedMeshGeometry(shape.importedMesh!).getIndex()).toBeNull();
    while (worker.answer()) await turns();
    rebuildShapes(view, [shape], [shape.id]);
    await turns();
    const reference = fastEdgesGeometry(buildImportedMeshGeometry(structuredClone(shape.importedMesh!)), NORMAL_IMPORTED_SELECTION_EDGE_ANGLE).getAttribute("position").array as Float32Array;
    const selected = overlayOf(view, shape.id);
    expect(Array.from(selected)).toEqual(Array.from(reference)); // threshold 1, the selected outline's own
    rebuildShapes(view, [shape], []); // deselected: back to the ordinary lines
    await turns();
    const ordinary = fastEdgesGeometry(buildImportedMeshGeometry(structuredClone(shape.importedMesh!)), 14).getAttribute("position").array as Float32Array;
    expect(Array.from(overlayOf(view, shape.id))).toEqual(Array.from(ordinary));
  });

  it("repeated waiting-to-coloured transitions: the same view each time, the shared geometry unindexed, the lines right each time", async () => {
    const shape = await roundGroup("R");
    const worker = await startWaiting(shape);
    const base = getImportedMeshGeometry(shape.importedMesh!);
    const views = new Set<THREE.BufferGeometry>();
    let current = shape;
    for (let round = 0; round < 4; round += 1) {
      views.add(surfaceOf(shape.id).geometry);
      while (worker.answer()) await turns();
      rebuildShapes(view, [current], []);
      await turns();
      expect(surfaceOf(shape.id).geometry.getAttribute("color"), `round ${round} coloured`).toBeDefined();
      const reference = fastEdgesGeometry(buildImportedMeshGeometry(structuredClone(current.importedMesh!)), 14).getAttribute("position").array as Float32Array;
      expect(Array.from(overlayOf(view, shape.id)), `round ${round} lines`).toEqual(Array.from(reference));
      expect(base.getIndex(), `round ${round} shared geometry`).toBeNull();
      // Colours change (a part recoloured): waiting again, on the same mesh.
      const parts = current.groupedShapes!.map((part, k) => (k === 0 ? { ...part, color: `#${(0x20 + round * 0x23).toString(16)}aa${(0x40 + round * 0x11).toString(16)}` } : part));
      current = { ...current, groupedShapes: parts };
      rebuildShapes(view, [current], []);
      await turns();
    }
    expect(views.size, "one view for the mesh, however often it waits").toBe(1);
  });

  it("disposal and the caches: letting the objects go releases pins and queue, and leaves the shared geometry usable", async () => {
    const shape = await roundGroup("D");
    const base = getImportedMeshGeometry(shape.importedMesh!);
    const worker = await startWaiting(shape);
    const pinsBefore = partColorCache.stats().pinnedEntries;
    disposeChildren(view.shapeLayer); // the viewport lets go while colours are on the way
    view.shapeRecords.clear();
    await turns();
    while (worker.answer()) await turns();
    expect(asyncPartColorStats()).toMatchObject({ queued: 0, active: 0 });
    expect(partColorCache.stats().pinnedEntries).toBeLessThanOrEqual(pinsBefore);
    expect(base.getAttribute("position").array.length).toBeGreaterThan(0);
    expect(base.getIndex()).toBeNull();
    // Drawn again later, from the same shared geometry: asked for afresh (the first job was given up), and as good as new.
    const second = heldWorker();
    configureAsyncPartColors({ enabled: true, runner: second.factory, fallback: slicedRunner() });
    setPartColorDocument(() => "one");
    view = viewState();
    rebuildShapes(view, [shape], []);
    await turns();
    expect(surfaceOf(shape.id).geometry.getAttribute("color")).toBeUndefined();
    while (second.answer()) await turns();
    rebuildShapes(view, [shape], []);
    await turns();
    expect(surfaceOf(shape.id).geometry.getAttribute("color")).toBeDefined();
    expect(base.getIndex()).toBeNull();
  });

  it("resources: the index the tree needs exists once, on the view, and is the size it was on the shared geometry", async () => {
    const shape = await roundGroup("M");
    await startWaiting(shape);
    const waiting = surfaceOf(shape.id).geometry;
    const alone = buildImportedMeshGeometry(structuredClone(shape.importedMesh!));
    computeImportedBoundsTree(alone);
    expect(waiting.getIndex()!.array.byteLength).toBe(alone.getIndex()!.array.byteLength);
    expect(getImportedMeshGeometry(shape.importedMesh!).getIndex()).toBeNull();
    const gl = (geometry: THREE.BufferGeometry) => Object.values(geometry.attributes).length;
    expect(gl(waiting)).toBe(gl(getImportedMeshGeometry(shape.importedMesh!)));
  });
});
