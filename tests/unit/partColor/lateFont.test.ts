/**
 * Colours of a group with text among its sources, when a font pack (here the Japanese one) arrives after they were worked out.
 *
 * The colours are kept by the identity of the group's objects, which a font arriving does not change, so a colouring made
 * with the fallback glyphs stayed on show after the letters came, in the synchronous path. The key already tells the
 * difference (fonts and letters are part of it); the identity cache and the object's signature now do too.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { partColorCache } from "@/lib/partColor/contentCache";
import { buildPartColoredMeshGeometry, configureAsyncPartColors, flushGroupDisplayMerges, rebuildShapes, setPartColorDocument } from "@/components/workplane/viewportShapeObjects";
import { disposeChildren, type ThreeState } from "@/components/workplane/ViewportOverlays";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { slicedRunner } from "@/lib/partColor/runners";
import { loadJapaneseTypeface, loadTextFonts, resetJapaneseTypefaceForTests, setJapaneseTypefaceFetcherForTests, textFontsLoaded } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";
import { difference, group, snapshot } from "./harness";
import { bodyOf, heldWorker, turns, viewState } from "./viewCheck";

type FontData = Parameters<typeof setJapaneseTypefaceFetcherForTests>[0] extends (file: never) => Promise<infer D> ? D : never;
/** A pack of one letter: a square where the fallback has its question mark. */
const pack = (): FontData => ({ glyphs: { ね: { ha: 1000, x_min: 0, x_max: 900, o: "m 0 0 l 900 0 l 900 900 l 0 900 z" } }, resolution: 1000, boundingBox: { xMin: 0, yMin: 0, xMax: 900, yMax: 900 }, underlineThickness: 50, underlinePosition: -100, familyName: "test", ascender: 900, descender: -100, cssFontWeight: "normal", cssFontStyle: "normal", original_font_information: {} }) as unknown as FontData;

let view: ThreeState;
let made = 0;
let release!: () => void;
const gated = () => {
  const gate = new Promise<void>((resolve) => { release = resolve; });
  setJapaneseTypefaceFetcherForTests(async () => { await gate; return pack(); });
};

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  await loadTextFonts();
  expect(textFontsLoaded()).toBe(true);
}, 300_000);
afterEach(() => { disposeChildren(view.shapeLayer); configureAsyncPartColors({ enabled: false }); resetJapaneseTypefaceForTests(); });

/** A plate with a letter on it: the group is made with the pack in, as a design saved with it is; the pack is then taken away, as in a fresh launch. */
async function plate(): Promise<WorkplaneShape> {
  resetJapaneseTypefaceForTests();
  setJapaneseTypefaceFetcherForTests(async () => pack());
  await loadJapaneseTypeface();
  const shift = (made += 1) * 0.09;
  const shape = await group([
    primitive("plate", "box", { color: "#f4f1e8", width: 70 + shift, depth: 26, height: 4 }),
    { ...primitive("letter", "text", { color: "#14213d", width: 60, depth: 22, height: 2, elevation: 4, size: 22 }), text: "ねねね" } as WorkplaneShape,
    primitive("hole", "cylinder", { hole: true, sides: 32, x: 15, width: 3, depth: 3, height: 20, elevation: -4 }),
  ], "late");
  resetJapaneseTypefaceForTests();
  gated();
  return shape;
}
const colourOf = (shape: WorkplaneShape) => bodyOf(view, shape.id)?.geometry.getAttribute("color")?.array as Float32Array | undefined;
const sameColours = (a: Float32Array | undefined, b: Float32Array) => Boolean(a) && a!.length === b.length && a!.every((value, index) => value === b[index]);

describe("a font pack arriving after the colours were worked out", () => {
  it("synchronous: the colours follow the letters", async () => {
    const shape = await plate();
    configureAsyncPartColors({ enabled: false });
    view = viewState();
    rebuildShapes(view, [shape], []);
    flushGroupDisplayMerges();
    const early = colourOf(shape);
    expect(early, "coloured at the first draw").toBeDefined();
    const misses = partColorCache.stats().misses;
    release();
    await loadJapaneseTypeface();
    rebuildShapes(view, [shape], []);
    flushGroupDisplayMerges();
    await turns();
    expect(partColorCache.stats().misses, "worked out again under the letters that are there").toBe(misses + 1);
    const fresh = snapshot(buildPartColoredMeshGeometry(shape.importedMesh!, shape.groupedShapes!))!.color;
    expect(sameColours(colourOf(shape), fresh), "and those are the colours on show").toBe(true);
  });

  it("asynchronous: the same end", async () => {
    const shape = await plate();
    const worker = heldWorker();
    configureAsyncPartColors({ enabled: true, runner: worker.factory, fallback: slicedRunner() });
    setPartColorDocument(() => "late");
    view = viewState();
    rebuildShapes(view, [shape], []);
    await turns();
    while (worker.answer()) await turns(); // answered with the fallback glyphs: the pack has not come
    rebuildShapes(view, [shape], []);
    await turns();
    const early = colourOf(shape);
    expect(early, "coloured under the fallback").toBeDefined();
    expect(early).toBeDefined();
    release();
    await loadJapaneseTypeface();
    let again = 0;
    for (let round = 0; round < 6; round += 1) {
      rebuildShapes(view, [shape], []);
      await turns();
      while (worker.answer()) { again += 1; await turns(); }
    }
    expect(again, "asked for again under the letters that are there").toBeGreaterThanOrEqual(1);
    const fresh = snapshot(buildPartColoredMeshGeometry(shape.importedMesh!, shape.groupedShapes!))!.color;
    expect(sameColours(colourOf(shape), fresh)).toBe(true);
  });

  it("a group with no text is not rebuilt when a pack arrives", async () => {
    resetJapaneseTypefaceForTests();
    gated();
    const shape = await group([primitive("a", "box", { color: "#ff0000", width: 20 + (made += 1) * 0.07, depth: 20, height: 20 }), primitive("b", "box", { color: "#0000ff", x: 10, width: 20, depth: 20, height: 20 }), primitive("h", "box", { hole: true, x: 5, width: 4, depth: 60, height: 4, elevation: 8 })], "plain");
    configureAsyncPartColors({ enabled: false });
    view = viewState();
    rebuildShapes(view, [shape], []);
    const before = view.shapeRecords.get(shape.id)!.object;
    release();
    await loadJapaneseTypeface();
    rebuildShapes(view, [shape], []);
    expect(view.shapeRecords.get(shape.id)!.object, "the same object: no churn for groups without text").toBe(before);
  });
});
