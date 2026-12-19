import { getHostBridge, subscribeToHostBridge, type HostBridge } from "@/lib/host/hostBridge";

/**
 * 0.5.4 (`ui.v1`): the host's confirmed Paste to Location sheet (`paste.location`: the three fields as typed). The editor registers one handler; without one nothing happens.
 */
type Fields = { x: string; y: string; z: string };
let handler: ((fields: Fields) => void) | null = null;
let offBridge: (() => void) | null = null;
let started = false;

function attach(bridge: HostBridge | null) {
  offBridge?.();
  offBridge = bridge ? bridge.onEvent((event) => { if (event.type === "paste.location") handler?.({ x: event.payload.x, y: event.payload.y, z: event.payload.z }); }) : null;
}

export function onNativePasteLocation(next: (fields: Fields) => void): () => void {
  if (!started && typeof window !== "undefined") {
    started = true;
    attach(getHostBridge());
    subscribeToHostBridge(attach);
  }
  handler = next;
  return () => { if (handler === next) handler = null; };
}
