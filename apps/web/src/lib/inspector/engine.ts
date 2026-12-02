import { getShapeProperties, propertyDefaultsForShape, type RangePropertyConfig, type SelectPropertyConfig, type ShapeInspectorUpdate, type ShapePropertyConfig, type TextPropertyConfig, type TogglePropertyConfig } from "@/components/workplane/ShapeInspector";
import { withFieldFormula } from "@/lib/fieldFormulas";
import { t } from "@/lib/i18n";
import { interpretNumericEntry, numericRow, scrubNumericEntry, stepNumericEntry, type NumericRow, type StepModifiers } from "@/lib/inspector/numeric";
import { placementRows } from "@/lib/inspector/placementRows";
import { deformationRows } from "@/lib/inspector/deformationRows";
import { generalRows, type ActionRowConfig } from "@/lib/inspector/generalRows";
import { inspectorPatchFor, type InspectorUpdateContext } from "@/lib/inspector/updatePatch";
import { displayShapeName, renamedShapeName } from "@/lib/shapeCatalog";
import { holdsShapeLock } from "@/lib/shapeLock";
import { propertyUsesLengthUnit } from "@/components/workplane/ShapeInspector";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

/**
 * Build 0142 (Native Inspector, Stage 1a Part II): the page side of an object-addressed Inspector edit.
 *
 * An edit names an OBJECT (by id) and a ROW (by id). The engine looks the object up in the AUTHORITATIVE state at the moment the edit runs, builds that object's
 * rows from it right then (the same row builders the React Inspector uses, `getShapeProperties` and `placementRows`), finds the row and runs the row's own
 * `onChange` with the value the shared numeric interpretation (`lib/inspector/numeric.ts`) derives from the text, step or choice. It never replays a closure built
 * earlier (the stale-closure experiment, Stage 0 section 13.6: 34% of rows would compute a different patch from a stale snapshot), it never reads the selection,
 * and the update it makes goes through `env.updateShape`, which reads the editor's current state itself. Edits are processed one after another in the order they
 * arrived, so two quick edits can never be computed from the same base.
 */

export type RowSection = "general" | "group" | "properties" | "position" | "rotation" | "pivot" | "taper" | "twist" | "slope" | "narrow";
export type RowType = "number" | "toggle" | "select" | "text" | "color" | "action";

/** The editor's side of an update: it applies the patch to the CURRENT state (not a render snapshot) and keeps the selection as it is. */
export interface UpdateOutcome {
  status: "applied" | "unchanged" | "refused" | "deferred";
  /** The refusal text the engine owns (already localized) for `refused`. */
  message?: string;
}

export interface InspectorEnv {
  /** The authoritative objects, now. */
  getShapes(): readonly WorkplaneShape[];
  getWorkspace(): WorkplaneWorkspaceSettings;
  /** The Inspector's preference "measure X and Y from the edges". */
  getPositionAtEdge(): boolean;
  getUpdateContext(): InspectorUpdateContext;
  getPrinterPlay?(): number | null;
  /** Apply `patch` to the object `id`, as `updateShape` does (lock refusals, canonicalization, one history step), against the current state. */
  updateShape(id: string, patch: Partial<WorkplaneShape>): UpdateOutcome;
  /** The continuous-edit hold (Undo, Redo and Save wait; one history step at the end). */
  holdInteraction(active: boolean): void;
  /** A drag that is taken back: restore what the hold started from, no history step. */
  cancelInteraction(): void;
  /** The snap grid in millimetres (0 when off), for Shift-stepping a length. */
  snapStepMm(): number;
  /** Build 0147: what the group actions need from the editor (all optional: without them the rows are disabled). `canOpenGroup`/`canSeparateParts` say whether the action is available for this object now. */
  canOpenGroup?(id: string): boolean;
  openGroup?(id: string): void;
  canSeparateParts?(id: string): boolean;
  separateParts?(id: string): void;
  /** Build 0147: where X and Y measure from (the Inspector's card preference). */
  setPositionAtEdge?(atEdge: boolean): void;
  /** Build 0147: the Keep Proportions switch (the viewport's proportion lock). */
  setProportionLock?(locked: boolean): void;
  /** A color the person applied: remember it in the recent colors (the editor's own function). */
  rememberColor?(hex: string): void;
  /** Timers, injectable for tests. */
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** The gesture watchdog: a hold with no traffic for this long is ended by the page. */
  gestureWatchdogMs?: number;
  /** Resolves once the editor has rendered the edit just applied. Until then its copy of the shapes can briefly show an OLDER state again, so the next queued edit waits (Build 0149). */
  afterRender?(): Promise<void>;
}

/** A row in an object's descriptor, without closures: what the host draws. */
export interface RowDescriptor {
  id: string;
  type: RowType;
  section: RowSection;
  label: string;
  enabled: boolean;
  hint?: string;
  /** number: the model value; toggle: boolean; select, text, color: the string. */
  value: number | boolean | string;
  // number
  shown?: string;
  editText?: string;
  unit?: string | null;
  min?: number;
  max?: number;
  step?: number;
  formula?: string;
  // select
  options?: Array<{ value: string; label: string; group?: string }>;
  // text
  maxLength?: number;
  /** Rows that are the axes of one measure (position, size, rotation, pivot) say so, so the host can lay them out in one line. */
  cluster?: string;
  clusterIndex?: number;
  // number | select | toggle with a default of its own
  defaultValue?: number | boolean | string;
  resettable?: boolean;
}

export type RowState = Pick<RowDescriptor, "value" | "enabled" | "shown" | "editText" | "resettable" | "formula">;

export type InvokeOp = "setValue" | "step" | "choose" | "toggle" | "reset" | "action" | "gesture";
export type GesturePhase = "begin" | "change" | "end" | "cancel";

export interface InvokeRequest {
  opId: string;
  /** The host's per-field sequence number, echoed in the acknowledgement. */
  seq: number;
  /** The objects the edit is for (one, for a single-object edit). */
  objectIds: string[];
  rowId: string;
  op: InvokeOp;
  /** setValue on number/text/color rows: the text typed; setValue on a number with no text: a model value. */
  text?: string;
  value?: number | boolean | string;
  /** step: +1 or -1, with the modifier keys. */
  dir?: 1 | -1;
  modifiers?: Partial<StepModifiers>;
  /** The text the field held when it was entered (an untouched field keeps its exact value). */
  openedWith?: string | null;
  /** step: the model value the host saw; a different current value makes the step stale. */
  baseline?: number;
  gesture?: { id: string; phase: GesturePhase };
  /** A drag of a field's name, as the host measured it (points sideways from where it began); the page turns it into a value. */
  pixels?: number;
  /** A step: the seq of the host's previous edit of this row that it was made on top of, sent while that edit is unanswered. */
  follows?: number;
}

export type AckStatus = "applied" | "unchanged" | "refused" | "stale" | "gone" | "unsupported";
export interface InvokeAck {
  opId: string;
  seq: number;
  objectId: string;
  rowId: string;
  status: AckStatus;
  message?: string;
  /** The row as it is now, authoritative (absent for `gone`). */
  row?: RowState;
}

const GESTURE_WATCHDOG_MS = 8000;
/** Rows that are axes of one measure (Build 0147). Size is the Properties section's length, width and height. */
const CLUSTERS: Record<string, [string, number]> = {
  positionX: ["position", 0], positionY: ["position", 1], positionZ: ["position", 2],
  rotateX: ["rotation", 0], rotateY: ["rotation", 1], rotateZ: ["rotation", 2],
  pivotX: ["pivot", 0], pivotY: ["pivot", 1], pivotZ: ["pivot", 2],
  length: ["size", 0], width: ["size", 1], height: ["size", 2],
};

interface EngineRow {
  id: string;
  type: RowType;
  section: RowSection;
  config: ShapePropertyConfig | ActionRowConfig;
  numeric?: NumericRow;
  enabled: boolean;
  defaultValue?: number | boolean | string;
  /** At the edges the position fields take plain numbers: a formula is written for the middle (as in the React Inspector). */
  noFormula?: boolean;
}

const editKey = (objectId: string, rowId: string) => `${objectId}\u0000${rowId}`;
export class InspectorEngine {
  private readonly env: InspectorEnv;
  private queue: Promise<unknown> = Promise.resolve();
  /** What the last number edit of each object row produced, by the host's seq: a step made before its answer arrived may continue from exactly that (and only that). */
  private lastEdits = new Map<string, { seq: number; model: number; shown: string }>();
  private gesture: { id: string; objectId: string; rowId: string; timer: unknown; start: number | null } | null = null;
  private disposed = false;

  constructor(env: InspectorEnv) {
    this.env = env;
  }

  /** The rows of one object, from the authoritative state now (null when the object does not exist). */
  describe(objectId: string): RowDescriptor[] | null {
    const shape = this.shape(objectId);
    if (!shape) return null;
    return this.rows(shape, undefined).map((row) => this.descriptor(shape, row));
  }

  /** Process one edit after every edit before it. Resolves with its acknowledgement. */
  invoke(request: InvokeRequest): Promise<InvokeAck> {
    const run = this.queue.then(() => this.apply(request));
    // the answer goes out at once; only the NEXT queued edit (and a flush) waits for the render
    this.queue = run.then((ack) => (ack.status === "applied" ? this.env.afterRender?.() : undefined)).catch(() => undefined);
    return run;
  }

  /** A barrier: resolves once every edit sent before it has been applied (Save, close and group operations wait for it). */
  /** Runs `work` in the queue's order, after every earlier edit and before any later one (surface actions: rename a nested object, Hole, Unhide All...). */
  enqueue<T>(work: () => T): Promise<T> {
    const run = this.queue.then(() => work());
    this.queue = run.catch(() => undefined);
    return run;
  }

  flush(): Promise<void> {
    const run = this.queue.then(() => undefined);
    this.queue = run;
    return run;
  }

  dispose() {
    this.disposed = true;
    this.endGesture(false);
  }

  /** True while a continuous edit holds the document. */
  get holding(): boolean {
    return this.gesture !== null;
  }

  // ---------------------------------------------------------------- internals

  private shape(objectId: string): WorkplaneShape | undefined {
    return this.env.getShapes().find((shape) => shape.id === objectId);
  }

  /** An `onUpdate` for `shape`: it applies to the object's CURRENT state (`env.updateShape`) and records the outcome; a formula noted just before the change rides along in it. */
  private makeOnUpdate(shape: WorkplaneShape, sink: { outcome: UpdateOutcome | null; formula: { id: string; text: string | null } | null }): ShapeInspectorUpdate {
    return (patch, options) => {
      const pending = sink.formula;
      sink.formula = null;
      const current = this.shape(shape.id) ?? shape;
      const withFormula = pending ? { ...patch, formulas: withFieldFormula(current.formulas, pending.id, pending.text) } : patch;
      const outcome = this.env.updateShape(shape.id, inspectorPatchFor(current, withFormula, options, this.env.getUpdateContext()));
      const before = sink.outcome;
      // A refusal is never hidden by a later "unchanged" of the same edit.
      sink.outcome = before && before.status === "refused" ? before : outcome;
    };
  }

  private rows(shape: WorkplaneShape, sink: { outcome: UpdateOutcome | null; formula: { id: string; text: string | null } | null } | undefined): EngineRow[] {
    const workspace = this.env.getWorkspace();
    const box = sink ?? { outcome: null, formula: null };
    const onUpdate = this.makeOnUpdate(shape, box);
    const locked = Boolean(shape.locked);
    const frozen = locked || holdsShapeLock(shape);
    const defaults = propertyDefaultsForShape(shape, workspace, this.env.getPrinterPlay?.() ?? null)?.main;
    const out: EngineRow[] = [];
    let edgeMode = false;
    let slopeDefaults: ReadonlyMap<string, number | string | boolean> | undefined;
    let narrowDefaults: ReadonlyMap<string, number | string | boolean> | undefined;
    const push = (config: ShapePropertyConfig | ActionRowConfig, section: RowSection, disabled: boolean) => {
      const type: RowType = (config as { type?: string }).type === "action" ? "action" : config.type === "toggle" ? "toggle" : config.type === "select" ? "select" : config.type === "text" ? "text" : config.type === "color" ? "color" : "number";
      const own = (config as { disabled?: boolean }).disabled === true;
      const row: EngineRow = { id: config.id, type, section, config, enabled: !(disabled || own) };
      if (type === "number") {
        const range = config as RangePropertyConfig;
        row.numeric = numericRow({ id: range.id, value: range.value, min: range.min, max: range.max, step: range.step, gap: range.gap, workspace, formula: shape.formulas?.[range.id], isLength: propertyUsesLengthUnit(range.id) });
      }
      const fallback = section === "properties" ? defaults?.get(config.id) : section === "slope" ? slopeDefaults?.get(config.id) : section === "narrow" ? narrowDefaults?.get(config.id) : undefined;
      if (fallback !== undefined) row.defaultValue = fallback;
      if (section === "position" && edgeMode) row.noFormula = true;
      out.push(row);
    };
    // General: the name is a text row; it renames as the Inspector's Name field does.
    push({ type: "text", id: "name", label: "Name", value: displayShapeName(shape), maxLength: 200, onChange: (text: string) => {
      const name = renamedShapeName(shape, text);
      if (name !== undefined) onUpdate({ name });
    } } as TextPropertyConfig, "general", frozen);
    // General (Solid/Hole, color, switches) and Group (Edit Group, resize, Separate Parts): lib/inspector/generalRows.ts, the same patches the React Inspector makes.
    const id = shape.id;
    for (const { section, config } of generalRows(shape, onUpdate, {
      canOpenGroup: this.env.canOpenGroup?.(id) ?? false, canSeparateParts: this.env.canSeparateParts?.(id) ?? false,
      onOpenGroup: () => this.env.openGroup?.(id), onSeparateParts: () => this.env.separateParts?.(id),
    })) push(config, section, false);
    const kindRows = getShapeProperties(shape, onUpdate, workspace);
    for (const config of kindRows) push(config, "properties", frozen);
    // Keep Proportions (the viewport's proportion lock) goes with the size rows it governs, as in the React Inspector.
    if (this.env.setProportionLock && kindRows.some((r) => r.id === "height") && kindRows.some((r) => ["width", "length", "diameter", "outerDiameter", "screwHoleLengthBelowHead"].includes(r.id))) {
      push({ type: "toggle", id: "keepProportions", label: t("inspector.keepProportions"), value: this.env.getUpdateContext().proportionLock, onChange: (locked: boolean) => { this.env.setProportionLock?.(locked); box.outcome = { status: "applied" }; } } as ShapePropertyConfig, "properties", false);
    }
    // Taper, Twist & Lean, Slope Along, Narrow Along: lib/inspector/deformationRows.ts (moved out of the React Inspector unchanged).
    const deform = deformationRows(shape, workspace, onUpdate);
    slopeDefaults = deform.slopeDefaults; narrowDefaults = deform.narrowDefaults;
    for (const config of deform.taperProperties) push(config, "taper", frozen);
    for (const config of deform.twistProperties) push(config, "twist", frozen);
    for (const config of deform.slopeProperties) push(config, "slope", frozen);
    for (const config of deform.narrowProperties) push(config, "narrow", frozen);
    const placement = placementRows(shape, workspace, onUpdate, { positionAtEdge: this.env.getPositionAtEdge(), positionOpen: true });
    if (this.env.setPositionAtEdge) {
      // Where X and Y measure from (#973): the middle of the body, or its left and front edges. A preference of the Inspector, kept with its cards.
      const atEdge = this.env.getPositionAtEdge();
      push({ type: "select", id: "positionFrom", label: t("inspector.positionFrom"), value: atEdge ? "edge" : "centre",
        options: [{ value: "centre", label: t("inspector.positionCentre") }, { value: "edge", label: t("inspector.positionEdge") }],
        onChange: (value: string) => { this.env.setPositionAtEdge?.(value === "edge"); box.outcome = { status: "applied" }; } } as ShapePropertyConfig, "position", false);
    }
    edgeMode = placement.edgeMode;
    for (const config of placement.position) push(config, "position", locked);
    for (const config of placement.rotation) push(config, "rotation", locked);
    for (const config of placement.pivot) push(config, "pivot", locked);
    // the sink is shared with the caller through `box`
    if (sink === undefined) return out;
    return out;
  }

  private descriptor(shape: WorkplaneShape, row: EngineRow): RowDescriptor {
    const config = row.config;
    const cl = CLUSTERS[row.id];
    const base = { id: row.id, type: row.type, section: row.section, label: config.label, enabled: row.enabled, hint: (config as { hint?: string }).hint, ...(cl && row.type === "number" ? { cluster: cl[0], clusterIndex: cl[1] } : {}) };
    if (row.type === "number") {
      const range = config as RangePropertyConfig;
      const numeric = row.numeric as NumericRow;
      const differs = typeof row.defaultValue === "number" && Math.abs(row.defaultValue - range.value) > Math.max(1e-6, (range.step ?? 0.01) / 10);
      return { ...base, value: range.value, shown: numeric.formatShown(numeric.controlValue), editText: numeric.openingDraft(), unit: numeric.unit, min: range.min, max: range.max, step: range.step, formula: numeric.shownFormula,
        ...(typeof row.defaultValue === "number" ? { defaultValue: row.defaultValue, resettable: differs && row.enabled } : {}) };
    }
    if (row.type === "toggle") {
      const toggle = config as TogglePropertyConfig;
      return { ...base, value: toggle.value, ...(typeof row.defaultValue === "boolean" ? { defaultValue: row.defaultValue, resettable: row.defaultValue !== toggle.value && row.enabled } : {}) };
    }
    if (row.type === "select") {
      const select = config as SelectPropertyConfig;
      return { ...base, value: select.value, options: select.options.map((option) => ({ value: option.value, label: option.label, ...(option.group ? { group: option.group } : {}) })),
        ...(typeof row.defaultValue === "string" ? { defaultValue: row.defaultValue, resettable: row.defaultValue !== select.value && row.enabled } : {}) };
    }
    if (row.type === "text") {
      const text = config as TextPropertyConfig;
      return { ...base, value: text.value, maxLength: text.maxLength };
    }
    if (row.type === "action") return { ...base, value: false };
    const color = config as { value: string };
    return { ...base, value: color.value };
  }

  private state(shape: WorkplaneShape, rowId: string): RowState | undefined {
    const row = this.rows(shape, undefined).find((entry) => entry.id === rowId);
    if (!row) return undefined;
    const d = this.descriptor(shape, row);
    return { value: d.value, enabled: d.enabled, shown: d.shown, editText: d.editText, ...(d.resettable !== undefined ? { resettable: d.resettable } : {}), ...(d.formula !== undefined ? { formula: d.formula } : {}) };
  }

  private ack(request: InvokeRequest, objectId: string, status: AckStatus, extra: { message?: string; row?: RowState } = {}): InvokeAck {
    return { opId: request.opId, seq: request.seq, objectId, rowId: request.rowId, status, ...(extra.message ? { message: extra.message } : {}), ...(extra.row ? { row: extra.row } : {}) };
  }

  private apply(request: InvokeRequest): InvokeAck {
    const objectId = request.objectIds[0] ?? "";
    if (this.disposed) return this.ack(request, objectId, "refused", { message: "disposed" });
    if (request.op === "gesture") return this.applyGesture(request, objectId);
    const shape = this.shape(objectId);
    if (!shape) return this.ack(request, objectId, "gone");
    const sink: { outcome: UpdateOutcome | null; formula: { id: string; text: string | null } | null } = { outcome: null, formula: null };
    const rows = this.rowsWithSink(shape, sink);
    const row = rows.find((entry) => entry.id === request.rowId);
    if (!row) return this.ack(request, objectId, "gone");
    if (!row.enabled) return this.ack(request, objectId, "refused", { message: "disabled", row: this.state(shape, request.rowId) });
    const finish = (): InvokeAck => {
      const after = this.shape(objectId);
      const rowState = after ? this.state(after, request.rowId) : undefined;
      const outcome = sink.outcome;
      if (!outcome) return this.ack(request, objectId, "unchanged", { row: rowState });
      if (outcome.status === "refused") return this.ack(request, objectId, "refused", { message: outcome.message, row: rowState });
      return this.ack(request, objectId, outcome.status === "unchanged" ? "unchanged" : "applied", { row: rowState });
    };
    if (request.op === "action") {
      if (row.type !== "action") return this.ack(request, objectId, "unsupported", { message: "not an action row" });
      (row.config as ActionRowConfig).onInvoke();
      return sink.outcome ? finish() : this.ack(request, objectId, "applied", { row: this.state(shape, request.rowId) });
    }
    if (row.type === "action") return this.ack(request, objectId, "unsupported", { message: "an action row takes the action op" });
    switch (request.op) {
      case "setValue":
      case "step":
      case "choose":
      case "toggle":
      case "reset":
        break;
      default:
        return this.ack(request, objectId, "unsupported");
    }
    const config = row.config;
    if (request.op === "reset") {
      if (row.defaultValue === undefined) return this.ack(request, objectId, "unchanged", { row: this.state(shape, request.rowId) });
      (config as { onChange: (v: never) => void }).onChange(row.defaultValue as never);
      return finish();
    }
    if (row.type === "number") {
      const range = config as RangePropertyConfig;
      const numeric = row.numeric as NumericRow;
      if (request.op === "step") {
        const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-9);
        // Build 0149: a step pressed before the previous one was answered cannot know the new value. It continues from that edit only if it names it AND the object still holds exactly
        // what it produced; anything else that changed the value in between (Undo, the Workspace, another window) leaves the stale check below to refuse it, as before.
        const prior = request.follows === undefined ? undefined : this.lastEdits.get(editKey(objectId, request.rowId));
        const continues = prior !== undefined && prior.seq === request.follows && same(prior.model, range.value);
        if (!continues && request.baseline !== undefined && !same(request.baseline, range.value)) {
          return this.ack(request, objectId, "stale", { row: this.state(shape, request.rowId) });
        }
        // The text is the person's own typed figure when there is one; a continuation without one starts from the figure the previous edit showed, as the page's own field does.
        const stepped = stepNumericEntry(numeric, request.text ?? (continues ? prior.shown : ""), request.dir ?? 1, { shift: false, ctrl: false, alt: false, ...request.modifiers }, this.env.snapStepMm(), this.env.getWorkspace());
        range.onChange(stepped.modelValue);
        return this.remember(finish(), stepped.shown);
      }
      if (request.op !== "setValue") return this.ack(request, objectId, "unsupported");
      if (request.text !== undefined) {
        const entry = interpretNumericEntry(row.id, numeric, request.text, request.openedWith ?? null);
        if (entry.kind === "unchanged") return this.remember(this.ack(request, objectId, "unchanged", { row: this.state(shape, request.rowId) }));
        if (!row.noFormula) sink.formula = { id: row.id, text: entry.formula };
        range.onChange(entry.modelValue);
        sink.formula = null;
        return this.remember(finish());
      }
      if (typeof request.value === "number" && Number.isFinite(request.value)) {
        range.onChange(numeric.clampModel(request.value));
        return this.remember(finish());
      }
      return this.ack(request, objectId, "refused", { message: "no value" });
    }
    if (row.type === "toggle") {
      if (typeof request.value !== "boolean") return this.ack(request, objectId, "refused", { message: "a toggle takes a boolean" });
      (config as TogglePropertyConfig).onChange(request.value);
      return finish();
    }
    if (row.type === "select") {
      const select = config as SelectPropertyConfig;
      const value = typeof request.value === "string" ? request.value : request.text;
      if (typeof value !== "string" || !select.options.some((option) => option.value === value)) return this.ack(request, objectId, "refused", { message: "not one of the choices", row: this.state(shape, request.rowId) });
      select.onChange(value);
      return finish();
    }
    // text and color
    const text = typeof request.value === "string" ? request.value : request.text;
    if (typeof text !== "string") return this.ack(request, objectId, "refused", { message: "no text" });
    if (row.type === "text") {
      const limit = (config as TextPropertyConfig).maxLength ?? 24;
      if (row.id !== "name" && text.length > limit) return this.ack(request, objectId, "refused", { message: "too long", row: this.state(shape, request.rowId) });
      (config as TextPropertyConfig).onChange(text);
      return finish();
    }
    // color: the page validates (six hexadecimal digits) and keeps the lower-case form the model uses; Swift never parses it.
    const hex = /^#?([0-9a-f]{6})$/i.exec(text.trim());
    if (!hex) return this.ack(request, objectId, "refused", { message: "Not a color: use six hexadecimal digits", row: this.state(shape, request.rowId) });
    const color = `#${hex[1].toLowerCase()}`;
    (config as { onChange: (v: string) => void }).onChange(color);
    if (sink.outcome && sink.outcome.status !== "refused") this.env.rememberColor?.(color);
    return finish();
  }

  /** Note what an accepted number edit left, so a step already pressed on top of it can continue. A refused edit is not noted. */
  private remember(ack: InvokeAck, shown?: string): InvokeAck {
    if ((ack.status === "applied" || ack.status === "unchanged") && ack.row && typeof ack.row.value === "number") {
      this.lastEdits.set(editKey(ack.objectId, ack.rowId), { seq: ack.seq, model: ack.row.value, shown: shown ?? ack.row.shown ?? "" });
    }
    return ack;
  }

  /** The rows with the update sink shared, so the caller sees the outcome of the closure it runs. */
  private rowsWithSink(shape: WorkplaneShape, sink: { outcome: UpdateOutcome | null; formula: { id: string; text: string | null } | null }): EngineRow[] {
    return this.rows(shape, sink);
  }

  // ---------------------------------------------------------------- continuous edits

  private applyGesture(request: InvokeRequest, objectId: string): InvokeAck {
    const gesture = request.gesture;
    if (!gesture) return this.ack(request, objectId, "refused", { message: "gesture needs a phase" });
    const shape = this.shape(objectId);
    if (gesture.phase === "begin") {
      if (!shape) return this.ack(request, objectId, "gone");
      if (this.gesture) this.endGesture(true);
      this.env.holdInteraction(true);
      const begun = this.rows(shape, undefined).find((entry) => entry.id === request.rowId);
      this.gesture = { id: gesture.id, objectId, rowId: request.rowId, timer: this.armWatchdog(), start: begun?.numeric?.controlValue ?? null };
      return this.ack(request, objectId, "applied", { row: this.state(shape, request.rowId) });
    }
    if (!this.gesture || this.gesture.id !== gesture.id) return this.ack(request, objectId, "refused", { message: "no such gesture" });
    this.rearm();
    if (gesture.phase === "change") {
      if (typeof request.pixels === "number") {
        const row = shape ? this.rows(shape, undefined).find((entry) => entry.id === request.rowId) : undefined;
        if (!shape || !row?.numeric || this.gesture.start === null || !Number.isFinite(request.pixels)) return this.ack(request, objectId, "refused", { message: "not a draggable field" });
        const next = scrubNumericEntry(row.numeric, this.gesture.start, request.pixels, { shift: false, ctrl: false, alt: false, ...request.modifiers }, this.env.snapStepMm(), this.env.getWorkspace());
        return this.applyInner({ ...request, op: "setValue", value: next.modelValue, text: undefined, pixels: undefined }, objectId);
      }
      const inner = this.applyInner({ ...request, op: request.text !== undefined || typeof request.value === "number" ? "setValue" : "step" }, objectId);
      return inner;
    }
    if (gesture.phase === "end") {
      this.endGesture(true);
      const after = this.shape(objectId);
      return this.ack(request, objectId, "applied", { row: after ? this.state(after, request.rowId) : undefined });
    }
    // cancel
    this.endGesture(false);
    const after = this.shape(objectId);
    return this.ack(request, objectId, "applied", { row: after ? this.state(after, request.rowId) : undefined });
  }

  private applyInner(request: InvokeRequest, objectId: string): InvokeAck {
    return this.apply({ ...request, gesture: undefined });
  }

  private armWatchdog(): unknown {
    return this.env.setTimeout(() => {
      // A hold that nobody ended (the host failed, the window went away): the page ends it, so Undo, Redo and Save are never blocked for good.
      this.endGesture(true);
    }, this.env.gestureWatchdogMs ?? GESTURE_WATCHDOG_MS);
  }

  private rearm() {
    if (!this.gesture) return;
    this.env.clearTimeout(this.gesture.timer);
    this.gesture.timer = this.armWatchdog();
  }

  /** End the hold: `keep` true finishes it (one history step), false takes it back (no step). */
  private endGesture(keep: boolean) {
    const gesture = this.gesture;
    if (!gesture) return;
    this.gesture = null;
    this.env.clearTimeout(gesture.timer);
    if (!keep) this.env.cancelInteraction();
    this.env.holdInteraction(false);
  }
}
