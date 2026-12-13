"use client";

import { useEffect, useRef } from "react";
import { setDockRect } from "@/lib/inspector/surfaceStore";
import { registerInspectorDock, useInspectorLayoutFlag, useInspectorVisible } from "@/lib/inspectorDock";

/**
 * The native Inspector's place in the Mac app: it reserves a panel's width at the right of the 3D view while the Inspector is shown, and
 * reports that rectangle to the host, which lays the native Inspector over it. The page draws nothing in it (Stage 5A). It exists in 3D editing only:
 * a sketch has its own tools and the full width. Focus mode hides it with the rest of the chrome.
 */
export function NativeInspectorDock({ geometry }: { geometry: boolean }) {
  const visible = useInspectorVisible();
  const shown = visible && geometry;
  const asideRef = useRef<HTMLElement | null>(null);
  useInspectorLayoutFlag(geometry);
  // Stage 1b: where the dock is, for the native Inspector that is laid over it (the host places its view from this rectangle; a hidden dock reports none).
  useEffect(() => {
    const node = asideRef.current;
    if (!shown || !node) {
      setDockRect(null);
      return;
    }
    const report = () => {
      const r = node.getBoundingClientRect();
      setDockRect(r.width > 0 && r.height > 0 ? { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) } : null);
    };
    report();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(report);
    observer?.observe(node);
    window.addEventListener("resize", report);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", report);
      setDockRect(null);
    };
  }, [shown]);
  // `enabled` is true for the whole native page, so the floating Inspector that follows the selection never comes back, also while a sketch is open.
  useEffect(() => {
    registerInspectorDock(true, null);
  }, []);
  useEffect(() => () => registerInspectorDock(false, null), []);
  if (!shown) return null;
  return (
    <aside className="native-inspector-dock" aria-label="Inspector" ref={asideRef}>
      <div className="native-inspector-tabs native-owned" aria-hidden="true" />
    </aside>
  );
}
