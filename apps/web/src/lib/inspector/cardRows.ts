/**
 * Package B: the specialized cards of the Object Inspector as rows for the native Inspector. Each follows the page's own card (same offer rules, same
 * limits, same patches or the same editor command); the two with their own row logic (Compartments, Segments) call the very functions the cards call.
 * Unapplied settings (a wrap's diameter, which divider or segment the rows are about) are Inspector view state, kept per object and never in the document.
 */
import { holdsLink } from "@/lib/lso/types";
import { bentTubeSegmentRows, gridfinityCompartmentRows, propertyDefaultsForShape, textFontProperty, type IconTagControls, type ReferenceImageControls, type ShapeInspectorUpdate, type ShapePropertyConfig } from "@/components/workplane/ShapeInspector";
import { bentTubeSelfIntersects } from "@/lib/bentTubeGeometry";
import { canWrapAroundCylinder } from "@/lib/cylinderWrap";
import { shapeBeforeEdgeTreatments } from "@/lib/edgeTreatmentHistory";
import { boundsForShapes } from "@/lib/editorMeshCore";
import { qrCodeOf } from "@/lib/editorQrCode";
import { sbcBoardOf } from "@/lib/editorSbcBoard";
import { offersIconLayers, offersTextLayers, textLayerStack } from "@/lib/editorTextTags";
import { gridfinityPlan, gridfinityPlateSplit } from "@/lib/gridfinityGeometry";
import { groupRoundHoles, type GroupHoleChange } from "@/lib/groupHoles";
import { getLanguage, numberLocale, t, type MessageKey } from "@/lib/i18n";
import { ICON_TAG_LAYERS, iconTagFitCount, MAX_ICON_TAGS, MAX_ICON_TAG_WIDTH, MIN_ICON_TAG_WIDTH, normalizeIconTagCount } from "@/lib/iconTag";
import { interpretNumericEntry, numericRow } from "@/lib/inspector/numeric";
import { textureRows, type SurfaceTools, type TextureDraft } from "@/lib/inspector/textureRows";
import { iconKeyringAlongLimit } from "@/lib/sketchKeyring";
import { textAllowsEdge, MAX_EDGED_TEXT_LENGTH, MIN_TEXT_EDGE, MAX_TEXT_EDGE } from "@/lib/textEdge";
import { DEFAULT_KEYRING_DIAMETER, MIN_KEYRING_DIAMETER, TEXT_KEYRING_SIDES } from "@/lib/textGeometry";
import { limitedText, MAX_TEXT_LENGTH } from "@/lib/textLength";
import type { UpdateOutcome } from "@/lib/inspector/engine";
import { currentLengthUnitLabel, formatLengthMm } from "@/lib/measurementUnits";
import { addTextLayer, MIN_LETTER_SIZE, MIN_NAME_TAG_LAYERS, NAME_TAG_GAP, NAME_TAG_LAYERS, NAME_TAG_LETTER_SIZE, removeTextLayer, tagHasLayerSteps, textLetterSize } from "@/lib/nameTag";
import { orientedMeasures } from "@/lib/orientedMeasures";
import { printerPresetById } from "@/lib/printBed";
import { QR_BYTE_CAPACITY, qrByteLength, qrTextFits } from "@/lib/qrCode";
import { MAX_SBC_BUTTON_REACH, MAX_SBC_CLEARANCE, MAX_SBC_REACH, MAX_SBC_UP_REACH, MIN_SBC_UP_REACH, SBC_BOARDS, SBC_BOARD_ORDER, normalizeSbcBoardSettings, sbcBoardHasButtons, sbcBoardHasGpio, sbcBoardHasLens, sbcBoardHasRibbon, type SbcBoardSettings } from "@/lib/sbcBoards";
import { shapeDefaultsFromShape } from "@/lib/shapeDefaults";
import { DEFAULT_TEXT_BLOCK_GAP, MAX_TEXT_BLOCK_GAP, MAX_TEXT_BLOCK_LINES, MAX_TEXT_BLOCK_STEP, MIN_TEXT_BLOCK_STEP, TEXT_BLOCK_ALIGNS, offersTextBlock, textBlockLines, type TextBlockAlign } from "@/lib/textBlock";
import { MAX_TEXT_LAYERS, MAX_TEXT_LAYER_GROW, MIN_TEXT_LAYER_HEIGHT, namesFromList, nameTagKeyringAlongLimit, type NameTagKeyring, type TextLayer } from "@/lib/textLayers";
import { vaseNote } from "@/lib/vaseNotes";
import { vasePrintReport } from "@/lib/vaseShape";
import { shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

export type CardSection = "texture" | "palette" | "general" | "group" | "image" | "tag" | "qr" | "sbc" | "properties" | "position" | "text" | "holes" | "compartments" | "segments" | "wrap" | "report";

export interface SheetField { id: string; type: "multiline" | "select" | "number"; label: string; value: string | number; options?: Array<{ value: string; label: string }>; min?: number; max?: number; hint?: string }
export interface SheetSpec { title: string; message?: string; confirm: string; fields: SheetField[] }
export interface NoteRowConfig { type: "note"; id: string; label: string; tone?: "warning"; disabled?: boolean }
export interface MultilineRowConfig { type: "multiline"; id: string; label: string; value: string; confirm: string; hint?: string; disabled?: boolean; onChange: (value: string) => unknown }
export interface CardActionConfig { type: "action"; id: string; label: string; hint?: string; disabled?: boolean; sheet?: SheetSpec; onInvoke: (values?: Record<string, unknown>) => unknown }
export interface TableColumn { id: string; title: string; type: "color" | "number" | "select" | "toggle"; options?: Array<{ value: string; label: string }> }
export interface TableData { columns: TableColumn[]; rows: Array<{ label: string; cells: Record<string, string | boolean | null> }>; canAdd: boolean; canRemove: boolean; addLabel: string; removeLabel: string }
/** A small table edited cell by cell (the layers of a name or icon tag). `onInvoke` gets `{ change: "add" | "remove" }` or `{ row, column, value }`. */
export interface TableRowConfig { type: "table"; id: string; label: string; table: TableData; disabled?: boolean; onInvoke: (values?: Record<string, unknown>) => unknown }
/** A button that asks the host for a file (its own open panel); `onInvoke` gets `{ name, data }` (base64). The page decodes and checks it. */
export interface FileRowConfig { type: "file"; id: string; label: string; accept: string[]; hint?: string; disabled?: boolean; onInvoke: (values?: Record<string, unknown>) => unknown }
export type CardRowConfig = ShapePropertyConfig | NoteRowConfig | MultilineRowConfig | CardActionConfig | TableRowConfig | FileRowConfig;

export interface CardRow {
  config: CardRowConfig;
  section: CardSection;
  /** The section's heading, when it is a card of its own. */
  title?: string;
  disabled: boolean;
  /** A slider drag writes once, when it ends (the whole object is built again). */
  onRelease?: boolean;
  /** The web card has a plain number field: no slider. */
  noSlider?: boolean;
  /** Where the row goes among its section's rows: before the kind's own, or after (default). */
  first?: boolean;
}

export interface CardContext {
  /** The object in the form the Inspector shows it. */
  shape: WorkplaneShape;
  workspace: WorkplaneWorkspaceSettings;
  locked: boolean;
  frozen: boolean;
  onUpdate: ShapeInspectorUpdate;
  /** The kind's own rows (a card button may use one of their commands). */
  kindRows: ShapePropertyConfig[];
  printerPlay: number | null;
  /** Read-only reports that cost a geometry computation: only when the pane is being published, never while an edit is worked out. */
  readouts: boolean;
  draft<T>(key: string, initial: T): T;
  setDraft(key: string, value: unknown): void;
  /** One of the editor's own commands for this object; null when the editor offers none (the card is then left out). */
  command: ((name: string, args?: unknown) => UpdateOutcome | Promise<UpdateOutcome | "superseded">) | null;
  /** The editor's own card wiring for the selected object, as the page's cards get it. */
  referenceImage?: ReferenceImageControls | null;
  iconTag?: IconTagControls | null;
  /** Surface Texture: the editor's picking tools, and the palette's unapplied settings. */
  surface?: { tools: SurfaceTools | null; draft(): TextureDraft | undefined; keep(next: TextureDraft): void } | null;
}

const refused = (message: string): UpdateOutcome => ({ status: "refused", message });

export function cardRows(c: CardContext): CardRow[] {
  const { shape, workspace, frozen, locked, command } = c;
  const rows: CardRow[] = [];
  const add = (section: CardSection, config: CardRowConfig, extra: Partial<CardRow> = {}) => rows.push({ section, config, disabled: frozen, ...extra });
  const note = (section: CardSection, id: string, label: string, extra: Partial<CardRow> = {}, tone?: "warning") => add(section, { type: "note", id, label, tone }, { disabled: false, ...extra });
  const action = (section: CardSection, id: string, label: string, run: () => unknown, extra: Partial<CardRow> = {}, hint?: string) => add(section, { type: "action", id, label, hint, onInvoke: run }, extra);
  const unit = currentLengthUnitLabel();

  // ---- General and Group: the small buttons and notes of the page's piece cards ----
  if (shape.groupOperation === "bundle") note("group", "bundleNote", t(shape.layeredText || shape.layeredIcon ? "nameTag.bundleNote" : "inspector.bundleNote"));
  if (command && shape.keyringTab) {
    action("group", "fixKeyringTab", t("nameTag.keyringTabFix"), () => command("fixKeyringTab"));
    note("group", "fixKeyringTabHint", t("nameTag.keyringTabFixHint"), { title: undefined });
  }
  if (command && shape.kind === "text" && offersTextLayers(shape)) {
    action("general", "makeTextLayers", t("nameTag.makeLayers"), () => command("layerText", { layers: [...NAME_TAG_LAYERS], letterSize: NAME_TAG_LETTER_SIZE }), {}, t("nameTag.makeLayersHint"));
  }
  if (command && !shape.layeredIcon && !shape.qrCode && offersIconLayers(shape)) {
    action("general", "makeIconLayers", t("nameTag.makeLayers"), () => command("layerIcon", { layers: [...ICON_TAG_LAYERS] }), {}, t("iconTag.makeLayersHint"));
  }

  // ---- Properties: notes, warnings and one-click commands ----
  const role = c.kindRows.find((row) => row.id === "threadRole") as (ShapePropertyConfig & { value: string; onChange: (value: string) => void }) | undefined;
  if (role && shape.hole && (role.value === "rod" || role.value === "screw")) {
    note("properties", "boltAsHole", t("inspector.threadBoltAsHoleHint"), {}, "warning");
    action("properties", "makeTappedHole", t("inspector.threadMakeTappedHole"), () => role.onChange("bore"));
  }
  if (orientedMeasures(shape).kind === "tilted") {
    const box = boundsForShapes([shape]);
    const size = (value: number) => formatLengthMm(value, workspace.accuracy);
    note("properties", "tiltedMeasures", `${t("prop.tiltedMeasures")} ${t("prop.tiltedOverall", { length: size(box.maxZ - box.minZ), width: size(box.maxX - box.minX), height: size(box.maxY - box.minY), unit })}`);
  }
  const before = shapeBeforeEdgeTreatments(shape);
  if (before) {
    const now = new Set(c.kindRows.map((row) => row.id));
    if (propertyDefaultsForShape(before, workspace, c.printerPlay)?.main && [...propertyDefaultsForShape(before, workspace, c.printerPlay)!.main.keys()].some((id) => !now.has(id))) {
      note("properties", "settingsBeforeEdgeFeature", t("prop.settingsBeforeEdgeFeature", { fillet: t("editor.tool.fillet"), chamfer: t("editor.tool.chamfer"), hollow: t("editor.tool.hollow"), list: t("edge.featureHistory"), undo: t("edge.revertAction"), kind: t(`shape.${before.kind}` as MessageKey) || before.kind }));
    }
  }
  if (command && shape.kind === "gridfinity" && gridfinityPlan({ ...shape, depth: shapeDepth(shape) }).swallowtail) {
    note("properties", "swallowtailHint", t("gridfinity.swallowtailHint"));
    action("properties", "gridfinityKeys", t("inspector.gridfinityKeys"), () => command("gridfinityKeys"));
  }
  if (command && shape.kind === "gridfinity") {
    const printer = printerPresetById(workspace.printer);
    const split = printer ? gridfinityPlateSplit({ ...shape, depth: shapeDepth(shape) }, printer) : null;
    if (printer && split) {
      note("properties", "splitHint", t("gridfinity.splitHint", { count: split.length, printer: `${printer.vendor} ${printer.model}` }), {}, "warning");
      action("properties", "gridfinitySplit", t("inspector.gridfinitySplit"), () => command("gridfinitySplit"));
    }
  }
  if (command && shape.kind === "vase") {
    action("properties", "drawProfile", t("inspector.vaseDraw"), () => command("openVaseDrawing"), {}, t("inspector.vaseDrawHint"));
    if (!locked) action("properties", "vaseAccessories", t("inspector.vasePartsMake"), () => command("vaseAccessories"), { disabled: false }, t("inspector.vasePartsHint"));
  }
  if (command && propertyDefaultsForShape(shape, workspace, c.printerPlay)) {
    const saved = workspace.shapeCustomizations[shape.kind];
    const toSave = shapeDefaultsFromShape(shape, workspace.shapeCustomizations, c.printerPlay);
    const same = JSON.stringify(toSave ?? null) === JSON.stringify(saved && Object.keys(saved).length > 0 ? saved : null);
    action("properties", "saveDefaults", t("inspector.saveDefaults"), () => command("shapeDefaults", { kind: shape.kind, entry: toSave }), { disabled: frozen || same }, t("inspector.saveDefaultsHint"));
    action("properties", "resetDefaults", t("inspector.resetDefaults"), () => command("shapeDefaults", { kind: shape.kind, entry: null }), { disabled: !saved || Object.keys(saved).length === 0 }, t("inspector.resetDefaultsHint"));
  }
  if (shape.rotationPivot) action("position", "removePivot", t("inspector.pivotRemove"), () => c.onUpdate({ rotationPivot: undefined }), { disabled: locked });

  // ---- Vase print report (read only) ----
  let report: ReturnType<typeof vasePrintReport> | null = null;
  if (c.readouts && shape.kind === "vase") {
    // A vase whose settings cannot be built has no report; that must never take the rest of the pane with it.
    try { report = vasePrintReport({ width: shape.width ?? shape.size, depth: shape.depth ?? shape.size, height: shape.height, vase: shape.vase }); } catch { report = null; }
  }
  if (report) {
    const number = (value: number, digits: number) => value.toLocaleString(numberLocale(getLanguage()), { maximumFractionDigits: digits });
    const title = t("inspector.vasePrint");
    note("report", "report.weight", t("vase.printWeight", { grams: number(report.grams, 0), material: report.material, meters: number(report.meters, 1) }), { title });
    note("report", "report.mode", report.vaseMode ? t("vase.printVaseMode", { line: number(report.line, 2), bottom: number(report.bottom, 1) }) : t("vase.printHollow"), { title });
    if (report.notes.length === 0) note("report", "report.fine", t("vase.printFine"), { title });
    else report.notes.forEach((entry, index) => note("report", `report.note${index}`, vaseNote(entry), { title }, "warning"));
  }

  // ---- QR code ----
  const qr = qrCodeOf(shape);
  if (command && qr) {
    const title = t("qrCode.title");
    note("qr", "qr.hint", t("qrCode.cardHint"), { title });
    add("qr", {
      type: "multiline", id: "qr.text", label: t("qrCode.text"), value: qr.text, confirm: t("qrCode.regenerate"),
      hint: t("qrCode.count", { used: qrByteLength(qr.text), max: QR_BYTE_CAPACITY[qr.errorCorrection] }),
      onChange: (text) => {
        if (!text || text === qr.text) return { status: "unchanged" } satisfies UpdateOutcome;
        if (!qrTextFits(text, qr.errorCorrection)) return refused(t("qrCode.tooLong", { used: qrByteLength(text), max: QR_BYTE_CAPACITY[qr.errorCorrection] }));
        return command("qr", { text });
      },
    }, { title });
  }

  // ---- SBC board ----
  const sbc = sbcBoardOf(shape);
  if (command && sbc) {
    const title = t("sbcBoard.title");
    const board = SBC_BOARDS[sbc.board];
    const rebuild = (patch: Partial<SbcBoardSettings>) => {
      const next = normalizeSbcBoardSettings({ ...sbc, ...patch });
      if (!next || JSON.stringify(next) === JSON.stringify(normalizeSbcBoardSettings(sbc))) return { status: "unchanged" } satisfies UpdateOutcome;
      return command("sbc", { settings: next });
    };
    const number = (id: keyof SbcBoardSettings, label: MessageKey, min: number, max: number, value: number, hint?: MessageKey) =>
      add("sbc", { id: `sbc.${id}`, label: t(label), value, min, max, step: 0.1, hint: hint ? t(hint) : undefined, onChange: (next: number) => rebuild({ [id]: next }) as never }, { title, noSlider: true });
    const toggle = (id: keyof SbcBoardSettings, label: MessageKey) =>
      add("sbc", { type: "toggle", id: `sbc.${id}`, label: t(label), value: sbc[id] === true, onChange: (next: boolean) => rebuild({ [id]: next }) as never }, { title });
    note("sbc", "sbc.hint", t("sbcBoard.cardHint"), { title });
    add("sbc", { type: "select", id: "sbc.board", label: t("sbcBoard.board"), value: sbc.board, options: SBC_BOARD_ORDER.map((entry) => ({ value: entry, label: SBC_BOARDS[entry].name })), onChange: (next: string) => rebuild({ board: next as SbcBoardSettings["board"] }) as never }, { title });
    number("clearance", "sbcBoard.clearance", 0, MAX_SBC_CLEARANCE, sbc.clearance ?? 0, "sbcBoard.clearanceHint");
    number("reach", "sbcBoard.reach", 0, MAX_SBC_REACH, sbc.reach ?? 0, "sbcBoard.reachHint");
    if (sbcBoardHasRibbon(board)) { toggle("ribbonUp", "sbcBoard.ribbonUp"); toggle("ribbonSide", "sbcBoard.ribbonSide"); }
    if (sbcBoardHasGpio(board)) toggle("gpioUp", "sbcBoard.gpioUp");
    if (sbcBoardHasLens(board)) toggle("lensUp", "sbcBoard.lensUp");
    if ((sbcBoardHasRibbon(board) && sbc.ribbonUp) || (sbcBoardHasGpio(board) && sbc.gpioUp) || (sbcBoardHasLens(board) && sbc.lensUp)) number("upReach", "sbcBoard.upReach", MIN_SBC_UP_REACH, MAX_SBC_UP_REACH, sbc.upReach ?? MIN_SBC_UP_REACH);
    if (sbcBoardHasButtons(board)) number("buttonReach", "sbcBoard.buttonReach", 0, MAX_SBC_BUTTON_REACH, sbc.buttonReach ?? 0, "sbcBoard.buttonReachHint");
    note("sbc", "sbc.passages", t("sbcBoard.passagesHint"), { title });
  }

  // ---- Text tools: each opens a sheet ----
  if (command && shape.kind === "text" && offersTextLayers(shape)) {
    const title = t("textLayers.names");
    add("text", {
      type: "action", id: "nameList", label: t("textLayers.names"), hint: t("textLayers.namesHint"),
      sheet: { title, message: t("textLayers.namesHint"), confirm: t("nameTag.makeTagsNone"), fields: [{ id: "names", type: "multiline", label: title, value: "" }] },
      onInvoke: (values) => {
        const names = namesFromList(String(values?.names ?? ""));
        return names.length ? command("textTags", { names, gap: NAME_TAG_GAP }) : refused(t("nameTag.makeTagsNone"));
      },
    });
  }
  if (command && offersTextBlock(shape)) {
    const title = t("textBlock.title");
    add("text", {
      type: "action", id: "textBlock", label: title,
      sheet: {
        title, message: t("textBlock.linesHint", { max: MAX_TEXT_BLOCK_LINES }), confirm: title,
        fields: [
          { id: "lines", type: "multiline", label: t("textBlock.lines"), value: `${shape.text ?? ""}\n` },
          { id: "align", type: "select", label: t("textBlock.align"), value: "center", options: TEXT_BLOCK_ALIGNS.map((option) => ({ value: option, label: t(`textBlock.align.${option}` as MessageKey) })) },
          { id: "gap", type: "number", label: t("textBlock.gap"), value: DEFAULT_TEXT_BLOCK_GAP, min: 0, max: MAX_TEXT_BLOCK_GAP },
          { id: "step", type: "number", label: t("textBlock.step"), value: 100, min: MIN_TEXT_BLOCK_STEP, max: MAX_TEXT_BLOCK_STEP, hint: t("textBlock.stepHint") },
        ],
      },
      onInvoke: (values) => {
        const lines = textBlockLines(String(values?.lines ?? ""));
        if (lines.length < 2) return refused(t("textBlock.makeNone"));
        const within = (value: unknown, min: number, max: number, fallback: number) => (Number.isFinite(Number(value)) && String(value).trim() !== "" ? Math.min(max, Math.max(min, Number(value))) : fallback);
        const align = TEXT_BLOCK_ALIGNS.includes(values?.align as TextBlockAlign) ? (values!.align as TextBlockAlign) : "center";
        return command("textBlock", { lines, options: { align, gap: within(values?.gap, 0, MAX_TEXT_BLOCK_GAP, DEFAULT_TEXT_BLOCK_GAP), step: within(values?.step, MIN_TEXT_BLOCK_STEP, MAX_TEXT_BLOCK_STEP, 100) } });
      },
    });
  }

  // ---- Group hole diameters ----
  const holes = command && shape.groupedShapes?.length ? groupRoundHoles(shape) : [];
  if (command && holes.length) {
    const title = t("inspector.groupHoleDiameter");
    const max = Math.max(20, ...holes.map((hole) => hole.diameter * 2));
    const same = holes.every((hole) => Math.abs(hole.diameter - holes[0].diameter) < 1e-3);
    const change = (next: GroupHoleChange) => command("holes", { change: next });
    add("holes", { id: "holes.all", label: t("inspector.groupHoleDiameter"), value: holes[0].diameter, min: 0.2, max, step: 0.1, onChange: (value: number) => change({ all: value }) as never }, { title, onRelease: true });
    if (!same) note("holes", "holes.differ", t("inspector.groupHolesDiffer"), { title });
    const each = c.draft("holes.oneByOne", false);
    add("holes", { type: "toggle", id: "holes.oneByOne", label: t("inspector.groupHolesOneByOne"), value: each, onChange: (value: boolean) => c.setDraft("holes.oneByOne", value) }, { title });
    if (each) holes.forEach((hole, index) => add("holes", { id: `holes.one.${hole.path.join(".")}`, label: t("inspector.groupHoleNumber", { number: index + 1 }), value: hole.diameter, min: 0.2, max, step: 0.1, onChange: (value: number) => change({ one: { path: hole.path, diameter: value } }) as never }, { title, onRelease: true }));
    note("holes", "holes.hint", t("inspector.groupHolesHint", { count: holes.length }), { title });
  }

  // ---- Gridfinity Compartments: the card's own rows ----
  if (shape.kind === "gridfinity") {
    const chosen = c.draft("compartments.chosen", { x: 0, z: 0, row: 0, column: 0 });
    const built = gridfinityCompartmentRows(shape, chosen, (changes) => c.setDraft("compartments.chosen", { ...c.draft("compartments.chosen", chosen), ...changes }), propertyDefaultsForShape(shape, workspace, c.printerPlay)?.main, c.onUpdate);
    for (const config of built?.properties ?? []) add("compartments", config, { title: t("inspector.gridfinityCompartments") });
  }

  // ---- Bent tube Segments: the card's own rows and its two commands ----
  if (shape.kind === "bentTube") {
    const title = t("inspector.bentTubeSegments");
    const built = bentTubeSegmentRows(shape, c.draft("segments.selected", 0), (index) => c.setDraft("segments.selected", index), c.onUpdate);
    for (const config of built.properties) add("segments", config, { title, disabled: locked });
    action("segments", "segments.add", t("bentTube.addSegment"), built.add, { title, disabled: locked || !built.canAdd });
    action("segments", "segments.remove", t("bentTube.removeSegment"), built.remove, { title, disabled: locked || !built.canRemove });
    if (bentTubeSelfIntersects(built.fields)) note("segments", "segments.selfIntersects", t("bentTube.selfIntersects"), { title }, "warning");
  }

  // ---- Reference image ----
  const image = c.referenceImage;
  if (image) {
    const title = t("referenceImage.title");
    const done = (result: unknown): UpdateOutcome => (result === "refused" ? { status: "refused" } : { status: "applied" });
    add("image", { id: "image.seeThrough", label: t("referenceImage.seeThrough"), value: image.seeThrough, min: 0, max: 90, step: 1, onChange: (value: number) => done(image.onSeeThrough(Math.round(Math.min(90, Math.max(0, value)))) as unknown) as never }, { title, onRelease: true });
    note("image", "image.about", t(locked ? "referenceImage.lockedHint" : "referenceImage.cardHint"), { title });
    const step = image.calibration;
    if (!step) action("image", "image.calibrate", t("referenceImage.calibrate"), () => { image.onCalibrate(); return { status: "unchanged" }; }, { title });
    else {
      if (step.step !== "distance") note("image", "image.step", t(step.step === "first" ? "referenceImage.clickFirst" : "referenceImage.clickSecond"), { title });
      else {
        const measured = Math.round(step.measured * 100) / 100;
        const distance = c.draft(`image.distance.${measured}`, measured);
        note("image", "image.measured", t("referenceImage.measured", { mm: measured }), { title });
        add("image", { id: "image.distance", label: t("referenceImage.distance"), value: distance, min: 0.01, max: 100000, step: 0.01, onChange: (value: number) => c.setDraft(`image.distance.${measured}`, value) }, { title, noSlider: true });
        action("image", "image.apply", t("referenceImage.apply"), () => done(image.onCalibrateDistance(distance) as unknown), { title });
      }
      action("image", "image.cancel", t("common.cancel"), () => { image.onCancelCalibration(); return { status: "unchanged" }; }, { title, disabled: false });
    }
  }

  // ---- Name and icon tags: one layer table and one set of key ring rows ----
  const shownNumber = (id: string, value: number, min: number, max: number) => {
    const numeric = numericRow({ id, value, min, max, step: 0.1, workspace, isLength: true });
    return { numeric, shown: numeric.formatShown(numeric.controlValue) };
  };
  const layerTable = (layers: TextLayer[], firstLabel: string, write: (next: TextLayer[]) => unknown): TableRowConfig => ({
    type: "table", id: "tag.layers", label: t("nameTag.layers"),
    table: {
      columns: [
        { id: "color", title: t("nameTag.color"), type: "color" },
        { id: "grow", title: t("nameTag.wider", { unit }), type: "number" },
        { id: "join", title: t("nameTag.corners"), type: "select", options: (["round", "bevel", "miter"] as const).map((join) => ({ value: join, label: t(`nameTag.corner.${join}` as MessageKey) })) },
        { id: "height", title: t("nameTag.height", { unit }), type: "number" },
        { id: "holes", title: t("nameTag.noHoles"), type: "toggle" },
      ],
      rows: layers.map((layer, index) => ({
        label: index === 0 ? firstLabel : t("textLayers.layer", { number: index + 1 }),
        cells: { color: layer.color, grow: index === 0 ? null : shownNumber("grow", layer.grow, 0, MAX_TEXT_LAYER_GROW).shown, join: index === 0 ? null : layer.join ?? "round", height: shownNumber("height", layer.height, MIN_TEXT_LAYER_HEIGHT, 40).shown, holes: Boolean(layer.silhouette) },
      })),
      canAdd: layers.length < MAX_TEXT_LAYERS, canRemove: layers.length > MIN_NAME_TAG_LAYERS, addLabel: t("nameTag.addLayer"), removeLabel: t("nameTag.removeLayer"),
    },
    onInvoke: (values) => {
      if (values?.change === "add") return layers.length < MAX_TEXT_LAYERS ? write(addTextLayer(layers)) : { status: "unchanged" };
      if (values?.change === "remove") return layers.length > MIN_NAME_TAG_LAYERS ? write(removeTextLayer(layers)) : { status: "unchanged" };
      const at = Number(values?.row);
      const layer = layers[at];
      const column = String(values?.column ?? "");
      if (!layer) return refused("");
      let next: Partial<TextLayer> | null = null;
      if (column === "color" && /^#[0-9a-f]{6}$/i.test(String(values?.value))) next = { color: String(values?.value).toLowerCase() };
      else if (column === "holes") next = { silhouette: values?.value === true || undefined };
      else if (column === "join" && at > 0) next = { join: values?.value === "bevel" || values?.value === "miter" ? values.value : undefined };
      else if ((column === "grow" && at > 0) || column === "height") {
        const { numeric, shown } = column === "grow" ? shownNumber("grow", layer.grow, 0, MAX_TEXT_LAYER_GROW) : shownNumber("height", layer.height, MIN_TEXT_LAYER_HEIGHT, 40);
        const entry = interpretNumericEntry(column, numeric, String(values?.value ?? ""), shown);
        if (entry.kind === "unchanged") return { status: "unchanged" };
        next = { [column]: entry.modelValue };
      }
      if (!next) return refused("");
      return write(layers.map((entry, position) => (position === at ? { ...entry, ...next } : entry)));
    },
  });
  const keyringRows = (title: string, keyring: NameTagKeyring | null | undefined, curved: boolean, limit: () => number, write: (patch: { keyring?: NameTagKeyring | null; keyringTab?: boolean }) => unknown) => {
    add("tag", { type: "toggle", id: "tag.keyring", label: t("nameTag.keyring"), value: Boolean(keyring), onChange: (on: boolean) => write({ keyring: on ? { side: "left", diameter: DEFAULT_KEYRING_DIAMETER } : null }) as never }, { title, disabled: frozen || curved });
    if (!keyring) return;
    add("tag", { id: "tag.keyringDiameter", label: t("nameTag.keyringDiameter"), value: keyring.diameter, min: MIN_KEYRING_DIAMETER, max: 10, step: 0.05, onChange: (diameter: number) => write({ keyring: { ...keyring, diameter } }) as never }, { title, onRelease: true });
    add("tag", {
      type: "select", id: "tag.keyringSide", label: t("nameTag.keyringSide"), value: keyring.free ? "free" : keyring.side, hint: t("nameTag.side.freeHint"),
      options: [...TEXT_KEYRING_SIDES.map((side) => ({ value: side as string, label: t(`nameTag.side.${side}` as MessageKey) })), { value: "free", label: t("nameTag.side.free") }],
      onChange: (side: string) => { if (side === "free") return write({ keyringTab: true }) as never; const { free: _free, along: _along, ...rest } = keyring; return write({ keyring: { ...rest, side: side as NameTagKeyring["side"] } }) as never; },
    }, { title });
    if (!keyring.free) {
      const reach = Math.max(0, Math.floor(limit() * 10) / 10);
      add("tag", {
        id: "tag.keyringAlong", label: t("nameTag.keyringAlong"), hint: t(keyring.side === "top" ? "nameTag.keyringAlongHintTop" : "nameTag.keyringAlongHint"), value: Math.min(reach, Math.max(-reach, keyring.along ?? 0)), min: -reach, max: reach, step: 0.1,
        onChange: (along: number) => { const { along: _along, ...rest } = keyring; const shift = Math.round(Math.min(reach, Math.max(-reach, along)) * 1000) / 1000; return write({ keyring: shift ? { ...rest, along: shift } : rest }) as never; },
      }, { title, onRelease: true, disabled: frozen || reach <= 0 });
    }
  };
  const nameTag = command && shape.layeredText && offersTextLayers(shape) ? textLayerStack(shape) : null;
  if (command && nameTag) {
    const title = t("nameTag.title");
    const { source, layers, keyring } = nameTag;
    const write = (patch: Record<string, unknown>) => command("layerText", patch);
    note("tag", "tag.hint", t("nameTag.cardHint"), { title });
    if (tagHasLayerSteps(shape)) note("tag", "tag.steps", t("nameTag.layerStepsNote"), { title }, "warning");
    add("tag", { type: "text", id: "tag.text", label: t("prop.text"), value: source.text ?? "TEXT", maxLength: MAX_TEXT_LENGTH, onChange: (text: string) => write({ text: limitedText(text) }) as never }, { title });
    const font = textFontProperty(source, () => undefined) as ShapePropertyConfig & { onChange: (value: string) => void };
    add("tag", { ...font, id: "tag.font", onChange: (value: string) => { let chosen = false; (textFontProperty(source, (patch) => { chosen = true; void patch; }) as typeof font).onChange(value); return chosen ? (write({ font: value }) as never) : undefined; } } as ShapePropertyConfig, { title });
    add("tag", { id: "tag.letterSize", label: t("nameTag.letterSize"), hint: t("nameTag.letterSizeHint"), value: textLetterSize(source), min: MIN_LETTER_SIZE, max: 60, step: 0.5, onChange: (letterSize: number) => write({ letterSize }) as never }, { title, onRelease: true });
    if (!source.textCurved) add("tag", { type: "toggle", id: "tag.vertical", label: t("prop.textVertical"), value: Boolean(source.textVertical), onChange: (vertical: boolean) => write({ vertical }) as never }, { title });
    add("tag", layerTable(layers, t("nameTag.letters"), (next) => write({ layers: next })), { title });
    const edgeAllowed = textAllowsEdge(source);
    const edge = layers[0]?.edge;
    const first = (changes: Partial<TextLayer>) => write({ layers: layers.map((entry, position) => (position === 0 ? { ...entry, ...changes } : entry)) });
    add("tag", { type: "select", id: "tag.edge", label: t("nameTag.letterEdge"), value: edgeAllowed ? edge?.kind ?? "none" : "none", options: (["none", "round", "chamfer"] as const).map((kind) => ({ value: kind, label: t(`nameTag.edge.${kind}` as MessageKey) })), onChange: (kind: string) => first({ edge: kind === "none" ? undefined : { kind: kind as "round" | "chamfer", size: edge?.size ?? Math.min(0.4, layers[0].height) } }) as never }, { title, disabled: frozen || !layers.length || !edgeAllowed });
    if (!edgeAllowed) note("tag", "tag.edgeTooLong", t("nameTag.letterEdgeTooLong", { max: MAX_EDGED_TEXT_LENGTH }), { title }, "warning");
    else if (edge) add("tag", { id: "tag.edgeSize", label: t("nameTag.letterEdgeSize"), value: edge.size, min: MIN_TEXT_EDGE, max: Math.max(MIN_TEXT_EDGE, Math.min(MAX_TEXT_EDGE, layers[0].height)), step: 0.05, onChange: (size: number) => first({ edge: { kind: edge.kind, size } }) as never }, { title, onRelease: true });
    keyringRows(title, keyring, Boolean(source.textCurved), () => nameTagKeyringAlongLimit(source, layers, keyring!), write);
    add("tag", {
      type: "action", id: "tag.nameList", label: t("textLayers.names"), hint: t("textLayers.namesHint"),
      sheet: { title: t("textLayers.names"), message: t("textLayers.namesHint"), confirm: t("nameTag.makeTagsNone"), fields: [{ id: "names", type: "multiline", label: t("textLayers.names"), value: "" }] },
      onInvoke: (values) => { const names = namesFromList(String(values?.names ?? "")); return names.length ? command("textTags", { names, gap: NAME_TAG_GAP }) : refused(t("nameTag.makeTagsNone")); },
    }, { title });
  }
  const icon = command ? c.iconTag : null;
  if (command && icon?.isTag) {
    const title = t("iconTag.title");
    const { stack } = icon;
    const write = (patch: Record<string, unknown>) => command("layerIcon", patch);
    note("tag", "tag.hint", t("iconTag.cardHint"), { title });
    if (tagHasLayerSteps(shape)) note("tag", "tag.steps", t("nameTag.layerStepsNote"), { title }, "warning");
    add("tag", { type: "file", id: "icon.replace", label: t("iconTag.replace"), accept: ["svg", "png", "jpg", "jpeg"], onInvoke: (values) => command("iconReplace", values) }, { title });
    add("tag", { id: "icon.width", label: t("iconTag.iconWidth"), hint: t("iconTag.iconWidthHint"), value: stack.width, min: MIN_ICON_TAG_WIDTH, max: MAX_ICON_TAG_WIDTH, step: 0.5, onChange: (width: number) => write({ width }) as never }, { title, onRelease: true });
    add("tag", layerTable(stack.layers, t("iconTag.icon"), (next) => write({ layers: next })), { title });
    keyringRows(title, stack.keyring, false, () => iconKeyringAlongLimit(stack.source, stack.keyring!.side, stack.keyring!.diameter, stack.layers[stack.layers.length - 1]?.grow ?? 0, stack.width), write);
    const count = c.draft("icon.count", 1);
    add("tag", { id: "icon.count", label: t("iconTag.count"), hint: t("iconTag.countHint"), value: count, min: 1, max: MAX_ICON_TAGS, step: 1, onChange: (value: number) => { c.setDraft("icon.fitsNone", false); c.setDraft("icon.count", normalizeIconTagCount(value)); } }, { title });
    action("tag", "icon.fill", t("iconTag.fill"), () => { const fits = iconTagFitCount(icon.footprint, icon.plate); c.setDraft("icon.fitsNone", fits === 0); c.setDraft("icon.count", normalizeIconTagCount(Math.max(1, fits))); return { status: "unchanged" }; }, { title });
    if (c.draft("icon.fitsNone", false)) note("tag", "icon.fitsNone", t("iconTag.fitsNone"), { title }, "warning");
    action("tag", "icon.make", count === 1 ? t("iconTag.makeTagsOne") : t("iconTag.makeTags", { count }), () => command("iconCopies", { count }), { title });
  }

  // ---- Wrap around a cylinder ----
  if (command && canWrapAroundCylinder(shape)) {
    const title = t("inspector.wrapCylinder");
    const diameter = c.draft("wrap.diameter", Math.max(10, Math.round((shapeWidth(shape) / Math.PI) * 1.25)));
    const inward = c.draft("wrap.inward", false);
    add("wrap", { id: "wrap.diameter", label: t("inspector.wrapDiameter"), value: diameter, min: 1, max: 400, step: 0.1, onChange: (value: number) => c.setDraft("wrap.diameter", value) }, { title });
    add("wrap", { type: "toggle", id: "wrap.inward", label: t("inspector.wrapInward"), value: inward, onChange: (value: boolean) => c.setDraft("wrap.inward", value) }, { title });
    note("wrap", "wrap.hint", t(inward ? "inspector.wrapInwardHint" : "inspector.wrapHint"), { title });
    action("wrap", "wrap.apply", t("inspector.wrapApply"), () => command("wrap", { diameter, inward }), { title });
  }

  // ---- Surface texture: a summary here, its settings in the palette ----
  if (command && c.surface && !holdsLink(shape)) {
    rows.push(...textureRows({ shape, frozen, tools: c.surface.tools, draft: c.surface.draft, keep: c.surface.keep, command, onMask: (mode) => c.onUpdate(mode === "none" ? { surfaceTextureMask: undefined } : { surfaceTextureMask: mode, transparent: true }) }));
  }
  return rows;
}
