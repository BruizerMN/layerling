/* When a held gesture must be dropped rather than started (lib/host/commandOrder.ts), and what a held press does (lib/heldGesture.ts). */
import { describe, expect, it, vi } from "vitest";
import { GestureHold, type HeldGesture } from "@/lib/heldGesture";
import { CommandOrder } from "@/lib/host/commandOrder";

function setup(owes = true) {
  const state = { document: 1, context: "top", selected: ["a"] as string[], done: 0, ready: () => {} };
  const queue = {
    owesEdits: owes,
    enqueue: <T,>(work: () => T) => Promise.resolve().then(work),
    rendered: () => Promise.resolve(),
    beforeGesture: () => ({ ready: new Promise<void>((resolve) => { state.ready = resolve; }), done: () => { state.done += 1; } }),
  };
  const order = new CommandOrder(() => queue, () => state.document, { get: () => state.selected, set: (ids) => { state.selected = [...ids]; } });
  return { state, order };
}

describe("a gesture's turn", () => {
  it("is not asked for when nothing is waiting", () => {
    const { order } = setup(false);
    expect(order.beforeGesture(["a"], () => "top")).toBeNull();
  });

  it.each([
    ["nothing changed", () => {}, true],
    ["the document was replaced", (s: ReturnType<typeof setup>["state"]) => { s.document = 2; }, false],
    ["the history view or an open group changed", (s: ReturnType<typeof setup>["state"]) => { s.context = "history"; }, false],
    ["something else was selected", (s: ReturnType<typeof setup>["state"]) => { s.selected = ["b"]; }, false],
  ])("when %s", async (_name, change, goes) => {
    const { state, order } = setup();
    const turn = order.beforeGesture(["a"], () => state.context)!;
    change(state);
    state.ready();
    expect(await turn.ready).toBe(goes);
  });
});

describe("a held press", () => {
  const press = () => ({ pointerId: 1, startX: 0, startY: 0, moved: false, last: null, released: null, start: vi.fn(() => true), move: vi.fn(), up: vi.fn(), click: vi.fn(), letGo: vi.fn() }) satisfies HeldGesture;
  const at = (clientX: number) => ({ clientX, clientY: 0, shiftKey: false, altKey: false });

  it("that is dropped gives its turn back and never starts", async () => {
    const hold = new GestureHold();
    const gesture = press();
    let ready = (_go: boolean) => {};
    const done = vi.fn();
    hold.wait(gesture, { ready: new Promise<boolean>((resolve) => { ready = resolve; }), done });
    expect(hold.drop()).toBe(true);
    ready(true);
    await Promise.resolve();
    expect([gesture.start.mock.calls.length, done.mock.calls.length]).toEqual([0, 1]);
  });

  it("whose target is gone gives its turn back without moving anything", async () => {
    const hold = new GestureHold();
    const gesture = { ...press(), start: vi.fn(() => false) };
    const done = vi.fn();
    hold.wait(gesture, { ready: Promise.resolve(true), done });
    hold.move(1, at(40));
    await Promise.resolve();
    expect([gesture.move.mock.calls.length, gesture.letGo.mock.calls.length, done.mock.calls.length, hold.active]).toEqual([0, 1, 1, false]);
  });

  it("replays the latest movement and the release, in that order", async () => {
    const hold = new GestureHold();
    const order: string[] = [];
    const gesture = { ...press(), move: vi.fn((p: { clientX: number }) => order.push(`move ${p.clientX}`)), up: vi.fn((p: { clientX: number }) => order.push(`up ${p.clientX}`)) };
    let ready = (_go: boolean) => {};
    hold.wait(gesture, { ready: new Promise<boolean>((resolve) => { ready = resolve; }), done: () => {} });
    hold.move(1, at(40));
    hold.move(1, at(70));
    hold.up(1, at(80), false);
    hold.move(1, at(500));
    ready(true);
    await Promise.resolve();
    expect(order).toEqual(["move 70", "up 80"]);
  });
});
