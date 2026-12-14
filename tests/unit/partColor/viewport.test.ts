/**
 * The cache in the viewport: copies reuse colours, meshes pin what they show, and the document's objects are only read.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { createShapeObject, getPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import { disposeObject } from "@/components/workplane/ViewportOverlays";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { partColorCache } from "@/lib/partColor/contentCache";
import { cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";
import { group } from "./harness";

let cut: WorkplaneShape;

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  cut = await group([
    primitive("a", "box", { color: "#ff0000", width: 20, depth: 20, height: 20 }),
    primitive("b", "box", { color: "#0000ff", x: 10, width: 20, depth: 20, height: 20 }),
    primitive("h", "box", { hole: true, x: 5, width: 4, depth: 60, height: 4, elevation: 8 }),
  ]);
}, 300_000);

const computed = () => partColorCache.stats().misses;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !ArrayBuffer.isView(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

describe("Multicolor in the viewport", () => {
  it("reads the document's objects only: a frozen group colours, and nothing about it changes", () => {
    const frozen = deepFreeze(structuredClone(cut));
    const before = JSON.stringify(frozen);
    expect(getPartColoredMeshGeometry(frozen)).toBeTruthy();
    expect(JSON.stringify(frozen)).toBe(before);
  });

  it("a duplicate, a pasted copy and a reopened design take the colours already worked out", async () => {
    const colours = getPartColoredMeshGeometry(structuredClone(cut));
    const count = computed();
    const duplicate = cloneWorkplaneShapeTreeWithFreshIds(cut, "copy");
    expect(getPartColoredMeshGeometry(duplicate)).toBe(colours);
    expect(getPartColoredMeshGeometry(JSON.parse(JSON.stringify(cut)))).toBe(colours);
    const bytes = await exportLylProject({ projectName: "mc", createdAt: 1, modifiedAt: 2, shapes: [cut], history: [], historyIndex: 0, assets: [], compressionLevel: 1 } as never);
    expect(getPartColoredMeshGeometry((await importLylProject(bytes)).shapes[0])).toBe(colours);
    expect(computed()).toBe(count);
  });

  it("a mesh pins what it shows and lets go when it is disposed", () => {
    const first = createShapeObject(structuredClone(cut), false);
    const second = createShapeObject(cloneWorkplaneShapeTreeWithFreshIds(cut, "copy"), false);
    expect(partColorCache.stats().pinnedEntries).toBe(1);
    disposeObject(first);
    expect(partColorCache.stats().pinnedEntries).toBe(1);
    disposeObject(second);
    expect(partColorCache.stats().pinnedEntries).toBe(0);
  });
});
