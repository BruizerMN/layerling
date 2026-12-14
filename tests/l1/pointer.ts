/*
 * A hand on the 3D view. The REAL viewport runs over fakeGl.ts; here the page is given a size, the camera the viewport renders with is noted, and pointer events
 * are sent to the very elements a person's would reach: the view itself, and the handles drawn over it.
 */
import { vi } from "vitest";
import * as THREE from "three";
import { FakeRenderer } from "./fakeGl";

export const VIEW = { width: 800, height: 600 };
let camera: THREE.Camera | null = null;

/** Call before App.open. */
export function sizeTheView() {
  camera = null;
  vi.spyOn(FakeRenderer.prototype, "render").mockImplementation((function (_scene: unknown, used: THREE.Camera) { if ((used as THREE.PerspectiveCamera).isPerspectiveCamera || (used as THREE.OrthographicCamera).isOrthographicCamera) camera ??= used; }) as never);
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => VIEW.width });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => VIEW.height });
  Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: VIEW.width, bottom: VIEW.height, width: VIEW.width, height: VIEW.height, toJSON: () => ({}) }) as DOMRect;
  const captured = new WeakMap<Element, Set<number>>();
  Element.prototype.setPointerCapture = function (id: number) { (captured.get(this) ?? captured.set(this, new Set()).get(this)!).add(id); };
  Element.prototype.releasePointerCapture = function (id: number) { captured.get(this)?.delete(id); };
  Element.prototype.hasPointerCapture = function (id: number) { return captured.get(this)?.has(id) ?? false; };
}

/** Where a point of the scene is on the page, as the viewport's camera sees it. */
export function screenOf(x: number, y: number, z: number): { x: number; y: number } {
  if (!camera) throw new Error("the view has not rendered");
  camera.updateMatrixWorld();
  const at = new THREE.Vector3(x, y, z).project(camera);
  return { x: ((at.x + 1) / 2) * VIEW.width, y: ((1 - at.y) / 2) * VIEW.height };
}

export function pointer(target: Element, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", at: { x: number; y: number }, extra: MouseEventInit = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 0, buttons: type === "pointerup" ? 0 : 1, ...extra });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
  target.dispatchEvent(event);
}
