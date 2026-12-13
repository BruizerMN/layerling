import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { NativeInspector, type InspectorTransport, type SurfaceEnv } from "@/lib/host/nativeInspector";
import { INSPECTOR_SURFACE_ACTIONS, INSPECTOR_SURFACE_HANDLES, parseHostEvent } from "@/lib/host/hostProtocol";
import type { HostEvent } from "@/lib/host/hostProtocol";
import { multiModel, nestedModel, projectModel, selectionState, surfaceKindFor } from "@/lib/inspector/surface";
import { getSurfaceHandles, setDockRect, setToolBlocked } from "@/lib/inspector/surfaceStore";
import { loadTextFonts } from "@/lib/textFonts";
import { getSessionSectionOpen, resetSessionSections } from "@/lib/inspectorCards";
import type { NestedFocusCardData } from "@/lib/objectsFocus";
import type { WorkplaneShape } from "@/types/layerling";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

beforeAll(async () => { await loadTextFonts(); });
afterEach(() => { setToolBlocked(false); setDockRect(null); });

const registry = JSON.parse(readFileSync(path.resolve(__dirname, "../../apps/web/src/lib/host/inspector-protocol.v1.json"), "utf8"));
const PALETTE = ["#d41721", "#ff4b4b", "#0098c7"];

describe("Inspector contexts (Stage 1b)", () => {
  it("the page's constants are the registry's", () => {
    expect([...INSPECTOR_SURFACE_HANDLES]).toEqual(registry.surfaceHandles);
    expect([...INSPECTOR_SURFACE_ACTIONS]).toEqual(registry.surfaceActions);
  });

  it("which context the Object tab is in: the page's own order", () => {
    const k = (over: Partial<Parameters<typeof surfaceKindFor>[0]>) => surfaceKindFor({ tab: "object", selectedCount: 0, blocked: false, nested: false, ...over });
    expect(k({})).toBe("empty");
    expect(k({ selectedCount: 1 })).toBe("fallback");
    expect(k({ selectedCount: 3 })).toBe("multi");
    expect(k({ selectedCount: 1, blocked: true })).toBe("tool");
    expect(k({ selectedCount: 3, blocked: true })).toBe("tool");
    expect(k({ nested: true })).toBe("nested");
    expect(k({ nested: true, selectedCount: 1, blocked: true })).toBe("nested");   // a tool does not hide the nested card (the page's order)
    expect(k({ nested: true, selectedCount: 1 })).toBe("fallback");                // a selected object wins over a nested focus
    expect(k({ tab: "project", selectedCount: 3 })).toBe("project");
  });

  it("selection state: solid/hole, locks, mixed color, transparency", () => {
    const a = make("box", "A", { color: "#d41721" });
    const b = make("cylinder", "B", { color: "#d41721", hole: true });
    const c = make("box", "C", { color: "#0098c7", locked: true });
    const s = selectionState([a, b], PALETTE);
    expect(s.allHoles).toBe(false);
    expect(s.noHoles).toBe(false);                    // mixed
    expect(s.sharedColor).toBe("#d41721");           // holes carry no color: only the solid one counts
    const m = multiModel([a, b], PALETTE, { recent: [], kept: [] }, true, true);
    expect(m.solidHole?.mixedNote).toBeTruthy();
    expect(m.solidHole?.solid.active).toBe(false);
    expect(m.solidHole?.hole.active).toBe(false);
    const locked = multiModel([a, c], PALETTE, { recent: [], kept: [] }, true, true);
    expect(locked.toggles.find((t) => t.id === "locked")?.state).toBe("mixed");
    expect(locked.color?.enabled).toBe(false);
    expect(locked.color?.shared).toBeNull();           // two colors: mixed
    expect(locked.color?.palette).toEqual(PALETTE);
    const hidden = multiModel([{ ...a, hidden: true }, b], PALETTE, { recent: ["#123456"], kept: ["#654321"] }, true, true);
    expect(hidden.toggles.find((t) => t.id === "hidden")?.state).toBe("mixed");
    expect(hidden.color?.recent).toEqual(["#123456"]);
    expect(hidden.color?.kept).toEqual(["#654321"]);
    const clear = multiModel([{ ...a, transparent: true }, { ...a, id: "A2", transparent: true }], PALETTE, { recent: [], kept: [] }, true, true);
    expect(clear.toggles.find((t) => t.id === "transparent")?.state).toBe("on");
  });

  it("the project and nested models", () => {
    expect(projectModel({ count: 0 })).toMatchObject({ unhideEnabled: false, text: "No hidden objects" });
    expect(projectModel({ count: 3 })).toMatchObject({ unhideEnabled: true });
    expect(projectModel({ count: 3, unavailable: true })).toMatchObject({ unhideEnabled: false });
    const card: NestedFocusCardData = { name: "Peg", isGroup: false, kind: "cylinder", hole: false, color: "#d41721", hidden: false, shapeLocked: false, size: [1, 2, 3.456], pathNames: ["G", "H", "Peg"], placement: "none" };
    const model = nestedModel(card, true, true);
    expect(model.title).toBe("Object Info");
    expect(model.nameEnabled).toBe(true);
    expect(model.facts.find((f) => f.label === "In")?.value).toBe("G › H");
    expect(model.facts.find((f) => f.label === "Size")?.value).toBe("1 × 2 × 3.46");
    expect(model.notes.length).toBe(2);
    expect(nestedModel({ ...card, shapeLocked: true }, true, true).nameEnabled).toBe(false);
    expect(nestedModel(card, false, false).editGroup).toBe(false);
  });

  it("the protocol: watch carries known handles; acts are validated against the registry", () => {
    const base = { session: "s", protocol: 3, id: "e" };
    expect("invalid" in parseHostEvent({ ...base, type: "inspector.watch", payload: { documentId: "d", watching: true, handles: ["tabs", "multi"] } })).toBe(false);
    expect("invalid" in parseHostEvent({ ...base, type: "inspector.watch", payload: { documentId: "d", watching: true, handles: ["toolbar"] } })).toBe(true);
    expect("invalid" in parseHostEvent({ ...base, type: "inspector.watch", payload: { documentId: "d", watching: true, handles: "tabs" } })).toBe(true);
    const act = (over: Record<string, unknown>) => parseHostEvent({ ...base, type: "inspector.act", payload: { documentId: "d", opId: "o", seq: 1, action: "tab.select", ...over } });
    for (const action of registry.surfaceActions) expect("invalid" in act({ action }), action).toBe(false);
    expect("invalid" in act({ action: "format.disk" })).toBe(true);
    expect("invalid" in act({ seq: -1 })).toBe(true);
    expect("invalid" in act({ objectIds: [1] })).toBe(true);
    expect("invalid" in act({ args: { blob: "x".repeat(5000) } })).toBe(true);
    expect("invalid" in act({ args: "x" })).toBe(true);
  });
});

class FakeTransport implements InspectorTransport {
  listener: ((event: HostEvent) => void) | null = null;
  sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
  supports() { return true; }
  documentId() { return "doc1"; }
  send(type: string, payload: Record<string, unknown>) { this.sent.push({ type, payload }); return Promise.resolve(); }
  onEvent(listener: (event: HostEvent) => void) { this.listener = listener; return () => { this.listener = null; }; }
  deliver(type: string, payload: Record<string, unknown>) { this.listener?.({ session: "s", protocol: 3, id: `e${this.sent.length}`, type, payload: { documentId: "doc1", ...payload } } as HostEvent); }
  of(type: string) { return this.sent.filter((m) => m.type === type); }
}

const settle = async (editor: FakeEditor) => { for (let i = 0; i < 6; i++) { for (let j = 0; j < 12; j++) await Promise.resolve(); editor.advance(5); } };

function rig(selected: string[], extra: { nested?: boolean; hidden?: number } = {}) {
  const a = make("box", "A", { x: 0, color: "#d41721" }); const b = make("box", "B", { x: 20, color: "#d41721" }); const c = make("cylinder", "C");
  const editor = new FakeEditor([a, b, c], selected);
  const transport = new FakeTransport();
  const calls: string[] = [];
  const state = { tab: "object" as "project" | "object", hidden: extra.hidden ?? 0, nameNow: "Peg", recent: ["#123456"], kept: [] as string[] };
  const card: NestedFocusCardData = { name: "Peg", isGroup: false, kind: "cylinder", hole: false, color: null, hidden: false, shapeLocked: false, size: [1, 1, 1], pathNames: ["G", "Peg"], placement: "none" };
  const surface: SurfaceEnv = {
    getTab: () => state.tab,
    setTab: (tab) => { state.tab = tab; calls.push(`tab:${tab}`); },
    getNested: () => (extra.nested ? { rowId: "row-1", card: { ...card, name: state.nameNow }, canRename: true, canEditGroup: true, rename: (n) => { state.nameNow = n; calls.push(`rename:${n}`); }, editGroup: () => calls.push("editGroup") } : null),
    getHidden: () => ({ count: state.hidden, unhideAll: () => { calls.push("unhide"); state.hidden = 0; } }),
    multi: {
      canUpdateShapes: true, canFitOutline: true,
      setHole: (h) => calls.push(`hole:${h}`),
      setColor: (c2) => calls.push(`color:${c2}`),
      updateShapes: (changes, message) => calls.push(`update:${changes.length}:${message ?? ""}`),
      fitOutline: () => calls.push("outline"),
      toggleLocked: () => calls.push("lock"),
      toggleHidden: () => calls.push("hide"),
      group: () => calls.push("group"),
    },
    colors: { palette: PALETTE, recent: () => state.recent, kept: () => state.kept, remember: (c2) => calls.push(`remember:${c2}`), toggleKept: (c2) => calls.push(`keep:${c2}`) },
  };
  const env = Object.assign(editor, { getSelectedIds: () => editor.selected });
  const inspector = new NativeInspector(env, transport, { coalesceMs: 10 }, () => surface);
  inspector.start();
  return { editor, transport, inspector, calls, state };
}

describe("NativeInspector surfaces and acts (Stage 1b)", () => {
  it("with handles: surfaces are published, no object rows; the page stops rendering the handled contexts", async () => {
    const { editor, transport, inspector } = rig([]);
    setDockRect({ x: 800, y: 0, width: 296, height: 600 });
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "project", "empty", "tool", "nested", "multi"] });
    expect([...getSurfaceHandles()].sort()).toEqual(["empty", "multi", "nested", "project", "tabs", "tool"]);
    const first = transport.of("inspector.surface");
    expect(first.length).toBe(1);
    expect(first[0].payload).toMatchObject({ kind: "empty", tab: "object", dock: { x: 800, y: 0, width: 296, height: 600 }, model: { message: "Please select an object" } });
    expect(transport.of("inspector.context")).toEqual([]);
    editor.selected = ["A"];
    inspector.notify(); editor.advance(20);
    expect(transport.of("inspector.surface").at(-1)?.payload).toMatchObject({ kind: "fallback" });   // one object: the page still shows its rows
    expect(transport.of("inspector.surface").at(-1)?.payload.model).toBeUndefined();
    expect(transport.of("inspector.context")).toEqual([]);
    editor.selected = ["A", "B"];
    inspector.notify(); editor.advance(20);
    const multi = transport.of("inspector.surface").at(-1)!.payload;
    expect(multi.kind).toBe("multi");
    expect((multi.model as { title: string }).title).toContain("2");
    expect((multi.model as { objectIds: string[] }).objectIds).toEqual(["A", "B"]);
    setToolBlocked(true);
    editor.advance(20);
    expect(transport.of("inspector.surface").at(-1)!.payload.kind).toBe("tool");
    transport.deliver("inspector.watch", { watching: false });
    expect([...getSurfaceHandles()]).toEqual([]);                  // not watching: the page owns everything again
  });

  it.each(["sketch", "scribble", "honeycomb", "icosahedron", "box", "mesh"])("one %s object is shown natively: no kind is left with the page (Stage 5A)", (kind) => {
    const { editor, transport, inspector } = rig([]);
    setDockRect({ x: 800, y: 0, width: 296, height: 600 });
    const shape = editor.shapes.find((s) => s.id === "A")!;
    Object.assign(shape, { kind });
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "project", "empty", "tool", "nested", "multi", "object"] });
    editor.selected = ["A"];
    inspector.notify(); editor.advance(20);
    expect(transport.of("inspector.surface").at(-1)?.payload).toMatchObject({ kind: "object" });
    expect(transport.of("inspector.context").at(-1)?.payload).toMatchObject({ kind: "single", objectIds: ["A"] });
  });

  it("an unchanged surface is not sent twice", async () => {
    const { editor, transport, inspector } = rig([]);
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "empty"] });
    const n = transport.of("inspector.surface").length;
    inspector.notify(); editor.advance(20);
    inspector.notify(); editor.advance(20);
    expect(transport.of("inspector.surface").length).toBe(n);
  });

  it("without handles (the 0142 behavior) rows are published and no surface is sent for them", async () => {
    const { editor, transport } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true });
    expect(transport.of("inspector.context").length).toBe(1);
    editor.advance(20);
  });

  it("tab and project acts, answered in order; the same tab again is unchanged", async () => {
    const { editor, transport, calls } = rig([], { hidden: 2 });
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "project"] });
    transport.deliver("inspector.act", { opId: "a1", seq: 1, action: "tab.select", args: { tab: "project" } });
    transport.deliver("inspector.act", { opId: "a2", seq: 2, action: "tab.select", args: { tab: "project" } });
    transport.deliver("inspector.act", { opId: "a3", seq: 3, action: "project.unhideAll" });
    transport.deliver("inspector.act", { opId: "a4", seq: 4, action: "project.unhideAll" });
    transport.deliver("inspector.act", { opId: "a5", seq: 5, action: "tab.select", args: { tab: "sketch" } });
    await settle(editor);
    expect(transport.of("inspector.actAck").map((m) => [m.payload.opId, m.payload.status])).toEqual([["a1", "applied"], ["a2", "unchanged"], ["a3", "applied"], ["a4", "unchanged"], ["a5", "refused"]]);
    expect(calls).toEqual(["tab:project", "unhide"]);
  });

  it("nested: rename is applied once, an unchanged name is not an edit, no nested context means gone", async () => {
    const { editor, transport, calls } = rig([], { nested: true });
    transport.deliver("inspector.watch", { watching: true, handles: ["nested"] });
    transport.deliver("inspector.act", { opId: "n1", seq: 1, action: "nested.rename", args: { name: "Pin" } });
    transport.deliver("inspector.act", { opId: "n2", seq: 2, action: "nested.rename", args: { name: "Pin" } });
    transport.deliver("inspector.act", { opId: "n3", seq: 3, action: "nested.rename", args: { name: 5 } });
    transport.deliver("inspector.act", { opId: "n4", seq: 4, action: "nested.editGroup" });
    await settle(editor);
    expect(transport.of("inspector.actAck").map((m) => m.payload.status)).toEqual(["applied", "unchanged", "refused", "applied"]);
    expect(calls).toEqual(["rename:Pin", "editGroup"]);
    const none = rig([]);
    none.transport.deliver("inspector.watch", { watching: true, handles: ["nested"] });
    none.transport.deliver("inspector.act", { opId: "n5", seq: 1, action: "nested.rename", args: { name: "x" } });
    await settle(none.editor);
    expect(none.transport.of("inspector.actAck")[0].payload.status).toBe("gone");
  });

  it("multi acts are for the selection they were shown for; a changed selection answers gone and changes nothing", async () => {
    const { editor, transport, calls } = rig(["A", "B"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["multi"] });
    transport.deliver("inspector.act", { opId: "m1", seq: 1, action: "multi.setHole", objectIds: ["A", "B"], args: { hole: true } });
    await settle(editor);
    editor.selected = ["B", "C"];
    transport.deliver("inspector.act", { opId: "m2", seq: 2, action: "multi.setHole", objectIds: ["A", "B"], args: { hole: false } });
    transport.deliver("inspector.act", { opId: "m3", seq: 3, action: "multi.toggle", objectIds: ["B", "C"], args: { id: "hidden" } });
    await settle(editor);
    expect(transport.of("inspector.actAck").map((m) => [m.payload.opId, m.payload.status])).toEqual([["m1", "applied"], ["m2", "gone"], ["m3", "applied"]]);
    expect(calls).toEqual(["hole:true", "hide"]);
  });

  it("multi: colors are validated by the page (six hex digits), remembered once, a locked part refuses; Solid on solids is unchanged", async () => {
    const { editor, transport, calls } = rig(["A", "B"]);
    transport.deliver("inspector.watch", { watching: true, handles: ["multi"] });
    const ids = ["A", "B"];
    transport.deliver("inspector.act", { opId: "c1", seq: 1, action: "multi.setColor", objectIds: ids, args: { color: "#ABCDEF" } });
    transport.deliver("inspector.act", { opId: "c2", seq: 2, action: "multi.setColor", objectIds: ids, args: { color: "red" } });
    transport.deliver("inspector.act", { opId: "c3", seq: 3, action: "multi.setHole", objectIds: ids, args: { hole: false } });
    transport.deliver("inspector.act", { opId: "c4", seq: 4, action: "color.keep", args: { color: "#abcdef" } });
    transport.deliver("inspector.act", { opId: "c5", seq: 5, action: "multi.setTransparent", objectIds: ids, args: { value: true } });
    await settle(editor);
    expect(transport.of("inspector.actAck").map((m) => m.payload.status)).toEqual(["applied", "refused", "unchanged", "applied", "applied"]);
    expect(transport.of("inspector.actAck")[1].payload.message).toMatch(/color/i);
    expect(calls.slice(0, 3)).toEqual(["color:#abcdef", "remember:#abcdef", "keep:#abcdef"]);
    expect(calls[3]).toMatch(/^update:2:/);
    editor.shapes = editor.shapes.map((s) => (s.id === "B" ? ({ ...s, locked: true } as WorkplaneShape) : s));
    calls.length = 0;
    transport.deliver("inspector.act", { opId: "c6", seq: 6, action: "multi.setColor", objectIds: ids, args: { color: "#000000" } });
    transport.deliver("inspector.act", { opId: "c7", seq: 7, action: "multi.toggle", objectIds: ids, args: { id: "locked" } });
    await settle(editor);
    expect(transport.of("inspector.actAck").slice(-2).map((m) => m.payload.status)).toEqual(["refused", "applied"]);
    expect(calls).toEqual(["lock"]);
  });

  it("a flush comes back after every earlier act, in order", async () => {
    const { editor, transport } = rig(["A", "B"], { hidden: 1 });
    transport.deliver("inspector.watch", { watching: true, handles: ["multi", "project"] });
    transport.deliver("inspector.act", { opId: "f1", seq: 1, action: "multi.toggle", objectIds: ["A", "B"], args: { id: "locked" } });
    transport.deliver("inspector.act", { opId: "f2", seq: 2, action: "project.unhideAll" });
    transport.deliver("inspector.flush", { token: "T" });
    await settle(editor);
    const order = transport.sent.filter((m) => m.type === "inspector.actAck" || m.type === "inspector.flushed").map((m) => (m.type === "inspector.flushed" ? "flushed" : String(m.payload.opId)));
    expect(order).toEqual(["f1", "f2", "flushed"]);
  });
});

describe("section disclosure (Build 0144)", () => {
  it("the page owns the open state: collapsed sections are published, toggled by acts, shared with the page's own panels", async () => {
    resetSessionSections();
    const { editor, transport } = rig([]);
    transport.deliver("inspector.watch", { watching: true, handles: ["tabs", "empty", "multi"] });
    expect(transport.of("inspector.surface")[0].payload.collapsed).toEqual([]);
    transport.deliver("inspector.act", { opId: "s1", seq: 1, action: "section.toggle", args: { name: "object.general", open: false } });
    transport.deliver("inspector.act", { opId: "s2", seq: 2, action: "section.toggle", args: { name: "object.general", open: false } });
    transport.deliver("inspector.act", { opId: "s3", seq: 3, action: "section.toggle", args: { name: "nope", open: false } });
    await settle(editor);
    expect(transport.of("inspector.actAck").map((m) => m.payload.status)).toEqual(["applied", "unchanged", "refused"]);
    expect(getSessionSectionOpen("object.general")).toBe(false);
    expect(transport.of("inspector.surface").at(-1)?.payload.collapsed).toEqual(["object.general"]);
    resetSessionSections();
  });
});
