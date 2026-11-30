import { effectiveShownIds, type ViewIsolationState } from "@/lib/viewIsolation";
import { nestedIsolationSupport } from "@/lib/nestedIsolation";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Build 0138: what Workspace View Isolation shows right now, as a PURE function of the isolation state, the document's shapes and the readiness of display meshes (the viewport's cache, injected). Everything here follows the CURRENT
 * target on every call, so a delayed display result can never override a more recent target: there is nothing to cancel, a result that arrives for an earlier target simply is not asked about any more.
 *
 * Q5b (Bill): a nested group whose display mesh is not ready is NOT drawn from its unmerged parts (holes or intersecting solids would misrepresent it); the previous view stays until the mesh is ready and then the view changes in one
 * step (`pending`); if the mesh cannot be made, isolation says it is unavailable for that target and shows nothing in its place.
 */
export type IsolationView = {
  /** Live, persistently visible target objects (empty for a nested target or a hidden target). */
  shown: ReadonlySet<string>;
  /** Every live object that is isolated away (the dimming roots and the Workspace selection filter). */
  away: ReadonlySet<string>;
  /** The placed constituent for a nested target (drawn in the scene only), or null. */
  extras: WorkplaneShape[] | null;
  /** Why nothing, or less than expected, is shown (the bar's status); null when all is as expected. */
  status: string | null;
};
/** The same placed object gives the same one-element array, so the viewport sees no change when only something else in the document changed. */
const extrasCache = new WeakMap<WorkplaneShape, WorkplaneShape[]>();
const extrasOf = (placed: WorkplaneShape): WorkplaneShape[] => {
  let known = extrasCache.get(placed);
  if (!known) {
    known = [placed];
    extrasCache.set(placed, known);
  }
  return known;
};
export type IsolationResolution = { view: IsolationView | null; pending: boolean };
export type DisplayStatus = "ready" | "pending" | "unavailable";

export function resolveIsolationView(input: {
  state: ViewIsolationState;
  shapes: readonly WorkplaneShape[];
  displayStatus: (shape: WorkplaneShape) => DisplayStatus;
  previous: IsolationView | null;
}): IsolationResolution {
  const { state, shapes, displayStatus, previous } = input;
  const live = new Set(shapes.map((shape) => shape.id));
  const hidden = new Set(shapes.filter((shape) => shape.hidden).map((shape) => shape.id));
  const shown = effectiveShownIds(state, live, hidden);
  if (!shown) return { view: null, pending: false };
  let extras: WorkplaneShape[] | null = null;
  let status: string | null = null;
  if (state.nested) {
    const support = nestedIsolationSupport(shapes, state.nested);
    if (support.kind === "refused") status = `unavailable: ${support.reason}`;
    else {
      const display = displayStatus(support.placed);
      if (display === "pending") return { view: previous, pending: true };
      if (display === "unavailable") status = "unavailable: the display of this group could not be prepared faithfully";
      else extras = extrasOf(support.placed);
    }
  } else if (shown.size === 0) {
    status = "nothing to show: the isolated objects are hidden";
  }
  const away = new Set(shapes.filter((shape) => !shown.has(shape.id)).map((shape) => shape.id));
  return { view: { shown, away, extras, status }, pending: false };
}
