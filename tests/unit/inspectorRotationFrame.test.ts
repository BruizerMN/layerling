import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NativeInspector, type InspectorTransport, type SurfaceEnv } from "@/lib/host/nativeInspector";
import type { HostEvent } from "@/lib/host/hostProtocol";
import { getRotationFrame, resetRotationFrameCache, setRotationFrame } from "@/lib/rotationFrame";
import { loadTextFonts } from "@/lib/textFonts";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

beforeAll(async () => { await loadTextFonts(); });
afterEach(() => resetRotationFrameCache());

const registry = JSON.parse(readFileSync(path.resolve(__dirname, "../../apps/web/src/lib/host/inspector-protocol.v1.json"), "utf8"));

class FakeTransport implements InspectorTransport {
  listener: ((event: HostEvent) => void) | null = null;
  sent: Array<{ type: string; payload: Record<string, any> }> = [];
  supports() { return true; }
  documentId() { return "doc1"; }
  send(type: string, payload: Record<string, unknown>) { this.sent.push({ type, payload }); return Promise.resolve(); }
  onEvent(listener: (event: HostEvent) => void) { this.listener = listener; return () => { this.listener = null; }; }
  deliver(type: string, payload: Record<string, unknown>) { this.listener?.({ session: "s", protocol: 3, id: `e${this.sent.length}`, type, payload: { documentId: "doc1", ...payload } } as HostEvent); }
  of(type: string) { return this.sent.filter((m) => m.type === type); }
}
const settle = async (editor: FakeEditor) => { for (let i = 0; i < 6; i++) { for (let j = 0; j < 12; j++) await Promise.resolve(); editor.advance(5); } };

function rig(locked = false) {
  const editor = new FakeEditor([make("box", "A", { color: "#d41721", ...(locked ? { locked: true } : {}) })], ["A"]);
  const transport = new FakeTransport();
  const env = Object.assign(editor, {
    getSelectedIds: () => editor.selected,
    canOpenGroup: () => false, canSeparateParts: () => false, separateParts: () => undefined, openGroup: () => undefined,
    rememberColor: () => undefined, setProportionLock: () => undefined, setPositionAtEdge: () => undefined,
    getRotationFrame, setRotationFrame,
  });
  const surface: SurfaceEnv = {
    getTab: () => "object", setTab: () => undefined, getNested: () => null, getHidden: () => ({ count: 0, unhideAll: () => undefined }),
    multi: { canUpdateShapes: true, canFitOutline: true, setHole: () => undefined, setColor: () => undefined, updateShapes: () => undefined, fitOutline: () => undefined, toggleLocked: () => undefined, toggleHidden: () => undefined },
    colors: { palette: ["#d41721"], recent: () => [], kept: () => [], remember: () => undefined, toggleKept: () => undefined },
  };
  const inspector = new NativeInspector(env as any, transport, { coalesceMs: 10 }, () => surface);
  inspector.start();
  transport.deliver("inspector.watch", { watching: true, handles: ["object"] });
  return { editor, transport, inspector };
}
const rowsOf = (transport: FakeTransport) => transport.of("inspector.context").at(-1)!.payload.rows as Array<Record<string, any>>;

describe("the Handles row of the Rotation section (0.5.4)", () => {
  it("is the first row of the section, a two-choice select drawn as a segmented control, Global by default", async () => {
    const { transport, editor } = rig();
    await settle(editor);
    const rows = rowsOf(transport);
    const inRotation = rows.filter((r) => r.section === "rotation");
    expect(inRotation[0]).toMatchObject({ id: "rotationFrame", type: "select", label: "Handles", value: "global", enabled: true, segmented: true });
    expect(inRotation[0].options).toEqual([{ value: "global", label: "Global" }, { value: "local", label: "Local" }]);
    expect(inRotation.slice(1).map((r) => r.id)).toEqual(["rotateX", "rotateY", "rotateZ"]);
    // No other select asks to be segmented.
    expect(rows.filter((r) => r.type === "select" && r.id !== "rotationFrame").every((r) => r.segmented === undefined)).toBe(true);
  });

  it("stays enabled on a locked object: it is a preference, and it changes no object", async () => {
    const { transport, editor } = rig(true);
    await settle(editor);
    const rows = rowsOf(transport);
    expect(rows.find((r) => r.id === "rotationFrame")?.enabled).toBe(true);
    expect(rows.find((r) => r.id === "rotateX")?.enabled).toBe(false);
  });

  it("choosing a frame is acknowledged, changes the preference and nothing else: no history step, no change to the object", async () => {
    const { transport, editor } = rig();
    await settle(editor);
    const before = JSON.stringify(editor.shapes);
    const steps = editor.history.length;
    transport.deliver("inspector.invoke", { opId: "o1", seq: 1, objectIds: ["A"], rowId: "rotationFrame", op: "choose", value: "local" });
    await settle(editor);
    expect(transport.of("inspector.ack").map((m) => [m.payload.rowId, m.payload.status])).toEqual([["rotationFrame", "applied"]]);
    expect(getRotationFrame()).toBe("local");
    expect(JSON.stringify(editor.shapes)).toBe(before);
    expect(editor.history.length).toBe(steps);
    transport.deliver("inspector.invoke", { opId: "o2", seq: 2, objectIds: ["A"], rowId: "rotationFrame", op: "choose", value: "global" });
    await settle(editor);
    expect(getRotationFrame()).toBe("global");
    expect(editor.history.length).toBe(steps);
  });

  it("the registry lets a row descriptor carry `segmented`", () => {
    expect(registry.RowDescriptor.optional).toContain("segmented");
  });
});
