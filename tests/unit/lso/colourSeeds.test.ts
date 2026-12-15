/* Part colours the page has already worked out go to the publication worker; it takes them only for the same content. */
import manifoldModule from "manifold-3d";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

const RUNTIME = { value: null as Awaited<ReturnType<typeof manifoldModule>> | null };
beforeAll(async () => {
  RUNTIME.value = await manifoldModule();
  RUNTIME.value.setup();
  rememberManifoldRuntime(RUNTIME.value);
});

const part = (id: string, x: number, color: string, patch: Partial<WorkplaneShape> = {}) =>
  ({ id, name: id, kind: "box", color, x, z: 0, elevation: 0, width: 20, depth: 20, height: 20, size: 20, rotation: 0, ...patch }) as unknown as WorkplaneShape;

/** A cut, multicoloured body: two overlapping boxes, one of them a hole through the other. */
async function design(second = "#0000ff"): Promise<WorkplaneShape[]> {
  const grouped = await buildGroupedShapeFromSelection([part("a", 0, "#ff0000"), part("b", 10, second), part("cut", 5, "#00ff00", { hole: true, width: 6, depth: 6, height: 40, size: 6 })], 100_000);
  return [{ ...grouped.group!, id: "group", name: "Group", multicolor: true }];
}

/** What a worker starts with: no caches, and its own copies of everything. */
async function freshWorker() {
  vi.resetModules();
  const worked = { count: 0 };
  vi.doMock("@/lib/partColor/ownership", async (original) => {
    const real = await original<typeof import("@/lib/partColor/ownership")>();
    return { ...real, colorByOwnership: (...args: Parameters<typeof real.colorByOwnership>) => { worked.count += 1; return real.colorByOwnership(...args); } };
  });
  const objects = await import("@/components/workplane/viewportShapeObjects");
  const compile = await import("@/lib/lso/compile");
  const cache = await import("@/lib/partColor/contentCache");
  (await import("@/lib/manifoldHandle")).rememberManifoldRuntime(RUNTIME.value!);
  return { worked, builder: objects.publicationBuilder, compilePublication: compile.compilePublication, stats: () => cache.partColorCache.stats() };
}
const input = (shapes: WorkplaneShape[]) => ({ shapes, documentId: "d", revisionId: "r", designContentHash: "0".repeat(64), algorithm: "test" });

describe("colour seeds for the publication worker", () => {
  it("carry what the page worked out, so the worker publishes the same content without working it out again", async () => {
    const page = await freshWorker();
    const shapes = await design();
    const known = await page.compilePublication(input(shapes), page.builder);
    const seeds = page.builder.seeds!(shapes);
    expect(seeds).toHaveLength(1);
    expect(seeds[0].path).toEqual([0]);

    const worker = await freshWorker();
    const copy = structuredClone(shapes);
    worker.builder.plant!(copy, structuredClone(seeds));
    expect(worker.stats().entries).toBe(1);
    const made = await worker.compilePublication(input(copy), worker.builder);
    expect(made.publishedContentHash).toBe(known.publishedContentHash);
    expect(worker.worked.count).toBe(0);

    // And they are the colours a worker without seeds works out.
    const bare = await freshWorker();
    const alone = await bare.compilePublication(input(structuredClone(shapes)), bare.builder);
    expect(alone.publishedContentHash).toBe(known.publishedContentHash);
    expect(bare.worked.count).toBeGreaterThan(0);
  });

  it("are not taken for other content: a part recoloured since is worked out afresh", async () => {
    const page = await freshWorker();
    const shapes = await design();
    await page.compilePublication(input(shapes), page.builder);
    const seeds = page.builder.seeds!(shapes);

    const worker = await freshWorker();
    const changed = await design("#00ffff");
    worker.builder.plant!(structuredClone(changed), structuredClone(seeds));
    expect(worker.stats().entries).toBe(0);
    const bare = await freshWorker();
    const honest = await bare.compilePublication(input(structuredClone(changed)), bare.builder);
    const after = await worker.compilePublication(input(structuredClone(changed)), worker.builder);
    expect(after.publishedContentHash).toBe(honest.publishedContentHash);
    expect(worker.worked.count).toBeGreaterThan(0);
  });

  it("are left out where the page has nothing ready, and for hidden objects", async () => {
    const page = await freshWorker();
    const shapes = await design();
    expect(page.builder.seeds!(shapes)).toEqual([]);   // nothing has been coloured on this page yet
    await page.compilePublication(input(shapes), page.builder);
    expect(page.builder.seeds!([{ ...shapes[0], hidden: true }])).toEqual([]);
  });
});
