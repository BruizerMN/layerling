import { getHostBridge, subscribeToHostBridge, type HostBridge } from "@/lib/host/hostBridge";
import { requestHostAction } from "@/lib/host/nativeUi";
import type { ThermalState } from "@/lib/host/hostProtocol";

/**
 * 053 (`thermal.v1`): how hot the Mac is, as the host last said it. Display only: the page never reads the sensor, restricts anything or guesses; before the host's first `thermal.state` (and
 * when the host does not grant the capability, so older apps and other hosts never send one) the state is null and the footer shows nothing.
 */
let current: ThermalState | null = null;
const listeners = new Set<() => void>();
let offBridge: (() => void) | null = null;
let started = false;

function set(next: ThermalState | null) {
  if (current === next) return;
  current = next;
  listeners.forEach((listener) => listener());
}

function attach(bridge: HostBridge | null) {
  offBridge?.();
  // A new connection knows nothing yet: the host sends the current state on connect.
  set(null);
  offBridge = bridge ? bridge.onEvent((event) => { if (event.type === "thermal.state") set(event.payload.state); }) : null;
}

function ensureStarted() {
  if (started || typeof window === "undefined") return;
  started = true;
  attach(getHostBridge());
  subscribeToHostBridge(attach);
}

export function subscribeThermal(listener: () => void): () => void {
  ensureStarted();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const getThermalState = (): ThermalState | null => current;

/** Whether a click on the icon does anything: only while the host has a warning to show again. */
export const thermalBannerApplies = (state: ThermalState | null) => state === "serious" || state === "critical";

/** Asks the host to show its warning banner again (a no-op for the page itself). */
export function showThermalBanner(): boolean {
  return requestHostAction("thermalBannerShow");
}

/** For tests. */
export function resetThermalForTests() { current = null; listeners.clear(); offBridge?.(); offBridge = null; started = false; }
