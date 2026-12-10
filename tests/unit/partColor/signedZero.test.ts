/**
 * The premise of the content cache's number rule: -0 and 0 are one value there, so the colouring must not depend on
 * the sign of a zero. Every zero of an input is given the other sign, and the results must be numerically equal.
 *
 * The viewport's shared geometry cache keys shapes through JSON, which does not tell -0 from 0 either, so it is
 * emptied before each computation: otherwise the second would be handed the first one's source geometry.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { PART_COLOR_TRIANGLE_LIMIT } from "@/components/workplane/viewportShapeObjects";
import { sharedShapeGeometryCache } from "@/components/workplane/ViewportOverlays";
import { groupShowsPartColors } from "@/lib/groupColors";
import { importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { loadTextFonts } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";
import { startKernel } from "../groupIntegrity/support";
import { adversarial, compute, difference, inputOf, randomGroup, zeros, type Input } from "./harness";
import { KINDS, kindGroup } from "./kinds";


const fresh = (input: Input) => {
  sharedShapeGeometryCache.clear();
  return compute(input);
};
const differs = (input: Input) => difference(fresh(zeros(input, 1)), fresh(zeros(input, -1)), "ignored");

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  await loadTextFonts();
}, 300_000);

describe("the colouring does not depend on the sign of zero", () => {
  it("the doctored inputs really differ", () => {
    expect(Object.is(zeros({ a: [0] }, -1).a[0], -0)).toBe(true);
    expect(Object.is(zeros({ a: -0 }, 1).a, 0)).toBe(true);
  });

  it("every shape kind as a colour source, with its zero settings written out", async () => {
    const failures: string[] = [];
    const built: string[] = [];
    const skipped: string[] = [];
    for (const kind of KINDS) {
      try {
        const made = await kindGroup(kind);
        if (!made.importedMesh) throw new Error("not cut");
        const result = differs(inputOf(made));
        built.push(kind);
        if (result) failures.push(`${kind}: ${result}`);
      } catch (error) {
        skipped.push(`${kind} (${(error as Error).message.slice(0, 60)})`);
      }
    }
    console.info(`[signed zero] ${built.length} kinds compared; not built here: ${skipped.join(", ") || "none"}`);
    expect(failures).toEqual([]);
    expect(built.length).toBeGreaterThan(30);
  }, 600_000);

  it("hard ownership cases and random groups, nested and mirrored", async () => {
    const groups = await adversarial();
    for (let index = 0; index < 40; index += 1) groups.push({ name: `random ${index}`, group: await randomGroup(20261208 + index) });
    expect(groups.map(({ name, group: made }) => [name, differs(inputOf(made))]).filter(([, result]) => result)).toEqual([]);
  }, 600_000);

  const files = (process.env.PART_COLOR_CORPUS ?? "").split(",").filter(Boolean);
  it.skipIf(!files.length)("every Multicolor group of real designs", async () => {
    for (const [number, file] of files.entries()) {
      const read = readFileSync(file);
      const project = await importLylProject(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
      const visit = (shapes: WorkplaneShape[]): WorkplaneShape[] => shapes.flatMap((shape) => [
        ...(shape.importedMesh && shape.groupedShapes?.length && !shape.hole && groupShowsPartColors(shape) && shape.importedMesh.triangleCount <= PART_COLOR_TRIANGLE_LIMIT ? [shape] : []),
        ...(shape.groupedShapes ? visit(shape.groupedShapes) : []),
      ]);
      const groups = visit(project.shapes);
      const failures = groups.map((made) => differs(inputOf(made))).filter(Boolean);
      console.info(`[signed zero] design ${number}: ${groups.length} groups compared, ${failures.length} differ`);
      expect(failures).toEqual([]);
    }
  }, 3_600_000);
});
