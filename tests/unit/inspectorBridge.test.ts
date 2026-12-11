import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { NativeInspector, type InspectorTransport } from "@/lib/host/nativeInspector";
import { INSPECTOR_ACK_STATUSES, INSPECTOR_CAPABILITY, INSPECTOR_GESTURE_PHASES, INSPECTOR_OPS, parseHostEvent, parseInspectorInvoke } from "@/lib/host/hostProtocol";
import type { HostEvent } from "@/lib/host/hostProtocol";
import { loadTextFonts } from "@/lib/textFonts";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

beforeAll(async () => { await loadTextFonts(); });

const registry = JSON.parse(readFileSync(path.resolve(__dirname, "../../apps/web/src/lib/host/inspector-protocol.v1.json"), "utf8"));

describe("inspector.v1 registry and parsing (Build 0142)", () => {
  it("the page's constants are the registry's", () => {
    expect(INSPECTOR_CAPABILITY).toBe(registry.capability);
    expect([...INSPECTOR_OPS]).toEqual(registry.ops);
    expect([...INSPECTOR_GESTURE_PHASES]).toEqual(registry.gesturePhases);
    expect([...INSPECTOR_ACK_STATUSES]).toEqual(registry.ackStatus);
  });

  const base = { session: "s", protocol: 3, id: "e1" };
  const invoke = (payload: Record<string, unknown>) => parseHostEvent({ ...base, type: "inspector.invoke", payload: { documentId: "d", opId: "o1", seq: 1, objectIds: ["A"], rowId: "height", op: "setValue", ...payload } });

  it("every registry op is accepted by the page's parser, and nothing else is", () => {
    for (const op of registry.ops) {
      const extra = op === "gesture" ? { gesture: { id: "g", phase: "begin" } } : {};
      expect("invalid" in invoke({ op, ...extra }), op).toBe(false);
    }
    expect("invalid" in invoke({ op: "setvalue" })).toBe(true);
    expect("invalid" in invoke({ op: "delete" })).toBe(true);
  });

  it("an invoke needs ids, a row, a sequence number and typed optional fields", () => {
    expect("invalid" in invoke({ objectIds: [] })).toBe(true);
    expect("invalid" in invoke({ objectIds: [""] })).toBe(true);
    expect("invalid" in invoke({ rowId: "" })).toBe(true);
    expect("invalid" in invoke({ seq: -1 })).toBe(true);
    expect("invalid" in invoke({ seq: 1.5 })).toBe(true);
    expect("invalid" in invoke({ text: 5 })).toBe(true);
    expect("invalid" in invoke({ value: { x: 1 } })).toBe(true);
    expect("invalid" in invoke({ value: Number.NaN })).toBe(true);
    expect("invalid" in invoke({ dir: 2 })).toBe(true);
    expect("invalid" in invoke({ baseline: "x" })).toBe(true);
    expect("invalid" in invoke({ op: "gesture" })).toBe(true);
    expect("invalid" in invoke({ op: "gesture", gesture: { id: "g", phase: "pause" } })).toBe(true);
    expect("invalid" in invoke({ text: "x".repeat(registry.limits.maxTextLength + 1) })).toBe(true);
    expect("invalid" in invoke({ objectIds: Array.from({ length: registry.limits.maxObjectIds + 1 }, (_, i) => `o${i}`) })).toBe(true);
    const ok = invoke({ text: "12", dir: 1, modifiers: { shift: true }, openedWith: "10", baseline: 3, value: 4 });
    expect("invalid" in ok).toBe(false);
  });

  it("watch and flush are parsed; their fields are the registry's", () => {
    expect("invalid" in parseHostEvent({ ...base, type: "inspector.watch", payload: { documentId: "d", watching: true } })).toBe(false);
    expect("invalid" in parseHostEvent({ ...base, type: "inspector.watch", payload: { documentId: "d" } })).toBe(true);
    expect("invalid" in parseHostEvent({ ...base, type: "inspector.flush", payload: { documentId: "d", token: "t" } })).toBe(false);
    expect("invalid" in parseHostEvent({ ...base, type: "inspector.flush", payload: { documentId: "d" } })).toBe(true);
    expect(Object.keys(registry.hostToPage["inspector.invoke"].fields).sort()).toEqual(["baseline", "dir", "documentId", "follows", "gesture", "modifiers", "objectIds", "op", "openedWith", "opId", "pixels", "position", "rowId", "seq", "text", "value", "values"].sort());
  });

  it("parseInspectorInvoke is what the page uses: the same function is exported for the contract walker", () => {
    expect("invalid" in parseInspectorInvoke({ documentId: "d", opId: "o", seq: 0, objectIds: ["A"], rowId: "x", op: "toggle", value: true })).toBe(false);
  });
});

/** A host in miniature: it records what the page sends, and can answer late. */
class FakeTransport implements InspectorTransport {
  listener: ((event: HostEvent) => void) | null = null;
  sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
  granted = true;
  delayReplies = false;
  pendingReplies: Array<() => void> = [];
  supports() { return this.granted; }
  documentId() { return "doc1"; }
  send(type: string, payload: Record<string, unknown>) {
    this.sent.push({ type, payload });
    // sendUi waits for the host's "<type>.ok": a late host must not hold up the page's later messages
    if (this.delayReplies) return new Promise<void>((resolve) => this.pendingReplies.push(resolve));
    return Promise.resolve();
  }
  onEvent(listener: (event: HostEvent) => void) { this.listener = listener; return () => { this.listener = null; }; }
  deliver(type: string, payload: Record<string, unknown>) { this.listener?.({ session: "s", protocol: 3, id: `e${this.sent.length}`, type, payload: { documentId: "doc1", ...payload } } as HostEvent); }
  of(type: string) { return this.sent.filter((m) => m.type === type); }
}

const flushMicrotasks = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function rig(selected: string[] = ["A"]) {
  const a = make("box", "A", { x: 0 }); const b = make("box", "B", { x: 20 });
  const editor = new FakeEditor([a, b], selected);
  const transport = new FakeTransport();
  const env = Object.assign(editor, { getSelectedIds: () => editor.selected });
  const inspector = new NativeInspector(env, transport, { coalesceMs: 10 });
  inspector.start();
  return { editor, transport, inspector };
}

describe("NativeInspector page bridge (Build 0150)", () => {
  it("a flush says what the document now is BEFORE it answers, so that closing right after a drag still asks about saving", async () => {
    const { editor, transport } = rig();
    const order: string[] = [];
    // As the editor does it: the report is itself sent on a timer.
    Object.assign(editor, { reportDocumentState: () => { editor.setTimeout(() => order.push("document.changed"), 0); } });
    const send = transport.send.bind(transport);
    transport.send = (type: string, payload: Record<string, unknown>) => { if (type === "inspector.flushed") order.push(type); return send(type as never, payload as never); };
    transport.deliver("inspector.flush", { token: "t1" });
    await flushMicrotasks();
    expect(order).toEqual([]);                       // not answered yet
    editor.advance(0);
    expect(order).toEqual(["document.changed", "inspector.flushed"]);
  });
});

describe("NativeInspector page bridge (Build 0142)", () => {
  it("publishes nothing until the host watches, then the whole context; a hidden Inspector costs nothing", async () => {
    const { editor, transport, inspector } = rig();
    inspector.notify();
    editor.advance(50);
    expect(transport.sent).toEqual([]);
    transport.deliver("inspector.watch", { watching: true });
    const context = transport.of("inspector.context");
    expect(context.length).toBe(1);
    expect(context[0].payload).toMatchObject({ documentId: "doc1", kind: "single", objectIds: ["A"] });
    expect((context[0].payload.rows as Array<{ id: string }>).map((r) => r.id)).toContain("positionX");
    transport.deliver("inspector.watch", { watching: false });
    transport.sent.length = 0;
    editor.updateShape("A", { x: 9 });
    inspector.notify();
    editor.advance(50);
    expect(transport.sent).toEqual([]);                               // not watching: silent again
  });

  it("changes are coalesced into one values message with only the rows that changed, tagged with the context", async () => {
    const { editor, transport, inspector } = rig();
    transport.deliver("inspector.watch", { watching: true });
    const first = transport.of("inspector.context")[0].payload;
    transport.sent.length = 0;
    editor.updateShape("A", { x: 5 });
    editor.updateShape("A", { x: 6 });
    editor.updateShape("A", { x: 7 });
    inspector.notify(); inspector.notify(); inspector.notify();
    editor.advance(5);
    expect(transport.sent.length).toBe(0);                            // still gathering
    editor.advance(10);
    const values = transport.of("inspector.values");
    expect(values.length).toBe(1);
    expect(values[0].payload).toMatchObject({ ctxId: first.ctxId, rev: first.rev });
    const rows = values[0].payload.rows as Array<{ id: string; shown?: string }>;
    expect(rows.map((r) => r.id)).toEqual(["positionX"]);
    expect(rows[0].shown).toBe("7.00");
  });

  it("a new selection is a new context (a different ctxId), with its own rows", async () => {
    const { editor, transport, inspector } = rig();
    transport.deliver("inspector.watch", { watching: true });
    const first = transport.of("inspector.context")[0].payload;
    editor.selected = ["B"];
    inspector.notify(); editor.advance(20);
    const second = transport.of("inspector.context")[1].payload;
    expect(second.ctxId).not.toBe(first.ctxId);
    expect(second.objectIds).toEqual(["B"]);
    editor.selected = [];
    inspector.notify(); editor.advance(20);
    expect(transport.of("inspector.context")[2].payload).toMatchObject({ kind: "none", rows: [] });
  });

  it("an edit names its object: it lands on B while A is selected, the selection is untouched, and the ack carries the authoritative row", async () => {
    const { editor, transport } = rig(["A"]);
    transport.deliver("inspector.watch", { watching: true });
    transport.deliver("inspector.invoke", { opId: "o1", seq: 7, objectIds: ["B"], rowId: "positionX", op: "setValue", text: "61" });
    await flushMicrotasks();
    expect(editor.get("B").x).toBe(61);
    expect(editor.get("A").x).toBe(0);
    expect(editor.selected).toEqual(["A"]);
    const ack = transport.of("inspector.ack")[0].payload;
    expect(ack).toMatchObject({ opId: "o1", seq: 7, objectId: "B", rowId: "positionX", status: "applied", row: { shown: "61.00" } });
  });

  it("edits sent back to back are applied and acknowledged in order; a host that answers late does not hold the page up", async () => {
    const { editor, transport } = rig();
    transport.delayReplies = true;                                   // every sendUi stays unanswered
    for (const [i, v] of ["11", "12", "13", "14"].entries()) transport.deliver("inspector.invoke", { opId: `o${i}`, seq: i, objectIds: ["B"], rowId: "height", op: "setValue", text: v });
    await flushMicrotasks();
    expect(editor.get("B").height).toBe(14);
    expect(transport.of("inspector.ack").map((m) => m.payload.seq)).toEqual([0, 1, 2, 3]);
    expect(transport.of("inspector.ack").map((m) => (m.payload.row as { value: number }).value)).toEqual([11, 12, 13, 14]);
    expect(editor.history.length).toBe(4);
  });

  it("a flush is answered only after every earlier edit, and not before", async () => {
    const { editor, transport } = rig();
    transport.deliver("inspector.invoke", { opId: "o1", seq: 1, objectIds: ["B"], rowId: "width", op: "setValue", text: "31" });
    transport.deliver("inspector.flush", { token: "t1" });
    transport.deliver("inspector.invoke", { opId: "o2", seq: 2, objectIds: ["B"], rowId: "width", op: "setValue", text: "32" });
    await flushMicrotasks();
    const order = transport.sent.map((m) => m.type + ":" + String(m.payload.opId ?? m.payload.token ?? ""));
    expect(order.indexOf("inspector.flushed:t1")).toBeGreaterThan(order.indexOf("inspector.ack:o1"));
    expect(order.indexOf("inspector.flushed:t1")).toBeLessThan(order.indexOf("inspector.ack:o2"));
    expect(editor.get("B").width).toBe(32);
  });

  it("events for another document, from an ungranted host, or malformed are ignored", async () => {
    const { editor, transport } = rig();
    transport.listener?.({ session: "s", protocol: 3, id: "x", type: "inspector.invoke", payload: { documentId: "other", opId: "o", seq: 1, objectIds: ["B"], rowId: "height", op: "setValue", text: "50" } } as HostEvent);
    await flushMicrotasks();
    expect(editor.get("B").height).toBe(20);
    transport.granted = false;
    transport.deliver("inspector.invoke", { opId: "o", seq: 1, objectIds: ["B"], rowId: "height", op: "setValue", text: "51" });
    await flushMicrotasks();
    expect(transport.of("inspector.ack")).toEqual([]);                // an ungranted host is not answered
  });
});
