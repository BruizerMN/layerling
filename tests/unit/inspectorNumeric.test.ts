import { describe, expect, it } from "vitest";
import { displayToMillimeters, parseMeasurementInput, resolveMeasurementInput } from "@/lib/measurementUnits";
import { formulaToRemember } from "@/lib/fieldFormulas";
import { DEFAULT_WORKPLANE_WORKSPACE, POSITION_TYPED_LIMIT } from "@/lib/workplaneSettings";
import { allowsAboveSliderMax, interpretNumericEntry, numericRow, RELATIVE_SIZE_PROPERTY_IDS, stepNumericEntry, steppedFrom } from "@/lib/inspector/numeric";
import { propertyUsesLengthUnit } from "@/components/workplane/ShapeInspector";
import type { WorkplaneWorkspaceSettings } from "@/types/layerling";

const mm: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Metric (Default)" } as WorkplaneWorkspaceSettings;
const inches: WorkplaneWorkspaceSettings = { ...DEFAULT_WORKPLANE_WORKSPACE, units: "Imperial" } as WorkplaneWorkspaceSettings;

function spec(id: string, value: number, workspace = mm, extra: Partial<{ min: number; max: number; step: number; gap: { from: number; to: number }; formula: string }> = {}) {
  return { id, value, min: extra.min ?? 1, max: extra.max ?? 200, step: extra.step ?? 0.5, gap: extra.gap, formula: extra.formula, workspace, isLength: propertyUsesLengthUnit(id) };
}

/**
 * The commit of `RangeProperty` as it was written before Build 0142, kept here as the reference the shared function must keep agreeing with: any difference is a
 * change of behavior of the existing Inspector (decision: preserve expression, formula, unit, precision and relative-value behavior).
 */
function legacyCommit(id: string, value: number, min: number, max: number, gap: { from: number; to: number } | undefined, workspace: WorkplaneWorkspaceSettings, draft: string) {
  const numeric = numericRow({ id, value, min, max, step: 0.5, gap, workspace, isLength: propertyUsesLengthUnit(id) });
  const next = RELATIVE_SIZE_PROPERTY_IDS.has(id) ? resolveMeasurementInput(draft, numeric.controlValue) : parseMeasurementInput(draft);
  const isLength = propertyUsesLengthUnit(id);
  const low = gap ? (isLength ? displayToMillimeters(0, workspace) : 0) : 0;
  void low;
  const finite = Number.isFinite(next) ? (gap ? numeric.acrossGap(next, numeric.controlValue) : next) : numeric.controlValue;
  const model = isLength ? displayToMillimeters(finite, workspace) : finite;
  const freePosition = id.startsWith("position") || id.startsWith("pivot");
  const above = allowsAboveSliderMax(id);
  const clamped = freePosition ? Math.min(POSITION_TYPED_LIMIT, Math.max(-POSITION_TYPED_LIMIT, model)) : above ? Math.max(min, model) : Math.min(max, Math.max(min, model));
  return { modelValue: clamped, formula: Number.isFinite(next) ? formulaToRemember(draft) : null };
}

describe("shared numeric interpretation (Build 0142)", () => {
  it("expressions and formulas: the calculation is remembered, the value is its result", () => {
    const row = numericRow(spec("width", 20));
    expect(interpretNumericEntry("width", row, "10+5", "20")).toEqual({ kind: "set", modelValue: 15, formula: "10+5" });
    expect(interpretNumericEntry("width", row, "(140+2)/2", "20")).toEqual({ kind: "set", modelValue: 71, formula: "(140+2)/2" });
    expect(interpretNumericEntry("width", row, "33", "20")).toEqual({ kind: "set", modelValue: 33, formula: null });
  });
  it("relative sizes apply to the measures only", () => {
    expect(interpretNumericEntry("width", numericRow(spec("width", 20)), "50%", "20")).toEqual({ kind: "set", modelValue: 10, formula: null });
    expect(interpretNumericEntry("height", numericRow(spec("height", 20)), "+5", "20")).toMatchObject({ kind: "set", modelValue: 5 });   // not an addition: a typed sign is part of the number
    // a non-measure id parses the same text as a plain expression
    const taper = interpretNumericEntry("taperAmount", numericRow(spec("taperAmount", 20, mm, { min: 0, max: 100 })), "50%", "20");
    expect(taper.kind).toBe("set");
  });
  it("an untouched field commits nothing, a text that is not a number keeps the value and clears the formula", () => {
    const row = numericRow(spec("width", 20));
    expect(interpretNumericEntry("width", row, "20", "20")).toEqual({ kind: "unchanged" });
    expect(interpretNumericEntry("width", row, "abc", "20")).toEqual({ kind: "set", modelValue: 20, formula: null });
  });
  it("limits: a measure may go above its slider, a plain row is clamped, a position is free to the typed limit", () => {
    expect(interpretNumericEntry("width", numericRow(spec("width", 20)), "999", "20")).toMatchObject({ modelValue: 999 });
    expect(interpretNumericEntry("taperAmount", numericRow(spec("taperAmount", 20, mm, { min: 0, max: 100 })), "999", "20")).toMatchObject({ modelValue: 100 });
    expect(interpretNumericEntry("positionX", numericRow(spec("positionX", 5, mm, { min: -100, max: 100 })), "5000", "5")).toMatchObject({ modelValue: 5000 });
    expect(interpretNumericEntry("positionX", numericRow(spec("positionX", 5, mm, { min: -100, max: 100 })), "1e12", "5")).toMatchObject({ modelValue: POSITION_TYPED_LIMIT });
  });
  it("a gap is skipped towards the side the value moves", () => {
    const row = numericRow(spec("gridfinityFloorHeight", 10, mm, { min: 0, max: 50, gap: { from: 12, to: 20 } }));
    expect(interpretNumericEntry("gridfinityFloorHeight", row, "14", "10")).toMatchObject({ modelValue: 20 });   // moving up from 10: on to the far end of the gap
    const above = numericRow(spec("gridfinityFloorHeight", 25, mm, { min: 0, max: 50, gap: { from: 12, to: 20 } }));
    expect(interpretNumericEntry("gridfinityFloorHeight", above, "15", "25")).toMatchObject({ modelValue: 12 });  // moving down from 25: on to the near end
  });
  it("inches: the text is in inches (fractions included), the model value in millimetres", () => {
    const row = numericRow(spec("width", 25.4, inches));
    expect(interpretNumericEntry("width", row, "2", "1")).toEqual({ kind: "set", modelValue: 50.8, formula: null });
    expect(interpretNumericEntry("width", row, "1 5/8", "1")).toMatchObject({ kind: "set", modelValue: 41.275 });
  });
  it("agrees with the commit RangeProperty made before it was shared, over a corpus of texts, rows, units and gaps", () => {
    const texts = ["12", "12.5", "-3", "0", "1+2", "(4*5)/2", "50%", "150%", "+3", "-3 ", "abc", "", "1e3", "2.5+2.5", "1/2", "1 1/2", "999999", "-999999"];
    const rows: Array<[string, number, number, number, { from: number; to: number } | undefined]> = [
      ["width", 20, 1, 200, undefined], ["height", 7.5, 1, 100, undefined], ["diameter", 40, 1, 200, undefined], ["positionX", -12, -150, 150, undefined],
      ["rotateZ", 45, -180, 180, undefined], ["sides", 6, 3, 100, undefined], ["taperAmount", 10, 0, 100, undefined], ["gridfinityFloorHeight", 10, 0, 50, { from: 12, to: 20 }],
    ];
    let compared = 0;
    for (const workspace of [mm, inches]) {
      for (const [id, value, min, max, gap] of rows) {
        const row = numericRow({ id, value, min, max, step: 0.5, gap, workspace, isLength: propertyUsesLengthUnit(id) });
        for (const text of texts) {
          const entry = interpretNumericEntry(id, row, text, "x-never-equal");
          const legacy = legacyCommit(id, value, min, max, gap, workspace, text);
          expect(entry, `${id} ${workspace.units} "${text}"`).toEqual({ kind: "set", ...legacy });
          compared++;
        }
      }
    }
    expect(compared).toBe(texts.length * rows.length * 2);
  });
  it("steps: Up/Down and the wheel move by the field's step, Shift by ten, Alt by a hundredth, from the typed text when it is a number", () => {
    const row = numericRow(spec("width", 20));
    const none = { shift: false, ctrl: false, alt: false };
    expect(stepNumericEntry(row, "20", 1, none, 0, mm)).toEqual({ modelValue: 21, shown: "21.00" });
    expect(stepNumericEntry(row, "20", -1, none, 0, mm).modelValue).toBe(19);
    expect(stepNumericEntry(row, "20", 1, { ...none, shift: true }, 0, mm).modelValue).toBe(30);
    expect(stepNumericEntry(row, "20", 1, { ...none, shift: true }, 5, mm).modelValue).toBe(25);   // Shift steps by the snap grid in a length field
    expect(stepNumericEntry(row, "20", 1, { ...none, alt: true }, 0, mm).modelValue).toBeCloseTo(20.01, 6);
    expect(stepNumericEntry(row, "33", 1, none, 0, mm).modelValue).toBe(34);                        // from what is typed, not from the value
    expect(stepNumericEntry(row, "abc", 1, none, 0, mm).modelValue).toBe(21);                       // from the value when the text is not a number
    const edge = numericRow(spec("taperAmount", 100, mm, { min: 0, max: 100 }));
    expect(stepNumericEntry(edge, "100", 1, none, 0, mm).modelValue).toBe(100);                     // a plain row stops at its end
    expect(steppedFrom(row, 25, 20)).toEqual({ modelValue: 25, shown: "25.00" });
  });
});
