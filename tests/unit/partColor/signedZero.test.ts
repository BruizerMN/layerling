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
import { primitive, startKernel } from "../groupIntegrity/support";
import { adversarial, compute, difference, group, inputOf, randomGroup, zeros, type Input } from "./harness";

const KINDS = [
  "box", "roundedBox", "cylinder", "slot", "ellipse", "polygon", "sphere", "cone", "pyramid", "wedge", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus",
  "sector", "tube", "teardrop", "port", "finishingWasher", "spring", "hirth", "pulley", "knurl", "dovetail", "screwBoss", "rib", "star", "heart", "crescent", "roof",
  "ring", "text", "gear", "thread", "vase", "honeycomb", "gridfinity", "icosahedron", "bentTube", "hinge", "loft", "snapFit",
];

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
      const source = primitive("s", kind as WorkplaneShape["kind"], { color: "#ff0000", width: 20, depth: 20, height: 20, size: 20, x: 0, z: 0, elevation: 0, rotation: 0, rotationX: 0, rotationZ: 0, ...(kind === "text" ? { text: "Ab", font: "Sans" } : {}) });
      try {
        const made = await group([source, primitive("b", "box", { color: "#0000ff", x: 12, width: 20, depth: 20, height: 20 }), primitive("h", "box", { hole: true, x: 6, width: 3, depth: 60, height: 3, elevation: 8 })]);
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
