import { keepsProportionsForUpdate, keepsProportionsOnAxis } from "@/lib/keepProportions";
import { scaledHorizontalShapePatch } from "@/lib/scaleByPercent";
import { shapeDepth, shapeWidth, shapeWithParametricSource } from "@/lib/workplaneShapes";
import { MIN_SHAPE_SIZE, selectionFrameForShapes } from "@/components/workplane/viewportShapeObjects";
import { patchWithResizeAnchor, patchWithUniformHeightScale, selectionWorldYBounds, type ResizeAnchorMemory } from "@/components/workplane/viewportResize";
import type { ShapeInspectorUpdateOptions } from "@/components/workplane/ShapeInspector";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Build 0142: what the Inspector's `onUpdate` does to a patch before it reaches the editor, as pure functions (they were inline in `WorkplaneViewport`).
 * The React Inspector and the native bridge both go through `inspectorPatchFor`, so Keep Proportions and the resize anchor behave identically for either.
 * The two inputs that are not about the object (the proportion lock, a project setting, and the anchor of the last handle drag) are passed in.
 */

/**
 * Typing one measure with the proportion lock on: the other two follow by the
 * same factor. `patch` is what the inspector decided for the typed measure -
 * with all its shape-specific rules - and the remaining axes are scaled on top
 * of that, the bottom of the shape staying where it is.
 */
export function patchWithKeptProportions(
  shape: WorkplaneShape,
  patch: Partial<WorkplaneShape>,
  axis: ShapeInspectorUpdateOptions["resizeAxis"],
): Partial<WorkplaneShape> {
  if (!keepsProportionsOnAxis(shape, axis) || "x" in patch || "z" in patch || "elevation" in patch) return patch;
  const draft = { ...shape, ...patch } as WorkplaneShape;
  const before = axis === "width" ? shapeWidth(shape) : axis === "depth" ? shapeDepth(shape) : shape.height;
  const after = axis === "width" ? shapeWidth(draft) : axis === "depth" ? shapeDepth(draft) : draft.height;
  if (!(before > 0) || !(after > 0)) return patch;
  const factor = after / before;
  if (Math.abs(factor - 1) < 1e-6) return patch;
  const widthStep = factor * shapeWidth(shape) / Math.max(MIN_SHAPE_SIZE, shapeWidth(draft));
  const depthStep = factor * shapeDepth(shape) / Math.max(MIN_SHAPE_SIZE, shapeDepth(draft));
  const heightStep = factor * shape.height / Math.max(MIN_SHAPE_SIZE, draft.height);
  const horizontal = Math.abs(widthStep - 1) > 1e-6 || Math.abs(depthStep - 1) > 1e-6
    ? { ...patch, ...scaledHorizontalShapePatch(draft, widthStep, depthStep) }
    : patch;
  const frame = selectionFrameForShapes([shape], [shape.id]);
  if (!frame) return horizontal;
  return patchWithUniformHeightScale(shape, horizontal, heightStep, selectionWorldYBounds(frame).min);
}

/** The two things around an Inspector edit that are not about the edited object. */
export interface InspectorUpdateContext {
  /** Keep proportions (a project setting). */
  proportionLock: boolean;
  /** Where the last handle drag anchored a resize, so a typed size grows from the same side. */
  resizeAnchor: ResizeAnchorMemory | null;
}

/** The patch the editor receives for an Inspector edit of `shape`: the parametric source, Keep Proportions, then the resize anchor. */
export function inspectorPatchFor(shape: WorkplaneShape, patch: Partial<WorkplaneShape>, options: ShapeInspectorUpdateOptions | undefined, context: InspectorUpdateContext): Partial<WorkplaneShape> {
  // The Inspector counts in the original form; a turned body is rebuilt from it, so the anchor has to come from there too.
  const inspected = shapeWithParametricSource(shape);
  const resized = context.proportionLock && keepsProportionsForUpdate(inspected, options) ? patchWithKeptProportions(inspected, patch, options?.resizeAxis) : patch;
  return patchWithResizeAnchor(inspected, resized, options?.resizeAxis, context.resizeAnchor);
}
