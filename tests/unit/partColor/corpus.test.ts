/**
 * The same harness over real designs. Skipped unless PART_COLOR_CORPUS names design files (comma-separated). Every
 * Multicolor cut group at every depth: reuse for copies and for the design saved and reopened, a fresh computation for
 * every mutation, and each answer equal to what the colouring computes for that input.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { PART_COLOR_TRIANGLE_LIMIT } from "@/components/workplane/viewportShapeObjects";
import { groupShowsPartColors } from "@/lib/groupColors";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";
import { startKernel } from "../groupIntegrity/support";
import { equivalences, inputOf, mutations } from "./harness";
import { CacheUnderTest, type Failure } from "./underTest";

const FILES = (process.env.PART_COLOR_CORPUS ?? "").split(",").filter(Boolean);
/** Mutations are computed for groups up to this many triangles; larger ones get the equivalences and the reopening. */
const MUTATION_LIMIT = Number(process.env.PART_COLOR_MUTATION_LIMIT ?? 40_000);

const multicolourGroups = (shapes: WorkplaneShape[], prefix = ""): { path: string; shape: WorkplaneShape }[] =>
  shapes.flatMap((shape, index) => {
    const path = prefix ? `${prefix}.${index}` : `${index}`;
    const own = shape.importedMesh && shape.groupedShapes?.length && !shape.hole && groupShowsPartColors(shape) && shape.importedMesh.triangleCount <= PART_COLOR_TRIANGLE_LIMIT;
    return [...(own ? [{ path, shape }] : []), ...(shape.groupedShapes ? multicolourGroups(shape.groupedShapes, path) : [])];
  });

describe.skipIf(!FILES.length)("the Multicolor content cache over real designs", () => {
  beforeAll(async () => {
    const runtime = await startKernel();
    kernel.runtime = Promise.resolve(runtime);
    rememberManifoldRuntime(runtime as never);
  }, 300_000);

  it.each(FILES.map((file, index) => [index, file] as const))("design %i", async (_index, file) => {
    const read = readFileSync(file);
    const project = await importLylProject(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
    const bytes = await exportLylProject({ ...(project as object), projectName: "corpus", createdAt: 1, modifiedAt: 2, shapes: project.shapes, history: [], historyIndex: 0, assets: (project as { assets?: unknown[] }).assets ?? [], compressionLevel: 1 } as never);
    const reopened = new Map(multicolourGroups((await importLylProject(bytes)).shapes).map((found) => [found.path, found.shape]));
    const groups = multicolourGroups(project.shapes);
    const failures: Failure[] = [];
    let steps = 0;
    for (const { path, shape } of groups) {
      const under = new CacheUnderTest();
      const base = inputOf(shape);
      const run = (name: string, input: typeof base, expected: "hit" | "miss") => {
        failures.push(...under.step(`group ${path} / ${name}`, input, expected));
        steps += 1;
      };
      run("first", base, "miss");
      for (const equivalence of equivalences) run(equivalence.name, equivalence.make(base), "hit");
      expect(reopened.has(path)).toBe(true);
      run("saved and reopened", inputOf(reopened.get(path)!), "hit");
      if (shape.importedMesh!.triangleCount > MUTATION_LIMIT) continue;
      for (const mutation of mutations(path.length)) {
        const changed = mutation.make(base);
        if (changed) run(mutation.name, changed, "miss");
      }
    }
    console.info(`design ${_index}: ${groups.length} Multicolor groups, ${steps} steps, ${failures.length} failures`);
    expect(failures.slice(0, 5)).toEqual([]);
  }, 3_600_000);
});
