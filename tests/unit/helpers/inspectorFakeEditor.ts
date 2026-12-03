import { InspectorEngine, sameData, type InspectorEnv, type UpdateOutcome } from "@/lib/inspector/engine";
import { libraryShapeAssets, makeShapeFromAsset } from "@/lib/shapeCatalog";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/** An editor in miniature (test helper for the Inspector engine and bridge tests): the authoritative shapes, a selection the engine must never touch, history steps, the interaction hold and a timer queue. */
export class FakeEditor implements InspectorEnv {
  shapes: WorkplaneShape[];
  selected: string[];
  history: number[] = [];
  holdDepth = 0;
  holdStart: WorkplaneShape[] | null = null;
  /** What a drag is begun in (the selection, open groups ...). */
  context = "";
  cancelNotices = 0;
  proportionLock = false;
  timers: Array<{ at: number; fn: () => void; handle: number }> = [];
  now = 0;
  private next = 1;
  gestureWatchdogMs = 1000;
  constructor(shapes: WorkplaneShape[], selected: string[]) { this.shapes = shapes; this.selected = selected; }
  getShapes() { return this.shapes; }
  getWorkspace() { return DEFAULT_WORKPLANE_WORKSPACE; }
  getPositionAtEdge() { return false; }
  getUpdateContext() { return { proportionLock: this.proportionLock, resizeAnchor: null }; }
  snapStepMm() { return 0; }
  updateShape(id: string, patch: Partial<WorkplaneShape>): UpdateOutcome {
    const shape = this.shapes.find((s) => s.id === id);
    if (!shape) return { status: "refused", message: "gone" };
    if (shape.locked && Object.keys(patch).some((k) => k !== "locked" && k !== "name" && k !== "hidden")) return { status: "refused", message: "object locked" };
    const canonical = canonicalizeShape({ ...shape, ...patch } as WorkplaneShape);
    if (JSON.stringify(canonical) === JSON.stringify(shape)) return { status: "unchanged" };
    this.shapes = this.shapes.map((s) => (s.id === id ? canonical : s));
    if (this.holdDepth === 0) this.history.push(this.history.length + 1);
    return { status: "applied" };
  }
  holdInteraction(active: boolean) {
    if (active) { if (this.holdDepth === 0) this.holdStart = this.shapes; this.holdDepth = 1; return; }
    // as the editor: one step when the design differs from what it was when the hold began
    if (this.holdDepth === 1 && !sameData(this.holdStart, this.shapes)) this.history.push(this.history.length + 1);
    this.holdDepth = 0;
  }
  previewShape(base: WorkplaneShape, patch: Partial<WorkplaneShape>): { shape: WorkplaneShape } | { refused: string } {
    if (base.locked && Object.keys(patch).some((k) => k !== "locked" && k !== "name" && k !== "hidden")) return { refused: "object locked" };
    const canonical = canonicalizeShape({ ...base, ...patch } as WorkplaneShape);
    return { shape: JSON.stringify(canonical) === JSON.stringify(base) ? base : canonical };
  }
  writeShape(shape: WorkplaneShape) {
    if (this.holdDepth === 0 || !this.shapes.some((s) => s.id === shape.id)) return false;
    this.shapes = this.shapes.map((s) => (s.id === shape.id ? shape : s));
    return true;
  }
  gestureContext() { return this.context; }
  noteGestureCancelled() { this.cancelNotices += 1; }
  setTimeout(fn: () => void, ms: number) { const handle = this.next++; this.timers.push({ at: this.now + ms, fn, handle }); return handle; }
  clearTimeout(handle: unknown) { this.timers = this.timers.filter((t) => t.handle !== handle); }
  advance(ms: number) { this.now += ms; const due = this.timers.filter((t) => t.at <= this.now); this.timers = this.timers.filter((t) => t.at > this.now); due.forEach((t) => t.fn()); }
  get(id: string) { return this.shapes.find((s) => s.id === id)!; }
}

export const make = (kind: string, id: string, extra: Partial<WorkplaneShape> = {}) => {
  const asset = libraryShapeAssets.find((a) => a.kind === kind)!;
  return { ...makeShapeFromAsset(asset), id, ...extra } as WorkplaneShape;
};
