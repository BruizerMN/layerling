/* The supervisor: a worker that answers, one that stalls in the middle of an operation, one that dies, and a save called off. */
import { describe, expect, it, vi } from "vitest";
import { BUILD_ID } from "@/lib/buildStamp";
import { compileOwnPublication } from "@/lib/lso/ownPublication";
import { reviveVersions, shapeTexts, type PublicationResponse } from "@/lib/lso/publicationMessages";
import { HELLO_BUDGET_MS, type PublicationWorker } from "@/lib/lso/publicationWorker";
import { PublishedVersion } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";
import { instance, version } from "./fixtures";

const builder = { create: () => { throw new Error("the page must not build"); }, dispose: () => undefined, coloursUnavailable: () => false };
const box = () => [{ id: "a", name: "A", kind: "box" } as unknown as WorkplaneShape];

function fake(behaviour: (worker: PublicationWorker) => void) {
  const worker: PublicationWorker & { terminated: number; posted: unknown[] } = {
    terminated: 0, posted: [], onmessage: null, onerror: null, onmessageerror: null,
    postMessage(message: unknown) { this.posted.push(message); behaviour(this); },
    terminate() { this.terminated += 1; },
  };
  const spawn = () => {
    queueMicrotask(() => worker.onmessage?.({ data: { type: "build", build: BUILD_ID } } as MessageEvent));
    return worker;
  };
  return { worker, spawn };
}

const run = (spawn: () => PublicationWorker, extra: { budgetMs?: number; signal?: AbortSignal } = {}) =>
  compileOwnPublication(box(), builder, { spawn, assetBase: "http://test.invalid/", ...extra });

describe("compiling in a disposable worker", () => {
  it("takes the worker's answer and terminates it", async () => {
    const made = await version([{ at: [0, 0, 0], size: [10, 10, 10] }]);
    const answer: PublicationResponse = { type: "done", record: made.record(), positions: made.geometry.positions, normals: made.geometry.normals, appearance: made.appearance };
    const { worker, spawn } = fake((w) => queueMicrotask(() => w.onmessage?.({ data: answer } as MessageEvent)));
    const result = await run(spawn);
    expect(result.publication).toBeInstanceOf(PublishedVersion);
    expect(result.publication!.publishedContentHash).toBe(made.publishedContentHash);
    expect(worker.terminated).toBe(1);
  });

  it("does not wait out the whole budget for a worker that never says it is there", async () => {
    vi.useFakeTimers();
    try {
      const silent = { onmessage: null, onerror: null, onmessageerror: null, postMessage: vi.fn(), terminate: vi.fn() } as unknown as PublicationWorker;
      const result = run(() => silent, { budgetMs: 30_000 });
      await vi.advanceTimersByTimeAsync(HELLO_BUDGET_MS + 1);
      expect(await result).toEqual({ publication: null, omitted: "failed" });
      expect(silent.terminate).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("kills a worker that stalls and saves without a publication", async () => {
    vi.useFakeTimers();
    try {
      const { worker, spawn } = fake(() => undefined);
      const result = run(spawn, { budgetMs: 1000 });
      await vi.advanceTimersByTimeAsync(999);
      expect(worker.terminated).toBe(0);
      await vi.advanceTimersByTimeAsync(2);
      expect(await result).toEqual({ publication: null, omitted: "timeout" });
      expect(worker.terminated).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["answers that it failed", (w: PublicationWorker) => w.onmessage?.({ data: { type: "failed", message: "x" } } as MessageEvent)],
    ["dies", (w: PublicationWorker) => w.onerror?.({ preventDefault() {} } as ErrorEvent)],
    ["cannot be read", (w: PublicationWorker) => w.onmessageerror?.({} as MessageEvent)],
  ])("reports a failure when the worker %s", async (_label, behaviour) => {
    const { worker, spawn } = fake((w) => queueMicrotask(() => behaviour(w)));
    expect(await run(spawn)).toEqual({ publication: null, omitted: "failed" });
    expect(worker.terminated).toBe(1);
  });

  it("reports a failure when no worker can be started", async () => {
    expect(await run(() => { throw new Error("no workers"); })).toEqual({ publication: null, omitted: "failed" });
  });

  it("is terminated when the save is called off", async () => {
    const save = new AbortController();
    const { worker, spawn } = fake(() => queueMicrotask(() => save.abort()));
    await expect(run(spawn, { signal: save.signal })).rejects.toThrow("cancelled");
    expect(worker.terminated).toBe(1);
  });

  it("gets its linked versions back as versions, and the texts its typefaces are needed for", async () => {
    const made = await version([{ at: [0, 0, 0], size: [10, 10, 10] }]);
    const shapes = [instance(made, { id: "i" }), { id: "g", name: "Group", groupedShapes: [instance(made, { id: "j" })] } as unknown as WorkplaneShape, { id: "t", text: "窓" } as unknown as WorkplaneShape];
    const cloned = structuredClone(shapes);
    const revived = reviveVersions(cloned);
    const first = revived[0].linked!.version;
    expect(first).toBeInstanceOf(PublishedVersion);
    expect(revived[1].groupedShapes![0].linked!.version).toBe(first);
    expect(first.record()).toEqual(made.record());
    expect(shapeTexts(shapes)).toContain("窓");
  });
});
