import { describe, expect, it, vi } from "vitest";
import { SketchStore } from "@/lib/document/sketchStore";
import type { SketchProfile } from "@/types/layerling";

const profile = (n: number): SketchProfile => ({ points: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, x: i, z: 0 })), segments: [] });
const start = () => new SketchStore<string | null>({ profile: profile(0), history: [profile(0)], index: 0, activePointId: null, selection: null });

describe("sketch store", () => {
  it("a second addition builds on the first, with nothing rendered in between", () => {
    const store = start();
    const add = () => store.set("profile", (current) => profile(current.points.length + 1));
    add();
    add();
    expect(store.get().profile.points).toHaveLength(2);
  });

  it("changes several values together and tells subscribers once; no change tells nobody", () => {
    const store = start();
    const listener = vi.fn();
    store.subscribe(listener);
    const next = profile(1);
    store.change({ profile: next, history: [...store.get().history, next], index: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    store.change({ profile: next, index: 1 });
    store.set("activePointId", null);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("hands out one object per change, so a renderer can compare by identity", () => {
    const store = start();
    const before = store.get();
    expect(store.get()).toBe(before);
    store.set("activePointId", "p0");
    expect(store.get()).not.toBe(before);
    expect(before.activePointId).toBeNull();
  });

  it("an unsubscribed listener hears nothing more", () => {
    const store = start();
    const listener = vi.fn();
    store.subscribe(listener)();
    store.set("activePointId", "p0");
    expect(listener).not.toHaveBeenCalled();
  });
});
