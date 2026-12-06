/**
 * L1-4 family 2: what the commands that change the PROPERTIES OF A SELECTION decide, as plain functions of the document as it is
 * now and the ids selected now (never of a render). The editor hands each one to `editShapes`, which commits it, or not, through
 * the same checks as every other command (lib/document/commandRules.ts).
 *
 * These are the rules the editor already had, gathered in one place: a selection that holds a locked object takes none of them; a
 * part with Lock Properties (or a group holding one) takes neither Solid/Hole nor colour; nothing selected is a refusal with
 * a hint; a command that would change nothing is `null` (no step, no notice, nothing interrupted).
 */
import { canToggleGroupColors, colorForParts, groupShowsPartColors } from "@/lib/groupColors";
import { nextSelectionTransparency } from "@/lib/selectionTransparency";
import { holdsShapeLock } from "@/lib/shapeLock";
import { canonicalizeShape, isNonSolidShape, withHoleMode } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/** Why a property command did nothing, as the key of the notice the person reads. */
export type PropertyRefusal = "selectFirst" | "objectLocked" | "shapeLockRefused" | "multicolorNeedsGroup";
export type PropertyMessage = { key: "status.selectionToHole" | "status.selectionToSolid" | "status.selectionTransparent" | "status.selectionOpaque" | "status.selectionMulticolor" | "status.selectionOneColor" | "status.selectionColored"; params?: Record<string, number> };
export type PropertyPlan = { shapes: WorkplaneShape[]; message: PropertyMessage } | { refused: PropertyRefusal } | null;

/** The objects of `current` that are selected, in the document's order. */
export function selectedOf(current: readonly WorkplaneShape[], selected: readonly string[]): WorkplaneShape[] {
  const ids = new Set(selected);
  return current.filter((shape) => ids.has(shape.id));
}

/** Nothing selected, or an object with Lock Object among them (always); or one that holds Lock Properties (unless `allowShapeLock`). */
function selectionRefusal(chosen: readonly WorkplaneShape[], allowShapeLock: boolean): PropertyRefusal | null {
  if (chosen.length === 0) return "selectFirst";
  if (chosen.some((shape) => shape.locked)) return "objectLocked";
  if (!allowShapeLock && chosen.some(holdsShapeLock)) return "shapeLockRefused";
  return null;
}

/**
 * Whether two versions of an object agree on everything these commands set: Solid/Hole, transparency, multicolour and colour, in the object and in its parts.
 * A flag that is false and one that is missing are the same (`{ hole: false }` is what a command writes on a solid that never had the key).
 */
export function samePropertyState(a: WorkplaneShape, b: WorkplaneShape): boolean {
  if (Boolean(a.hole) !== Boolean(b.hole) || Boolean(a.transparent) !== Boolean(b.transparent) || Boolean(a.multicolor) !== Boolean(b.multicolor) || a.color !== b.color) return false;
  const parts = a.groupedShapes ?? [];
  const others = b.groupedShapes ?? [];
  return parts.length === others.length && parts.every((part, index) => samePropertyState(part, others[index]));
}

/** The scene with `change` applied to the objects it names; the shape itself where nothing these commands set differs, so that no change stays no change. */
function mapSelected(current: readonly WorkplaneShape[], ids: ReadonlySet<string>, change: (shape: WorkplaneShape) => WorkplaneShape): WorkplaneShape[] {
  return current.map((shape) => {
    if (!ids.has(shape.id)) return shape;
    const next = change(shape);
    return samePropertyState(shape, next) ? shape : next;
  });
}

const changed = (before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]) => after.some((shape, index) => shape !== before[index]);

/** Solid or Hole (the S and H keys, the context menu, the selection panel). */
export function holeModePlan(current: readonly WorkplaneShape[], selected: readonly string[], hole: boolean): PropertyPlan {
  const chosen = selectedOf(current, selected);
  const refusal = selectionRefusal(chosen, false);
  if (refusal) return { refused: refusal };
  const ids = new Set(chosen.map((shape) => shape.id));
  const shapes = mapSelected(current, ids, (shape) => withHoleMode(shape, hole));
  return changed(current, shapes) ? { shapes, message: { key: hole ? "status.selectionToHole" : "status.selectionToSolid" } } : null;
}

/** The T key: every selected part see-through, or, when any already is, every part opaque. Lock Properties does not hold it back. */
export function transparencyPlan(current: readonly WorkplaneShape[], selected: readonly string[]): PropertyPlan {
  const chosen = selectedOf(current, selected);
  const refusal = selectionRefusal(chosen, true);
  if (refusal) return { refused: refusal };
  const eligible = chosen.filter((shape) => !isNonSolidShape(shape));
  const transparent = nextSelectionTransparency(eligible);
  if (transparent === null) return null;
  const ids = new Set(eligible.map((shape) => shape.id));
  const shapes = mapSelected(current, ids, (shape) => (!shape.locked && !shape.hole ? { ...shape, transparent: transparent || undefined } : shape));
  return changed(current, shapes) ? { shapes, message: { key: transparent ? "status.selectionTransparent" : "status.selectionOpaque" } } : null;
}

/** Shift+M: Multicolor for the selected groups, each part in its own colour, or one colour for the group. */
export function multicolorPlan(current: readonly WorkplaneShape[], selected: readonly string[]): PropertyPlan {
  const chosen = selectedOf(current, selected);
  const refusal = selectionRefusal(chosen, true);
  if (refusal) return { refused: refusal };
  const groups = chosen.filter((shape) => !shape.locked && canToggleGroupColors(shape));
  if (groups.length === 0) return { refused: "multicolorNeedsGroup" };
  // If every group shows its parts' colours, switch to one colour; otherwise to the parts' colours.
  const multicolor = !groups.every((shape) => groupShowsPartColors(shape));
  const ids = new Set(groups.map((shape) => shape.id));
  const shapes = mapSelected(current, ids, (shape) => ({ ...shape, multicolor }));
  return changed(current, shapes) ? { shapes, message: { key: multicolor ? "status.selectionMulticolor" : "status.selectionOneColor" } } : null;
}

/** One colour for every selected part; a group shows it whole, and a hole becomes a solid of that colour. */
export function colorPlan(current: readonly WorkplaneShape[], selected: readonly string[], color: string): PropertyPlan {
  const chosen = selectedOf(current, selected);
  const refusal = selectionRefusal(chosen, false);
  if (refusal) return { refused: refusal };
  const ids = new Set(chosen.filter((shape) => !isNonSolidShape(shape)).map((shape) => shape.id));
  const shapes = mapSelected(current, ids, (shape) => {
    const solid = withHoleMode(shape, false, colorForParts(shape, color));
    return canonicalizeShape({ ...solid, color, ...(canToggleGroupColors(solid) ? { multicolor: false } : {}) });
  });
  return changed(current, shapes) ? { shapes, message: { key: "status.selectionColored", params: { count: chosen.length } } } : null;
}

/** For `updateShapesTogether` and the font command: the refusal the selection alone decides (an empty selection is not one). */
export function selectionHoldRefusal(current: readonly WorkplaneShape[], selected: readonly string[]): PropertyRefusal | null {
  const chosen = selectedOf(current, selected);
  if (chosen.some((shape) => shape.locked)) return "objectLocked";
  if (chosen.some(holdsShapeLock)) return "shapeLockRefused";
  return null;
}

const PROPERTY_PATCH_KEYS: ReadonlySet<string> = new Set(["hole", "transparent", "multicolor", "color"]);
/** Whether a patch that asks only for these properties changes none of them (the Inspector's Solid/Hole row set to what it already is). */
export function propertyPatchChangesNothing(before: WorkplaneShape, after: WorkplaneShape, patch: Record<string, unknown>): boolean {
  return Object.keys(patch).every((key) => PROPERTY_PATCH_KEYS.has(key)) && samePropertyState(before, after);
}
