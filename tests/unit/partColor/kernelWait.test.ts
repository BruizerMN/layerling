/** Before the geometry kernel has loaded, a group with a source that needs it is not coloured, and nothing is kept. */
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as unknown, available: true }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => Promise.resolve(kernel.runtime) }));
vi.mock("@/lib/manifoldHandle", async (original) => ({
  ...(await original<typeof import("@/lib/manifoldHandle")>()),
  loadedManifoldRuntime: () => (kernel.available ? kernel.runtime : null),
  manifoldRevision: () => (kernel.available && kernel.runtime ? 1 : 0),
  requestManifoldRuntime: () => undefined,
}));

import { getPartColoredMeshGeometry, shapeGeometrySignature } from "@/components/workplane/viewportShapeObjects";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { partColorCache } from "@/lib/partColor/contentCache";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel, TRIANGLE_LIMIT } from "../groupIntegrity/support";
import { group } from "./harness";

let withPlainGroup: WorkplaneShape;
let simple: WorkplaneShape;

beforeAll(async () => {
  kernel.runtime = await startKernel();
  const box = (id: string, x: number, color: string) => primitive(id, "box", { color, x, width: 20, depth: 20, height: 20 });
  const notch = primitive("h", "box", { hole: true, x: 6, width: 3, depth: 60, height: 4, elevation: 8 });
  const plain = (await buildGroupedShapeFromSelection([box("a", -4, "#00aa00"), box("b", 4, "#00aa00")], TRIANGLE_LIMIT, { keepNestedGroups: true })).group!;
  withPlainGroup = await group([plain, box("r", 20, "#ff0000"), notch]);
  simple = await group([box("p", 0, "#0000ff"), box("q", 10, "#ff0000"), notch]);
}, 300_000);

describe("colouring before the kernel is there", () => {
  it("waits for it where a source needs it, keeps nothing, and changes the signature when it comes", () => {
    kernel.available = false;
    const entries = partColorCache.stats().entries;
    const signature = shapeGeometrySignature(withPlainGroup);
    expect(getPartColoredMeshGeometry(withPlainGroup)).toBeNull();
    expect(partColorCache.stats().entries).toBe(entries);

    kernel.available = true;
    expect(shapeGeometrySignature(withPlainGroup)).not.toBe(signature);
    expect(getPartColoredMeshGeometry(withPlainGroup)).toBeTruthy();
  });

  it("colours at once where no source needs it", () => {
    kernel.available = false;
    expect(getPartColoredMeshGeometry(simple)).toBeTruthy();
    kernel.available = true;
  });
});
