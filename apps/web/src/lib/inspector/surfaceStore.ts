import { useSyncExternalStore } from "react";

/**
 * Page-side state of the native Inspector's overlay (Native Inspector, Stage 1b): which of the Inspector's contexts the HOST presents (the page then renders nothing for them:
 * one owner per context, never both), whether a tool owns the view, and where the dock is. Browser edition: nothing sets any of it, so nothing changes there.
 */
export const SURFACE_HANDLES = ["tabs", "project", "empty", "tool", "nested", "multi", "object"] as const;
export type SurfaceHandle = (typeof SURFACE_HANDLES)[number];

export interface DockRect { x: number; y: number; width: number; height: number }

let handles: ReadonlySet<SurfaceHandle> = new Set();
let blocked = false;
let dock: DockRect | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function getSurfaceHandles(): ReadonlySet<SurfaceHandle> {
  return handles;
}
export function setSurfaceHandles(next: readonly SurfaceHandle[]) {
  const set = new Set(next);
  if (set.size === handles.size && [...set].every((handle) => handles.has(handle))) return;
  handles = set;
  notify();
}
export function useSurfaceHandles(): ReadonlySet<SurfaceHandle> {
  return useSyncExternalStore(subscribe, getSurfaceHandles, getSurfaceHandles);
}

/** The viewport says whether a tool (a split, a modifier, a tape mode) owns the view: one or several selected objects are then not inspectable. */
export function getToolBlocked(): boolean {
  return blocked;
}
export function setToolBlocked(next: boolean) {
  if (blocked === next) return;
  blocked = next;
  notify();
}

export function getDockRect(): DockRect | null {
  return dock;
}
export function setDockRect(next: DockRect | null) {
  const same = dock === next || (dock && next && dock.x === next.x && dock.y === next.y && dock.width === next.width && dock.height === next.height);
  if (same) return;
  dock = next;
  notify();
}

/** The host's changes to any of the above (the bridge listens: it republishes the surface). */
export function subscribeSurface(listener: () => void): () => void {
  return subscribe(listener);
}
