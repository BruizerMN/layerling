// @vitest-environment jsdom
/*
 * Tape measurements attached to objects, carried through the edits that check them: what the saved file holds after each
 * step, in the real editor as the native app runs it. TAPE_OUT writes the record, to compare two builds.
 */
import { writeFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import manifoldModule from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { tapeShapeTopologyKey } from "@/components/workplane/viewportShapeObjects";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());
beforeAll(async () => {
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});

async function documentWithMeasurements(tag: string) {
  const grouped = await buildGroupedShapeFromSelection([box("m1", { x: 80, id: "m1" }), box("m2", { x: 95, id: "m2", height: 30 })], 100_000);
  const shapes: WorkplaneShape[] = [
    box(`box-${tag}`, { id: "A" }),
    { ...box("cyl", { id: "B", x: -60 }), kind: "cylinder", sides: 32 } as WorkplaneShape,
    { ...grouped.group!, id: "G", name: "group" },
  ];
  const at = (id: string, shape: WorkplaneShape, pointId: string, kind: "vertex" | "surface", normalized: [number, number, number]) =>
    ({ id: pointId, x: shape.x, y: shape.height, z: shape.z, attachment: { shapeId: id, normalized, kind, topologyKey: tapeShapeTopologyKey(shape) } });
  const tapeMeasurements = { points: [at("A", shapes[0], "p1", "vertex", [0.5, 0.5, 0.5]), at("B", shapes[1], "p2", "surface", [0, 0.5, 0]), at("G", shapes[2], "p3", "vertex", [0.5, 0.5, 0.5]), at("B", shapes[1], "p4", "vertex", [0.5, 0.5, 0])], segments: [{ id: "s1", startId: "p1", endId: "p2" }, { id: "s2", startId: "p3", endId: "p1" }, { id: "s3", startId: "p4", endId: "p2" }] };
  return exportLylProject({ identity: "hundchen", writerVersion: "Hundchen Layers 0.3.0", projectId: `tape-${tag}`, projectName: tag, createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_000_000, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, tapeMeasurements } as never);
}

const tapeOf = (bytes: Uint8Array) => {
  const text = strFromU8(unzipSync(bytes)["project.json"]);
  const document = JSON.parse(text);
  const find = (value: unknown): { points: any[]; segments: any[] } | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.points) && Array.isArray(record.segments)) return record as never;
    for (const child of Object.values(record)) { const found = find(child); if (found) return found; }
    return null;
  };
  const tape = find(document);
  // Keys are long: kept as a short digest, so that two builds can be compared line by line.
  const digest = (key?: string) => { let hash = 2166136261; for (let i = 0; i < (key?.length ?? 0); i += 1) hash = Math.imul(hash ^ key!.charCodeAt(i), 16777619); return key === undefined ? null : (hash >>> 0).toString(16); };
  return tape ? { points: tape.points.map((point) => `${point.id}@${point.attachment?.shapeId ?? "-"}:${digest(point.attachment?.topologyKey)}`), segments: tape.segments.map((segment) => segment.id) } : { points: [], segments: [] };
};

describe("tape measurements through edits", () => {
  it("move, resize, change of form, group editing, delete, undo, redo, reopen and a second document", async () => {
    const log: unknown[] = [];
    const note = async (step: string) => {
      await app.settle(700);
      log.push({ step, ...tapeOf((await app.save()).bytes) });
    };
    app = await App.openBytes(await documentWithMeasurements("one"));
    await note("open");
    app.inspectorShown();
    app.select("A");
    await app.ack(app.inspector("A", "positionX", "setValue", { text: "25" }));
    await note("move A");
    await app.ack(app.inspector("A", "width", "setValue", { text: "44" }));
    await note("resize A");
    app.select("B");
    await app.settle(300);
    await app.ack(app.inspector("B", "sides", "setValue", { text: "5" }));
    await note("change the form of B");
    await app.undo();
    await note("undo");
    await app.redo();
    await note("redo");
    app.send("objects.invoke", { op: "openGroup", args: { rootId: "G", indices: [] } });
    await app.settle(900);
    const member = (await app.ids()).m2;
    app.select(member);
    await app.settle(300);
    await app.ack(app.inspector(member, "positionX", "setValue", { text: "120" }));
    app.send("objects.invoke", { op: "finishGroup", args: {} });
    await app.settle(2000);
    await note("edit inside the group");
    await app.undo();
    await note("undo the group edit");
    app.select("A");
    app.command("edit.delete");
    await note("delete A");
    await app.undo();
    await note("undo the delete");
    const saved = (await app.save()).bytes;
    app.close();
    app = await App.openBytes(saved);
    await note("reopened");
    app.close();
    app = await App.openBytes(await documentWithMeasurements("two"));
    await note("a second document");

    const states = log.map((entry) => JSON.stringify([(entry as { points: unknown }).points, (entry as { segments: unknown }).segments]));
    if (process.env.TAPE_OUT) writeFileSync(process.env.TAPE_OUT, JSON.stringify(log, null, 1));
    // Not vacuous: the measurements are there at the start and the edits changed them along the way.
    expect((log[0] as { points: unknown[] }).points.length).toBe(4);
    expect(new Set(states).size).toBeGreaterThan(2);
  });
});
