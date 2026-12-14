/**
 * D3. A plain group in one colour inside a cut Multicolor group used to be probed from its separate parts until its
 * display merge happened to be ready, and from the merged body afterwards, and the two could colour differently.
 * It is now always probed as the union of its parts, which is the solid the group is.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { buildPartColoredMeshGeometry, createShapeObject, flushGroupDisplayMerges, getImportedMeshGeometry, lowestY } from "@/components/workplane/viewportShapeObjects";
import { disposeObject, sharedShapeGeometryCache } from "@/components/workplane/ViewportOverlays";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { colorByOwnership } from "@/lib/partColor/ownership";
import { partColorSolids } from "@/lib/partColor/sources";
import { cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel, TRIANGLE_LIMIT } from "../groupIntegrity/support";
import { difference, group, snapshot } from "./harness";
import { wrongShare } from "./oracle";

const RED = "#ff0000";
const GREEN = "#00aa00";
const cylinder = (id: string, x: number, sides: number) => primitive(id, "cylinder", { color: GREEN, x, width: 20, depth: 20, height: 20, size: 20, sides });
const box = (id: string, x: number, color: string, extra: Partial<WorkplaneShape> = {}) => primitive(id, "box", { color, x, width: 20, depth: 20, height: 20, ...extra });
const hole = (extra: Partial<WorkplaneShape>) => primitive("h", "box", { hole: true, width: 3, depth: 60, height: 4, elevation: 8, ...extra });

let seen = 0;
/** A plain group as the app makes one: parts relative to its centre, one colour, no stored mesh. */
async function plain(parts: WorkplaneShape[]): Promise<WorkplaneShape> {
  const built = await buildGroupedShapeFromSelection(parts, TRIANGLE_LIMIT, { keepNestedGroups: true });
  expect(built.group).toMatchObject({ kind: "mesh", multicolor: false });
  expect(built.group!.importedMesh).toBeUndefined();
  return { ...built.group!, id: `plain-${(seen += 1)}` };
}

/** The case in which the two forms differ: sixteen-sided cylinders whose tops lie in one plane with a box's. */
const discrepancy = async (order: "group first" | "box first" = "group first") => {
  const parts = [await plain([cylinder("a", -3, 16), cylinder("b", 3, 16)]), box("r", 12, RED)];
  return group([...(order === "group first" ? parts : [...parts].reverse()), hole({ x: 6 })]);
};

/** How it was: the sources built as the view happens to have them. */
function asBefore(shape: WorkplaneShape) {
  sharedShapeGeometryCache.clear();
  const solids = partColorSolids(shape.groupedShapes!, { create: (part) => createShapeObject(part, false, undefined, false), dispose: disposeObject });
  return snapshot(colorByOwnership(getImportedMeshGeometry(shape.importedMesh!), lowestY(shape.importedMesh!.positions), solids));
}
const now = (shape: WorkplaneShape) => {
  sharedShapeGeometryCache.clear();
  return snapshot(buildPartColoredMeshGeometry(shape.importedMesh!, shape.groupedShapes!));
};
const redArea = (result: ReturnType<typeof now>) => {
  let area = 0;
  const p = result!.position;
  for (let k = 0; k < p.length; k += 9) {
    if (result!.color[k] < 0.9) continue;
    const u = [p[k + 3] - p[k], p[k + 4] - p[k + 1], p[k + 5] - p[k + 2]];
    const v = [p[k + 6] - p[k], p[k + 7] - p[k + 1], p[k + 8] - p[k + 2]];
    area += 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
  }
  return area;
};

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
}, 300_000);

describe("a plain group among the colour sources", () => {
  it("the original discrepancy: the same group, probed before and after its display merge, was coloured differently", async () => {
    const shape = await discrepancy();
    const before = asBefore(shape);
    flushGroupDisplayMerges();
    const after = asBefore(shape);
    expect(difference(before, after)).not.toBeNull();
    expect(Math.abs(redArea(before) - redArea(after))).toBeGreaterThan(20);
  });

  it("now gives one result whatever is ready, and it is the merged form's", async () => {
    const shape = await discrepancy();
    const first = now(shape);
    createShapeObject(shape.groupedShapes![0], false); // asks the view for the nested group's display merge
    flushGroupDisplayMerges();
    expect(difference(now(shape), first)).toBeNull();
    const merged = asBefore(shape); // the old way with the merge ready: the union
    expect(redArea(first)).toBeCloseTo(redArea(merged), 0);
  });

  it("gives a copy the same result, though its merge is never ready and its ids sort the other way", async () => {
    const shape = await discrepancy();
    createShapeObject(shape.groupedShapes![0], false);
    flushGroupDisplayMerges();
    const copy = { ...shape, groupedShapes: shape.groupedShapes!.map((part) => cloneWorkplaneShapeTreeWithFreshIds(part, "copy")) };
    expect(difference(now(copy), now(shape))).toBeNull();
  });

  it("does not depend on a lock inside the group", async () => {
    const shape = await discrepancy();
    const nested = shape.groupedShapes![0];
    const locked = { ...shape, groupedShapes: [{ ...nested, groupedShapes: nested.groupedShapes!.map((part) => ({ ...part, locked: true })) }, ...shape.groupedShapes!.slice(1)] };
    expect(difference(now(locked), now(shape))).toBeNull();
  });

  it("keeps the tie rule: whichever comes first in the list takes the shared top", async () => {
    const groupFirst = now(await discrepancy("group first"));
    const boxFirst = now(await discrepancy("box first"));
    expect(redArea(boxFirst)).toBeGreaterThan(redArea(groupFirst) + 100);
  });

  // Judged by tests/unit/partColor/oracle.ts, which shares no code with either form. Cases with few enough face edges
  // that every cut can be made (see the note on the cut limits in docs/MULTICOLOR-MC1.md).
  it.each([
    ["a hole through the parts' overlap", async () => [await plain([cylinder("a", -5, 12), cylinder("b", 5, 12)]), box("r", 24, RED), hole({ x: 0, width: 8 })]],
    ["a box across the faces inside the union", async () => [await plain([box("a", -6, GREEN), box("b", 6, GREEN)]), box("r", 0, RED, { depth: 10, height: 24 }), hole({ x: 0, elevation: 14 })]],
    ["a tall box standing in a lower part", async () => [await plain([box("a", -5, GREEN), box("b", 5, GREEN, { height: 12 })]), box("r", 5, RED, { width: 8, depth: 8, height: 30 }), hole({ x: 12, elevation: 2 })]],
  ] as const)("matches the independent oracle: %s", async (_name, parts) => {
    const shape = await group(await parts());
    expect(wrongShare(shape)).toBeLessThan(0.002);
  });

  it("the oracle is not blind: it faults a result with the colours of two sources exchanged", async () => {
    const shape = await group([await plain([box("a", -6, GREEN), box("b", 6, GREEN)]), box("r", 30, RED), hole({ x: 20 })]);
    const geometry = buildPartColoredMeshGeometry(shape.importedMesh!, shape.groupedShapes!)!;
    const color = geometry.getAttribute("color").array as Float32Array;
    for (let index = 0; index < color.length; index += 3) [color[index], color[index + 1]] = [color[index + 1], color[index]];
    expect(wrongShare(shape, geometry)).toBeGreaterThan(0.5);
  });
});
