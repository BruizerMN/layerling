"use client";

import { useSyncExternalStore } from "react";
import { readInspectorCards, writeInspectorCard } from "@/lib/inspectorCards";

/**
 * Which axes the viewport's rotation arrows stand on and turn about (0.5.4). Global, the default: the world's, whatever way the body is turned, so a
 * body built upright and one turned upright show the same arrows. Local: the body's own axes, as the arrows always were.
 *
 * It is a preference of the Inspector, like where X and Y are measured from: kept in this browser (the app's web storage), for every design, and never a
 * property of an object or a part of a document. Changing it moves no object, makes no history step and does not mark a design as changed. It only decides where the
 * arrows stand and which axis a drag of one of them turns about; the turn, its pivot and the angles that are stored are exactly as before.
 */
export type RotationFrame = "global" | "local";

const CARD = "rotationLocal";
const listeners = new Set<() => void>();
let cached: RotationFrame | null = null;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function getRotationFrame(): RotationFrame {
  cached ??= readInspectorCards(storage())[CARD] ? "local" : "global";
  return cached;
}

export function setRotationFrame(frame: RotationFrame) {
  if (getRotationFrame() === frame) return;
  cached = frame;
  writeInspectorCard(storage(), CARD, frame === "local");
  listeners.forEach((listener) => listener());
}

export function subscribeRotationFrame(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For tests: forget what was read, so the next read goes to storage again. */
export function resetRotationFrameCache() {
  cached = null;
  listeners.forEach((listener) => listener());
}

export function useRotationFrame(): RotationFrame {
  return useSyncExternalStore(subscribeRotationFrame, getRotationFrame, () => "global");
}
