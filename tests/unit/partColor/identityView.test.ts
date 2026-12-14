/**
 * The page-level naming of the document (`setPartColorDocument`) against a real viewport draw: the step from "no name" to a
 * name gives waiting targets that name; no later naming does, whatever the context.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { asyncPartColorStats, configureAsyncPartColors, rebuildShapes, setPartColorDocument } from "@/components/workplane/viewportShapeObjects";
import { disposeChildren, type ThreeState } from "@/components/workplane/ViewportOverlays";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { slicedRunner } from "@/lib/partColor/runners";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";
import { group } from "./harness";
import { heldWorker, turns, viewState } from "./viewCheck";

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
}, 300_000);

let view: ThreeState;
let made = 0;
afterEach(() => { disposeChildren(view.shapeLayer); configureAsyncPartColors({ enabled: false }); });

async function cut(name: string): Promise<WorkplaneShape> {
  const shift = (made += 1) * 0.11;
  return { ...(await group([
    primitive(`${name}-a`, "box", { color: "#ff0000", width: 20, depth: 20, height: 20 }),
    primitive(`${name}-b`, "box", { color: "#0000ff", x: 10 + shift, width: 20, depth: 20, height: 20 }),
    primitive(`${name}-h`, "box", { hole: true, x: 5, width: 4, depth: 60, height: 4, elevation: 8 }),
  ], name)), name };
}
const start = () => {
  const worker = heldWorker();
  view = viewState();
  configureAsyncPartColors({ enabled: true, runner: worker.factory, fallback: slicedRunner() });
  return worker;
};
const draw = async (shapes: WorkplaneShape[]) => { rebuildShapes(view, shapes, []); await turns(); };
const answerAll = async (worker: ReturnType<typeof heldWorker>) => { while (worker.answer()) await turns(); };

// The module starts with no document named; these run in order in one module instance.
describe("naming the document of the page", () => {
  it("the first naming gives the objects drawn before it that name: delivered, not rejected", async () => {
    const worker = start();
    const shapes = [await cut("A"), await cut("B")];
    await draw(shapes); // drawn in the viewport's mount effect: no name yet
    setPartColorDocument(() => "1:0");
    await answerAll(worker);
    expect(asyncPartColorStats()).toMatchObject({ delivered: 2, rejectedStale: 0, adopted: 2 });
  });

  it("a replacement after the naming still rejects what was asked under the old name", async () => {
    const worker = start();
    const shapes = [await cut("C")];
    await draw(shapes);
    setPartColorDocument(() => "1:1"); // named already: a naming from here on adopts nothing
    await draw(shapes);
    setPartColorDocument(() => "1:2"); // the document replaced while the colours are on the way
    await answerAll(worker);
    expect(asyncPartColorStats()).toMatchObject({ delivered: 0, rejectedStale: 1, adopted: 0 });
  });

  it("a remount with another store (another name) takes over no object of the first", async () => {
    const worker = start();
    const shapes = [await cut("D")];
    await draw(shapes);
    setPartColorDocument(() => "1:3");
    await draw(shapes);
    disposeChildren(view.shapeLayer); // the viewport unmounts: its objects let go
    view = viewState();
    setPartColorDocument(() => "2:0"); // a new editor, a new store
    const again = [await cut("E")];
    await draw(again);
    await answerAll(worker);
    expect(asyncPartColorStats()!.adopted).toBe(0);
    expect(asyncPartColorStats()!.delivered).toBeGreaterThanOrEqual(1);
  });
});
