import type { InspectorUpdateContext } from "@/lib/inspector/updatePatch";

/**
 * Build 0142: the two inputs of an Inspector edit that live in the viewport (the proportion lock and the anchor of the last handle drag). The viewport registers
 * how to read them; the native bridge reads them when an edit runs. Without a viewport (a test, a page before it mounts) the defaults apply: no lock, no anchor.
 */
let reader: (() => InspectorUpdateContext) | null = null;
let writer: ((locked: boolean) => void) | null = null;

/** `write` (Build 0147): how the Keep Proportions switch is changed (the viewport's own setter, which also remembers it). */
export function registerInspectorUpdateContext(next: (() => InspectorUpdateContext) | null, write?: (locked: boolean) => void): () => void {
  reader = next;
  writer = write ?? null;
  return () => {
    if (reader === next) {
      reader = null;
      writer = null;
    }
  };
}

export function writeInspectorProportionLock(locked: boolean) {
  writer?.(locked);
}

export function readInspectorUpdateContext(): InspectorUpdateContext {
  return reader ? reader() : { proportionLock: false, resizeAnchor: null };
}
