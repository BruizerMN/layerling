/**
 * The viewport with the switch on, over its real code: edits, undo, deletion, replacement, Multicolor off and on, a
 * font arriving, nested changes, worker failure and the view going away, each while colours are still on the way.
 * After every step: what is on show has its own colours or none.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null, letters: 0 }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
vi.mock("@/lib/textFonts", async (original) => {
  const actual = await original<typeof import("@/lib/textFonts")>();
  return { ...actual, customFontRevision: (id: string | undefined) => actual.customFontRevision(id) + kernel.letters };
});

import { asyncPartColorStats, configureAsyncPartColors, flushGroupDisplayMerges, rebuildShapes, setPartColorDocument } from "@/components/workplane/viewportShapeObjects";
import { disposeChildren, type ThreeState } from "@/components/workplane/ViewportOverlays";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { partColorCache } from "@/lib/partColor/contentCache";
import { slicedRunner } from "@/lib/partColor/runners";
import { cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";
import { group } from "./harness";
import { bodyOf, check, heldWorker, turns, viewState } from "./viewCheck";

let made = 0;
/** A cut Multicolor group; `shift` makes its content different from every other's. */
async function cut(name: string, color = "#ff0000"): Promise<WorkplaneShape> {
  const shift = (made += 1) * 0.13;
  const shape = await group([
    primitive(`${name}-a`, "box", { color, width: 20, depth: 20, height: 20 }),
    primitive(`${name}-b`, "box", { color: "#0000ff", x: 10 + shift, width: 20, depth: 20, height: 20 }),
    primitive(`${name}-h`, "box", { hole: true, x: 5, width: 4, depth: 60, height: 4, elevation: 8 }),
  ], name);
  return { ...shape, name };
}

let worker: ReturnType<typeof heldWorker>;
let view: ThreeState;
let documentName = "one";
const draw = async (shapes: WorkplaneShape[], selected: string[] = []) => {
  rebuildShapes(view, shapes, selected);
  await turns();
  return check(view, shapes);
};
const answerAll = async () => {
  while (worker.answer()) await turns();
};

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
}, 300_000);

const start = () => {
  worker = heldWorker();
  view = viewState();
  documentName = "one";
  configureAsyncPartColors({ enabled: true, runner: worker.factory, fallback: slicedRunner() });
  setPartColorDocument(() => documentName);
};
afterEach(() => {
  disposeChildren(view.shapeLayer);
  configureAsyncPartColors({ enabled: false });
});

describe("colouring behind the view", () => {
  it("draws at once without colours and gets them when they arrive", async () => {
    start();
    const shapes = [await cut("A"), await cut("B")];
    expect(await draw(shapes)).toEqual({ A: "waiting", B: "waiting" });
    expect(asyncPartColorStats()).toMatchObject({ active: 1, queued: 1 });
    await answerAll();
    expect(await draw(shapes)).toEqual({ A: "coloured", B: "coloured" });
  });

  it("colours the selected object first", async () => {
    start();
    const shapes = [await cut("A"), await cut("B"), await cut("C")];
    await draw(shapes, [shapes[2].id]);
    worker.answer();
    await turns();
    expect(await draw(shapes, [shapes[2].id])).toEqual({ A: "waiting", B: "waiting", C: "coloured" });
  });

  it("repeated edits, then undo and redo: nothing stale is ever shown, and old states come back at once", async () => {
    start();
    const original = await cut("A");
    const versions = [original];
    for (const color of ["#00ff00", "#ffff00", "#ff00ff"]) versions.push({ ...original, groupedShapes: [{ ...original.groupedShapes![0], color }, ...original.groupedShapes!.slice(1)] });
    for (const version of versions) expect(await draw([version])).toEqual({ A: "waiting" });
    worker.answer(); // the answer for the first state, long superseded
    await turns();
    expect(await draw([versions[3]])).toEqual({ A: "waiting" });
    await answerAll();
    expect(await draw([versions[3]])).toEqual({ A: "coloured" });
    expect(await draw([versions[2]])).toEqual({ A: "waiting" }); // undo to a state never computed
    await answerAll();
    expect(await draw([versions[2]])).toEqual({ A: "coloured" });
    expect(await draw([versions[3]])).toEqual({ A: "coloured" }); // redo: known
    expect(asyncPartColorStats()!.queued).toBe(0);
  });

  it("an object deleted while its colours are worked out: the work is given up and the late answer ignored", async () => {
    start();
    const shapes = [await cut("A"), await cut("B")];
    await draw(shapes);
    expect(await draw([])).toEqual({});
    expect(asyncPartColorStats()).toMatchObject({ active: 0, queued: 0, cancelled: 2 });
    const entries = partColorCache.stats().entries;
    await answerAll();
    expect(partColorCache.stats().entries).toBe(entries);
    expect(asyncPartColorStats()!.delivered).toBe(0);
  });

  it("the document replaced or reopened while colours are on the way", async () => {
    start();
    const shapes = [await cut("A")];
    await draw(shapes);
    documentName = "two";
    const reopened = [JSON.parse(JSON.stringify(shapes[0])) as WorkplaneShape];
    expect(await draw(reopened)).toEqual({ A: "waiting" });
    await answerAll();
    expect(await draw(reopened)).toEqual({ A: "coloured" });
  });

  it("a result asked for under another document is not delivered to it", async () => {
    start();
    const shapes = [await cut("A")];
    await draw(shapes);
    documentName = "two"; // the same objects on show, as after a restore that keeps them
    worker.answer();
    await turns();
    expect(asyncPartColorStats()).toMatchObject({ delivered: 0, rejectedStale: 1 });
    expect(await draw(shapes)).toEqual({ A: "coloured" }); // asked again under the new name: the content is known
  });

  it("Multicolor switched off and on while colours are on the way", async () => {
    start();
    const shape = await cut("A");
    const off = { ...shape, multicolor: false };
    await draw([shape]);
    expect(await draw([off])).toEqual({});
    await answerAll();
    expect(await draw([off])).toEqual({});
    expect(await draw([shape])).toEqual({ A: "waiting" });
    await answerAll();
    expect(await draw([shape])).toEqual({ A: "coloured" });
  });

  it("a font's letters arriving while colours are on the way: the earlier result is not delivered", async () => {
    start();
    const base = await cut("A");
    const shape = { ...base, groupedShapes: [{ ...base.groupedShapes![0], font: "custom:test" }, ...base.groupedShapes!.slice(1)] };
    await draw([shape]);
    kernel.letters = 1;
    worker.answer();
    await turns();
    expect(asyncPartColorStats()).toMatchObject({ rejectedStale: 1, delivered: 0 });
    expect(await draw([shape])).toEqual({ A: "waiting" });
    await answerAll();
    expect(await draw([shape])).toEqual({ A: "coloured" });
    kernel.letters = 0;
  });

  it("a change inside a nested group while colours are on the way", async () => {
    start();
    const inner = await cut("inner");
    const outer = await group([inner, primitive("x", "box", { color: "#00aa00", x: 50, width: 20, depth: 20, height: 20 }), primitive("n", "box", { hole: true, x: 25, width: 80, depth: 3, height: 3, elevation: 4 })]);
    const first = { ...outer, name: "O" };
    await draw([first]);
    const nested = first.groupedShapes![0];
    const changed = { ...first, groupedShapes: [{ ...nested, groupedShapes: nested.groupedShapes!.map((part, index) => (index === 0 ? { ...part, color: "#222222" } : part)) }, ...first.groupedShapes!.slice(1)] };
    expect(await draw([changed])).toEqual({ O: "waiting" });
    await answerAll();
    expect(await draw([changed])).toEqual({ O: "coloured" });
  });

  it("copies wait for one computation and are all coloured by it", async () => {
    start();
    const shape = await cut("A");
    const copies = ["B", "C"].map((name) => ({ ...cloneWorkplaneShapeTreeWithFreshIds(shape, "copy"), name }));
    await draw([shape, ...copies]);
    expect(asyncPartColorStats()).toMatchObject({ active: 1, queued: 0 });
    await answerAll();
    expect(await draw([shape, ...copies])).toEqual({ A: "coloured", B: "coloured", C: "coloured" });
  });

  it("the worker failing and restarting", async () => {
    start();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const shapes = [await cut("A")];
    await draw(shapes);
    worker.crash();
    await turns();
    expect(await draw(shapes)).toEqual({ A: "waiting" });
    await answerAll();
    expect(await draw(shapes)).toEqual({ A: "coloured" });
    expect(asyncPartColorStats()!.crashes).toBe(1);
    warned.mockRestore();
  });

  it("the view going away (the window closing) gives up everything", async () => {
    start();
    await draw([await cut("A"), await cut("B")]);
    disposeChildren(view.shapeLayer);
    view.shapeRecords.clear();
    await turns();
    expect(asyncPartColorStats()).toMatchObject({ active: 0, queued: 0 });
    expect(partColorCache.stats().pinnedEntries).toBe(0);
  });

  it("a plain group in Multicolor keeps its separate parts until the merged body's colours are there", async () => {
    start();
    const parts = [primitive("p", "box", { color: "#ff0000", width: 20, depth: 20, height: 20 }), primitive("q", "box", { color: "#0000ff", x: 10.77, width: 20, depth: 20, height: 20 })];
    const { buildGroupedShapeFromSelection } = await import("@/lib/editorBooleans");
    const plain = { ...(await buildGroupedShapeFromSelection(parts, 100_000, { keepNestedGroups: true })).group!, multicolor: true, name: "P" };
    const merged = () => Boolean(bodyOf(view, plain.id)?.geometry.getAttribute("color"));
    await draw([plain]);
    flushGroupDisplayMerges();
    await turns();
    await draw([plain]);
    expect(merged()).toBe(false);
    flushGroupDisplayMerges(); // asking again and again must not queue again and again
    await draw([plain]);
    expect(asyncPartColorStats()).toMatchObject({ queued: 0, active: 1 });
    await answerAll();
    await draw([plain]);
    expect(merged()).toBe(true);
  });

  it.each([
    ["a bundle", { groupOperation: "bundle" as const }],
    ["a group drawn as its separate parts", { multicolor: true }],
  ])("a cut group inside %s gets its colours too", async (_name, over) => {
    start();
    const inner = await cut("inner");
    const outer = { id: `outer-${inner.id}`, name: "outer", kind: "mesh", color: "#999999", x: 0, z: 0, elevation: 0, size: 60, width: inner.width! + 40, depth: inner.depth!, height: inner.height, rotation: 0, groupedShapes: [{ ...inner, x: -20 }, primitive("side", "box", { x: 25, width: 10, depth: 10, height: 10, locked: true })], ...over } as unknown as WorkplaneShape;
    const innerColoured = () => {
      let found = false;
      view.shapeRecords.get(outer.id)!.object.traverse((node) => {
        if ((node as { geometry?: { getAttribute?: (n: string) => unknown } }).geometry?.getAttribute?.("color")) found = true;
      });
      return found;
    };
    rebuildShapes(view, [outer], []);
    await turns();
    expect(innerColoured()).toBe(false);
    await answerAll();
    rebuildShapes(view, [outer], []);
    expect(innerColoured()).toBe(true);
  });

  it("negative control: colours put on a body whose shape has changed are caught", async () => {
    start();
    const shape = await cut("A");
    await draw([shape]);
    await answerAll();
    await draw([shape]);
    const stale = bodyOf(view, shape.id)!.geometry;
    const changed = { ...shape, groupedShapes: [{ ...shape.groupedShapes![0], color: "#00ff00" }, ...shape.groupedShapes!.slice(1)] };
    await draw([changed]);
    bodyOf(view, shape.id)!.geometry = stale;
    expect(() => check(view, [changed])).toThrow(/colours that are not its own/);
  });
});

describe("diagnostics", () => {
  it("reports numbers only, and reading them changes nothing", async () => {
    const { partColorDiagnostics } = await import("@/components/workplane/viewportShapeObjects");
    const first = partColorDiagnostics();
    (first.cache as { entries?: number }).entries = -1;
    expect(partColorDiagnostics().cache).not.toEqual(first.cache);
    expect(JSON.parse(JSON.stringify(partColorDiagnostics()))).toEqual(partColorDiagnostics());
  });
});
