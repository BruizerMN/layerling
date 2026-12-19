import { GEAR_TYPE_OPTIONS, gearTypePatch, getShapeProperties, propertyDefaultsForShape, type RangePropertyConfig, type SelectPropertyConfig, type ShapeInspectorUpdate, type ShapePropertyConfig, type TextPropertyConfig, type TogglePropertyConfig } from "@/components/workplane/ShapeInspector";
import { lacksColours, lacksGeometry } from "@/lib/lso/condition";
import { linkStatusOf, linkWarns } from "@/lib/lso/warnings";
import type { MessageKey } from "@/lib/i18n";
import { withFieldFormula } from "@/lib/fieldFormulas";
import { t } from "@/lib/i18n";
import { interpretNumericEntry, numericRow, scrubNumericEntry, stepNumericEntry, type NumericRow, type StepModifiers } from "@/lib/inspector/numeric";
import { placementRows } from "@/lib/inspector/placementRows";
import { deformationRows } from "@/lib/inspector/deformationRows";
import { NUMERIC_ENTRY_ONLY_IDS, sliderEntry, sliderStepped } from "@/lib/inspector/slider";
import { generalRows, type ActionRowConfig } from "@/lib/inspector/generalRows";
import { cardRows, type CardActionConfig, type CardRowConfig, type FileRowConfig, type MultilineRowConfig, type SheetSpec, type TableData, type TableRowConfig } from "@/lib/inspector/cardRows";
import { fontPreview } from "@/lib/fontPreview";
import type { SurfaceTools, TextureDraft } from "@/lib/inspector/textureRows";
import type { IconTagControls, ReferenceImageControls } from "@/components/workplane/ShapeInspector";
import { inspectorPatchFor, type InspectorUpdateContext } from "@/lib/inspector/updatePatch";
import { displayShapeName, renamedShapeName } from "@/lib/shapeCatalog";
import { holdsShapeLock } from "@/lib/shapeLock";
import { colorPlan } from "@/lib/document/propertyCommands";
import { normalizeGearType } from "@/lib/gearGeometry";
import { shapeWithParametricSource } from "@/lib/workplaneShapes";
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

export type RowSection = "texture" | "palette" | "general" | "smartObject" | "group" | "image" | "tag" | "qr" | "sbc" | "properties" | "text" | "compartments" | "segments" | "holes" | "position" | "rotation" | "pivot" | "taper" | "twist" | "slope" | "narrow" | "wrap" | "report";
export type RowType = "number" | "toggle" | "select" | "text" | "color" | "action" | "note" | "multiline" | "table" | "file";
/** The order the sections come in; rows keep their own order within a section. */
const SECTION_ORDER: readonly RowSection[] = ["general", "smartObject", "group", "image", "tag", "qr", "sbc", "properties", "text", "compartments", "segments", "holes", "position", "rotation", "pivot", "taper", "twist", "slope", "narrow", "wrap", "report", "texture", "palette"];

/** The editor's side of an update: it applies the patch to the CURRENT state (not a render snapshot) and keeps the selection as it is. */
export interface UpdateOutcome {
  status: "applied" | "unchanged" | "refused" | "deferred";
  /** The refusal text the engine owns (already localized) for `refused`. */
  message?: string;
  /** For `deferred`: settles when the editor's own rebuild has committed, been refused, or been overtaken by a newer one. */
  done?: Promise<UpdateOutcome | "superseded">;
}

/** The final write of a patch that is computed later: judged against what it was computed from (document, editing context, object), or refused. */
export interface DeferredWrite {
  commit(patch: Partial<WorkplaneShape>): UpdateOutcome;
}

export interface InspectorEnv {
  /** The authoritative objects, now. */
  getShapes(): readonly WorkplaneShape[];
  getWorkspace(): WorkplaneWorkspaceSettings;
  /** The Inspector's preference "measure X and Y from the edges". */
  getPositionAtEdge(): boolean;
  /** What the document knows of a link that the Inspector says in words: the source file's name, if it has a location, and the update mode. */
  linkInfo?(link: string): { sourceName: string | null; updateMode: "automatic" | "manual" };
  getUpdateContext(): InspectorUpdateContext;
  getPrinterPlay?(): number | null;
  /** Apply `patch` to the object `id`, as `updateShape` does (lock refusals, canonicalization, one history step), against the current state. */
  updateShape(id: string, patch: Partial<WorkplaneShape>): UpdateOutcome;
  /** Package B: called BEFORE the wait for a rebuild of `base` (L1 dependency ticket). Without it the late patch goes through `updateShape` (tests). */
  beginDeferred?(base: WorkplaneShape): DeferredWrite;
  /** Package B: the editor's card wiring for the selected object, as the page's cards get it. */
  referenceImage?(id: string): ReferenceImageControls | null;
  iconTag?(id: string): IconTagControls | null;
  /** Package B: the editor's face picking and region drawing for the selected body, and whether the texture palette is open. */
  surfaceTools?(id: string): SurfaceTools | null;
  surfaceOpen?(open: boolean): void;
  /** Package B: the editor's own card commands (wrap, name tags, QR code...) for one object. They go through the L1 boundary and say what became of them. */
  card?(id: string, name: string, args?: unknown): UpdateOutcome | Promise<UpdateOutcome | "superseded">;
  /**
   * U1: card commands and the actions on several objects work on the selection. Selects `ids` for the start of one when
   * something else is selected (null when they already are); see CommandOrder.borrow.
   */
  selectFor?(ids: readonly string[]): Promise<(() => void) | null> | null;
  /** Package B: light up a bent tube segment in the Workspace (null: none). */
  highlightSegment?(id: string, index: number | null): void;
  /** Package B: which object rows are waiting for a result, whenever that set changes. */
  pendingChanged?(pending: ReadonlyArray<{ objectId: string; rowId: string }>): void;
  /** A rebuild that has not answered in this time is reported failed and its late result is dropped. */
  deferredTimeoutMs?: number;
  /** The continuous-edit hold (Undo, Redo and Save wait). Releasing it makes ONE history step, at once, when the design differs from what it was when the hold began; none otherwise. */
  holdInteraction(active: boolean): void;
  /** Build 0150: what `patch` would make of `base`, with the editor's lock refusals and canonicalization, changing NOTHING. */
  previewShape(base: WorkplaneShape, patch: Partial<WorkplaneShape>): { shape: WorkplaneShape } | { refused: string } | { onRelease: true };
  /** Build 0150: put `shape` in the place of the object with its id, inside the hold: no other object is touched, no history step of its own. False when there is no hold or no such object. */
  writeShape(shape: WorkplaneShape): boolean;
  /** Colour picker: several objects in one write, inside the hold (same rules as `writeShape`). */
  writeShapes?(shapes: readonly WorkplaneShape[]): boolean;
  /** Build 0150: what a drag was begun in (selection, open groups, history view). A different answer ends the drag. */
  gestureContext?(): string;
  /** Build 0150: a drag was taken back (Escape); the editor says so. */
  noteGestureCancelled?(): void;
  /** Build 0150: tell the host now what the document is (modified or not), instead of after the next render. */
  reportDocumentState?(): void;
  /** The snap grid in millimetres (0 when off), for Shift-stepping a length. */
  snapStepMm(): number;
  /** Build 0147: what the group actions need from the editor (all optional: without them the rows are disabled). `canOpenGroup`/`canSeparateParts` say whether the action is available for this object now. */
  canOpenGroup?(id: string): boolean;
  openGroup?(id: string): void;
  canSeparateParts?(id: string): boolean;
  separateParts?(id: string): void;
  /** 052: why Ungroup cannot run for this group now (null: it can), and Ungroup itself. */
  ungroupBlocked?(id: string): string | null;
  ungroup?(id: string): void;
  /** Build 0147: where X and Y measure from (the Inspector's card preference). */
  setPositionAtEdge?(atEdge: boolean): void;
  /** 0.5.4: which axes the viewport's rotation arrows stand on (lib/rotationFrame): the app's preference, read and changed here. */
  getRotationFrame?(): "global" | "local";
  setRotationFrame?(frame: "global" | "local"): void;
  /** Build 0147: the Keep Proportions switch (the viewport's proportion lock). */
  setProportionLock?(locked: boolean): void;
  /** Package A: a socket preset that comes with screw holes replaces the port by a group (the editor's own command, for the selected port). */
  portPresetWithScrewHoles?(id: string, patch: Partial<WorkplaneShape>): void;
  /** Package A: Edit Sketch, for a body made from a sketch (the selected one). */
  editSketch?(id: string): void;
  /** Convert to Linked Smart Object: why this group cannot be converted now (a code of lso/convert.ts), or null; and the request to the host, which asks for a file and drives the conversion. */
  convertToLinked?: { problem(id: string): string | null; request(id: string): void };
  /** Package A: a hull keeps its parts' holes open or fills them; the editor builds it again (asynchronously, its own step). */
  setHullKeepHoles?(id: string, keepHoles: boolean): void;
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
  /** Package B: the heading of a card's section; a warning note; the confirm label of a multiline row; the sheet an action opens. */
  sectionTitle?: string;
  tone?: "warning";
  confirm?: string;
  sheet?: SheetSpec;
  /** Package B: a small table (a tag's layers); the file types a file row takes; a font row, and, while its picker is open, a sample of the person's words per font (SVG). */
  table?: TableData;
  accept?: string[];
  fontPicker?: boolean;
  samples?: Record<string, string>;
  /** 0.5.4: a select of two or three short choices, drawn by the host as a segmented control (the rotation arrows' frame). */
  segmented?: boolean;
  /** Package B: an edit of this row is being built; the host shows it as pending. */
  busy?: boolean;
  /** Package A: the number row has a slider, in the field units: its range, step and where the knob is (inside the range even when a larger number was typed). */
  slider?: SliderState;
}

export interface SliderState { min: number; max: number; step: number; value: number }

export type RowState = Pick<RowDescriptor, "value" | "enabled" | "shown" | "editText" | "resettable" | "formula" | "slider" | "busy">;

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
  /** Package A: where a slider knob is, in the field units (a gesture change); the page applies the slider's grid, snap and gap. */
  position?: number;
  /** A step: the seq of the host's previous edit of this row that it was made on top of, sent while that edit is unanswered. */
  follows?: number;
  /** Package B: an action confirmed in a sheet carries the sheet's fields. */
  values?: Record<string, string | number | boolean>;
}

/**
 * `superseded` (Build 0150): a drag value replaced by a newer one before it ran, or one that arrived after its drag was over. Not a failed edit.
 * `interrupted` (Build 0150): the page ended the drag (the object or the context changed under it, or it was abandoned). What had been applied stays; nothing more is.
 */
/** `cancelled` (Package B): a deferred rebuild was overtaken before it landed; nothing was written for this edit. `failed`: it could not be built, or did not answer; nothing was written. */
export type AckStatus = "applied" | "unchanged" | "refused" | "stale" | "gone" | "unsupported" | "superseded" | "interrupted" | "cancelled" | "failed";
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
const DEFERRED_TIMEOUT_MS = 30000;
const FAILED_MESSAGE = "That could not be built; nothing was changed.";

/** What one edit's closures report back: the outcome of the write, a formula to remember, and, for a deferred row, the wait and the ticket its late patch is written through. */
interface EditSink {
  outcome: UpdateOutcome | null;
  formula: { id: string; text: string | null } | null;
  wait?: Promise<"built" | "superseded"> | null;
  write?: DeferredWrite | null;
  /** The wait was given up: a patch that still arrives is dropped. */
  dead?: boolean;
}
const then = <T, R>(value: T | Promise<T>, next: (value: T) => R | Promise<R>): R | Promise<R> => (value instanceof Promise ? value.then(next) : next(value));
/** How many finished drags are remembered, to answer what arrives late for them. */
const FINISHED_GESTURES_KEPT = 8;

/** Why the page ended a drag. Only the first two are worth telling the person: the others are things they did, or the host is gone. */
export type InterruptReason = "changed" | "gone" | "context" | "edit" | "abandoned";
const INTERRUPT_MESSAGES: Partial<Record<InterruptReason, string>> = {
  changed: "The drag stopped: the object was changed meanwhile.",
  gone: "The drag stopped: the object is no longer there.",
};

/** Structural equality of model data; shared parts (meshes) are recognized by identity. A property that is `undefined` counts as absent. */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b) || Array.isArray(a) || Array.isArray(b)) {
    const x = a as ArrayLike<unknown>; const y = b as ArrayLike<unknown>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i += 1) if (!sameData(x[i], y[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>; const y = b as Record<string, unknown>;
  for (const key in x) if (!sameData(x[key], y[key])) return false;
  for (const key in y) if (!(key in x) && y[key] !== undefined) return false;
  return true;
}

/** Colour picker: the row id of a continuous colour change of a multiple selection (the objects are the request's `objectIds`). */
export const MULTI_COLOR_ROW = "multi.color";
const HEX_COLOR = /^#?([0-9a-f]{6})$/i;

interface Gesture {
  id: string;
  /** A multiple-selection colour change: the objects as they were at the start, and as this change last left them. */
  multi?: { ids: string[]; base: WorkplaneShape[]; last: WorkplaneShape[] };
  objectId: string;
  rowId: string;
  timer: unknown;
  /** The object as it was when the drag began: every absolute value is applied to THIS (approved departure BD1). */
  base: WorkplaneShape;
  /** The object as this drag last left it; anything else found there was put there by someone else. */
  last: WorkplaneShape;
  /** Every state this drag has written: the editor can briefly show an older one again (architectural debt L1). */
  own: WeakSet<WorkplaneShape>;
  context: string;
  /** The row's number in the field's units when the drag began. */
  start: number;
  /** Where the slider knob was when the drag began (inside the slider's range). */
  startPosition: number;
  /** Escape arrived while a value of this drag was still being built: its result is not to be written. */
  cancelRequested?: boolean;
  /** A row the editor can only rebuild as a whole (a revolve, a sketch fill): the newest value, written when the drag ends. */
  onRelease?: Partial<WorkplaneShape> | null;
  /** A card row written by its own command when the drag ends (group holes). */
  release?: (() => unknown) | null;
}

/** A drag value that may be replaced by a newer one while it waits: an absolute input (pointer distance or value), never a step. */
function replaceable(request: InvokeRequest): boolean {
  return request.op === "gesture" && request.gesture?.phase === "change" && request.dir === undefined && request.text === undefined
    && ((typeof request.pixels === "number" && Number.isFinite(request.pixels)) || (typeof request.position === "number" && Number.isFinite(request.position)) || (typeof request.value === "number" && Number.isFinite(request.value)));
}

function sameDrag(a: InvokeRequest, b: InvokeRequest): boolean {
  return a.gesture?.id === b.gesture?.id && a.rowId === b.rowId && a.objectIds[0] === b.objectIds[0];
}
/** Rows that are axes of one measure (Build 0147). Size is the Properties section's length, width and height. */
const CLUSTERS: Record<string, [string, number]> = {
  positionX: ["position", 0], positionY: ["position", 1], positionZ: ["position", 2],
  pivotX: ["pivot", 0], pivotY: ["pivot", 1], pivotZ: ["pivot", 2],
  length: ["size", 0], width: ["size", 1], height: ["size", 2],
};

interface EngineRow {
  /** From the cards: its command works on the selected object. */
  card?: boolean;
  id: string;
  type: RowType;
  section: RowSection;
  config: ShapePropertyConfig | ActionRowConfig | CardRowConfig;
  numeric?: NumericRow;
  enabled: boolean;
  defaultValue?: number | boolean | string;
  /** A card row: its section heading, a drag written on release, a plain number field. */
  title?: string;
  onRelease?: boolean;
  noSlider?: boolean;
  /** No formula is remembered: position at the edges (a formula is written for the middle) and the vase's own cards, as in the React Inspector. */
  noFormula?: boolean;
}

const editKey = (objectId: string, rowId: string) => `${objectId}\u0000${rowId}`;
const fontSampleOf = (config: unknown): string | undefined => (config as { fontSample?: string }).fontSample;
/** A choice shown with pictures from the app's own files (surface patterns): their folder under assets/editor. */
const picturesOf = (config: unknown): string | undefined => (config as { pictures?: string }).pictures;
/** A line of the person's words in each typeface, as the page's picker draws it, as SVG the host can show (its fonts are the editor's own). */
function fontSamples(options: ReadonlyArray<{ value: string }>, text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const option of options) {
    const preview = fontPreview(option.value, text, 24);
    if (preview) out[option.value] = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${preview.minX} ${-preview.ascent} ${Math.max(1, preview.width)} ${Math.max(1, preview.ascent + preview.descent)}" width="${Math.max(1, preview.width)}" height="${Math.max(1, preview.ascent + preview.descent)}"><path d="${preview.d}"/></svg>`;
  }
  return out;
}
export class InspectorEngine {
  private readonly env: InspectorEnv;
  private queue: Promise<unknown> = Promise.resolve();
  /**
   * What has been asked for and is not yet on the screen: turns that have not started, and applied edits waiting for their
   * render. A rebuild already under way is NOT counted: what is done while it runs is judged against it when it lands (L1-5).
   */
  private unstarted = 0;
  private rendering = 0;
  /** Edits not yet finished, by object: what was set up for that object is kept until they are (U1). */
  private owed = new Map<string, number>();
  /** True while an edit sent earlier has still to be applied or shown (U1). */
  get owesEdits(): boolean {
    return this.unstarted > 0 || this.rendering > 0;
  }
  /*
   * Gesture ordering (0.5.0). A drag in the 3D view starts from what was typed before it, so what waits in the queue is applied first. A queued value edit need not
   * wait for a RUNNING rebuild of another object to do that; everything else keeps waiting for it (a rebuild of the same object would be refused, and a command,
   * a flush or Undo must see what the rebuild lands).
   */
  private seq = 0;
  /** Queued and not yet started, in order. */
  private ahead: { seq: number; target: string; plain: boolean }[] = [];
  /** Everything up to this number may pass a running rebuild: a gesture asked. */
  private hurried = 0;
  /** Rebuilds that queued edits have passed and that have not landed. */
  private passed = new Set<Promise<unknown>>();
  /** Held commands under way, and card edits still waiting for their selection. */
  private busy = 0;
  private passers = new Set<() => void>();
  /** A gesture that is waiting: what is sent after it waits for it, or it would start over the newer value. */
  private gate: { mark: number; open: Promise<void> } | null = null;
  private behindGesture<T>(seq: number, work: () => T): T | Promise<T> {
    return this.gate && seq > this.gate.mark ? this.gate.open.then(work) : work();
  }
  private watchers = new Set<() => void>();
  private moved() {
    for (const pass of [...this.passers]) pass();
    for (const watch of [...this.watchers]) watch();
  }
  private rebuildingAny(objectId: string): boolean {
    return [...this.pending.values()].some((entry) => entry.objectId === objectId);
  }
  /**
   * For a gesture on `targets` that is about to start. `ready` resolves when what was sent before it has been applied and rendered. It does not wait for a rebuild
   * under way, unless something that has to come first is queued behind one. What is sent from now on waits for `done`.
   */
  beforeGesture(targets: readonly string[]): { ready: Promise<void>; done(): void } {
    const mark = this.seq;
    this.hurried = mark;
    this.waiting = null;
    let open = () => {};
    const gate = { mark, open: new Promise<void>((resolve) => { open = resolve; }) };
    this.gate = gate;
    const done = () => {
      if (this.gate === gate) this.gate = null;
      open();
    };
    const ready = new Promise<void>((resolve) => {
      const check = () => {
        if (this.busy > 0 || this.rendering > 0) return;
        const left = this.ahead.filter((job) => job.seq <= mark);
        // What is left is stuck behind the rebuild of its own object. A gesture elsewhere does not wait for that.
        if (left.length && !(this.rebuildingAny(left[0].target) && left.every((job) => job.plain && !targets.includes(job.target)))) return;
        this.watchers.delete(check);
        resolve();
      };
      this.watchers.add(check);
      this.moved();
      check();
    });
    return { ready, done };
  }
  /** Runs `work` after every rebuild that was passed: for what must see their results. */
  private afterPassed<T>(work: () => T): T | Promise<T> {
    return this.passed.size ? Promise.allSettled([...this.passed]).then(work) : work();
  }
  /**
   * The queue's wait after an edit: until it is answered and rendered, or until a gesture lets the next one pass its rebuild. Attached to the edit's own answer at
   * once, with no step in between: the drag coalescing counts on how soon the next edit starts.
   */
  private settledOrPassed(run: Promise<InvokeAck>, job: { seq: number; target: string }): Promise<void> {
    return new Promise<void>((resolve) => {
      let over = false;
      const rendered = (shown: Promise<void> | undefined) => {
        if (!shown) { resolve(); this.moved(); return; }
        this.rendering += 1;
        const done = () => { this.rendering -= 1; resolve(); this.moved(); };
        void shown.then(done, done);
      };
      const take = () => {
        over = true;
        this.passers.delete(mayPass);
      };
      const mayPass = () => {
        // Only the edit that has started and is the one being waited for: the next in line is later than it.
        const next = this.ahead[0];
        if (over || !next || next.seq <= job.seq || next.seq > this.hurried || !next.plain) return;
        if (!this.rebuildingAny(job.target) || this.rebuildingAny(next.target)) return;
        take();
        this.passed.add(run);
        const landed = () => { this.passed.delete(run); this.moved(); };
        void run.then(landed, landed);
        rendered(this.env.afterRender?.());
      };
      this.passers.add(mayPass);
      run.then((ack) => {
        if (over) return;
        take();
        rendered(ack.status === "applied" ? this.env.afterRender?.() : undefined);
      }, () => {
        if (over) return;
        take();
        rendered(undefined);
      });
    });
  }
  /** Resolves when what the editor holds now has been rendered. */
  rendered(): Promise<void> {
    return this.env.afterRender?.() ?? Promise.resolve();
  }
  /** What the last number edit of each object row produced, by the host's seq: a step made before its answer arrived may continue from exactly that (and only that). */
  private lastEdits = new Map<string, { seq: number; model: number; shown: string }>();
  private gesture: Gesture | null = null;
  private finished = new Map<string, InterruptReason | "closed">();
  /** The drag value waiting in the queue that a newer one may replace; any other queued work ends the run, so order is kept. */
  private waiting: { request: InvokeRequest; superseded: boolean } | null = null;
  private disposed = false;
  private pending = new Map<string, { objectId: string; rowId: string }>();
  private drafts = new Map<string, Record<string, unknown>>();
  /** The set of rows waiting for a result changed (the bridge publishes it). */
  onPending: (() => void) | null = null;
  /** Package A: Inspector view state, not document state: which middle section of a loft the section rows show, per object. */
  private loftSections = new Map<string, number>();

  constructor(env: InspectorEnv) {
    this.env = env;
  }

  /** Another object is shown: view state and unapplied card settings start over, as in the page's Inspector. Nothing of one object is ever applied to another. */
  resetView() {
    // Anything the Workspace was still doing for an object that is no longer shown ends with it.
    for (const [id, drafts] of this.drafts) {
      const texture = drafts["texture"] as TextureDraft | undefined;
      if (!texture?.open) continue;
      const tools = this.env.surfaceTools?.(id);
      tools?.onFacePick?.(null, texture.layers[texture.shown]?.edgeAngle ?? 0);
      tools?.onRegionDraw?.(false);
      this.env.surfaceOpen?.(false);
    }
    // An object with edits still on their way keeps what was set up for them (a wrap diameter, the loft section shown).
    for (const id of [...this.loftSections.keys()]) if (!this.owed.has(id)) this.loftSections.delete(id);
    for (const [id, drafts] of [...this.drafts]) {
      const texture = drafts["texture"] as TextureDraft | undefined;
      if (!this.owed.has(id)) this.drafts.delete(id);
      else if (texture?.open) this.drafts.set(id, { ...drafts, texture: { ...texture, open: false } });
    }
  }

  /** The host closed the texture palette: picking ends, what was set up stays while the object stays shown. */
  closePalette(objectId: string) {
    const drafts = this.drafts.get(objectId);
    const texture = drafts?.["texture"] as TextureDraft | undefined;
    if (!drafts || !texture?.open) return;
    const tools = this.env.surfaceTools?.(objectId);
    tools?.onFacePick?.(null, texture.layers[texture.shown]?.edgeAngle ?? 0);
    tools?.onRegionDraw?.(false);
    this.drafts.set(objectId, { ...drafts, texture: { ...texture, open: false } });
    this.env.surfaceOpen?.(false);
    this.onPending?.();
  }

  /** Which segment of a bent tube the Segments rows are about (the Workspace highlights it); null for anything else. */
  segmentOf(objectId: string): number | null {
    const shape = this.shape(objectId);
    return shape && shapeWithParametricSource(shape).kind === "bentTube" ? ((this.drafts.get(objectId)?.["segments.selected"] as number | undefined) ?? 0) : null;
  }

  /** The rows of one object, from the authoritative state now (null when the object does not exist). */
  describe(objectId: string): RowDescriptor[] | null {
    const shape = this.shape(objectId);
    if (!shape) return null;
    return this.rows(shape, undefined, undefined, undefined, true).map((row) => this.descriptor(shape, row));
  }

  /** Process one edit after every edit before it. Resolves with its acknowledgement. */
  invoke(request: InvokeRequest): Promise<InvokeAck> {
    // Traffic for the open drag, even while it waits its turn, shows the host is there.
    if (this.gesture && request.gesture?.id === this.gesture.id) this.arm(this.gesture);
    if (this.gesture && request.gesture?.id === this.gesture.id && request.gesture.phase === "cancel") this.gesture.cancelRequested = true;
    const slot = { request, superseded: false };
    const target = request.objectIds[0] ?? "";
    this.owed.set(target, (this.owed.get(target) ?? 0) + 1);
    if (replaceable(request)) {
      if (this.waiting && sameDrag(this.waiting.request, request)) this.waiting.superseded = true;
      this.waiting = slot;
    } else this.waiting = null;
    this.unstarted += 1;
    const plain = request.op !== "action" && request.op !== "gesture";
    const job = { seq: ++this.seq, target, plain };
    this.ahead.push(job);
    const start = () => {
      this.unstarted -= 1;
      this.ahead.splice(this.ahead.indexOf(job), 1);
      if (this.waiting === slot) this.waiting = null;
      return slot.superseded ? this.ack(request, request.objectIds[0] ?? "", "superseded") : this.apply(request);
    };
    const run = this.queue.then(() => this.behindGesture(job.seq, () => (plain ? start() : this.afterPassed(start))) as InvokeAck | Promise<InvokeAck>);
    const paid = () => {
      const left = (this.owed.get(target) ?? 1) - 1;
      if (left > 0) this.owed.set(target, left);
      else this.owed.delete(target);
    };
    void run.then(paid, paid);
    // the answer goes out at once; only the NEXT queued edit (and a flush) waits for the render
    this.queue = this.settledOrPassed(run, job);
    return run;
  }

  /** A barrier: resolves once every edit sent before it has been applied (Save, close and group operations wait for it). */
  /** Runs `work` in the queue's order, after every earlier edit and before any later one (surface actions: rename a nested object, Hole, Unhide All...). */
  enqueue<T>(work: () => T): Promise<T> {
    this.waiting = null;
    this.unstarted += 1;
    const job = { seq: ++this.seq, target: "", plain: false };
    this.ahead.push(job);
    const run = this.queue.then(() => this.behindGesture(job.seq, () => this.afterPassed(() => {
      this.unstarted -= 1;
      this.ahead.splice(this.ahead.indexOf(job), 1);
      this.busy += 1;
      const done = () => { this.busy -= 1; this.moved(); };
      let result: T;
      try {
        result = work();
      } catch (error) {
        done();
        throw error;
      }
      void Promise.resolve(result).then(done, done);
      return result;
    })) as T | Promise<T>);
    this.queue = run.catch(() => undefined);
    return run;
  }

  flush(): Promise<void> {
    this.waiting = null;
    const seq = ++this.seq;
    const run = this.queue.then(() => this.behindGesture(seq, () => this.afterPassed(() => undefined)) as void | Promise<void>);
    this.queue = run;
    return run;
  }

  dispose() {
    this.disposed = true;
    this.finish("closed");
  }

  /** End the drag where it is: what has been applied stays (its own history step), nothing is restored and nothing more is applied. Synchronous: the editor calls it just before another change. */
  interrupt(reason: InterruptReason = "edit") {
    this.finish(reason);
  }

  /** The editor changed: end the drag if its object or its context is no longer what it was. */
  checkGesture() {
    const why = this.gesture ? this.conflict(this.gesture) : null;
    if (why) this.finish(why);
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
  private makeOnUpdate(shape: WorkplaneShape, sink: EditSink): ShapeInspectorUpdate {
    return (patch, options) => {
      if (sink.dead || this.disposed) return;
      const pending = sink.formula;
      sink.formula = null;
      const current = this.shape(shape.id) ?? shape;
      const withFormula = pending ? { ...patch, formulas: withFieldFormula(current.formulas, pending.id, pending.text) } : patch;
      const full = inspectorPatchFor(current, withFormula, options, this.env.getUpdateContext());
      const outcome = sink.write ? sink.write.commit(full) : this.env.updateShape(shape.id, full);
      const before = sink.outcome;
      // A refusal is never hidden by a later "unchanged" of the same edit.
      sink.outcome = before && before.status === "refused" ? before : outcome;
    };
  }

  private rows(stored: WorkplaneShape, sink: EditSink | undefined, apply?: ShapeInspectorUpdate, defer?: (work: Promise<"built" | "superseded">) => void, readouts = false): EngineRow[] {
    // As the page's Inspector: a body kept as a mesh with its source (turned by an older version) is read in its ORIGINAL form; writes still go to the stored object.
    const shape = shapeWithParametricSource(stored);
    const workspace = this.env.getWorkspace();
    const box: EditSink = sink ?? { outcome: null, formula: null };
    const deferred = defer ?? ((work: Promise<"built" | "superseded">) => {
      box.wait = work;
      box.write = this.env.beginDeferred?.(this.shape(shape.id) ?? shape) ?? null;
    });
    const onUpdate = apply ?? this.makeOnUpdate(shape, box);
    const locked = Boolean(shape.locked);
    const frozen = locked || holdsShapeLock(shape);
    const defaults = propertyDefaultsForShape(shape, workspace, this.env.getPrinterPlay?.() ?? null)?.main;
    const out: EngineRow[] = [];
    let edgeMode = false;
    let slopeDefaults: ReadonlyMap<string, number | string | boolean> | undefined;
    let narrowDefaults: ReadonlyMap<string, number | string | boolean> | undefined;
    const push = (config: ShapePropertyConfig | ActionRowConfig | CardRowConfig, section: RowSection, disabled: boolean) => {
      const kind = (config as { type?: string }).type;
      const type: RowType = kind === "action" || kind === "note" || kind === "multiline" || kind === "table" || kind === "file" || kind === "toggle" || kind === "select" || kind === "text" || kind === "color" ? kind : "number";
      const own = (config as { disabled?: boolean }).disabled === true;
      const row: EngineRow = { id: config.id, type, section, config, enabled: !(disabled || own) };
      if (type === "number") {
        const range = config as RangePropertyConfig;
        row.numeric = numericRow({ id: range.id, value: range.value, min: range.min, max: range.max, step: range.step, gap: range.gap, workspace, formula: shape.formulas?.[range.id], isLength: propertyUsesLengthUnit(range.id) });
      }
      const fallback = section === "properties" ? defaults?.get(config.id) : section === "slope" ? slopeDefaults?.get(config.id) : section === "narrow" ? narrowDefaults?.get(config.id) : undefined;
      if (fallback !== undefined) row.defaultValue = fallback;
      if (section === "position" && edgeMode) row.noFormula = true;
      // The vase's own cards take plain values: the React Inspector gives their rows no formula memory.
      if (shape.kind === "vase" && config.id.startsWith("vase")) row.noFormula = true;
      out.push(row);
    };
    // General: the name is a text row; it renames as the Inspector's Name field does.
    push({ type: "text", id: "name", label: "Name", value: displayShapeName(shape), maxLength: 200, onChange: (text: string) => {
      const name = renamedShapeName(shape, text);
      if (name !== undefined) onUpdate({ name });
    } } as TextPropertyConfig, "general", frozen);
    // A linked object says what is wrong with it, if anything (lso/condition.ts), before anything can be done with it.
    if (shape.linked) {
      const { link, version } = shape.linked;
      // What is said about the link is a section of its own, which the app also puts its link commands into.
      const say = (id: string, label: string, tone?: "warning") => {
        push({ type: "note", id, label, ...(tone ? { tone } : {}) } as CardRowConfig, "smartObject", false);
        out[out.length - 1].title = t("inspector.smartObject");
      };
      const note = (id: string, label: string) => say(id, label, "warning");
      if (lacksGeometry(version)) note("linked.geometry", t(version.geometry.positions.length ? "inspector.linkedPartGeometry" : "inspector.linkedNoGeometry"));
      if (lacksColours(version) && !lacksGeometry(version)) note("linked.colours", t("inspector.linkedNoColours"));
      if (linkWarns(link)) note("linked.source", t("inspector.linkedUnverified"));
      // What it is linked to and how it follows it (read only; the size rows scale the whole object evenly).
      const info = this.env.linkInfo?.(link);
      say("linked.sourceName", info?.sourceName ? t("inspector.linkedSource", { name: info.sourceName }) : t("inspector.linkedSourceUnknown"));
      const status = linkStatusOf(link);
      if (status) say("linked.state", t(`inspector.linkedState.${status}` as MessageKey), linkWarns(link) ? "warning" : undefined);
      if (info) say("linked.updateMode", t(info.updateMode === "manual" ? "inspector.linkedUpdateManual" : "inspector.linkedUpdateAutomatic"));
      say("linked.scale", t("inspector.linkedScale", { percent: Number((shape.linked.scale * 100).toFixed(2)) }));
    }
    // General (Solid/Hole, color, switches) and Group (Edit Group, resize, Separate Parts): lib/inspector/generalRows.ts, the same patches the React Inspector makes.
    const id = shape.id;
    for (const { section, config } of generalRows(shape, onUpdate, {
      canOpenGroup: this.env.canOpenGroup?.(id) ?? false, canSeparateParts: this.env.canSeparateParts?.(id) ?? false,
      onOpenGroup: () => this.env.openGroup?.(id), onSeparateParts: () => this.env.separateParts?.(id),
      ...(this.env.ungroup ? { onUngroup: () => this.env.ungroup?.(id), ungroupBlocked: this.env.ungroupBlocked?.(id) ?? null } : {}),
    })) push(config, section, false);
    if (shape.sketchProfile && this.env.editSketch) push({ type: "action", id: "editSketch", label: t("inspector.editSketch"), onInvoke: () => this.env.editSketch?.(id) } as ActionRowConfig, "general", frozen);
    // Convert to Linked Smart Object…: for a group; greyed, with the reason as its hint, when this one cannot be converted.
    if (shape.groupedShapes?.length && !shape.linked && this.env.convertToLinked) {
      const problem = this.env.convertToLinked.problem(id);
      push({ type: "action", id: "convertToLinked", label: t("inspector.convertToLinked"), hint: problem ? t(`convert.problem.${problem}` as MessageKey) : t("inspector.convertToLinkedHint"), disabled: Boolean(problem), onInvoke: () => this.env.convertToLinked?.request(id) } as ActionRowConfig, "group", frozen);
    }
    if (shape.groupOperation === "hull" && !shape.hole && this.env.setHullKeepHoles) {
      push({ type: "toggle", id: "hullKeepHoles", label: t("inspector.hullKeepHoles"), value: Boolean(shape.hullKeepHoles), hint: t(shape.hullKeepHoles ? "inspector.hullKeepHolesOnHint" : "inspector.hullKeepHolesOffHint"),
        onChange: (keep: boolean) => { this.env.setHullKeepHoles?.(id, keep); box.outcome = { status: "deferred" }; } } as ShapePropertyConfig, "group", frozen);
    }
    // The view hooks the page's Inspector passes. A drag's preview (`apply` given) changes no view and runs no command.
    const kindRows = getShapeProperties(shape, onUpdate, workspace, {
      defer: deferred,
      loftSection: this.loftSections.get(shape.id) ?? 0,
      setLoftSection: (index) => {
        if (apply) return;
        this.loftSections.set(shape.id, index);
        box.outcome = box.outcome ?? { status: "applied" };
      },
      ...(!apply && this.env.portPresetWithScrewHoles ? { portPresetWithScrewHoles: (patch: Partial<WorkplaneShape>) => {
        this.env.portPresetWithScrewHoles?.(shape.id, patch);
        // the command replaces the port: still there means it was refused (the editor says why)
        box.outcome = this.shape(shape.id) ? { status: "refused" } : { status: "applied" };
      } } : {}),
    });
    if (shape.kind === "gear") {
      push({ type: "select", id: "gearType", label: t("inspector.gearType"), value: normalizeGearType(shape.gearType), options: GEAR_TYPE_OPTIONS.map((option) => ({ value: option.value, label: t(option.label) })), onChange: (value: string) => onUpdate(gearTypePatch(shape, normalizeGearType(value as never))) } as ShapePropertyConfig, "properties", frozen);
    }
    for (const config of kindRows) push(config, "properties", frozen);
    const command = this.env.card ? (name: string, args?: unknown) => this.env.card!(shape.id, name, args) : null;
    const draftsOf = () => this.drafts.get(shape.id) ?? {};
    const cards = cardRows({
      shape, workspace, locked, frozen, onUpdate, kindRows, printerPlay: this.env.getPrinterPlay?.() ?? null, command, readouts,
      referenceImage: this.env.referenceImage?.(shape.id) ?? null, iconTag: this.env.iconTag?.(shape.id) ?? null,
      surface: {
        tools: this.env.surfaceTools?.(shape.id) ?? null,
        draft: () => draftsOf()["texture"] as TextureDraft | undefined,
        keep: (next: TextureDraft) => {
          const was = (draftsOf()["texture"] as TextureDraft | undefined)?.open ?? false;
          this.drafts.set(shape.id, { ...draftsOf(), texture: next });
          if (next.open !== was) this.env.surfaceOpen?.(next.open);
        },
      },
      draft: <T,>(key: string, initial: T) => (key in draftsOf() ? (draftsOf()[key] as T) : initial),
      setDraft: (key, value) => { this.drafts.set(shape.id, { ...draftsOf(), [key]: value }); },
    });
    for (const card of cards) {
      push(card.config, card.section, card.disabled);
      // The page's cards keep no typed formula for their fields.
      Object.assign(out[out.length - 1], { card: true, title: card.title, onRelease: card.onRelease, noSlider: card.noSlider, noFormula: true });
    }
    // Keep Proportions (the viewport's proportion lock) goes with the size rows it governs, as in the React Inspector.
    if (this.env.setProportionLock && kindRows.some((r) => r.id === "height") && kindRows.some((r) => ["width", "length", "diameter", "outerDiameter", "screwHoleLengthBelowHead"].includes(r.id))) {
      // A linked object always keeps its proportions: the switch stays, shown on and out of reach.
      push({ type: "toggle", id: "keepProportions", label: t("inspector.keepProportions"), value: shape.linked ? true : this.env.getUpdateContext().proportionLock, ...(shape.linked ? { disabled: true, hint: t("inspector.linkedKeepProportions") } : {}), onChange: (locked: boolean) => { this.env.setProportionLock?.(locked); box.outcome = { status: "applied" }; } } as ShapePropertyConfig, "properties", false);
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
    // 0.5.4: Copy Position and Paste Position (the host draws them as small buttons on the Position title line, by these ids, and runs them as `inspector.act` position.copy / position.paste).
    // Copy only reads, so it is available for any single object; Paste Position is a position edit: not for a Lock Object (Lock Properties still moves).
    push({ type: "action", id: "position.copy", label: "Copy Position", hint: "Copy this object's X, Y and Z as text", onInvoke: () => undefined } as ActionRowConfig, "position", false);
    push({ type: "action", id: "position.paste", label: "Paste Position", hint: "Move this object to the X, Y and Z on the clipboard", onInvoke: () => undefined } as ActionRowConfig, "position", locked);
    if (this.env.getRotationFrame && this.env.setRotationFrame) {
      // Which axes the viewport's rotation arrows use (0.5.4): a preference of the app, not of the object, so it stays in reach on a locked body, writes no history and does not mark the design as changed.
      push({ type: "select", id: "rotationFrame", label: t("inspector.rotationFrame"), value: this.env.getRotationFrame(), segmented: true,
        options: [{ value: "global", label: t("inspector.rotationFrameGlobal") }, { value: "local", label: t("inspector.rotationFrameLocal") }],
        onChange: (value: string) => { this.env.setRotationFrame?.(value === "local" ? "local" : "global"); box.outcome = { status: "applied" }; } } as ShapePropertyConfig, "rotation", false);
    }
    for (const config of placement.rotation) push(config, "rotation", locked);
    for (const config of placement.pivot) push(config, "pivot", locked);
    return out.map((row, at) => ({ row, at })).sort((a, b) => SECTION_ORDER.indexOf(a.row.section) - SECTION_ORDER.indexOf(b.row.section) || a.at - b.at).map((entry) => entry.row);
  }

  private descriptor(shape: WorkplaneShape, row: EngineRow): RowDescriptor {
    const config = row.config;
    const cl = CLUSTERS[row.id];
    const base = { id: row.id, type: row.type, section: row.section, label: config.label, enabled: row.enabled, hint: (config as { hint?: string }).hint, ...(row.title ? { sectionTitle: row.title } : {}), ...(this.pending.has(editKey(shape.id, row.id)) ? { busy: true } : {}), ...(cl && row.type === "number" ? { cluster: cl[0], clusterIndex: cl[1] } : {}) };
    if (row.type === "number") {
      const range = config as RangePropertyConfig;
      const numeric = row.numeric as NumericRow;
      const differs = typeof row.defaultValue === "number" && Math.abs(row.defaultValue - range.value) > Math.max(1e-6, (range.step ?? 0.01) / 10);
      return { ...base, value: range.value, shown: numeric.formatShown(numeric.controlValue), editText: numeric.openingDraft(), unit: numeric.unit, min: range.min, max: range.max, step: range.step, formula: numeric.shownFormula,
        ...(NUMERIC_ENTRY_ONLY_IDS.has(row.id) || row.noSlider ? {} : { slider: { min: numeric.controlMin, max: numeric.controlMax, step: numeric.controlStep, value: numeric.sliderValue } }),
        ...(typeof row.defaultValue === "number" ? { defaultValue: row.defaultValue, resettable: differs && row.enabled } : {}) };
    }
    if (row.type === "toggle") {
      const toggle = config as TogglePropertyConfig;
      return { ...base, value: toggle.value, ...(typeof row.defaultValue === "boolean" ? { defaultValue: row.defaultValue, resettable: row.defaultValue !== toggle.value && row.enabled } : {}) };
    }
    if (row.type === "select") {
      const select = config as SelectPropertyConfig;
      return { ...base, ...((config as { segmented?: boolean }).segmented ? { segmented: true } : {}), ...(picturesOf(config) !== undefined ? { fontPicker: true, samples: Object.fromEntries((config as SelectPropertyConfig).options.map((o) => [o.value, `asset:assets/editor/${picturesOf(config)}/${o.value}.png`])) } : {}), ...(fontSampleOf(config) !== undefined ? { fontPicker: true, ...(this.drafts.get(shape.id)?.[`fonts.${row.id}`] === true ? { samples: fontSamples((config as SelectPropertyConfig).options, fontSampleOf(config)!) } : {}) } : {}), value: select.value, options: select.options.map((option) => ({ value: option.value, label: option.label, ...(option.group ? { group: option.group } : {}) })),
        ...(typeof row.defaultValue === "string" ? { defaultValue: row.defaultValue, resettable: row.defaultValue !== select.value && row.enabled } : {}) };
    }
    if (row.type === "text") {
      const text = config as TextPropertyConfig;
      return { ...base, value: text.value, maxLength: text.maxLength };
    }
    if (row.type === "action") return { ...base, value: false, ...((config as CardActionConfig).sheet ? { sheet: (config as CardActionConfig).sheet } : {}) };
    if (row.type === "note") return { ...base, label: "", value: config.label, ...((config as { tone?: "warning" }).tone ? { tone: (config as { tone?: "warning" }).tone } : {}) };
    if (row.type === "multiline") return { ...base, value: (config as MultilineRowConfig).value, confirm: (config as MultilineRowConfig).confirm };
    if (row.type === "table") return { ...base, value: false, table: (config as TableRowConfig).table };
    if (row.type === "file") return { ...base, value: false, accept: (config as FileRowConfig).accept };
    const color = config as { value: string };
    return { ...base, value: color.value };
  }

  private state(shape: WorkplaneShape, rowId: string): RowState | undefined {
    const row = this.rows(shape, undefined).find((entry) => entry.id === rowId);
    if (!row) return undefined;
    const d = this.descriptor(shape, row);
    return { value: d.value, enabled: d.enabled, shown: d.shown, editText: d.editText, ...(d.resettable !== undefined ? { resettable: d.resettable } : {}), ...(d.formula !== undefined ? { formula: d.formula } : {}), ...(d.slider ? { slider: d.slider } : {}), ...(d.busy ? { busy: true } : {}) };
  }

  private ack(request: InvokeRequest, objectId: string, status: AckStatus, extra: { message?: string; row?: RowState } = {}): InvokeAck {
    return { opId: request.opId, seq: request.seq, objectId, rowId: request.rowId, status, ...(extra.message ? { message: extra.message } : {}), ...(extra.row ? { row: extra.row } : {}) };
  }

  /** Wait for a deferred result. The queue waits with it, so Save, Undo and every later edit act on what it left. */
  private async awaitWork<T>(objectId: string, rowId: string, work: Promise<T>): Promise<T | "failed"> {
    const key = editKey(objectId, rowId);
    this.pending.set(key, { objectId, rowId });
    this.pendingNow();
    this.moved();
    let timer: unknown = null;
    try {
      return await Promise.race([
        work.catch(() => "failed" as const),
        new Promise<"failed">((resolve) => { timer = this.env.setTimeout(() => resolve("failed"), this.env.deferredTimeoutMs ?? DEFERRED_TIMEOUT_MS); }),
      ]);
    } finally {
      if (timer !== null) this.env.clearTimeout(timer);
      this.pending.delete(key);
      this.pendingNow();
    }
  }

  private pendingNow() {
    this.env.pendingChanged?.([...this.pending.values()]);
    this.onPending?.();
  }

  private apply(request: InvokeRequest, borrowed = false): InvokeAck | Promise<InvokeAck> {
    const objectId = request.objectIds[0] ?? "";
    if (this.disposed) return this.ack(request, objectId, "refused", { message: "disposed" });
    if (request.op === "gesture") return this.applyGesture(request, objectId);
    // Any other edit while a drag is open ends the drag first: the drag's work is one history step, this edit makes its own.
    this.interrupt("edit");
    const shape = this.shape(objectId);
    if (!shape) return this.ack(request, objectId, "gone");
    const sink: EditSink = { outcome: null, formula: null };
    const rows = this.rows(shape, sink);
    const row = rows.find((entry) => entry.id === request.rowId);
    // A card row (or one only the selected object has, such as its reference image) asked for while something else is selected.
    if (!borrowed && (!row || row.card)) {
      const lent = this.env.selectFor?.([objectId]);
      if (lent) this.busy += 1;
      if (lent) return lent.then((giveBack) => {
        this.busy -= 1;
        queueMicrotask(() => this.moved());
        if (!giveBack) return this.ack(request, objectId, "cancelled");
        // Only the START needs the selection: it is given back at once, not when a rebuild lands (L1-5).
        try {
          return this.apply(request, true);
        } finally {
          giveBack();
        }
      });
    }
    if (!row) return this.ack(request, objectId, "gone");
    if (!row.enabled) return this.ack(request, objectId, "refused", { message: "disabled", row: this.state(shape, request.rowId) });
    const settled = (): InvokeAck => {
      const after = this.shape(objectId);
      const rowState = after ? this.state(after, request.rowId) : undefined;
      const outcome = sink.outcome;
      if (!outcome) return this.ack(request, objectId, "unchanged", { row: rowState });
      if (outcome.status === "refused") return this.ack(request, objectId, "refused", { message: outcome.message, row: rowState });
      return this.ack(request, objectId, outcome.status === "unchanged" ? "unchanged" : "applied", { row: rowState });
    };
    // Never acknowledged as written before it is: a deferred row is answered when its result has been committed, refused, overtaken or has failed.
    const answer = (result: "built" | "superseded" | "failed" | UpdateOutcome): InvokeAck => {
      const row = this.stateOf(objectId, request.rowId);
      if (result === "failed") { sink.dead = true; return this.ack(request, objectId, "failed", { message: FAILED_MESSAGE, row }); }
      if (result === "superseded") return this.ack(request, objectId, "cancelled", { row });
      if (result !== "built") sink.outcome = result;
      return settled();
    };
    const finish = (): InvokeAck | Promise<InvokeAck> => {
      if (sink.wait) return this.awaitWork(objectId, request.rowId, sink.wait).then(answer);
      const done = sink.outcome?.status === "deferred" ? sink.outcome.done : undefined;
      return done ? this.awaitWork(objectId, request.rowId, done).then(answer) : settled();
    };
    /** What a row's own closure returned: an outcome, or the promise of one (a card command). */
    const took = (result: unknown) => {
      if (result instanceof Promise) sink.outcome = { status: "deferred", done: result as Promise<UpdateOutcome | "superseded"> };
      else if (result && typeof result === "object" && "status" in result) sink.outcome = result as UpdateOutcome;
    };
    if (row.type === "note") return this.ack(request, objectId, "unsupported", { message: "a note takes no edit" });
    if (request.op === "action" && row.type === "select" && picturesOf(row.config) !== undefined) return this.ack(request, objectId, "unchanged", { row: this.state(shape, request.rowId) });
    if (request.op === "action" && request.rowId === "texture.palette" && request.values?.close === true) {
      this.closePalette(objectId);
      return this.ack(request, objectId, "unchanged", { row: this.state(shape, request.rowId) });
    }
    if (request.op === "action" && row.type === "select" && fontSampleOf(row.config) !== undefined) {
      // The host's font picker opened or closed: publish the samples while it is open. Nothing of the document changes.
      this.drafts.set(objectId, { ...(this.drafts.get(objectId) ?? {}), [`fonts.${row.id}`]: request.values?.preview === true });
      this.onPending?.();
      return this.ack(request, objectId, "unchanged", { row: this.state(shape, request.rowId) });
    }
    if (request.op === "action") {
      if (row.type !== "action" && row.type !== "table" && row.type !== "file") return this.ack(request, objectId, "unsupported", { message: "not an action row" });
      took((row.config as CardActionConfig).onInvoke(request.values));
      this.onPending?.();
      return sink.outcome || sink.wait ? finish() : this.ack(request, objectId, "applied", { row: this.state(shape, request.rowId) });
    }
    if (row.type === "action" || row.type === "table" || row.type === "file") return this.ack(request, objectId, "unsupported", { message: "this row takes the action op" });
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
        took(range.onChange(stepped.modelValue) as unknown);
        return then(finish(), (ack) => this.remember(ack, stepped.shown));
      }
      if (request.op !== "setValue") return this.ack(request, objectId, "unsupported");
      if (request.text !== undefined) {
        const entry = interpretNumericEntry(row.id, numeric, request.text, request.openedWith ?? null);
        if (entry.kind === "unchanged") return this.remember(this.ack(request, objectId, "unchanged", { row: this.state(shape, request.rowId) }));
        if (!row.noFormula) sink.formula = { id: row.id, text: entry.formula };
        took(range.onChange(entry.modelValue) as unknown);
        sink.formula = null;
        return then(finish(), (ack) => this.remember(ack));
      }
      if (typeof request.value === "number" && Number.isFinite(request.value)) {
        took(range.onChange(numeric.clampModel(request.value)) as unknown);
        return then(finish(), (ack) => this.remember(ack));
      }
      return this.ack(request, objectId, "refused", { message: "no value" });
    }
    if (row.type === "toggle") {
      if (typeof request.value !== "boolean") return this.ack(request, objectId, "refused", { message: "a toggle takes a boolean" });
      took((config as TogglePropertyConfig).onChange(request.value) as unknown);
      return finish();
    }
    if (row.type === "select") {
      const select = config as SelectPropertyConfig;
      const value = typeof request.value === "string" ? request.value : request.text;
      if (typeof value !== "string" || !select.options.some((option) => option.value === value)) return this.ack(request, objectId, "refused", { message: "not one of the choices", row: this.state(shape, request.rowId) });
      took(select.onChange(value) as unknown);
      return finish();
    }
    // text and color
    const text = typeof request.value === "string" ? request.value : request.text;
    if (typeof text !== "string") return this.ack(request, objectId, "refused", { message: "no text" });
    if (row.type === "multiline") {
      took((config as MultilineRowConfig).onChange(text));
      return sink.outcome ? finish() : this.ack(request, objectId, "unchanged", { row: this.state(shape, request.rowId) });
    }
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

  // ---------------------------------------------------------------- continuous edits

  private applyGesture(request: InvokeRequest, objectId: string): InvokeAck | Promise<InvokeAck> {
    const gesture = request.gesture;
    if (!gesture) return this.ack(request, objectId, "refused", { message: "gesture needs a phase" });
    if (gesture.phase === "begin") return this.beginGesture(request, objectId, gesture.id);
    const open = this.gesture;
    if (!open || open.id !== gesture.id) return this.late(request, objectId, gesture.id);
    if (objectId !== open.objectId || request.rowId !== open.rowId) return this.ack(request, objectId, "refused", { message: "that drag is for another property" });
    this.arm(open);
    const why = this.conflict(open);
    if (why) {
      this.finish(why);
      return this.late(request, objectId, open.id);
    }
    if (gesture.phase === "change") return this.changeGesture(open, request);
    if (gesture.phase === "cancel" && open.multi) {
      if (!open.multi.base.every((shape) => sameData(this.shape(shape.id), shape))) {
        if (!this.env.writeShapes?.(open.multi.base)) {
          this.finish("changed");
          return this.late(request, objectId, open.id);
        }
        this.env.noteGestureCancelled?.();
      }
    } else if (gesture.phase === "cancel") {
      // Only the dragged object goes back, and only because nothing else has touched it (checked above).
      if (!sameData(this.shape(objectId), open.base)) {
        if (!this.env.writeShape(open.base)) {
          this.finish("changed");
          return this.late(request, objectId, open.id);
        }
        this.env.noteGestureCancelled?.();
      }
    }
    const held = gesture.phase === "end" ? open.onRelease : null;
    const release = gesture.phase === "end" ? open.release : null;
    this.finish("closed");
    if (release) {
      const result = release();
      const reply = (outcome: unknown): InvokeAck => {
        const row = this.stateOf(objectId, request.rowId);
        if (outcome === "failed") return this.ack(request, objectId, "failed", { message: FAILED_MESSAGE, row });
        if (outcome === "superseded") return this.ack(request, objectId, "cancelled", { row });
        const status = (outcome as UpdateOutcome | undefined)?.status;
        return status === "refused" ? this.ack(request, objectId, "refused", { message: (outcome as UpdateOutcome).message, row }) : this.ack(request, objectId, status === "unchanged" ? "unchanged" : "applied", { row });
      };
      return result instanceof Promise ? this.awaitWork(objectId, request.rowId, result).then(reply) : reply(result);
    }
    if (held) {
      // The one write of a drag the editor can only rebuild as a whole: its own history step, answered when it lands.
      const outcome = this.env.updateShape(objectId, held);
      const reply = (result: UpdateOutcome | "superseded" | "failed"): InvokeAck => {
        const row = this.stateOf(objectId, request.rowId);
        if (result === "failed") return this.ack(request, objectId, "failed", { message: FAILED_MESSAGE, row });
        if (result === "superseded") return this.ack(request, objectId, "cancelled", { row });
        return result.status === "refused" ? this.ack(request, objectId, "refused", { message: result.message, row }) : this.ack(request, objectId, "applied", { row });
      };
      return outcome.status === "deferred" && outcome.done ? this.awaitWork(objectId, request.rowId, outcome.done).then(reply) : reply(outcome);
    }
    return this.ack(request, objectId, "applied", { row: this.stateOf(objectId, request.rowId) });
  }

  private beginGesture(request: InvokeRequest, objectId: string, id: string): InvokeAck {
    if (request.rowId === MULTI_COLOR_ROW) return this.beginMultiColor(request, objectId, id);
    const shape = this.shape(objectId);
    if (!shape) return this.ack(request, objectId, "gone");
    const row = this.rows(shape, undefined).find((entry) => entry.id === request.rowId);
    if (!row) return this.ack(request, objectId, "gone");
    if (!row.enabled) return this.ack(request, objectId, "refused", { message: "disabled", row: this.state(shape, request.rowId) });
    const colour = row.type === "color";
    if (!row.numeric && !colour) return this.ack(request, objectId, "refused", { message: "not a draggable field" });
    this.interrupt("edit");   // one drag at a time
    this.env.holdInteraction(true);
    const base = this.shape(objectId) ?? shape;
    const open: Gesture = { id, objectId, rowId: request.rowId, timer: null, base, last: base, own: new WeakSet([base]), context: this.env.gestureContext?.() ?? "", start: row.numeric?.controlValue ?? 0, startPosition: row.numeric?.sliderValue ?? 0 };
    this.gesture = open;
    this.arm(open);
    return this.ack(request, objectId, "applied", { row: this.state(base, request.rowId) });
  }

  /** A continuous colour change of several objects: one hold, one history step, the same conflict and watchdog rules as a drag. */
  private beginMultiColor(request: InvokeRequest, objectId: string, id: string): InvokeAck {
    const ids = [...request.objectIds];
    const shapes = ids.map((each) => this.shape(each));
    if (ids.length < 2 || shapes.some((shape) => !shape)) return this.ack(request, objectId, "gone", { message: "the selection changed" });
    const base = shapes as WorkplaneShape[];
    if (base.some((shape) => shape.locked)) return this.ack(request, objectId, "refused", { message: "a selected object is locked" });
    this.interrupt("edit");
    this.env.holdInteraction(true);
    const open: Gesture = { id, objectId, rowId: request.rowId, timer: null, base: base[0], last: base[0], own: new WeakSet(base), context: this.env.gestureContext?.() ?? "", start: 0, startPosition: 0, multi: { ids, base, last: base } };
    this.gesture = open;
    this.arm(open);
    return this.ack(request, objectId, "applied");
  }

  /** One colour of a continuous multiple-selection change, worked out from the objects AS THEY WERE at the start (BD1), so returning to the start restores them exactly. */
  private changeMultiColor(open: Gesture, request: InvokeRequest): InvokeAck {
    const objectId = open.objectId;
    const multi = open.multi as NonNullable<Gesture["multi"]>;
    const match = HEX_COLOR.exec(request.text?.trim() ?? "");
    if (!match) return this.ack(request, objectId, "refused", { message: "Not a color: use six hexadecimal digits" });
    const byBase = new Map(multi.base.map((shape) => [shape.id, shape]));
    const from = this.env.getShapes().map((shape) => byBase.get(shape.id) ?? shape);
    const plan = colorPlan(from, multi.ids, `#${match[1].toLowerCase()}`);
    if (plan && "refused" in plan) return this.ack(request, objectId, "refused", { message: "a selected object is locked" });
    const planned = new Map((plan ? plan.shapes : from).map((shape) => [shape.id, shape]));
    const next = multi.ids.map((each, index) => {
      const wanted = planned.get(each) ?? multi.base[index];
      return sameData(wanted, multi.base[index]) ? multi.base[index] : wanted;
    });
    if (next.every((shape, index) => sameData(shape, this.shape(multi.ids[index])))) return this.ack(request, objectId, "unchanged");
    if (!this.env.writeShapes?.(next)) {
      this.finish("changed");
      return this.late(request, objectId, open.id);
    }
    multi.last = next;
    for (const shape of next) open.own.add(shape);
    return this.ack(request, objectId, "applied");
  }

  /** Something for a drag that is not open: after the page ended it, say so; after it was finished, it is merely late. */
  private late(request: InvokeRequest, objectId: string, id: string): InvokeAck {
    const how = this.finished.get(id);
    if (!how) return this.ack(request, objectId, "refused", { message: "no such gesture" });
    const row = this.stateOf(objectId, request.rowId);
    if (how === "closed") return this.ack(request, objectId, "superseded", { row });
    const message = request.gesture?.phase === "cancel" && how === "changed" ? "Not restored: the object was changed meanwhile." : INTERRUPT_MESSAGES[how];
    return this.ack(request, objectId, "interrupted", { message, row });
  }

  private conflict(open: Gesture): InterruptReason | null {
    if (open.multi) {
      for (const [index, each] of open.multi.ids.entries()) {
        const found = this.shape(each);
        if (!found) return "gone";
        if (!open.own.has(found) && !sameData(found, open.multi.last[index])) return "changed";
      }
      return (this.env.gestureContext?.() ?? "") !== open.context ? "context" : null;
    }
    const current = this.shape(open.objectId);
    if (!current) return "gone";
    if (current !== open.last && !open.own.has(current) && !sameData(current, open.last)) return "changed";
    if ((this.env.gestureContext?.() ?? "") !== open.context) return "context";
    return null;
  }

  /**
   * One value of a drag. An absolute value (pointer distance, value) is applied to the object AS IT WAS WHEN THE DRAG BEGAN, so the result depends on where the drag is, not on where it has been
   * (BD1). A step is relative by nature and applies to the object as it is now.
   */
  private changeGesture(open: Gesture, request: InvokeRequest): InvokeAck | Promise<InvokeAck> {
    if (open.multi) return this.changeMultiColor(open, request);
    const objectId = open.objectId;
    const current = this.shape(objectId) as WorkplaneShape;
    if (this.rows(current, undefined).find((entry) => entry.id === request.rowId)?.type === "color") return this.changeColour(open, request);
    const relative = request.dir !== undefined && request.text === undefined && request.value === undefined && request.pixels === undefined && request.position === undefined;
    const source = relative ? current : open.base;
    let working = source;
    let refusal: string | null = null;
    let formula: { id: string; text: string | null } | null = null;
    let wait: Promise<"built" | "superseded"> | null = null;
    let dead = false;
    let whole: Partial<WorkplaneShape> | null = null;
    const onUpdate: ShapeInspectorUpdate = (patch, options) => {
      if (dead) return;
      const pending = formula;
      formula = null;
      const full = pending ? { ...patch, formulas: withFieldFormula(working.formulas, pending.id, pending.text) } : patch;
      const finished = inspectorPatchFor(working, full, options, this.env.getUpdateContext());
      const result = this.env.previewShape(working, finished);
      if ("onRelease" in result) whole = finished;
      else if ("refused" in result) refusal = result.refused;
      else working = result.shape;
    };
    const row = this.rows(source, undefined, onUpdate, (work) => { wait = work; }).find((entry) => entry.id === request.rowId);
    if (!row?.numeric || !row.enabled) return this.ack(request, objectId, "refused", { message: "disabled", row: this.state(current, request.rowId) });
    const range = row.config as RangePropertyConfig;
    const numeric = row.numeric;
    const modifiers = { shift: false, ctrl: false, alt: false, ...request.modifiers };
    let model: number;
    let atStart = false;
    if (typeof request.position === "number") {
      if (!Number.isFinite(request.position) || NUMERIC_ENTRY_ONLY_IDS.has(row.id) || row.noSlider) return this.ack(request, objectId, "refused", { message: "not a slider", row: this.state(current, request.rowId) });
      const position = sliderStepped(numeric, request.position);
      // Back where the knob began: the object exactly as it was (BD1), even when its value lies off the grid or beyond the slider.
      atStart = Math.abs(position - sliderStepped(numeric, open.startPosition)) <= numeric.controlStep / 2 || Math.abs(request.position - open.startPosition) <= 1e-9;
      model = sliderEntry(numeric, range, position, open.startPosition, true, this.env.snapStepMm(), this.env.getWorkspace()).modelValue;
    } else if (typeof request.pixels === "number") {
      if (!Number.isFinite(request.pixels)) return this.ack(request, objectId, "refused", { message: "not a draggable field" });
      model = scrubNumericEntry(numeric, open.start, request.pixels, modifiers, this.env.snapStepMm(), this.env.getWorkspace()).modelValue;
    } else if (relative) {
      model = stepNumericEntry(numeric, "", request.dir ?? 1, modifiers, this.env.snapStepMm(), this.env.getWorkspace()).modelValue;
    } else if (request.text !== undefined) {
      const entry = interpretNumericEntry(row.id, numeric, request.text, request.openedWith ?? null);
      if (entry.kind === "unchanged") model = range.value;
      else {
        model = entry.modelValue;
        if (!row.noFormula) formula = { id: row.id, text: entry.formula };
      }
    } else if (typeof request.value === "number" && Number.isFinite(request.value)) model = numeric.clampModel(request.value);
    else return this.ack(request, objectId, "refused", { message: "no value" });
    if (row.onRelease) {
      // Written once, by the row's own command, when the drag ends.
      open.release = atStart ? null : () => range.onChange(model) as unknown;
      return this.ack(request, objectId, "unchanged", { row: this.state(current, request.rowId) });
    }
    if (!atStart) range.onChange(model);
    const write = (): InvokeAck => {
      if (refusal !== null) return this.ack(request, objectId, "refused", { message: refusal, row: this.state(current, request.rowId) });
      // Back at the value the drag started from: the object exactly as it was, dependent values included.
      const back = atStart || (!relative && Math.abs(model - range.value) <= Math.max(5e-5, Math.abs(range.value) * 1e-9));
      open.onRelease = back ? null : whole;
      const next = back || sameData(working, open.base) ? open.base : working;
      if (sameData(next, current)) return this.ack(request, objectId, "unchanged", { row: this.state(current, request.rowId) });
      if (!this.env.writeShape(next)) {
        this.finish("changed");
        return this.late(request, objectId, open.id);
      }
      open.last = next;
      open.own.add(next);
      return this.ack(request, objectId, "applied", { row: this.stateOf(objectId, request.rowId) });
    };
    if (!wait) return write();
    return this.awaitWork(objectId, request.rowId, wait as Promise<"built" | "superseded">).then((result) => {
      // The drag may be over by now (something else changed the object, the host vanished, Escape): then the late result is not written.
      if (this.gesture !== open) { dead = true; return this.late(request, objectId, open.id); }
      if (open.cancelRequested) { dead = true; return this.ack(request, objectId, "superseded", { row: this.stateOf(objectId, request.rowId) }); }
      if (result === "failed") { dead = true; return this.ack(request, objectId, "failed", { message: FAILED_MESSAGE, row: this.stateOf(objectId, request.rowId) }); }
      if (result === "superseded") return this.ack(request, objectId, "cancelled", { row: this.stateOf(objectId, request.rowId) });
      const why = this.conflict(open);
      if (why) { this.finish(why); return this.late(request, objectId, open.id); }
      this.arm(open);
      return write();
    });
  }

  /** One colour of a continuous change of one object's colour row: the row's own `onChange`, applied to the object as it was at the start (BD1). */
  private changeColour(open: Gesture, request: InvokeRequest): InvokeAck {
    const objectId = open.objectId;
    const current = this.shape(objectId) as WorkplaneShape;
    const match = HEX_COLOR.exec(request.text?.trim() ?? "");
    if (!match) return this.ack(request, objectId, "refused", { message: "Not a color: use six hexadecimal digits", row: this.state(current, request.rowId) });
    const color = `#${match[1].toLowerCase()}`;
    let working = open.base;
    let refusal: string | null = null;
    const onUpdate: ShapeInspectorUpdate = (patch, options) => {
      const result = this.env.previewShape(working, inspectorPatchFor(working, patch, options, this.env.getUpdateContext()));
      if ("refused" in result) refusal = result.refused;
      else if ("shape" in result) working = result.shape;
    };
    const row = this.rows(open.base, undefined, onUpdate).find((entry) => entry.id === request.rowId);
    if (!row || !row.enabled) return this.ack(request, objectId, "refused", { message: "disabled", row: this.state(current, request.rowId) });
    (row.config as { onChange(value: string): void }).onChange(color);
    if (refusal !== null) return this.ack(request, objectId, "refused", { message: refusal, row: this.state(current, request.rowId) });
    // Back at the colour the change began with: the object exactly as it was (a hole or a Multicolour group given "its own" colour does change, so not those).
    const before = this.rows(open.base, undefined).find((entry) => entry.id === request.rowId)?.config as { value?: unknown } | undefined;
    const back = !open.base.hole && !open.base.multicolor && typeof before?.value === "string" && before.value.toLowerCase() === color;
    const next = back || sameData(working, open.base) ? open.base : working;
    if (sameData(next, current)) return this.ack(request, objectId, "unchanged", { row: this.state(current, request.rowId) });
    if (!this.env.writeShape(next)) {
      this.finish("changed");
      return this.late(request, objectId, open.id);
    }
    open.last = next;
    open.own.add(next);
    return this.ack(request, objectId, "applied", { row: this.stateOf(objectId, request.rowId) });
  }

  private stateOf(objectId: string, rowId: string): RowState | undefined {
    const shape = this.shape(objectId);
    return shape ? this.state(shape, rowId) : undefined;
  }

  /** (Re)start the watchdog: a hold nobody ends (the host failed, the window went away) is ended by the page, so Undo, Redo and Save are never blocked for good. */
  private arm(open: Gesture) {
    if (open.timer !== null) this.env.clearTimeout(open.timer);
    open.timer = this.env.setTimeout(() => this.finish("abandoned"), this.env.gestureWatchdogMs ?? GESTURE_WATCHDOG_MS);
  }

  /** Close the drag and release the hold: what is in the design stays, as one history step when it differs from the start. */
  private finish(how: InterruptReason | "closed") {
    const open = this.gesture;
    if (!open) return;
    this.gesture = null;
    if (open.timer !== null) this.env.clearTimeout(open.timer);
    this.finished.set(open.id, how);
    if (this.finished.size > FINISHED_GESTURES_KEPT) this.finished.delete(this.finished.keys().next().value as string);
    this.env.holdInteraction(false);
  }
}
