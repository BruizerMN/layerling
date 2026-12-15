import type { ShapeInspectorUpdate, ShapePropertyConfig } from "@/components/workplane/ShapeInspector";
import { t } from "@/lib/i18n";
import { shapeDepth, shapeSupportsTaper, shapeTaperDimensions, shapeWidth } from "@/lib/workplaneShapes";
import { DEFAULT_TAPER_DIMENSION_MAX, shapeDimensionLimit } from "@/lib/workplaneSettings";
import { maxSideDrop, narrowCrossWidth, narrowEndWidth, normalizeNarrowStart, normalizeSlopeCurve, normalizeSlopeFrom, normalizeSlopeSide, shapeSupportsNarrow, shapeSupportsSlope, SLOPE_MIN_END, slopeAlongWidth, slopeEndHeight, slopeSidesFor } from "@/lib/slopeAlong";
import { holdsLink } from "@/lib/lso/types";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

/**
 * Build 0147 (Native Inspector, Stage 2): the Taper, Twist & Lean, Slope Along and Narrow Along rows of the Object Inspector, moved out of `ShapeInspector.tsx` UNCHANGED (a cut and paste of the
 * block, so the React Inspector and the native bridge's engine build the same rows from one place). Pure: no React, no AppKit. The golden capture of the React Inspector taken before this move
 * (`tests/golden/inspector/react-9916f9f8f.json`) pins what these rows do.
 */
const MIN_SHAPE_SIZE = 0.01;
export type PropertyDefaultValues = ReadonlyMap<string, number | string | boolean>;

export function deformationRows(shape: WorkplaneShape, workspace: WorkplaneWorkspaceSettings, onUpdate: ShapeInspectorUpdate) {
  const shapeIgnoresTaper = !shapeSupportsTaper(shape.kind);
  const taper = shapeTaperDimensions(shape);
  const taperDimensionMax = shapeDimensionLimit(workspace, shape.kind, DEFAULT_TAPER_DIMENSION_MAX);
  // Keep proportions (#1229): length and width of one end change together, in the ratio they have now.
  // Top and bottom stay apart, or there would be nothing left to taper.
  const taperKeepsProportions = shape.taperKeepProportions === true;
  const taperPartner = (changed: number, before: number, partner: number) =>
    taperKeepsProportions ? Math.min(taperDimensionMax, Math.max(MIN_SHAPE_SIZE, partner * (changed / Math.max(MIN_SHAPE_SIZE, before)))) : partner;
  const taperProperties: ShapePropertyConfig[] = shapeIgnoresTaper ? [] : [
    {
      id: "topLength",
      label: t("prop.topLength"),
      value: taper.topDepth,
      min: MIN_SHAPE_SIZE,
      max: taperDimensionMax,
      onChange: (taperTopDepth) => onUpdate({ taperTopDepth, taperTopWidth: taperPartner(taperTopDepth, taper.topDepth, taper.topWidth), taperTopScale: undefined }),
    },
    {
      id: "topWidth",
      label: t("prop.topWidth"),
      value: taper.topWidth,
      min: MIN_SHAPE_SIZE,
      max: taperDimensionMax,
      onChange: (taperTopWidth) => onUpdate({ taperTopWidth, taperTopDepth: taperPartner(taperTopWidth, taper.topWidth, taper.topDepth), taperTopScale: undefined }),
    },
    {
      id: "bottomLength",
      label: t("prop.bottomLength"),
      value: taper.bottomDepth,
      min: MIN_SHAPE_SIZE,
      max: taperDimensionMax,
      onChange: (taperBottomDepth) => onUpdate({ taperBottomDepth, taperBottomWidth: taperPartner(taperBottomDepth, taper.bottomDepth, taper.bottomWidth), taperBottomScale: undefined }),
    },
    {
      id: "bottomWidth",
      label: t("prop.bottomWidth"),
      value: taper.bottomWidth,
      min: MIN_SHAPE_SIZE,
      max: taperDimensionMax,
      onChange: (taperBottomWidth) => onUpdate({ taperBottomWidth, taperBottomDepth: taperPartner(taperBottomWidth, taper.bottomWidth, taper.bottomDepth), taperBottomScale: undefined }),
    },
    {
      type: "toggle",
      id: "taperKeepProportions",
      label: t("inspector.keepProportions"),
      value: taperKeepsProportions,
      onChange: (keep) => onUpdate({ taperKeepProportions: keep || undefined }),
    },
  ];
  /*
   * Twist and lean take the same shapes taper does - shapeIgnoresTaper
   * already answers that question, so this reuses it rather than asking
   * shapeSupportsExtrudeDeform a second time for the same shape.
   */
  const twistProperties: ShapePropertyConfig[] = shapeIgnoresTaper ? [] : [
    {
      id: "extrudeTwist",
      label: t("prop.twist"),
      value: shape.extrudeTwist ?? 0,
      min: -720,
      max: 720,
      step: 1,
      onChange: (extrudeTwist) => onUpdate({ extrudeTwist }),
    },
    {
      id: "extrudeTopOffsetX",
      label: t("prop.widthOffset"),
      value: shape.extrudeTopOffsetX ?? 0,
      min: -80,
      max: 80,
      step: 0.5,
      onChange: (extrudeTopOffsetX) => onUpdate({ extrudeTopOffsetX }),
    },
    {
      id: "extrudeTopOffsetZ",
      label: t("prop.lengthOffset"),
      value: shape.extrudeTopOffsetZ ?? 0,
      min: -80,
      max: 80,
      step: 0.5,
      onChange: (extrudeTopOffsetZ) => onUpdate({ extrudeTopOffsetZ }),
    },
  ];
  /*
   * Slope along (slopeAlong.ts): the far end's height in millimetres and as an
   * angle, the side it goes down to and how much the top curves. The angle is
   * the straight line's from end to end, so it stays the same when only the
   * curve changes.
   */
  const slopeShown = shapeSupportsSlope(shape);
  const slopeSide = normalizeSlopeSide(shape.kind, shape.slopeSide);
  const slopeLength = slopeAlongWidth(slopeSide) ? shapeWidth(shape) : shapeDepth(shape);
  const slopeEndValue = slopeEndHeight(shape);
  const slopeFrom = normalizeSlopeFrom(shape.slopeFrom);
  // From the middle the angle is the line's from the middle to an end: over half the length.
  const slopeRun = slopeFrom === "middle" ? slopeLength / 2 : slopeLength;
  const slopeAngle = (Math.atan2(shape.height - slopeEndValue, Math.max(1e-6, slopeRun)) * 180) / Math.PI;
  const slopeMaxAngle = (Math.atan2(shape.height - Math.min(SLOPE_MIN_END, shape.height), Math.max(1e-6, slopeRun)) * 180) / Math.PI;
  const slopeProperties: ShapePropertyConfig[] = !slopeShown ? [] : [
    {
      type: "select",
      id: "slopeSide",
      label: t("prop.slopeSide"),
      value: slopeSide,
      options: slopeSidesFor(shape.kind).map((side) => ({ value: side, label: t(`slope.side.${side}`) })),
      onChange: (value) => onUpdate({ slopeSide: normalizeSlopeSide(shape.kind, value), slopeEnd: shape.slopeEnd ?? shape.height }),
    },
    {
      id: "slopeEnd",
      label: t("prop.slopeEnd"),
      value: slopeEndValue,
      min: Math.min(SLOPE_MIN_END, shape.height),
      max: shape.height,
      step: 0.1,
      hint: t("slope.endHint"),
      onChange: (slopeEnd) => onUpdate({ slopeEnd: Math.min(shape.height, Math.max(Math.min(SLOPE_MIN_END, shape.height), slopeEnd)), slopeSide: shape.slopeSide ?? slopeSide }),
    },
    {
      id: "slopeAngle",
      label: t("prop.slopeAngle"),
      value: Math.round(slopeAngle * 100) / 100,
      min: 0,
      max: Math.floor(slopeMaxAngle * 100) / 100,
      step: 0.5,
      onChange: (angle) => {
        const drop = Math.tan((Math.min(89.9, Math.max(0, angle)) * Math.PI) / 180) * slopeRun;
        onUpdate({ slopeEnd: Math.max(Math.min(SLOPE_MIN_END, shape.height), shape.height - drop), slopeSide: shape.slopeSide ?? slopeSide });
      },
    },
    {
      id: "slopeCurve",
      label: t("prop.slopeCurve"),
      value: Math.round(normalizeSlopeCurve(shape.slopeCurve) * 100),
      min: -100,
      max: 100,
      step: 1,
      hint: t("slope.curveHint"),
      onChange: (percent) => onUpdate({ slopeCurve: normalizeSlopeCurve(percent / 100), slopeEnd: shape.slopeEnd ?? shape.height, slopeSide: shape.slopeSide ?? slopeSide }),
    },
    {
      type: "select",
      id: "slopeFrom",
      label: t("prop.slopeFrom"),
      value: slopeFrom,
      hint: slopeFrom === "arch" ? t("slope.fromArchHint") : t("slope.fromHint"),
      options: [{ value: "end", label: t("slope.from.end") }, { value: "middle", label: t("slope.from.middle") }, { value: "arch", label: t("slope.from.arch") }],
      onChange: (value) => onUpdate({ slopeFrom: normalizeSlopeFrom(value), slopeEnd: shape.slopeEnd ?? shape.height, slopeSide: shape.slopeSide ?? slopeSide }),
    },
    {
      id: "sideDrop",
      label: t("prop.sideDrop"),
      value: Math.min(maxSideDrop(shape.height), Math.max(0, shape.sideDrop ?? 0)),
      min: 0,
      max: Math.floor(maxSideDrop(shape.height) * 100) / 100,
      step: 0.1,
      hint: t("slope.sideDropHint"),
      onChange: (sideDrop) => onUpdate({ sideDrop: Math.min(maxSideDrop(shape.height), Math.max(0, sideDrop)) }),
    },
    {
      id: "sideCurve",
      label: t("prop.sideCurve"),
      value: Math.round(normalizeSlopeCurve(shape.sideCurve) * 100),
      min: -100,
      max: 100,
      step: 1,
      hint: t("slope.sideCurveHint"),
      onChange: (percent) => onUpdate({ sideCurve: normalizeSlopeCurve(percent / 100) }),
    },
  ];
  const slopeDefaults: PropertyDefaultValues = new Map<string, number | string | boolean>([["slopeEnd", shape.height], ["slopeAngle", 0], ["slopeCurve", 0], ["sideDrop", 0], ["sideCurve", 0], ["slopeFrom", "end"]]);
  /*
   * Narrow along (slopeAlong.ts): seen from above, both long sides run in towards one
   * end - its width, where along the length it starts and how much the sides curve.
   */
  const narrowSide = normalizeSlopeSide(shape.kind, shape.narrowSide);
  const narrowFull = narrowCrossWidth({ ...shape, narrowSide });
  const narrowKeep = { narrowEnd: shape.narrowEnd ?? narrowFull, narrowSide: shape.narrowSide ?? narrowSide };
  const narrowShown = shapeSupportsNarrow(shape);
  const narrowProperties: ShapePropertyConfig[] = !narrowShown ? [] : [
    {
      type: "select",
      id: "narrowSide",
      label: t("prop.narrowSide"),
      value: narrowSide,
      options: slopeSidesFor(shape.kind).map((side) => ({ value: side, label: t(`slope.side.${side}`) })),
      onChange: (value) => {
        const side = normalizeSlopeSide(shape.kind, value);
        // The other axis has another full width: a narrowing that was set keeps its share of it.
        const full = narrowCrossWidth({ ...shape, narrowSide: side });
        const share = shape.narrowEnd === undefined ? 1 : narrowEndWidth({ ...shape, narrowSide }) / Math.max(1e-9, narrowFull);
        onUpdate({ narrowSide: side, narrowEnd: Math.round(full * share * 100) / 100 });
      },
    },
    {
      id: "narrowEnd",
      label: t("prop.narrowEnd"),
      // The body keeps a sliver of 0.01 mm at a point; the field shows the 0 that was typed.
      value: Math.min(narrowFull, Math.max(0, shape.narrowEnd ?? narrowFull)),
      min: 0,
      max: narrowFull,
      step: 0.1,
      hint: t("narrow.endHint"),
      onChange: (narrowEnd) => onUpdate({ ...narrowKeep, narrowEnd: Math.min(narrowFull, Math.max(0, narrowEnd)) }),
    },
    {
      id: "narrowStart",
      label: t("prop.narrowStart"),
      value: Math.round(normalizeNarrowStart(shape.narrowStart) * 100),
      min: 0,
      max: 95,
      step: 1,
      hint: t("narrow.startHint"),
      onChange: (percent) => onUpdate({ ...narrowKeep, narrowStart: normalizeNarrowStart(percent / 100) }),
    },
    {
      id: "narrowCurve",
      label: t("prop.slopeCurve"),
      value: Math.round(normalizeSlopeCurve(shape.narrowCurve) * 100),
      min: -100,
      max: 100,
      step: 1,
      hint: t("narrow.curveHint"),
      onChange: (percent) => onUpdate({ ...narrowKeep, narrowCurve: normalizeSlopeCurve(percent / 100) }),
    },
  ];
  const narrowDefaults: PropertyDefaultValues = new Map<string, number | string | boolean>([["narrowEnd", narrowFull], ["narrowStart", 0], ["narrowCurve", 0]]);
  // A linked object, alone or in a bundle, takes no deformation.
  if (holdsLink(shape)) return { taper, taperProperties: [], twistProperties: [], slopeShown: false, slopeProperties: [], slopeDefaults, narrowShown: false, narrowProperties: [], narrowDefaults };
  return { taper, taperProperties, twistProperties, slopeShown, slopeProperties, slopeDefaults, narrowShown, narrowProperties, narrowDefaults };
}
