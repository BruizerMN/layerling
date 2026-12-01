import { InspectorEngine, type InspectorEnv, type InvokeAck, type InvokeRequest, type RowDescriptor } from "@/lib/inspector/engine";
import type { HostEvent, InspectorInvokePayload } from "@/lib/host/hostProtocol";

/**
 * The page side of the native Inspector (capability `inspector.v1`, Build 0142; the registry is `inspector-protocol.v1.json`).
 *
 * What it does, and what it deliberately does not:
 * - It publishes the rows of the selected object WHILE THE HOST WATCHES (`inspector.watch`), as `inspector.context` when the object or the row structure changed and
 *   as `inspector.values` (only the rows whose value changed) otherwise, both tagged `(ctxId, rev)`. Several changes in a short time become one message (coalescing).
 *   A hidden Inspector costs nothing.
 * - It carries out `inspector.invoke` edits through `InspectorEngine` in the order they arrived and answers each with `inspector.ack` (authoritative row state
 *   included), and answers `inspector.flush` with `inspector.flushed` once every earlier edit is applied.
 * - It never uses the revision to refuse or reorder a write: the revision protects the host's DISPLAY. A write names an object and a row and is applied to the
 *   authoritative state (a relative step may be answered `stale`).
 * - It owns no modeling: every edit is the row's own closure with the value the shared numeric interpretation derives.
 */

export interface InspectorTransport {
  supports(): boolean;
  documentId(): string | null;
  send(type: "inspector.context" | "inspector.values" | "inspector.ack" | "inspector.flushed", payload: Record<string, unknown>): unknown;
  onEvent(listener: (event: HostEvent) => void): () => void;
}

export interface NativeInspectorOptions {
  /** How long changes are gathered into one publication (ms). */
  coalesceMs?: number;
}

const COALESCE_MS = 16;

/** The structure of a row, without what changes while editing: a different signature means a new context, not a values message. */
export function rowStructure(row: RowDescriptor): string {
  return JSON.stringify([row.id, row.type, row.section, row.label, row.hint ?? null, row.min ?? null, row.max ?? null, row.step ?? null, row.unit ?? null, row.options ?? null, row.maxLength ?? null, row.defaultValue ?? null]);
}

/** The volatile part of a row: what a values message carries. */
export function rowVolatile(row: RowDescriptor): string {
  return JSON.stringify([row.value, row.enabled, row.shown ?? null, row.editText ?? null, row.resettable ?? null, row.formula ?? null]);
}

export class NativeInspector {
  private readonly env: InspectorEnv & { getSelectedIds(): readonly string[] };
  private readonly transport: InspectorTransport;
  private readonly engine: InspectorEngine;
  private readonly coalesceMs: number;
  private off: (() => void) | null = null;
  private watching = false;
  private ctxId = 0;
  private rev = 0;
  private structureKey = "";
  private volatile = new Map<string, string>();
  private pending: unknown = null;
  private publishedKind: "none" | "single" | "multi" = "none";

  constructor(env: InspectorEnv & { getSelectedIds(): readonly string[] }, transport: InspectorTransport, options: NativeInspectorOptions = {}) {
    this.env = env;
    this.transport = transport;
    this.engine = new InspectorEngine(env);
    this.coalesceMs = options.coalesceMs ?? COALESCE_MS;
  }

  start() {
    if (this.off) return;
    this.off = this.transport.onEvent((event) => this.handle(event));
  }

  stop() {
    this.off?.();
    this.off = null;
    this.engine.dispose();
    if (this.pending !== null) this.env.clearTimeout(this.pending);
    this.pending = null;
  }

  /** The editor changed (objects, selection or settings): publish, if anyone is looking. */
  notify() {
    if (!this.watching || this.pending !== null) return;
    this.pending = this.env.setTimeout(() => {
      this.pending = null;
      this.publish(false);
    }, this.coalesceMs);
  }

  get isWatching() {
    return this.watching;
  }

  /** The engine, for the editor's own use (describe) and for tests. */
  get inspectorEngine() {
    return this.engine;
  }

  private documentId(event: HostEvent & { payload: { documentId: string } }): boolean {
    const id = this.transport.documentId();
    return Boolean(id) && event.payload.documentId === id;
  }

  private handle(event: HostEvent) {
    if (event.type === "inspector.watch" && this.documentId(event)) {
      this.watching = event.payload.watching;
      // Turning it on makes the page publish the whole context again.
      if (this.watching) this.publish(true);
      return;
    }
    if (event.type === "inspector.invoke" && this.documentId(event)) {
      void this.invoke(event.payload);
      return;
    }
    if (event.type === "inspector.flush" && this.documentId(event)) {
      const token = event.payload.token;
      void this.engine.flush().then(() => this.send("inspector.flushed", { token }));
    }
  }

  private invoke(payload: InspectorInvokePayload) {
    const request: InvokeRequest = {
      opId: payload.opId, seq: payload.seq, objectIds: payload.objectIds, rowId: payload.rowId, op: payload.op,
      ...(payload.text !== undefined ? { text: payload.text } : {}), ...(payload.value !== undefined ? { value: payload.value } : {}),
      ...(payload.dir !== undefined ? { dir: payload.dir } : {}), ...(payload.modifiers ? { modifiers: payload.modifiers } : {}),
      ...(payload.openedWith !== undefined ? { openedWith: payload.openedWith } : {}), ...(payload.baseline !== undefined ? { baseline: payload.baseline } : {}),
      ...(payload.gesture ? { gesture: payload.gesture } : {}),
    };
    return this.engine.invoke(request).then((ack) => {
      this.sendAck(ack);
      // The edit changed values; the host hears of them promptly (but they are coalesced like any other change).
      this.notify();
    });
  }

  private sendAck(ack: InvokeAck) {
    this.send("inspector.ack", { opId: ack.opId, seq: ack.seq, objectId: ack.objectId, rowId: ack.rowId, status: ack.status, ...(ack.message ? { message: ack.message } : {}), ...(ack.row ? { row: ack.row } : {}) });
  }

  private send(type: Parameters<InspectorTransport["send"]>[0], payload: Record<string, unknown>) {
    const documentId = this.transport.documentId();
    if (!documentId || !this.transport.supports()) return;
    void this.transport.send(type, { documentId, ...payload });
  }

  /** Describe the current selection and send what changed since the last publication. `whole`: send the context whatever changed. */
  private publish(whole: boolean) {
    if (!this.watching) return;
    const ids = this.env.getSelectedIds();
    const kind: "none" | "single" | "multi" = ids.length === 0 ? "none" : ids.length === 1 ? "single" : "multi";
    const rows = kind === "single" ? this.engine.describe(ids[0]) ?? [] : [];
    const structureKey = JSON.stringify([kind, ids, rows.map(rowStructure)]);
    if (whole || structureKey !== this.structureKey) {
      const objectsChanged = JSON.stringify([kind, ids]) !== JSON.stringify([this.publishedKind, this.lastIds]);
      this.ctxId += objectsChanged || whole ? 1 : 0;
      this.rev += 1;
      this.structureKey = structureKey;
      this.publishedKind = kind;
      this.lastIds = [...ids];
      this.volatile = new Map(rows.map((row) => [row.id, rowVolatile(row)]));
      this.send("inspector.context", { ctxId: this.ctxId, rev: this.rev, kind, objectIds: [...ids], rows });
      return;
    }
    const changed = rows.filter((row) => this.volatile.get(row.id) !== rowVolatile(row));
    if (changed.length === 0) return;
    for (const row of changed) this.volatile.set(row.id, rowVolatile(row));
    this.send("inspector.values", { ctxId: this.ctxId, rev: this.rev, rows: changed.map((row) => ({ id: row.id, value: row.value, enabled: row.enabled, ...(row.shown !== undefined ? { shown: row.shown } : {}), ...(row.editText !== undefined ? { editText: row.editText } : {}) })) });
  }

  private lastIds: string[] = [];
}
