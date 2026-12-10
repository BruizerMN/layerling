import { beforeAll, describe, expect, it } from "vitest";
import { NativeInspector, type InspectorTransport, type SurfaceEnv } from "@/lib/host/nativeInspector";
import type { HostEvent } from "@/lib/host/hostProtocol";
import { getSurfaceHandles, setToolBlocked } from "@/lib/inspector/surfaceStore";
import { NATIVE_TIER1_KINDS, NATIVE_TIER2_KINDS, nativeObjectSupported, objectNotices } from "@/lib/inspector/nativeCoverage";
import { loadTextFonts } from "@/lib/textFonts";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

beforeAll(async () => { await loadTextFonts(); });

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

function rig(selected: string[]) {
  const a = make("box", "A", { color: "#d41721" }); const b = make("cylinder", "B");
  const editor = new FakeEditor([a, b], selected);
  const transport = new FakeTransport();
  const calls: string[] = [];
  const env = Object.assign(editor, {
    getSelectedIds: () => editor.selected,
    canOpenGroup: () => false, canSeparateParts: () => true, separateParts: (id: string) => { calls.push(`separate:${id}`); }, openGroup: (id: string) => { calls.push(`open:${id}`); },
    rememberColor: (hex: string) => { calls.push(`remember:${hex}`); }, setProportionLock: (v: boolean) => { calls.push(`lock:${v}`); }, setPositionAtEdge: (v: boolean) => { calls.push(`edge:${v}`); },
  });
  const surface: SurfaceEnv = {
    getTab: () => "object", setTab: () => undefined, getNested: () => null, getHidden: () => ({ count: 0, unhideAll: () => undefined }),
    multi: { canUpdateShapes: true, canFitOutline: true, setHole: () => undefined, setColor: () => undefined, updateShapes: () => undefined, fitOutline: () => undefined, toggleLocked: () => undefined, toggleHidden: () => undefined },
    colors: { palette: ["#d41721"], recent: () => [], kept: () => [], remember: () => undefined, toggleKept: () => undefined },
  };
  const inspector = new NativeInspector(env as any, transport, { coalesceMs: 10 }, () => surface);
  inspector.start();
  return { editor, transport, inspector, calls };
}

describe("the object context (Build 0147, the development gate)", () => {
  it("a drag of a field's name is worked out by the page, is one history step, and Escape takes it back (Build 0149)", async () => {
    const { transport, editor } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "project", "empty", "tool", "nested", "multi", "object"] });
    const height = () => editor.shapes.find((sh) => sh.id === "A")!.height;
    const send = (n: number, phase: string, extra: Record<string, unknown> = {}, id = "g1") => transport.deliver("inspector.invoke", { opId: `s${n}`, seq: n, objectIds: ["A"], rowId: "height", op: "gesture", gesture: { id, phase }, ...extra });
    const start = height()!; const steps = editor.history.length;
    send(1, "begin"); send(2, "change", { pixels: 9 }); send(3, "change", { pixels: 41 }); send(4, "end");
    await settle(editor);
    expect(height()).toBe(start + 10);                       // ten notches of one unit (4 points each), measured from where the drag began
    expect(editor.history.length).toBe(steps + 1);           // one Undo step for the whole drag
    send(5, "begin", {}, "g2"); send(6, "change", { pixels: -20 }, "g2"); send(7, "cancel", {}, "g2");
    await settle(editor);
    expect(height()).toBe(start + 10);
    expect(editor.history.length).toBe(steps + 1);
  });

  it("color rows carry the page's palette as options; values and acks state resettable and formula (Build 0148)", async () => {
    const { transport, editor } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "project", "empty", "tool", "nested", "multi", "object"] });
    const rows = transport.of("inspector.context").at(-1)!.payload.rows as Array<{ id: string; type: string; options?: Array<{ value: string }> }>;
    expect(rows.find((r) => r.id === "shapeColor")?.options?.map((o) => o.value)).toEqual(["#d41721"]);
    expect(rows.filter((r) => r.type !== "color").every((r) => r.type === "select" || r.options === undefined)).toBe(true);
    transport.deliver("inspector.invoke", { opId: "o1", seq: 1, objectIds: ["A"], rowId: "height", op: "setValue", text: "37" });
    await settle(editor);
    const ack = transport.of("inspector.ack").at(-1)!.payload;
    expect(ack.status).toBe("applied");
    expect((ack.row as { resettable?: boolean }).resettable).toBe(true);
    // what the host last heard about the row, from whichever message carried it (a structure change republishes the context; a plain value change sends values)
    const heard = () => {
      let last: boolean | undefined;
      for (const m of transport.sent) {
        const rows = (m.type === "inspector.context" || m.type === "inspector.values" ? m.payload.rows : []) as Array<{ id: string; resettable?: boolean }>;
        const row = rows.find((r) => r.id === "height");
        if (row) last = row.resettable;
      }
      return last;
    };
    expect(heard()).toBe(true);
    transport.deliver("inspector.invoke", { opId: "o2", seq: 2, objectIds: ["A"], rowId: "height", op: "reset" });
    await settle(editor);
    expect((transport.of("inspector.ack").at(-1)!.payload.row as { resettable?: boolean }).resettable).toBe(false);
    expect(heard()).toBe(false);
  });

  it("an object whose card is its content (name tag) keeps the page's own Inspector with the gate on: surface fallback, no rows, no notices", async () => {
    const editor = new FakeEditor([make("box", "T", { layeredText: true })], ["T"]);
    const transport = new FakeTransport();
    const env = Object.assign(editor, { getSelectedIds: () => editor.selected, canOpenGroup: () => false, canSeparateParts: () => false });
    const surface: SurfaceEnv = {
      getTab: () => "object", setTab: () => undefined, getNested: () => null, getHidden: () => ({ count: 0, unhideAll: () => undefined }),
      multi: { canUpdateShapes: true, canFitOutline: true, setHole: () => undefined, setColor: () => undefined, updateShapes: () => undefined, fitOutline: () => undefined, toggleLocked: () => undefined, toggleHidden: () => undefined } as any,
      colors: { palette: ["#d41721"], recent: () => [], kept: () => [], remember: () => undefined, toggleKept: () => undefined },
    } as any;
    const inspector = new NativeInspector(env as any, transport, { coalesceMs: 10 }, () => surface);
    inspector.start();
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "project", "empty", "tool", "nested", "multi", "object"] });
    expect(transport.of("inspector.surface").at(-1)?.payload).toMatchObject({ kind: "fallback" });
    const context = transport.of("inspector.context").at(-1)!.payload;
    expect(context.rows).toEqual([]);
    expect(context.notices).toBeUndefined();
    expect(nativeObjectSupported(editor.shapes[0])).toBe(false);
  });
  it("with the object handle one object's rows are published with notices, the surface says object, and the page's own panel is told to step aside", async () => {
    const { transport } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "project", "empty", "tool", "nested", "multi", "object"] });
    expect(getSurfaceHandles().has("object")).toBe(true);
    expect(transport.of("inspector.surface").at(-1)?.payload).toMatchObject({ kind: "object" });
    const context = transport.of("inspector.context").at(-1)!.payload;
    expect(context.kind).toBe("single");
    const rows = context.rows as Array<{ id: string; section: string; type: string; cluster?: string; clusterIndex?: number }>;
    const ids = rows.map((r) => r.id);
    for (const id of ["name", "solidHole", "shapeColor", "hidden", "locked", "shapeLocked", "transparent", "openGroup", "separateParts", "length", "positionFrom", "positionX", "rotateZ", "keepProportions"]) expect(ids, id).toContain(id);
    expect([...new Set(rows.map((r) => r.section))]).toEqual(expect.arrayContaining(["general", "group", "properties", "position", "rotation", "taper", "twist", "slope", "narrow"]));
    expect(rows.find((r) => r.id === "positionY")).toMatchObject({ cluster: "position", clusterIndex: 1 });
    expect(rows.find((r) => r.id === "width")).toMatchObject({ cluster: "size", clusterIndex: 1 });
    expect(rows.find((r) => r.id === "separateParts")?.type).toBe("action");
    expect(context.notices).toEqual(objectNotices(make("box", "A")));
    expect((context.notices as string[])[0]).toMatch(/Surface texture/);
  });

  it("without it one object stays with the page (the 0143 behavior): no rows, surface fallback", async () => {
    const { transport } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "empty", "multi"] });
    expect(transport.of("inspector.surface").at(-1)?.payload.kind).toBe("fallback");
    expect(transport.of("inspector.context")).toEqual([]);
  });

  it("a tool that owns the view publishes no rows even with the object handle", async () => {
    const { transport, editor, inspector } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "tool", "object"] });
    setToolBlocked(true);
    inspector.notify(); editor.advance(30);
    expect(transport.of("inspector.surface").at(-1)?.payload.kind).toBe("tool");
    expect((transport.of("inspector.context").at(-1)?.payload.rows as unknown[]).length).toBe(0);
    setToolBlocked(false);
  });

  it("the new ops: an action row runs the editor's handler; a color row validates six hexadecimal digits and remembers a good one; toggles and choices go through the same patches", async () => {
    const { transport, editor, calls } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["object"] });
    const send = (rowId: string, extra: Record<string, unknown>, seq: number) => transport.deliver("inspector.invoke", { opId: `o${seq}`, seq, objectIds: ["A"], rowId, ...extra });
    send("separateParts", { op: "action" }, 1);
    send("shapeColor", { op: "setValue", text: "#ABCDEF" }, 2);
    send("shapeColor", { op: "setValue", text: "red" }, 3);
    send("hidden", { op: "toggle", value: true }, 4);
    send("solidHole", { op: "choose", value: "hole" }, 5);
    send("keepProportions", { op: "toggle", value: true }, 6);
    send("positionFrom", { op: "choose", value: "edge" }, 7);
    await settle(editor);
    const acks = transport.of("inspector.ack").map((m) => [m.payload.rowId, m.payload.status]);
    expect(acks).toEqual([["separateParts", "applied"], ["shapeColor", "applied"], ["shapeColor", "refused"], ["hidden", "applied"], ["solidHole", "applied"], ["keepProportions", "applied"], ["positionFrom", "applied"]]);
    expect(calls).toEqual(["separate:A", "remember:#abcdef", "lock:true", "edge:true"]);
    expect(editor.get("A")).toMatchObject({ color: "#abcdef", hidden: true, hole: true });
    expect(transport.of("inspector.ack")[2].payload.message).toMatch(/color/i);
  });

  it("the native object context covers the 34 Tier 1 and 12 Tier 2 kinds; a kind's own card is named in a notice (Package A)", () => {
    expect(NATIVE_TIER1_KINDS.length).toBe(34);
    expect(NATIVE_TIER2_KINDS.length).toBe(12);
    expect(objectNotices(make("box", "x")).length).toBe(1);
    expect(objectNotices(make("gridfinity", "x"))[0]).toContain("Surface texture");
  });
});
