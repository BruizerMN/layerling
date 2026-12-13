// @vitest-environment jsdom
/*
 * RESEARCH ONLY (LSO): what ordinary edits to OTHER objects cost in the real editor when big assemblies are embedded
 * (as today) or stood in for by one leaf that holds only their finished mesh (what a linked instance would keep).
 * Env: LSO_FILE (a disposable .hly), LSO_VARIANT=embedded|linked, LSO_COPIES (extra copies of each big assembly),
 * LSO_MIN_NODES (a root is "big" at this many nodes and with a mesh of its own), LSO_OUT (JSON, appended).
 */
import { appendFileSync, readFileSync } from "node:fs";
import manifoldModule from "manifold-3d";
import { afterEach, it } from "vitest";
import { App, box } from "./harness";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());

const env = process.env;
const nodes = (shape: WorkplaneShape): number => 1 + (shape.groupedShapes ?? []).reduce((n, child) => n + nodes(child), 0);
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const memoryMB = () => { (globalThis as { gc?: () => void }).gc?.(); const m = process.memoryUsage(); return Math.round((m.heapUsed + m.arrayBuffers) / 1048576); };

/** The stand-in: the root's own envelope and its stored mesh, nothing below it. Copies share the mesh object. */
const asLeaf = (root: WorkplaneShape, id: string, dx: number): WorkplaneShape => {
  const { groupedShapes: _children, ...envelope } = root as WorkplaneShape & { [key: string]: unknown };
  return { ...envelope, id, name: `${root.name} (linked)`, kind: "mesh", x: root.x + dx, multicolor: false } as WorkplaneShape;
};

it.skipIf(!env.LSO_FILE)("edit costs", async () => {
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
  const variant = env.LSO_VARIANT ?? "embedded";
  const copies = Number(env.LSO_COPIES ?? 0);
  const minNodes = Number(env.LSO_MIN_NODES ?? 100);
  const read = readFileSync(env.LSO_FILE!);
  const project = await importLylProject(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
  const big = project.shapes.filter((shape) => shape.importedMesh && nodes(shape) >= minNodes);
  const shapes: WorkplaneShape[] = [];
  for (const shape of project.shapes) {
    if (!big.includes(shape)) { shapes.push(shape); continue; }
    for (let copy = 0; copy <= copies; copy += 1) {
      const dx = copy * 400;
      if (variant === "linked") shapes.push(asLeaf(shape, `link-${shape.id}-${copy}`, dx));
      else shapes.push(copy === 0 ? shape : { ...cloneWorkplaneShapeTreeWithFreshIds(shape, `copy${copy}`), x: shape.x + dx });
    }
  }
  // Two objects of our own to work on, unrelated to the assemblies: a box, and a small group of twelve.
  shapes.push(box("Probe", { x: -600 }));
  const members = Array.from({ length: 12 }, (_, i) => box(`Member ${i}`, { x: -700 - i * 30, id: `member-${i}` }));
  const grouped = await buildGroupedShapeFromSelection(members, 100_000);
  shapes.push({ ...grouped.group!, id: "probe-group", name: "Probe group" });
  const bytes = await exportLylProject({ identity: "hundchen", writerVersion: "Hundchen Layers 0.3.0", projectId: "lso-bench", projectName: "bench", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: project.assets ?? [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 } as never);

  const before = memoryMB();
  const opening = performance.now();
  app = await App.openBytes(bytes);
  const openMs = performance.now() - opening - 600;   // the harness settles 600 ms after opening
  await app.settle(1000);
  const openedMB = memoryMB();

  /** The editor's own blocking work for one action: every render and effect flush it causes, run back to back. */
  const timed = async (act: () => void) => {
    app.hold();
    const start = performance.now();
    act();
    await app.drain();
    const ms = performance.now() - start;
    app.release();
    await app.settle(350);
    return ms;
  };
  const times: Record<string, number[]> = { select: [], move: [], undo: [], redo: [], duplicate: [], duplicateGroup: [], enterGroup: [], editInGroup: [], leaveGroup: [] };
  for (let round = 0; round < 5; round += 1) {
    times.select.push(await timed(() => app.select("Probe")));
    times.move.push(await timed(() => app.inspector("Probe", "positionX", "setValue", { text: String(-610 - round) })));
    times.undo.push(await timed(() => app.command("edit.undo")));
    times.redo.push(await timed(() => app.command("edit.redo")));
    times.duplicate.push(await timed(() => app.command("edit.duplicate")));
    await timed(() => app.command("edit.undo"));
    await timed(() => app.select("probe-group"));
    times.duplicateGroup.push(await timed(() => app.command("edit.duplicate")));
    await timed(() => app.command("edit.undo"));
    times.enterGroup.push(await timed(() => app.send("objects.invoke", { op: "openGroup", args: { rootId: "probe-group", indices: [] } })));
    const member = (await app.ids())["Member 3"];
    times.editInGroup.push(await timed(() => app.send("objects.invoke", { op: "rename", args: { id: member, name: "Member 3" + " " + round } })));
    await timed(() => app.send("objects.invoke", { op: "rename", args: { id: member, name: "Member 3" } }));
    times.leaveGroup.push(await timed(() => app.send("objects.invoke", { op: "finishGroup", args: {} })));
    await app.settle(1200);
  }
  if (env.LSO_PROFILE) {
    const { Session } = await import("node:inspector/promises");
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.setSamplingInterval", { interval: 200 });
    await session.post("Profiler.start");
    for (let round = 0; round < 6; round += 1) await timed(() => app.inspector("Probe", "positionX", "setValue", { text: String(-640 - round) }));
    const { profile } = await session.post("Profiler.stop");
    session.disconnect();
    const self = new Map<number, number>();
    profile.samples!.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas![i] ?? 0)));
    const byName = new Map<string, number>();
    let total = 0;
    for (const node of profile.nodes) {
      const us = self.get(node.id) ?? 0;
      const { functionName, url, lineNumber } = node.callFrame;
      if (functionName === "(idle)" || functionName === "(program)") continue;
      total += us;
      const key = `${functionName || "(anonymous)"} ${url.replace(/^.*\/(apps\/web\/src|node_modules|tests)\//, "$1/")}:${lineNumber + 1}`;
      byName.set(key, (byName.get(key) ?? 0) + us);
    }
    appendFileSync(env.LSO_PROFILE!, `total ms per edit ${Math.round(total / 6000)}\n`);
    for (const [key, us] of [...byName].sort((a, b) => b[1] - a[1]).slice(0, 14)) appendFileSync(env.LSO_PROFILE!, `${(100 * us / total).toFixed(1)}% ${key}\n`);
  }
  const saving = performance.now();
  const saved = await app.save();
  const saveMs = performance.now() - saving;
  const count = shapes.reduce((n, shape) => n + nodes(shape), 0);
  const row = { file: env.LSO_FILE!.split("/").pop(), variant, copies, linkedRoots: big.length, rootObjects: shapes.length, objectsInDocument: count,
    openMs: Math.round(openMs), memoryMB: openedMB - before, saveMs: Math.round(saveMs), savedMB: +(saved.bytes.byteLength / 1048576).toFixed(1),
    ...Object.fromEntries(Object.entries(times).map(([key, values]) => [`${key}Ms`, Math.round(median(values))])) };
  console.log("LSOBENCH", JSON.stringify(row));
  appendFileSync(env.LSO_OUT!, JSON.stringify(row) + "\n");
}, 1_800_000);
