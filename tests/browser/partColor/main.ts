/*
 * The real viewport code, the real colour worker and a real WebGL renderer in a browser, driven by run.mjs.
 * A design file served as /design.lyl is optional; without it a few synthetic groups are used.
 */
import * as THREE from "three";
import {
  asyncPartColorStats, buildPartColoredMeshGeometry, configureAsyncPartColors, getImportedMeshGeometry, rebuildShapes,
} from "@/components/workplane/viewportShapeObjects";
import { disposeChildren, type ThreeState } from "@/components/workplane/ViewportOverlays";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { getManifoldRuntime } from "@/lib/editorMeshCore";
import { groupShowsPartColors } from "@/lib/groupColors";
import { importLylProject } from "@/lib/lylProject";
import { partColorCache, PartColorCache } from "@/lib/partColor/contentCache";
import { pageColourWorker, slicedRunner, workerRunner, type WorkerLike } from "@/lib/partColor/runners";
import { cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

const canvas = document.querySelector("canvas")!;
const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
const camera = new THREE.PerspectiveCamera(45, canvas.width / canvas.height, 1, 20000);

function viewState() {
  const state = { scene: new THREE.Scene(), shapeLayer: new THREE.Group(), helperLayer: new THREE.Group(), shapeRecords: new Map(), sectionPlane: null, officialShapeLayerActive: false, needsRender: false, camera } as unknown as ThreeState;
  state.scene.add(state.shapeLayer, new THREE.HemisphereLight(0xffffff, 0x444444, 3));
  return state;
}
const render = (state: ThreeState) => {
  const box = new THREE.Box3().setFromObject(state.shapeLayer);
  const size = box.getSize(new THREE.Vector3()).length() || 100;
  const centre = box.getCenter(new THREE.Vector3());
  camera.position.copy(centre).add(new THREE.Vector3(size * 0.6, size * 0.5, size * 0.7));
  camera.lookAt(centre);
  camera.layers.enableAll();
  renderer.render(state.scene, camera);
};

const box = (id: string, x: number, color: string, extra: Partial<WorkplaneShape> = {}) =>
  ({ id, name: id, kind: "box", color, x, z: 0, elevation: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0, ...extra }) as WorkplaneShape;

async function synthetic(): Promise<WorkplaneShape[]> {
  const out: WorkplaneShape[] = [];
  for (let n = 0; n < 6; n += 1) {
    const parts = [box(`a${n}`, 0, "#d41721"), box(`b${n}`, 8 + n, "#0098c7", { kind: "cylinder", sides: 48 }), box(`h${n}`, 5, "#888888", { hole: true, width: 4, depth: 60, height: 4, elevation: 8 })];
    const built = await buildGroupedShapeFromSelection(parts, 100_000);
    out.push({ ...built.group!, id: `g${n}`, name: `g${n}`, multicolor: true, x: n * 40 });
  }
  return out;
}

async function load(): Promise<{ name: string; shapes: WorkplaneShape[] }> {
  const response = await fetch("/design.lyl");
  if (!response.ok) return { name: "synthetic", shapes: await synthetic() };
  const project = await importLylProject(new Uint8Array(await response.arrayBuffer()));
  return { name: "design", shapes: project.shapes.filter((shape) => !shape.hidden && !shape.hole && shape.importedMesh && shape.groupedShapes?.length && groupShowsPartColors(shape)) };
}

/** The longest and the total time the main thread was kept from a 4 ms heartbeat. */
function watchMainThread() {
  let last = performance.now();
  let longest = 0;
  let blocked = 0;
  const channel = new MessageChannel();
  let on = true;
  channel.port1.onmessage = () => {
    const now = performance.now();
    const gap = now - last;
    longest = Math.max(longest, gap);
    if (gap > 50) blocked += gap - 50;
    last = now;
    if (on) channel.port2.postMessage(0);
  };
  channel.port2.postMessage(0);
  return () => {
    on = false;
    return { longestStallMs: Math.round(longest), blockedBeyond50Ms: Math.round(blocked) };
  };
}

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const colourBytes = (geometry: THREE.BufferGeometry) => ["position", "normal", "color"].map((name) => new Uint32Array((geometry.getAttribute(name).array as Float32Array).slice().buffer));
const same = (a: THREE.BufferGeometry, b: THREE.BufferGeometry) => {
  const [x, y] = [colourBytes(a), colourBytes(b)];
  return x.every((words, i) => words.length === y[i].length && words.every((word, k) => word === y[i][k]));
};
const bodies = (state: ThreeState) => {
  const out = new Map<string, THREE.Mesh>();
  state.shapeRecords.forEach((record, id) => record.object.traverse((node: THREE.Object3D) => {
    if (!out.has(id) && node instanceof THREE.Mesh && node.userData.shapeSurface) out.set(id, node);
  }));
  return out;
};
const colouredCount = (state: ThreeState) => [...bodies(state).values()].filter((mesh) => mesh.geometry.getAttribute("color")).length;

/** Draws until every body has colours, as the viewport does when told. */
async function drawUntilColoured(state: ThreeState, shapes: WorkplaneShape[], limitMs = 600_000) {
  const start = performance.now();
  for (;;) {
    rebuildShapes(state, shapes, []);
    if (colouredCount(state) === shapes.length) return performance.now() - start;
    if (performance.now() - start > limitMs) throw new Error("colours never came");
    await sleep(20);
  }
}

let runnerKinds: string[] = [];
const workerFactory = workerRunner(pageColourWorker);

async function measure(mode: "no colours" | "synchronous" | "worker" | "sliced fallback") {
  const loaded = await load();
  // The same bodies with Multicolor off: what the draw itself costs.
  const shapes = mode === "no colours" ? loaded.shapes.map((shape) => ({ ...shape, multicolor: false })) : loaded.shapes;
  const timings: object[] = [];
  if (mode === "synchronous" || mode === "no colours") configureAsyncPartColors({ enabled: false });
  else configureAsyncPartColors({
    enabled: true,
    runner: mode === "worker" ? (events) => (runnerKinds.push("worker"), workerFactory(events)) : () => { throw new Error("no worker"); },
    fallback: slicedRunner(),
    onTiming: (timing) => timings.push(timing),
  });
  const state = viewState();
  const stop = watchMainThread();
  await sleep(50);
  const start = performance.now();
  rebuildShapes(state, shapes, []);
  render(state);
  const geometryShownMs = performance.now() - start;
  const colouredAtFirstDraw = colouredCount(state);
  const allColouredMs = mode === "no colours" ? 0 : geometryShownMs + (await drawUntilColoured(state, shapes));
  render(state);
  await sleep(60); // lets the heartbeat record a stall that has just ended
  const main = stop();
  const stats = asyncPartColorStats();
  // Fidelity in this browser: what is on show against the synchronous computation.
  configureAsyncPartColors({ enabled: false });
  let differing = 0;
  for (const shape of mode === "no colours" ? [] : shapes) {
    const shown = bodies(state).get(shape.id)!.geometry;
    if (!same(shown, buildPartColoredMeshGeometry(shape.importedMesh!, shape.groupedShapes!)!)) differing += 1;
  }
  // Cache hit: copies of everything, drawn anew.
  const copies = shapes.map((shape) => ({ ...cloneWorkplaneShapeTreeWithFreshIds(shape, "copy"), x: shape.x + 500 }));
  const hitStart = performance.now();
  rebuildShapes(state, [...shapes, ...copies], []);
  const copiesDrawnMs = performance.now() - hitStart;
  disposeChildren(state.shapeLayer);
  return { mode, groups: shapes.length, geometryShownMs: Math.round(geometryShownMs), colouredAtFirstDraw, allColouredMs: Math.round(allColouredMs), ...main, differingFromSynchronous: differing, copiesDrawnMs: Math.round(copiesDrawnMs), timings, runner: stats?.runner ?? "-" };
}

/** Cancels a job in the real worker part way, and times how soon the next one is answered. */
async function cancellation() {
  const { shapes } = await load();
  const heavy = shapes.reduce((a, b) => (a.importedMesh!.triangleCount >= b.importedMesh!.triangleCount ? a : b));
  const quick = (await synthetic())[0];
  const timings: { queuedMs: number; prepareAndComputeMs: number }[] = [];
  configureAsyncPartColors({ enabled: true, onTiming: (timing) => timings.push(timing) });
  const state = viewState();
  rebuildShapes(state, [heavy], [heavy.id]);
  await sleep(400);
  const busy = asyncPartColorStats()!;
  const start = performance.now();
  rebuildShapes(state, [quick], []);
  await drawUntilColoured(state, [quick]);
  const after = asyncPartColorStats()!;
  disposeChildren(state.shapeLayer);
  configureAsyncPartColors({ enabled: false });
  return { wasBusy: busy.active, cancelled: after.cancelled, nextColouredAfterMs: Math.round(performance.now() - start), nextJob: timings.at(-1) };
}

/** The renderer's own count of geometries and buffers through eviction and disposal. */
async function rendererResources() {
  const { shapes } = await load();
  configureAsyncPartColors({ enabled: false });
  const state = viewState();
  const counts = () => ({ geometries: renderer.info.memory.geometries });
  const before = counts();
  rebuildShapes(state, shapes, []);
  render(state);
  const drawn = counts();
  const pinned = partColorCache.stats().pinnedEntries;
  disposeChildren(state.shapeLayer);
  state.shapeRecords.clear();
  render(state);
  const disposed = counts();
  rebuildShapes(state, shapes, []);
  render(state);
  const redrawn = counts();
  const errors = renderer.getContext().getError();
  disposeChildren(state.shapeLayer);
  return { before, drawn, pinned, pinnedAfterDispose: partColorCache.stats().pinnedEntries, disposed, redrawn, glError: errors };
}

/**
 * Eviction under a real renderer. A coloured body that shares the merged mesh's positions is drawn, then pushed out of
 * a cache with no room: the merged mesh must still draw, the same pixels, with no WebGL error, and one geometry fewer.
 */
async function eviction() {
  const cache = new PartColorCache(0);
  const parts = [box("p", 0, "#d41721"), box("q", 30, "#0098c7"), box("h", 15, "#888888", { hole: true, width: 40, depth: 60, height: 4, elevation: 8 })];
  const group = (await buildGroupedShapeFromSelection(parts, 100_000)).group!;
  const coloured = buildPartColoredMeshGeometry(group.importedMesh!, group.groupedShapes!)!;
  const base = getImportedMeshGeometry(group.importedMesh!);
  const scene = new THREE.Scene();
  const plain = new THREE.Mesh(base, new THREE.MeshBasicMaterial({ color: 0x777777, side: THREE.DoubleSide }));
  const painted = new THREE.Mesh(coloured, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  camera.position.set(60, 60, 80);
  camera.lookAt(0, 10, 0);
  const picture = (mesh: THREE.Mesh) => {
    scene.clear();
    scene.add(mesh);
    renderer.render(scene, camera);
    return canvas.toDataURL();
  };
  const before = picture(plain);
  const drawnColoured = picture(painted);
  const both = renderer.info.memory.geometries;
  const shares = coloured.getAttribute("position") === base.getAttribute("position");
  cache.put({ text: "gone at once", arrays: [] }, coloured);
  const afterEviction = renderer.info.memory.geometries;
  const plainAfter = picture(plain);
  const errorAfterPlain = renderer.getContext().getError();
  const colouredAgain = picture(painted); // something that still held it draws it again: uploaded anew
  return {
    sharesPositions: shares, geometriesBefore: both, geometriesAfterEviction: afterEviction, evictions: cache.stats().evictions,
    mergedMeshUnchanged: plainAfter === before, colouredRedrawnSame: colouredAgain === drawnColoured,
    picturesDiffer: before !== drawnColoured, glError: errorAfterPlain || renderer.getContext().getError(),
  };
}

/** Runs one job in a worker chunk of a built export, given by its address. */
async function foreignWorker(address: string) {
  const { shapes } = await load();
  configureAsyncPartColors({ enabled: true, runner: workerRunner(() => new Worker(address) as unknown as WorkerLike) });
  const state = viewState();
  await drawUntilColoured(state, shapes.slice(0, 2), 60_000);
  const stats = asyncPartColorStats()!;
  configureAsyncPartColors({ enabled: false });
  let differing = 0;
  for (const shape of shapes.slice(0, 2)) if (!same(bodies(state).get(shape.id)!.geometry, buildPartColoredMeshGeometry(shape.importedMesh!, shape.groupedShapes!)!)) differing += 1;
  disposeChildren(state.shapeLayer);
  return { delivered: stats.delivered, runner: stats.runner, crashes: stats.crashes, differing };
}

(async () => {
  await getManifoldRuntime();
  Object.assign(window, { tests: { measure, cancellation, rendererResources, eviction, foreignWorker, runnerKinds: () => runnerKinds } });
  document.title = "ready";
})().catch((error) => { document.title = `failed: ${error?.stack ?? error}`; });
