/*
 * A plain Multicolour group keeps showing its separate parts until the merged body's colours arrive. Found in review at 0.4.2: the note "on the way" was never
 * taken back, so after a colour change and Undo the group stayed in parts for good, and a colouring that failed left Isolation View waiting forever.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { asyncPartColorStats, configureAsyncPartColors, flushGroupDisplayMerges, groupDisplayStatus, setPartColorDocument } from "@/components/workplane/viewportShapeObjects";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { ColourRunner, RunnerFactory } from "@/lib/partColor/runners";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";
import { heldWorker, turns } from "./viewCheck";

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
}, 300_000);
afterEach(() => configureAsyncPartColors({ enabled: false }));

/** A plain group (no holes, nothing stored) in Multicolour; `shift` keeps one test's content apart from another's. */
let made = 0;
function plainGroup(): WorkplaneShape {
  const shift = (made += 1) * 0.17;
  return {
    ...primitive(`plain-${made}`, "box", { width: 30, depth: 20, height: 20 }), groupOperation: "group", multicolor: true,
    groupedShapes: [primitive(`a-${made}`, "box", { color: "#ff0000", x: -5, width: 20, depth: 20, height: 20 }), primitive(`b-${made}`, "box", { color: "#0000ff", x: 5 + shift, width: 20, depth: 20, height: 20 })],
  } as WorkplaneShape;
}
/** Look, let the merge be made, look again. */
const look = async (shape: WorkplaneShape) => {
  groupDisplayStatus(shape);
  flushGroupDisplayMerges();
  await turns();
  return groupDisplayStatus(shape);
};

describe("the colours of a plain Multicolour group", () => {
  it("arrive after a change of colour and its Undo, both made while colours were on the way", async () => {
    const worker = heldWorker();
    configureAsyncPartColors({ enabled: true, runner: worker.factory, fallback: worker.factory });
    setPartColorDocument(() => "one");
    const first = plainGroup();
    const recoloured = { ...first, groupedShapes: [{ ...first.groupedShapes![0], color: "#00ff00" }, first.groupedShapes![1]] };
    expect(await look(first)).toBe("pending");
    expect(await look(recoloured)).toBe("pending");
    while (worker.answer()) await turns();
    expect(await look(first)).toBe("pending"); // Undo: the same objects again, whose colours were given up
    expect(asyncPartColorStats()!.active + asyncPartColorStats()!.queued).toBeGreaterThan(0);
    while (worker.answer()) await turns();
    expect(await look(first)).toBe("ready");
  });

  it("are reported unavailable when they cannot be worked out, not awaited for ever", async () => {
    const failing: RunnerFactory = (events) => ({ kind: "worker", start: (id) => void setTimeout(() => events.failed?.(id, "no"), 0), cancel: () => {}, dispose: () => {} }) as ColourRunner;
    configureAsyncPartColors({ enabled: true, runner: failing, fallback: failing });
    setPartColorDocument(() => "one");
    const shape = plainGroup();
    await look(shape);
    for (let index = 0; index < 20; index += 1) await turns();
    expect(await look(shape)).toBe("unavailable");
  });
});
