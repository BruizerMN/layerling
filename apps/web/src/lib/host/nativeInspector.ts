import { copyPositionText, positionPatch } from "@/lib/inspector/positionClipboard";
import { POSITION_REFUSALS, parsePositionText } from "@/lib/positionText";
import { InspectorEngine, type InspectorEnv, type InvokeAck, type InvokeRequest, type RowDescriptor } from "@/lib/inspector/engine";
import type { HostEvent, InspectorActPayload, InspectorInvokePayload } from "@/lib/host/hostProtocol";
import { emptyModel, gearFitChanges, gearKeepChanges, canMakeGroup, multiModel, nestedModel, projectModel, selectionState, surfaceKindFor, type InspectorTab, type SurfaceKind } from "@/lib/inspector/surface";
import { getDockRect, getToolBlocked, setSurfaceHandles, SURFACE_HANDLES, subscribeSurface, type DockRect, type SurfaceHandle } from "@/lib/inspector/surfaceStore";
import { t } from "@/lib/i18n";
import { shapeWithParametricSource } from "@/lib/workplaneShapes";
import { getSessionSectionOpen, setSessionSectionOpen, subscribeSessionSections } from "@/lib/inspectorCards";

// The one object's own sections use the very names the page's panels use, so opening or closing one is the same session state in both (Build 0149).
const SECTION_NAMES = ["project.general", "object.general", "object.info", "object.group", "properties", "position", "rotation", "taper", "twist", "slope", "narrow", "image", "tag", "qr", "sbc", "text", "compartments", "segments", "holes", "wrap", "report", "texture"];
import type { WorkplaneShape } from "@/types/layerling";
import type { NestedFocusCardData } from "@/lib/objectsFocus";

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
  send(type: "inspector.context" | "inspector.values" | "inspector.ack" | "inspector.flushed" | "inspector.surface" | "inspector.actAck", payload: Record<string, unknown>): unknown;
  onEvent(listener: (event: HostEvent) => void): () => void;
}

/**
 * What the Inspector's whole-panel contexts need from the editor (Stage 1b). Every function reads CURRENT state (refs), never a render's snapshot: an act that arrives after
 * the selection changed must not act on the new one (`multi.*` acts name the selection they were shown for).
 */
export interface SurfaceEnv {
  getTab(): InspectorTab;
  setTab(tab: InspectorTab): void;
  getNested(): { rowId: string; card: NestedFocusCardData; canRename: boolean; canEditGroup: boolean; rename(name: string): boolean | void; editGroup(): void } | null;
  getHidden(): { count: number; unavailable?: boolean; unhideAll(): void };
  multi: {
    canUpdateShapes: boolean;
    canFitOutline: boolean;
    setHole(hole: boolean): void;
    setColor(color: string): void;
    updateShapes(changes: readonly { id: string; patch: Partial<WorkplaneShape> }[], message?: string): void;
    fitOutline(plateId: string, sourceId: string): unknown;
    toggleLocked(): void;
    group(): void;
    toggleHidden(): void;
  };
  colors: { palette: readonly string[]; recent(): string[]; kept(): string[]; remember(color: string): void; toggleKept(color: string): void };
}

export interface NativeInspectorOptions {
  /** How long changes are gathered into one publication (ms). */
  coalesceMs?: number;
}

const COALESCE_MS = 16;

/** The structure of a row, without what changes while editing: a different signature means a new context, not a values message. */
export function rowStructure(row: RowDescriptor): string {
  return JSON.stringify([row.id, row.type, row.section, row.label, row.cluster ?? null, row.clusterIndex ?? null, row.hint ?? null, row.min ?? null, row.max ?? null, row.step ?? null, row.unit ?? null, row.options ?? null, row.maxLength ?? null, row.defaultValue ?? null, row.slider ? [row.slider.min, row.slider.max, row.slider.step] : null,
    // Package B: what only a whole context carries: a table's cells, font samples, a sheet, a heading, a note's tone.
    row.table ?? null, row.samples ? Object.keys(row.samples) : null, row.sheet ?? null, row.sectionTitle ?? null, row.tone ?? null, row.confirm ?? null, row.type === "multiline" || row.type === "note" ? row.value : null]);
}

/** The volatile part of a row: what a values message carries. */
export function rowVolatile(row: RowDescriptor): string {
  return JSON.stringify([row.value, row.enabled, row.shown ?? null, row.editText ?? null, row.resettable ?? null, row.formula ?? null, row.slider?.value ?? null, row.busy ?? false]);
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
  private readonly surfaceOf: (() => SurfaceEnv | null) | null;
  private handles: ReadonlySet<SurfaceHandle> | null = null;
  private surfaceRev = 0;
  private surfaceKey = "";
  private offSurface: (() => void) | null = null;
  private lit = "";
  /** The nested object last shown: a rename typed there must still reach IT when the focus has moved on by the time the act arrives (writes are addressed, not tied to the selection). */
  private lastNested: NonNullable<ReturnType<SurfaceEnv["getNested"]>> | null = null;

  constructor(env: InspectorEnv & { getSelectedIds(): readonly string[] }, transport: InspectorTransport, options: NativeInspectorOptions = {}, surfaceOf: (() => SurfaceEnv | null) | null = null) {
    this.surfaceOf = surfaceOf;
    this.env = env;
    this.transport = transport;
    this.engine = new InspectorEngine(env);
    this.engine.onPending = () => this.notify();
    this.coalesceMs = options.coalesceMs ?? COALESCE_MS;
  }

  start() {
    if (this.off) return;
    this.off = this.transport.onEvent((event) => this.handle(event));
    const offStore = subscribeSurface(() => this.notify());
    const offSections = subscribeSessionSections(() => this.notify());
    this.offSurface = () => {
      offStore();
      offSections();
    };
  }

  stop() {
    this.off?.();
    this.off = null;
    this.offSurface?.();
    this.offSurface = null;
    setSurfaceHandles([]);
    this.engine.dispose();
    if (this.pending !== null) this.env.clearTimeout(this.pending);
    this.pending = null;
  }

  /** The editor changed (objects, selection or settings): publish, if anyone is looking. */
  notify() {
    // Build 0150: whatever changed may have ended an open drag (its object or context is not what it was).
    this.engine.checkGesture();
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
      // The contexts the host presents: the page renders nothing for them while it watches (one owner per context). Nothing is handled when it stops watching.
      this.handles = this.watching && event.payload.handles ? new Set(event.payload.handles.filter((h): h is SurfaceHandle => (SURFACE_HANDLES as readonly string[]).includes(h))) : null;
      setSurfaceHandles(this.handles ? [...this.handles] : []);
      this.surfaceKey = "";
      // Build 0150: nobody is looking any more: an open drag ends, after the values already sent have been applied.
      if (!this.watching) void this.engine.enqueue(() => this.engine.interrupt("context"));
      // Turning it on makes the page publish the whole context again.
      if (this.watching) this.publish(true);
      return;
    }
    if (event.type === "inspector.act" && this.documentId(event)) {
      void this.act(event.payload);
      return;
    }
    if (event.type === "inspector.invoke" && this.documentId(event)) {
      void this.invoke(event.payload);
      return;
    }
    if (event.type === "inspector.flush" && this.documentId(event)) {
      const token = event.payload.token;
      void this.engine.flush().then(() => {
        const reply = () => this.send("inspector.flushed", { token });
        if (!this.env.reportDocumentState) return void reply();
        // Build 0150: on hearing this the host may close or quit, and asks about saving only if it has been told the document is modified: say that first.
        this.env.reportDocumentState();
        this.env.setTimeout(reply, 0);
      });
    }
  }

  private invoke(payload: InspectorInvokePayload) {
    const request: InvokeRequest = {
      opId: payload.opId, seq: payload.seq, objectIds: payload.objectIds, rowId: payload.rowId, op: payload.op,
      ...(payload.text !== undefined ? { text: payload.text } : {}), ...(payload.value !== undefined ? { value: payload.value } : {}),
      ...(payload.dir !== undefined ? { dir: payload.dir } : {}), ...(payload.modifiers ? { modifiers: payload.modifiers } : {}),
      ...(payload.openedWith !== undefined ? { openedWith: payload.openedWith } : {}), ...(payload.baseline !== undefined ? { baseline: payload.baseline } : {}),
      ...(payload.gesture ? { gesture: payload.gesture } : {}), ...(payload.pixels !== undefined ? { pixels: payload.pixels } : {}), ...(payload.position !== undefined ? { position: payload.position } : {}), ...(payload.follows !== undefined ? { follows: payload.follows } : {}), ...(payload.values !== undefined ? { values: payload.values } : {}),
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
    // The visible native Inspector (the host named the contexts it presents): the whole-panel context, and no rows. Without `handles` (the 0142 behavior) rows only.
    if (this.handles) this.publishSurface();
    // Rows are published when the host has no handles (the 0142 behavior) or presents the object context (Stage 2, the development gate); otherwise one object stays with the page.
    if (this.handles && !this.handles.has("object")) return;
    const ids = this.env.getSelectedIds();
    const kind: "none" | "single" | "multi" = ids.length === 0 ? "none" : ids.length === 1 ? "single" : "multi";
    // With `handles` (the visible native Inspector) one object's rows stay with the page's own Inspector until the native one takes the single-object context over.
    const blocked = Boolean(this.handles) && getToolBlocked();
    const shape = kind === "single" ? this.env.getShapes().find((s) => s.id === ids[0]) : undefined;
    if (JSON.stringify(ids) !== JSON.stringify(this.lastIds)) this.engine.resetView();
    const palette = this.surface?.colors.palette ?? [];
    const rows = (kind === "single" && !blocked ? this.engine.describe(ids[0]) ?? [] : []).map((row) => (row.type === "color" && palette.length ? { ...row, options: palette.map((value) => ({ value, label: value })) } : row));
    // The Workspace lights up the bent tube segment the rows are about, and nothing once they are gone.
    const segment = rows.length && kind === "single" ? this.engine.segmentOf(ids[0]) : null;
    const lit = segment === null ? "" : `${ids[0]}\u0000${segment}`;
    if (lit !== this.lit) {
      this.env.highlightSegment?.(segment === null ? this.lit.split("\u0000")[0] : ids[0], segment);
      this.lit = lit;
    }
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
    this.send("inspector.values", { ctxId: this.ctxId, rev: this.rev, rows: changed.map((row) => ({ id: row.id, value: row.value, enabled: row.enabled, ...(row.shown !== undefined ? { shown: row.shown } : {}), ...(row.editText !== undefined ? { editText: row.editText } : {}), ...(row.resettable !== undefined ? { resettable: row.resettable } : {}), ...(row.formula !== undefined ? { formula: row.formula } : {}), ...(row.slider ? { slider: row.slider } : {}), ...(row.busy ? { busy: true } : {}) })) });
  }

  private lastIds: string[] = [];

  // ---- the Inspector's whole-panel contexts (Stage 1b) ----

  /** The editor's current whole-panel environment (it is rebuilt every render, so it is asked for each time). */
  private get surface(): SurfaceEnv | null {
    return this.surfaceOf?.() ?? null;
  }

  private tab(): InspectorTab {
    return this.surface?.getTab() ?? "object";
  }

  private currentKind(): SurfaceKind {
    const surface = this.surface;
    const count = this.env.getSelectedIds().length;
    const kind = surfaceKindFor({ tab: this.tab(), selectedCount: count, blocked: getToolBlocked(), nested: Boolean(surface?.getNested()) });
    // One object: the native Inspector shows it (every kind).
    return kind === "fallback" && this.handles?.has("object") ? "object" : kind;
  }

  private selectedShapes(): WorkplaneShape[] {
    const ids = new Set(this.env.getSelectedIds());
    return this.env.getShapes().filter((shape) => ids.has(shape.id));
  }

  /** The model of the current context, or undefined when the host shows nothing for it (`fallback`). */
  private surfaceModel(kind: SurfaceKind): Record<string, unknown> | undefined {
    const surface = this.surface;
    if (!surface) return undefined;
    if (kind === "project") return projectModel(surface.getHidden());
    if (kind === "empty" || kind === "tool") return emptyModel(kind === "tool");
    if (kind === "nested") {
      const nested = surface.getNested();
      if (nested) this.lastNested = nested;
      return nested ? { ...nestedModel(nested.card, nested.canRename, nested.canEditGroup), targetId: nested.rowId } : undefined;
    }
    if (kind === "multi") {
      const m = surface.multi;
      return { ...multiModel(this.selectedShapes(), surface.colors.palette, { recent: surface.colors.recent(), kept: surface.colors.kept() }, m.canUpdateShapes, m.canFitOutline), objectIds: [...this.env.getSelectedIds()] };
    }
    return undefined;
  }

  private publishSurface() {
    if (!this.surface) return;
    const kind = this.currentKind();
    const dock: DockRect | null = getDockRect();
    const model = this.surfaceModel(kind);
    const collapsed = SECTION_NAMES.filter((name) => !getSessionSectionOpen(name));
    const key = JSON.stringify([this.tab(), dock, kind, model ?? null, collapsed]);
    if (key === this.surfaceKey) return;
    this.surfaceKey = key;
    this.surfaceRev += 1;
    this.send("inspector.surface", { rev: this.surfaceRev, tab: this.tab(), dock, kind, collapsed, ...(model ? { model } : {}) });
  }

  private act(payload: InspectorActPayload) {
    // U1: an action on several objects that was right when it was asked for stays for those objects while it waits its turn.
    const chosen = this.env.getSelectedIds();
    const named = payload.objectIds ?? [];
    const addressed = payload.action.startsWith("multi.") && named.length > 1 && named.length === chosen.length && named.every((id) => chosen.includes(id));
    return this.engine.enqueue(async () => {
      const lent = addressed ? this.env.selectFor?.(named) : null;
      const giveBack = lent ? await lent : null;
      if (lent && !giveBack) return;
      let result: { status: "applied" | "unchanged" | "refused" | "gone" | "unsupported"; message?: string; text?: string };
      try {
        result = this.runAct(payload);
      } catch (error) {
        result = { status: "refused", message: error instanceof Error ? error.message : "failed" };
      }
      giveBack?.();
      this.send("inspector.actAck", { opId: payload.opId, seq: payload.seq, status: result.status, ...(result.message ? { message: result.message } : {}), ...(result.text !== undefined ? { text: result.text } : {}) });
      this.notify();
      // The editor's handlers work from the last render: let it render before the next queued act runs, so two quick acts never start from the same stale base.
      if (result.status === "applied") await new Promise<void>((resolve) => this.env.setTimeout(resolve, 0));
    });
  }

  private runPositionAct(payload: InspectorActPayload, args: Record<string, unknown>): { status: "applied" | "unchanged" | "refused" | "gone" | "unsupported"; message?: string; text?: string } {
    const current = this.env.getSelectedIds();
    const named = payload.objectIds ?? [];
    if (current.length !== 1 || (named.length > 0 && !(named.length === 1 && named[0] === current[0]))) return { status: "gone", message: "the selection changed" };
    const shape = this.env.getShapes().find((entry) => entry.id === current[0]);
    if (!shape) return { status: "gone" };
    if (getToolBlocked()) return { status: "refused", message: "a tool is active" };
    const workspace = this.env.getWorkspace();
    const atEdge = this.env.getPositionAtEdge();
    if (payload.action === "position.copy") return { status: "applied", text: copyPositionText(shape, workspace, atEdge) };
    const parsed = typeof args.text === "string" ? parsePositionText(args.text) : ({ ok: false, reason: "not-a-position" } as const);
    if (!parsed.ok) return { status: "refused", message: POSITION_REFUSALS[parsed.reason] };
    const patch = positionPatch(shape, workspace, atEdge, parsed.position);
    const outcome = this.env.updateShape(shape.id, patch);
    if (outcome.status === "refused") return { status: "refused", message: outcome.message ?? "That object cannot be moved" };
    return { status: outcome.status === "unchanged" ? "unchanged" : "applied" };
  }

  private runAct(payload: InspectorActPayload): { status: "applied" | "unchanged" | "refused" | "gone" | "unsupported"; message?: string; text?: string } {
    const surface = this.surface;
    if (!surface) return { status: "unsupported" };
    const args = payload.args ?? {};
    switch (payload.action) {
      case "tab.select": {
        const tab = args.tab;
        if (tab !== "project" && tab !== "object") return { status: "refused", message: "unknown tab" };
        if (tab === surface.getTab()) return { status: "unchanged" };
        surface.setTab(tab);
        return { status: "applied" };
      }
      case "section.toggle": {
        const name = typeof args.name === "string" && SECTION_NAMES.includes(args.name) ? args.name : null;
        if (!name || typeof args.open !== "boolean") return { status: "refused", message: "unknown section" };
        if (getSessionSectionOpen(name) === args.open) return { status: "unchanged" };
        setSessionSectionOpen(name, args.open);
        return { status: "applied" };
      }
      case "project.unhideAll": {
        const hidden = surface.getHidden();
        if (hidden.unavailable) return { status: "refused", message: "Unavailable while a group is being edited" };
        if (hidden.count === 0) return { status: "unchanged" };
        hidden.unhideAll();
        return { status: "applied" };
      }
      case "nested.rename": {
        const target = typeof args.target === "string" ? args.target : null;
        const now = surface.getNested();
        const nested = now && (target === null || now.rowId === target) ? now : this.lastNested && this.lastNested.rowId === target ? this.lastNested : null;
        if (!nested) return { status: "gone" };
        if (!nested.canRename || nested.card.shapeLocked) return { status: "refused", message: "The name cannot be changed here" };
        if (typeof args.name !== "string") return { status: "refused", message: "name must be text" };
        if (args.name === nested.card.name) return { status: "unchanged" };
        return nested.rename(args.name) === false ? { status: "refused", message: "That name was not accepted" } : { status: "applied" };
      }
      case "nested.editGroup": {
        const nested = surface.getNested();
        if (!nested) return { status: "gone" };
        if (!nested.canEditGroup) return { status: "refused", message: "Edit Group is not available here" };
        nested.editGroup();
        return { status: "applied" };
      }
      case "color.keep": {
        if (typeof args.color !== "string") return { status: "refused", message: "color must be text" };
        surface.colors.toggleKept(args.color);
        return { status: "applied" };
      }
      default:
        break;
    }
    // 0.5.4: Copy Position / Paste Position, for the ONE selected object the host showed.
    if (payload.action === "position.copy" || payload.action === "position.paste") return this.runPositionAct(payload, args);
    // multi.*: only for the selection the host showed.
    const current = this.env.getSelectedIds();
    const named = payload.objectIds ?? [];
    if (current.length < 2 || named.length !== current.length || !named.every((id) => current.includes(id))) return { status: "gone", message: "the selection changed" };
    if (getToolBlocked()) return { status: "refused", message: "a tool is active" };
    const shapes = this.selectedShapes();
    const state = selectionState(shapes, surface.colors.palette);
    const m = surface.multi;
    const needsUnlocked = (): { status: "refused"; message: string } | null => (state.anyLocked ? { status: "refused", message: "a selected object is locked" } : null);
    switch (payload.action) {
      case "multi.toggle": {
        if (args.id === "hidden") m.toggleHidden();
        else if (args.id === "locked") m.toggleLocked();
        else return { status: "refused", message: "unknown toggle" };
        return { status: "applied" };
      }
      case "multi.group": {
        if (!canMakeGroup(shapes)) return { status: "refused", message: "these objects cannot be grouped" };
        m.group();
        return { status: "applied" };
      }
      case "multi.setHole": {
        const blocked = needsUnlocked();
        if (blocked) return blocked;
        if (typeof args.hole !== "boolean") return { status: "refused", message: "hole must be true or false" };
        if (args.hole ? state.allHoles : state.noHoles) return { status: "unchanged" };
        m.setHole(args.hole);
        return { status: "applied" };
      }
      case "multi.setColor": {
        const blocked = needsUnlocked();
        if (blocked) return blocked;
        const match = typeof args.color === "string" ? /^#?([0-9a-f]{6})$/i.exec(args.color.trim()) : null;
        if (!match) return { status: "refused", message: "Not a color: use six hexadecimal digits" };
        const color = `#${match[1].toLowerCase()}`;
        m.setColor(color);
        surface.colors.remember(color);
        return { status: "applied" };
      }
      case "multi.setTransparent": {
        const blocked = needsUnlocked();
        if (blocked) return blocked;
        if (typeof args.value !== "boolean" || !m.canUpdateShapes || state.solids.length === 0) return { status: "refused", message: "transparency cannot be changed" };
        m.updateShapes(state.solids.map((shape) => ({ id: shape.id, patch: { transparent: args.value ? true : undefined } })), args.value ? t("status.selectionTransparent") : t("status.selectionOpaque"));
        return { status: "applied" };
      }
      case "multi.fitGears": {
        const blocked = needsUnlocked();
        if (blocked) return blocked;
        const fit = gearFitChanges(shapes, state.fitModule);
        if (!fit || !m.canUpdateShapes) return { status: "unchanged" };
        m.updateShapes(fit.changes, fit.message);
        return { status: "applied" };
      }
      case "multi.keepGear": {
        const blocked = needsUnlocked();
        if (blocked) return blocked;
        const index = args.index === 0 || args.index === 1 ? args.index : null;
        if (index === null || !m.canUpdateShapes) return { status: "refused", message: "unknown gear" };
        const keep = gearKeepChanges(shapes, index);
        if (!keep) return { status: "unchanged" };
        m.updateShapes(keep.changes, keep.message);
        return { status: "applied" };
      }
      case "multi.fitOutline": {
        const blocked = needsUnlocked();
        if (blocked) return blocked;
        if (!state.outlineSource || !m.canFitOutline) return { status: "unchanged" };
        void m.fitOutline(state.outlinePlates[0].id, state.outlineSource.id);
        return { status: "applied" };
      }
      default:
        return { status: "unsupported" };
    }
  }
}
