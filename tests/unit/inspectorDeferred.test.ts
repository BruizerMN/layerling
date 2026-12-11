import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shapeWithInspectorPatch } from "@/components/LayerlingEditor";
import { GEAR_TYPE_OPTIONS, gearTypePatch, getShapeProperties } from "@/components/workplane/ShapeInspector";
import { meshForShape } from "@/lib/editorMeshCore";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { InspectorEngine, type InvokeAck, type InvokeRequest } from "@/lib/inspector/engine";
import { shapeWithParametricSource } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

/**
 * Package B, B0 (Build 0173): the three defects the Package A tests could not see.
 * The vase's body is built on a worker and its patch arrives LATER; without a worker (as in every earlier test) it comes at once. So here there is one:
 * a stand-in that answers after a delay (with an error, on which the body is then built in place; the asynchronous boundary is the real one).
 */
let delay = 15;
let silent = false;
const g = globalThis as unknown as { window?: unknown; Worker?: unknown };
const before = { window: g.window, Worker: g.Worker };
beforeAll(() => {
  g.window = globalThis;
  g.Worker = class {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: unknown = null;
    postMessage(request: { requestId: number }) { if (!silent) setTimeout(() => this.onmessage?.({ data: { requestId: request.requestId, error: "stand-in" } }), delay); }
    terminate() {}
  };
});
afterAll(() => { g.window = before.window; g.Worker = before.Worker; });

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
const twist = (editor: FakeEditor) => (editor.get("A") as unknown as { vase?: { twist?: number } }).vase?.twist ?? 0;
function vaseRig() {
  const editor = new FakeEditor([make("vase", "A")], ["A"]);
  const pending: number[] = [];
  Object.assign(editor, { pendingChanged: (list: unknown[]) => pending.push(list.length) });
  const engine = new InspectorEngine(editor);
  let seq = 0;
  const send = (request: Partial<InvokeRequest>): Promise<InvokeAck> => { seq += 1; return engine.invoke({ opId: `o${seq}`, seq, objectIds: ["A"], rowId: "vase.twist", op: "setValue", ...request } as InvokeRequest); };
  const drag = (phase: "begin" | "change" | "end" | "cancel", extra: Partial<InvokeRequest> = {}, id = "g1") => send({ op: "gesture", gesture: { id, phase }, ...extra });
  return { editor, engine, send, drag, pending };
}

describe("deferred results: the vase (MA-D03)", () => {
  it("a typed value is acknowledged when it has been written, not before", async () => {
    const { editor, send, pending } = vaseRig();
    const ack = await send({ text: "91" });
    expect([ack.status, twist(editor), ack.row?.value]).toEqual(["applied", 91, 91]);
    expect(editor.history.length).toBe(1);
    expect(pending).toEqual([1, 0]);
  });
  it("a slider drag writes as it goes and ends as one history step", async () => {
    const { editor, drag } = vaseRig();
    await drag("begin");
    expect((await drag("change", { position: 100 })).status).toBe("applied");
    expect(twist(editor)).toBe(100);
    await drag("change", { position: 200 });
    await drag("end");
    expect([twist(editor), editor.history.length, editor.holdDepth]).toEqual([200, 1, 0]);
  });
  it("a label drag (scrub) works too", async () => {
    const { editor, drag } = vaseRig();
    await drag("begin");
    await drag("change", { pixels: 40 });
    await drag("end");
    expect(twist(editor)).toBeGreaterThan(0);
    expect(editor.history.length).toBe(1);
  });
  it("Escape while a value is still being built: nothing of it is written, no history step", async () => {
    const { editor, drag } = vaseRig();
    await drag("begin");
    const change = drag("change", { position: 111 });
    const cancel = drag("cancel");
    expect((await change).status).toBe("superseded");
    expect((await cancel).status).toBe("applied");
    await settle();
    expect([twist(editor), editor.history.length, editor.holdDepth]).toEqual([0, 0, 0]);
  });
  it("another change of the object during the build ends the drag and the late result is dropped", async () => {
    const { editor, engine, drag } = vaseRig();
    await drag("begin");
    const change = drag("change", { position: 123 });
    await Promise.resolve(); await Promise.resolve();
    editor.shapes = editor.shapes.map((s) => ({ ...s, height: s.height + 5 }));
    engine.checkGesture();
    expect((await change).status).toBe("interrupted");
    await settle();
    expect(twist(editor)).toBe(0);
  });
  it("Save and Undo wait: a flush resolves only after the pending result is in", async () => {
    const { editor, engine, send } = vaseRig();
    const edit = send({ text: "57" });
    let seen = -1;
    await engine.flush().then(() => { seen = twist(editor); });
    expect(seen).toBe(57);
    expect((await edit).status).toBe("applied");
  });
  it("a build that never answers is reported failed, writes nothing, and a late answer is ignored", async () => {
    const { editor, send } = vaseRig();
    silent = true;
    const edit = send({ text: "77" });
    await settle();
    editor.advance(31_000);
    const ack = await edit;
    silent = false;
    expect([ack.status, twist(editor), editor.history.length]).toEqual(["failed", 0, 0]);
  });
  it("the later of two typed values wins and each is answered", async () => {
    const { editor, send } = vaseRig();
    const first = send({ text: "31" });
    const second = send({ text: "62" });
    expect([(await first).status, (await second).status, twist(editor)]).toEqual(["applied", "applied", 62]);
  });
});

describe("gear type (MA-D04)", () => {
  it("the native Inspector offers every type; each choice writes the page's own patch, the rows follow and the body changes", async () => {
    const gear = make("gear", "A");
    const row = new InspectorEngine(new FakeEditor([gear], ["A"])).describe("A")!.find((r) => r.id === "gearType")!;
    expect([row.type, row.value]).toEqual(["select", "spur"]);
    expect(row.options!.map((o) => o.value)).toEqual(GEAR_TYPE_OPTIONS.map((o) => o.value));
    const outline = (shape: WorkplaneShape) => JSON.stringify(meshForShape(shape).vertices);
    for (const { value } of GEAR_TYPE_OPTIONS.filter((o) => o.value !== "spur")) {
      const editor = new FakeEditor([gear], ["A"]);
      const engine = new InspectorEngine(editor);
      expect((await engine.invoke({ opId: "t", seq: 1, objectIds: ["A"], rowId: "gearType", op: "choose", value })).status, value).toBe("applied");
      const got = editor.get("A");
      expect(got, value).toMatchObject(JSON.parse(JSON.stringify(gearTypePatch(gear, value))));
      const web = getShapeProperties(got, () => undefined, DEFAULT_WORKPLANE_WORKSPACE).map((r) => r.id);
      expect(engine.describe("A")!.filter((r) => r.section === "properties" && r.id !== "gearType" && r.id !== "keepProportions").map((r) => r.id), value).toEqual(web);
      expect(outline(got), value).not.toBe(outline(gear));
    }
  });
});

describe("a turned body kept as a mesh with its source (MA-D02)", () => {
  // As an older version left a 20 x 40 cylinder turned 90 degrees about X: a mesh whose frame is 20 x 40 x 20, and the original beside it.
  const legacy = (): WorkplaneShape => ({
    ...make("cylinder", "A", { height: 40 }), kind: "mesh", width: 20, depth: 40, height: 20, size: 40,
    importedMesh: { positions: [-10, 0, -20, 10, 0, -20, 0, 20, 20, 0, 0, 20], baseWidth: 20, baseDepth: 40, baseHeight: 20, triangleCount: 4, sourceFormat: "json" },
    parametricSource: { kind: "cylinder", width: 20, depth: 20, height: 40, size: 20, rotation: 0, rotationX: 90, rotationZ: 0 },
  }) as WorkplaneShape;
  const rig = () => {
    const editor = new FakeEditor([legacy()], ["A"]);
    editor.updateShape = (id, patch) => { editor.shapes = editor.shapes.map((s) => (s.id === id ? (shapeWithInspectorPatch(s, patch) as WorkplaneShape) : s)); editor.history.push(1); return { status: "applied" }; };
    return { editor, engine: new InspectorEngine(editor) };
  };
  it("offers the original's rows with the original's values, as the page's Inspector does", () => {
    const rows = rig().engine.describe("A")!;
    const properties = rows.filter((r) => r.section === "properties").map((r) => r.id);
    expect(properties).toContain("diameter");
    expect(properties).not.toContain("length");
    expect(rows.find((r) => r.id === "height")!.value).toBe(40);
    expect(rows.find((r) => r.id === "diameter")!.value).toBe(20);
  });
  it("an edit changes the named dimension of the original and keeps its turn", async () => {
    const { editor, engine } = rig();
    const ack = await engine.invoke({ opId: "h", seq: 1, objectIds: ["A"], rowId: "height", op: "setValue", text: "60" });
    expect(ack.status).toBe("applied");
    const form = shapeWithParametricSource(editor.get("A"));
    expect([form.kind, form.width, form.depth, form.height, form.rotationX]).toEqual(["cylinder", 20, 20, 60, 90]);
  });
});
