import { afterEach, describe, expect, it } from "vitest";
import { getRotationFrame, resetRotationFrameCache, setRotationFrame, subscribeRotationFrame } from "@/lib/rotationFrame";
import { INSPECTOR_CARDS_KEY } from "@/lib/inspectorCards";

// A page's storage in miniature.
function withStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  (globalThis as unknown as { window: unknown }).window = { localStorage: { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } } };
  resetRotationFrameCache();
  return data;
}
afterEach(() => { delete (globalThis as unknown as { window?: unknown }).window; resetRotationFrameCache(); });

describe("the rotation frame preference", () => {
  it("is Global until somebody chooses Local", () => {
    withStorage();
    expect(getRotationFrame()).toBe("global");
  });
  it("is kept with the Inspector's other cards in the app's web storage, not in a document", () => {
    const data = withStorage();
    setRotationFrame("local");
    expect(JSON.parse(data[INSPECTOR_CARDS_KEY])).toEqual({ rotationLocal: true });
    resetRotationFrameCache();
    expect(getRotationFrame()).toBe("local");
    setRotationFrame("global");
    expect(getRotationFrame()).toBe("global");
  });
  it("keeps what the position preference stored, and is read back after a reload", () => {
    withStorage({ [INSPECTOR_CARDS_KEY]: JSON.stringify({ positionAtEdge: true, rotationLocal: true }) });
    expect(getRotationFrame()).toBe("local");
    setRotationFrame("global");
    const raw = JSON.parse((globalThis as any).window.localStorage.getItem(INSPECTOR_CARDS_KEY));
    expect(raw).toEqual({ positionAtEdge: true, rotationLocal: false });
  });
  it("tells those who watch it, once for each change", () => {
    withStorage();
    let calls = 0;
    const off = subscribeRotationFrame(() => { calls += 1; });
    setRotationFrame("local"); setRotationFrame("local"); setRotationFrame("global");
    off(); setRotationFrame("local");
    expect(calls).toBe(2);
  });
});
