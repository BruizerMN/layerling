/**
 * How the page starts: colouring behind the view unless the diagnostic switch says otherwise, or there is no Worker.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const KEY = "layerling.partColors.synchronous";
const startedWith = async ({ worker, stored, broken }: { worker: boolean; stored?: string; broken?: boolean }) => {
  vi.resetModules();
  vi.stubGlobal("Worker", worker ? class {} : undefined);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (broken) throw new Error("storage is not available");
      return key === KEY ? stored ?? null : null;
    },
  });
  return (await import("@/components/workplane/viewportShapeObjects")).partColorDiagnostics().enabled;
};
afterEach(() => vi.unstubAllGlobals());

describe("how Multicolor colouring starts", () => {
  it("behind the view when nothing is stored", async () => expect(await startedWith({ worker: true })).toBe(true), 120_000);
  it("during the draw with the escape hatch set, as text or as a boolean preference", async () => {
    expect(await startedWith({ worker: true, stored: "1" })).toBe(false);
    expect(await startedWith({ worker: true, stored: "true" })).toBe(false);
  }, 120_000);
  it("behind the view with any other stored value", async () => {
    expect(await startedWith({ worker: true, stored: "0" })).toBe(true);
    expect(await startedWith({ worker: true, stored: "false" })).toBe(true);
  }, 120_000);
  it("behind the view when storage cannot be read", async () => expect(await startedWith({ worker: true, broken: true })).toBe(true), 120_000);
  it("during the draw where there is no Worker", async () => expect(await startedWith({ worker: false })).toBe(false), 120_000);
  it("the old development key decides nothing", async () => {
    vi.resetModules();
    vi.stubGlobal("Worker", class {});
    vi.stubGlobal("localStorage", { getItem: (key: string) => (key === "layerling.dev.asyncPartColors" ? "0" : null) });
    expect((await import("@/components/workplane/viewportShapeObjects")).partColorDiagnostics().enabled).toBe(true);
  }, 120_000);
});
