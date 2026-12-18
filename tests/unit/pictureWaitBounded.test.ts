import { describe, expect, it } from "vitest";
import { waitForPictureColours } from "@/lib/pictureColours";

const base = { changed: () => false, cancelled: () => false, progress: () => undefined, pause: async () => undefined };

describe("waitForPictureColours (053: bounded, and waits for the geometry worker)", () => {
  it("gives up after the time it was given, saying so", async () => {
    let clock = 0;
    const result = await waitForPictureColours({ ...base, colours: () => ({ pending: 2, failed: 0 }), timeoutMs: 1000, now: () => (clock += 400) });
    expect(result).toEqual({ outcome: "timeout" });
  });
  it("is not ready while the geometry worker is busy, and ready the moment both are done", async () => {
    let busy = 3;
    const result = await waitForPictureColours({ ...base, colours: () => ({ pending: 0, failed: 0 }), geometryBusy: () => busy-- > 0, timeoutMs: 60_000 });
    expect(result).toEqual({ outcome: "ready" });
    expect(busy).toBeLessThan(0);
  });
  it("without a limit it waits as before", async () => {
    let pending = 3;
    const result = await waitForPictureColours({ ...base, colours: () => ({ pending: pending--, failed: 0 }) });
    expect(result).toEqual({ outcome: "ready" });
  });
  it("a colour failure is still reported once nothing is pending", async () => {
    expect(await waitForPictureColours({ ...base, colours: () => ({ pending: 0, failed: 2 }) })).toEqual({ outcome: "failed", count: 2 });
  });
});
