import { millimetersToDisplay } from "@/lib/measurementUnits";
import { clampNumber, type NumericRow } from "@/lib/inspector/numeric";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

/**
 * Package A (Native Inspector, Stage 3B): what a slider position means, as ONE pure function shared by the React `RangeProperty` and the native bridge
 * (a gesture change carrying `position`). Moved out of `RangeProperty.handleSliderChange`: the slider's own range (not the larger typed limit), the snap
 * grid on long length sliders while dragging, and the jump across a gap seen from where the drag began.
 */
export function sliderEntry(row: NumericRow, range: { min: number; max: number }, position: number, from: number, dragging: boolean, snapStepMm: number, workspace: WorkplaneWorkspaceSettings): { modelValue: number; shown: string } {
  const { controlMin, controlMax } = row;
  let next = clampNumber(Number.isFinite(position) ? position : controlMin, controlMin, controlMax);
  // Dragged with the mouse on a long slider: onto the snap grid (not for a short one, which the grid would only make coarse).
  if (dragging && row.isLength && snapStepMm > 0 && range.max - range.min >= snapStepMm * 20) {
    const snappedMm = Math.round(row.toModelValue(next) / snapStepMm) * snapStepMm;
    next = clampNumber(millimetersToDisplay(clampNumber(snappedMm, range.min, range.max), workspace), controlMin, controlMax);
  }
  next = row.acrossGap(next, from);
  return { modelValue: clampNumber(row.toModelValue(next), range.min, range.max), shown: row.formatShown(next) };
}

/**
 * A browser's range input only offers values on its step grid, counted from its minimum, with the maximum reachable. A native slider is continuous, so the
 * same grid is applied here before `sliderEntry`.
 */
export function sliderStepped(row: NumericRow, position: number): number {
  const { controlMin, controlMax, controlStep } = row;
  const clamped = clampNumber(position, controlMin, controlMax);
  if (!(controlStep > 0)) return clamped;
  const decimals = Math.min(10, Math.max(decimalsOf(controlStep), decimalsOf(controlMin)));
  const stepped = Number((controlMin + Math.round((clamped - controlMin) / controlStep) * controlStep).toFixed(decimals));
  return stepped > controlMax ? Number((stepped - controlStep).toFixed(decimals)) : stepped;
}

function decimalsOf(value: number): number {
  const text = String(value);
  const exponent = /e-(\d+)$/.exec(text);
  if (exponent) return Number(exponent[1]);
  const dot = text.indexOf(".");
  return dot < 0 ? 0 : text.length - dot - 1;
}

/**
 * The properties that define an object's overall dimensions take numbers only (P30, P31: Size, Diameter and Outer Diameter included), and so do positions
 * (the rotation pivot is a position). Every other number row keeps the slider the web Inspector offers.
 */
export const NUMERIC_ENTRY_ONLY_IDS: ReadonlySet<string> = new Set([
  "positionX", "positionY", "positionZ", "pivotX", "pivotY", "pivotZ",
  "length", "width", "height", "diameter", "outerDiameter", "bentTubeSize", "screwBossDiameter", "starOuterSize",
  "threadLength", "screwHoleLengthBelowHead", "letterSize", "loftBottomWidth", "loftBottomDepth", "loftTopWidth", "loftTopDepth",
  "gridfinityUnitsX", "gridfinityUnitsY", "gridfinityUnitsZ",
]);
