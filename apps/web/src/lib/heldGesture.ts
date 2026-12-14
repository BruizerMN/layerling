/*
 * Gesture ordering (0.5.0): a press that must wait for what was typed before it. The press is kept, its movement noted, and the gesture starts on the very thing
 * that was pressed (never looked up again from the screen: it may have moved). A press let go without having moved is a click, and never waits.
 */
import { dragHasStarted } from "@/lib/dragStart";
import type { GestureTurn } from "@/lib/host/commandOrder";

export type HeldPoint = { clientX: number; clientY: number; shiftKey: boolean; altKey: boolean };
export type HeldGesture = {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  last: HeldPoint | null;
  released: HeldPoint | null;
  /** Takes hold of what was pressed, as it is now. False when that is no longer possible. */
  start(): boolean;
  move(point: HeldPoint): void;
  up(point: HeldPoint): void;
  /** Let go without moving. */
  click(): void;
  /** Gives the pointer and the camera back. */
  letGo(): void;
};

export class GestureHold {
  private held: HeldGesture | null = null;
  private done: () => void = () => {};

  get active() {
    return this.held !== null;
  }

  wait(gesture: HeldGesture, turn: GestureTurn) {
    this.held = gesture;
    this.done = turn.done;
    void turn.ready.then((go) => {
      if (this.held !== gesture) return;
      this.held = null;
      try {
        if (!go || !gesture.start()) {
          gesture.letGo();
          return;
        }
        if (gesture.moved && gesture.last) gesture.move(gesture.last);
        if (gesture.released) gesture.up(gesture.released);
      } finally {
        turn.done();
      }
    });
  }

  /** True when the movement belongs to a press that is waiting (a handle's own element does not say which pointer: null). */
  move(pointerId: number | null, point: HeldPoint): boolean {
    const held = this.held;
    if (!held || (pointerId !== null && held.pointerId !== pointerId)) return false;
    if (held.released) return true;
    held.moved ||= dragHasStarted(held.startX, held.startY, point.clientX, point.clientY);
    held.last = point;
    return true;
  }

  /** True when the release belongs to a press that is waiting. */
  up(pointerId: number, point: HeldPoint, cancelled: boolean): boolean {
    const held = this.held;
    if (!held || held.pointerId !== pointerId) return false;
    if (cancelled) {
      this.drop();
    } else if (!held.moved) {
      this.held = null;
      this.done();
      held.letGo();
      held.click();
    } else {
      held.released ??= point;
    }
    return true;
  }

  /** Escape, a lost window, a cancelled pointer: what was waiting never happens. True when something was waiting. */
  drop(): boolean {
    const held = this.held;
    if (!held) return false;
    this.held = null;
    this.done();
    held.letGo();
    return true;
  }
}
