/**
 * Package B: the specialized cards of the Object Inspector as rows for the native Inspector. Each follows the page's own card (same offer rules, same
 * limits, same patches or the same editor command); the two with their own row logic (Compartments, Segments) call the very functions the cards call.
 * Unapplied settings (a wrap's diameter, which divider or segment the rows are about) are Inspector view state, kept per object and never in the document.
 */
import { bentTubeSegmentRows, gridfinityCompartmentRows, propertyDefaultsForShape, type ShapeInspectorUpdate, type ShapePropertyConfig } from "@/components/workplane/ShapeInspector";
import { bentTubeSelfIntersects } from "@/lib/bentTubeGeometry";
import { canWrapAroundCylinder } from "@/lib/cylinderWrap";
import { shapeBeforeEdgeTreatments } from "@/lib/edgeTreatmentHistory";
import { boundsForShapes } from "@/lib/editorMeshCore";
import { qrCodeOf } from "@/lib/editorQrCode";
import { sbcBoardOf } from "@/lib/editorSbcBoard";
import { offersIconLayers, offersTextLayers } from "@/lib/editorTextTags";
import { gridfinityPlan, gridfinityPlateSplit } from "@/lib/gridfinityGeometry";
import { groupRoundHoles, type GroupHoleChange } from "@/lib/groupHoles";
import { getLanguage, numberLocale, t, type MessageKey } from "@/lib/i18n";
import { ICON_TAG_LAYERS } from "@/lib/iconTag";
import type { UpdateOutcome } from "@/lib/inspector/engine";
import { currentLengthUnitLabel, formatLengthMm } from "@/lib/measurementUnits";
import { NAME_TAG_GAP, NAME_TAG_LAYERS, NAME_TAG_LETTER_SIZE } from "@/lib/nameTag";
import { orientedMeasures } from "@/lib/orientedMeasures";
import { printerPresetById } from "@/lib/printBed";
import { QR_BYTE_CAPACITY, qrByteLength, qrTextFits } from "@/lib/qrCode";
import { MAX_SBC_BUTTON_REACH, MAX_SBC_CLEARANCE, MAX_SBC_REACH, MAX_SBC_UP_REACH, MIN_SBC_UP_REACH, SBC_BOARDS, SBC_BOARD_ORDER, normalizeSbcBoardSettings, sbcBoardHasButtons, sbcBoardHasGpio, sbcBoardHasLens, sbcBoardHasRibbon, type SbcBoardSettings } from "@/lib/sbcBoards";
import { shapeDefaultsFromShape } from "@/lib/shapeDefaults";
import { DEFAULT_TEXT_BLOCK_GAP, MAX_TEXT_BLOCK_GAP, MAX_TEXT_BLOCK_LINES, MAX_TEXT_BLOCK_STEP, MIN_TEXT_BLOCK_STEP, TEXT_BLOCK_ALIGNS, offersTextBlock, textBlockLines, type TextBlockAlign } from "@/lib/textBlock";
import { namesFromList } from "@/lib/textLayers";
import { vaseNote } from "@/lib/vaseNotes";
import { vasePrintReport } from "@/lib/vaseShape";
import { shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

export type CardSection = "general" | "group" | "properties" | "position" | "qr" | "sbc" | "text" | "holes" | "compartments" | "segments" | "wrap" | "report";

export interface SheetField { id: string; type: "multiline" | "select" | "number"; label: string; value: string | number; options?: Array<{ value: string; label: string }>; min?: number; max?: number; hint?: string }
export interface SheetSpec { title: string; message?: string; confirm: string; fields: SheetField[] }
export interface NoteRowConfig { type: "note"; id: string; label: string; tone?: "warning"; disabled?: boolean }
export interface MultilineRowConfig { type: "multiline"; id: string; label: string; value: string; confirm: string; hint?: string; disabled?: boolean; onChange: (value: string) => unknown }
export interface CardActionConfig { type: "action"; id: string; label: string; hint?: string; disabled?: boolean; sheet?: SheetSpec; onInvoke: (values?: Record<string, unknown>) => unknown }
export type CardRowConfig = ShapePropertyConfig | NoteRowConfig | MultilineRowConfig | CardActionConfig;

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
  return rows;
}
