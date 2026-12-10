/**
 * Where two parts have an equal claim to a face, the first in the group's tree (list) order takes it. Generated ids
 * play no part, so a copy, a pasted object and a reopened design colour exactly like their source.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
vi.mock("@/lib/localIds", async (original) => (await import("./idControl")).controlledLocalIds(await original()));

import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";
import { compute, difference, group, inputOf, tied, type Colouring } from "./harness";
import { withIds } from "./idControl";

let nested: WorkplaneShape;
let direct: WorkplaneShape;

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  // Red then blue, the same box: every face of it is a tie.
  const inner = { ...(await group(tied("same-group-child-1111", "same-group-child-2222"))), id: "inner" };
  const notch = primitive("h", "box", { hole: true, width: 70, depth: 4, height: 4, elevation: 8, x: 20 });
  nested = await group([inner, primitive("x", "box", { color: "#00aa00", x: 40, width: 20, depth: 20, height: 20 }), notch]);
  direct = await group([...tied("p", "q"), { ...notch, x: 0, width: 30 }]);
}, 300_000);

const colours = (shape: WorkplaneShape, mode: "ascending" | "descending" = "ascending"): Colouring => withIds(mode, () => compute(inputOf(shape)));
const duplicate = (shape: WorkplaneShape): WorkplaneShape => withIds("descending", () => ({ ...shape, groupedShapes: shape.groupedShapes!.map((part) => cloneWorkplaneShapeTreeWithFreshIds(part, "copy")) }));
/** The colours present, as 0xRRGGBB-like text. */
const present = (result: Colouring) => {
  const found = new Set<string>();
  for (let index = 0; index < result!.color.length; index += 3) found.add(Array.from(result!.color.subarray(index, index + 3), (value) => (value > 0.5 ? "1" : "0")).join(""));
  return [...found].sort();
};
const RED = "100";
const BLUE = "001";

describe("Multicolor ties go by tree order", () => {
  it("the first part in the list takes a tie, whatever the ids say", () => {
    expect(present(colours(direct))).toEqual([RED]);
    const [first, second, ...rest] = direct.groupedShapes!;
    expect(present(colours({ ...direct, groupedShapes: [second, first, ...rest] }))).toEqual([BLUE]);
    // The later part's id sorting first must not matter.
    expect(present(colours({ ...direct, groupedShapes: [{ ...first, id: "z" }, { ...second, id: "a" }, ...rest] }))).toEqual([RED]);
  });

  it("does not depend on generated ids, including those a nested group's parts are given on every computation", () => {
    expect(difference(colours(nested, "ascending"), colours(nested, "descending"))).toBeNull();
  });

  it("a duplicate colours like its source, also when one id is the start of the other", () => {
    const source = { ...direct, groupedShapes: direct.groupedShapes!.map((part, index) => ({ ...part, id: index === 0 ? "p" : "p-copy-0001" })) };
    expect(difference(colours(source), colours(duplicate(source)))).toBeNull();
    expect(difference(colours(nested), colours(duplicate(nested), "descending"))).toBeNull();
  });

  it("a saved and reopened design colours like the one saved", async () => {
    const bytes = await exportLylProject({ projectName: "r0", createdAt: 1, modifiedAt: 2, shapes: [nested], history: [], historyIndex: 0, assets: [], compressionLevel: 1 } as never);
    const reopened = (await importLylProject(bytes)).shapes[0];
    expect(difference(colours(nested), colours(reopened, "descending"))).toBeNull();
  });
});
