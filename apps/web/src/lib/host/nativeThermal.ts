import { getHostBridge, subscribeToHostBridge, type HostBridge } from "@/lib/host/hostBridge";
import { requestHostAction } from "@/lib/host/nativeUi";
import type { ThermalBannerLevel, ThermalState } from "@/lib/host/hostProtocol";

/**
 * 053 (`thermal.v1`): how hot the Mac is, as the host last said it. Display only: the page never reads the sensor, restricts anything or guesses; before the host's first `thermal.state` (and
 * when the host does not grant the capability, so older apps and other hosts never send one) the state is null and the footer shows nothing.
 */
let current: ThermalState | null = null;
/** The banner the host wants shown now (the host owns the policy: dismissal, escalation, Presentation Mode); null: none. */
export type ThermalBanner = { level: ThermalBannerLevel; text: string };
let banner: ThermalBanner | null = null;
const listeners = new Set<() => void>();
let offBridge: (() => void) | null = null;
let started = false;

function set(next: ThermalState | null) {
  if (current === next) return;
  current = next;
  listeners.forEach((listener) => listener());
}
function setBanner(next: ThermalBanner | null) {
  if (banner?.level === next?.level && banner?.text === next?.text) return;
  banner = next;
  listeners.forEach((listener) => listener());
}

function attach(bridge: HostBridge | null) {
  offBridge?.();
  // A new connection knows nothing yet: the host sends the current state on connect.
  set(null);
  setBanner(null);
  offBridge = bridge
    ? bridge.onEvent((event) => {
        if (event.type === "thermal.state") set(event.payload.state);
        else if (event.type === "thermal.banner") setBanner(event.payload.level ? { level: event.payload.level, text: event.payload.text } : null);
      })
    : null;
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
export const getThermalBanner = (): ThermalBanner | null => banner;

/** Whether a click on the icon does anything: only while the host has a warning to show again. */
export const thermalBannerApplies = (state: ThermalState | null) => state === "serious" || state === "critical";

/** Asks the host to show its warning banner again (a no-op for the page itself). */
export function showThermalBanner(): boolean {
  return requestHostAction("thermalBannerShow");
}

/** The Dismiss button, and nothing else: the host decides what happens next (it sends `thermal.banner` null). */
export function dismissThermalBanner(): boolean {
  return requestHostAction("thermalBannerDismiss");
}

/** For tests. */
export function resetThermalForTests() { current = null; banner = null; listeners.clear(); offBridge?.(); offBridge = null; started = false; }
