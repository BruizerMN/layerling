import { useEffect, useSyncExternalStore } from "react";
import { isTypingTarget } from "@/lib/editorKeyTargets";

/**
 * The Hand (053): while it is on, a plain left drag in the 3D view pans the camera and does nothing else (no selection, marquee, move or tool press). Camera state only: no document change,
 * no history, no dirty flag. Two ways in, both native-document only:
 *  - persistent: the Hand tool in the toolbar (`hand` in ribbon.state); Escape or choosing another tool puts it down;
 *  - temporary: Space held (like Illustrator), over whatever tool is active; released, the tool underneath is exactly as it was.
 * Shift + right drag and the middle button stay OrbitControls' own rules; the Hand only gives the plain left button the pan.
 */
let persistent = false;
let temporary = false;
let enabled = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const isHandActive = () => enabled && (persistent || temporary);
export const isHandPersistent = () => enabled && persistent;
export const isHandTemporary = () => enabled && temporary;
export const useHandActive = () => useSyncExternalStore(subscribe, isHandActive, () => false);
export const useHandPersistent = () => useSyncExternalStore(subscribe, isHandPersistent, () => false);

function apply() {
  if (typeof document !== "undefined") {
    if (isHandActive()) document.documentElement.dataset.hand = "on"; else delete document.documentElement.dataset.hand;
  }
  emit();
}
export function setHandPersistent(value: boolean) {
  if (persistent === value) return;
  persistent = value;
  apply();
}
function setHandTemporary(value: boolean) {
  if (temporary === value) return;
  temporary = value;
  apply();
}
/** The Space gesture ends (a host menu command or tool arrived, a sheet or popover may have eaten the key up). The persistent Hand is not touched. */
export function endHandTemporary() { setHandTemporary(false); }
/** Whether the Hand may exist at all (a native document in the 3D editor, not Presentation Mode or the history view); turning it off puts both ways down. */
export function setHandEnabled(value: boolean) {
  if (enabled === value) return;
  enabled = value;
  if (!value) { persistent = false; temporary = false; }
  apply();
}
/** For tests: everything back to rest. */
export function resetHandTool() {
  enabled = false; persistent = false; temporary = false;
  apply();
}

/** A control that takes Space itself (a button, link, switch, tab, menu item): the Hand leaves it alone. */
function takesSpace(target: EventTarget | null) {
  return target instanceof HTMLElement && (isTypingTarget(target) || target.closest("button, a[href], summary, [role='button'], [role='switch'], [role='tab'], [role='menuitem'], [role='checkbox'], [role='radio'], [role='slider']") !== null);
}

/**
 * Installs the Space gesture. `allowed()` says whether the Hand may start now (read at each press: 3D mode, no Presentation Mode, no history view). A key press, a pointer gesture already
 * running, a modifier, a text field or a control that takes Space itself never starts it. It ends on key up, when the window loses focus or is hidden, or when `allowed()` turns false.
 */
export function useHandSpaceKey(allowed: () => boolean) {
  useEffect(() => {
    // The buttons of the last pointer event seen: a gesture is running while one is held (a release outside the window is corrected by the next move).
    let held = 0;
    const pointer = (event: PointerEvent) => { held = event.type === "pointerup" || event.type === "pointercancel" ? 0 : event.buttons; };
    const key = (event: KeyboardEvent) => {
      if (event.key !== " " && event.code !== "Space") return;
      if (event.type === "keyup") { if (temporary) { event.preventDefault(); setHandTemporary(false); } return; }
      if (!enabled || !allowed() || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || takesSpace(event.target)) return;
      if (event.repeat) { if (temporary) event.preventDefault(); return; }
      if (held !== 0 || temporary) return;
      event.preventDefault();
      setHandTemporary(true);
    };
    const release = () => { held = 0; setHandTemporary(false); };
    const hidden = () => { if (document.visibilityState === "hidden") release(); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(type, pointer as EventListener, true);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.removeEventListener(type, pointer as EventListener, true);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", hidden);
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Whether this press is the Hand's: the plain left button of a mouse or pen while the Hand is on (Ctrl or Cmd keep their own camera rule; Shift turns the view, OrbitControls' own swap). */
export const handPanPress = (event: Pick<PointerEvent, "button" | "pointerType" | "ctrlKey" | "metaKey">) =>
  isHandActive() && event.button === 0 && event.pointerType !== "touch" && !event.ctrlKey && !event.metaKey;
