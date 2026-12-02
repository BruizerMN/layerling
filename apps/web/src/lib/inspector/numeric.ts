import { displayStepFromMillimeters, displayToMillimeters, formatFractionalInches, formatMeasurementNumber, lengthDisplayUnit, millimetersToDisplay, parseMeasurementInput, resolveMeasurementInput, showsInchFractions } from "@/lib/measurementUnits";
import { formulaMatchesValue, formulaToRemember } from "@/lib/fieldFormulas";
import { wheelBaseStep, wheelNextValue } from "@/lib/wheelValueStep";
import { POSITION_TYPED_LIMIT } from "@/lib/workplaneSettings";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

type MeasurementAccuracy = WorkplaneWorkspaceSettings["accuracy"];

/**
 * Build 0142 (Native Inspector, Stage 1a Part II): the numeric interpretation of an Inspector number field, as pure functions.
 *
 * It was inside `RangeProperty` (React state and refs around it) and is now ONE implementation shared by the React Inspector and the native bridge
 * (`inspector.invoke` setValue / step): expressions, formulas, fractional inches, relative sizes (`50%`, `+5`), units, accuracy, gaps, limits and the
 * one-step arithmetic of Up/Down, wheel and scrub. The native side sends text and a direction; it never interprets either (decision D2).
 * Everything here is moved verbatim from `RangeProperty`; a change of behavior is a bug.
 */

/** Ids whose typed text may be relative to the current value (`50%`, `+5`): the measures. */
export const RELATIVE_SIZE_PROPERTY_IDS = new Set(["width", "height", "length", "diameter", "starOuterSize"]);
/** Ids that are angles. */
export const ROTATION_PROPERTY_IDS = new Set(["rotateX", "rotateY", "rotateZ", "sectorAngle"]);

const ABOVE_SLIDER_MAX_IDS = ["length", "width", "height", "diameter", "baseRadius", "topRadius", "outerDiameter", "innerDiameter", "starOuterSize", "starInnerSize", "crescentThickness", "honeycombCellSize", "honeycombWallThickness", "honeycombFrameWidth", "bentTubeSize", "bentTubeBendRadius"];

/** A cylinder's diameter and a cone's radii too (drucktipps3d forum: a cylinder of 198 mm was cut to 160): a typed value may go beyond the slider's end. */
export function allowsAboveSliderMax(id: string): boolean {
  return ABOVE_SLIDER_MAX_IDS.includes(id) || id.endsWith("Length") || id.endsWith("Width");
}

/** A position can be typed beyond the slider, on both sides (#425). */
export function isFreePosition(id: string): boolean {
  return id === "positionX" || id === "positionY" || id === "positionZ" || id === "pivotX" || id === "pivotY" || id === "pivotZ";
}

export function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** A number as the small field shows it: whole numbers for a step of 1 or more, else the workspace's accuracy. */
export function formatPropertyNumber(value: number, accuracy: MeasurementAccuracy, step: number) {
  if (step >= 1) return String(Math.round(value));
  return formatMeasurementNumber(value, accuracy, step);
}

/** What a number row is, in the terms the numeric functions need (the row's own fields plus the workspace and whether it is a length). */
export interface NumericRowSpec {
  id: string;
  /** In model units (millimetres for a length). */
  value: number;
  min: number;
  max: number;
  step?: number;
  gap?: { from: number; to: number };
  workspace: WorkplaneWorkspaceSettings;
  /** The formula remembered for the field (shape.formulas[id]). */
  formula?: string;
  /** Whether the id is a length (its value is in millimetres and the field shows the workspace unit). From `propertyUsesLengthUnit`. */
  isLength: boolean;
}

/** The row in the field's own (display) units, and the functions that go between the two. */
export interface NumericRow {
  isLength: boolean;
  accuracy: MeasurementAccuracy;
  freePosition: boolean;
  aboveSliderMax: boolean;
  unit: string | null;
  controlValue: number;
  controlMin: number;
  controlMax: number;
  controlStep: number;
  sliderValue: number;
  /** The figure the field shows for a display-unit number. */
  formatShown(shown: number): string;
  toModelValue(next: number): number;
  /** A value inside the gap goes on to its end on the side it is moving towards, seen from where it started. */
  acrossGap(next: number, from: number): number;
  /** The remembered calculation, when it still gives the field's value. */
  shownFormula: string | undefined;
  /** What the field holds when it is entered: the formula, else the figure. */
  openingDraft(): string;
  /** Clamp a model value the way a typed or stepped value is clamped. */
  clampModel(modelValue: number): number;
}

export function numericRow(spec: NumericRowSpec): NumericRow {
  const { id, min, max, workspace, isLength, gap } = spec;
  const step = spec.step ?? 0.01;
  const accuracy = workspace.accuracy;
  const freePosition = isFreePosition(id);
  const aboveSliderMax = allowsAboveSliderMax(id);
  const actualValue = freePosition && Number.isFinite(spec.value) ? spec.value : Math.max(min, Number.isFinite(spec.value) ? spec.value : min);
  const controlValue = isLength ? millimetersToDisplay(actualValue, workspace) : actualValue;
  const controlMin = isLength ? millimetersToDisplay(min, workspace) : min;
  const controlMax = isLength ? millimetersToDisplay(max, workspace) : max;
  const controlStep = isLength ? displayStepFromMillimeters(step, workspace) : step;
  const sliderValue = clampNumber(controlValue, controlMin, controlMax);
  const unit = isLength ? lengthDisplayUnit(workspace).label : ROTATION_PROPERTY_IDS.has(id) ? "°" : null;
  const formatShown = (shown: number) => (unit === "in" && showsInchFractions(workspace)
    ? formatFractionalInches(shown)
    : ROTATION_PROPERTY_IDS.has(id) ? String(Number(shown.toFixed(2))) : formatPropertyNumber(shown, accuracy, controlStep));
  const toModelValue = (next: number) => (isLength ? displayToMillimeters(next, workspace) : next);
  const acrossGap = (next: number, from: number) => {
    if (!gap) return next;
    const [low, high] = isLength ? [millimetersToDisplay(gap.from, workspace), millimetersToDisplay(gap.to, workspace)] : [gap.from, gap.to];
    return next <= low + 1e-9 || next >= high - 1e-9 ? next : next < from ? low : high;
  };
  const shownFormula = formulaMatchesValue(spec.formula, controlValue) ? spec.formula : undefined;
  const clampModel = (modelValue: number) => (freePosition
    ? clampNumber(modelValue, -POSITION_TYPED_LIMIT, POSITION_TYPED_LIMIT)
    : aboveSliderMax ? Math.max(min, modelValue) : clampNumber(modelValue, min, max));
  return {
    isLength, accuracy, freePosition, aboveSliderMax, unit, controlValue, controlMin, controlMax, controlStep, sliderValue,
    formatShown, toModelValue, acrossGap, shownFormula,
    openingDraft: () => shownFormula ?? formatShown(controlValue),
    clampModel,
  };
}

export type NumericEntry =
  /** The text is what the field opened with: nothing to set, nothing to record. */
  | { kind: "unchanged" }
  /** Set the value to `modelValue` (already clamped); `formula` is the calculation to remember with it (null clears it). */
  | { kind: "set"; modelValue: number; formula: string | null };

/**
 * What leaving the field of the row `id` with `draft` typed means (the body of `RangeProperty.commitDraft`). `openedWith` is the text the field held when it was
 * entered; an untouched field keeps its exact value, not its rounded reading, and its formula. A measure's text may be relative to its value (`50%`, `+5`).
 */
export function interpretNumericEntry(id: string, row: NumericRow, draft: string, openedWith: string | null): NumericEntry {
  if (draft === (openedWith ?? row.formatShown(row.controlValue))) return { kind: "unchanged" };
  const next = RELATIVE_SIZE_PROPERTY_IDS.has(id) ? resolveMeasurementInput(draft, row.controlValue) : parseMeasurementInput(draft);
  const finiteNext = Number.isFinite(next) ? row.acrossGap(next, row.controlValue) : row.controlValue;
  // The formula rides along with the value it set, in the same change; a plain number clears it.
  return { kind: "set", modelValue: row.clampModel(row.toModelValue(finiteNext)), formula: Number.isFinite(next) ? formulaToRemember(draft) : null };
}

export interface StepModifiers { shift: boolean; ctrl: boolean; alt: boolean }

/**
 * One step of Up/Down, the wheel or a scrub notch (`RangeProperty.stepFieldValue` / `setSteppedValue`): from the typed text if it is a number, else from the
 * field's value; Shift steps by the snap grid in a length field (ten steps with the grid off), Alt finer. Returns the model value to set and the figure to show.
 */
export function stepNumericEntry(row: NumericRow, draft: string, direction: 1 | -1, modifiers: StepModifiers, snapStepMm: number, workspace: WorkplaneWorkspaceSettings): { modelValue: number; shown: string } {
  const base = wheelBaseStep(row.controlMin, row.controlMax, row.controlStep, row.unit === "in");
  const parsed = parseMeasurementInput(draft);
  const current = Number.isFinite(parsed) ? parsed : row.controlValue;
  const shiftStep = row.isLength && snapStepMm > 0 ? millimetersToDisplay(snapStepMm, workspace) : undefined;
  return steppedFrom(row, wheelNextValue(current, direction, base, modifiers, shiftStep), current);
}

/** The model value and figure for a stepped display-unit number `turned`, from `from` (`setSteppedValue`). */
export function steppedFrom(row: NumericRow, turned: number, from: number): { modelValue: number; shown: string } {
  const next = row.freePosition ? turned : Math.max(row.acrossGap(turned, from), row.controlMin);
  const modelValue = row.clampModel(row.toModelValue(next));
  return { modelValue, shown: row.formatShown(row.freePosition || row.aboveSliderMax ? next : clampNumber(next, row.controlMin, row.controlMax)) };
}

/** Dragging a field's name: how far it must move before it counts as a drag (not a click), and how many pixels make one wheel notch (`RangeProperty`, shared with the native bridge). */
export const SCRUB_START_PX = 3;
export const SCRUB_PX_PER_STEP = 4;

/**
 * The value after dragging a field's name `pixels` sideways from `start` (display units, the field's value when the drag began): one wheel notch per few pixels, the notch sized by the field's range,
 * Shift by the snap grid in a length field (ten notches with the grid off), Ctrl and Alt finer. Returns the model value to set and the figure to show.
 */
export function scrubNumericEntry(row: NumericRow, start: number, pixels: number, modifiers: StepModifiers, snapStepMm: number, workspace: WorkplaneWorkspaceSettings): { modelValue: number; shown: string } {
  const base = wheelBaseStep(row.controlMin, row.controlMax, row.controlStep, row.unit === "in");
  const shiftStep = row.isLength && snapStepMm > 0 ? millimetersToDisplay(snapStepMm, workspace) : undefined;
  return steppedFrom(row, wheelNextValue(start, Math.trunc(pixels / SCRUB_PX_PER_STEP), base, modifiers, shiftStep), start);
}
