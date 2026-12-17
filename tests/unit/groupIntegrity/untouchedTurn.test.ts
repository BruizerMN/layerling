import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { planPoseRebuild } from "@/lib/groupPose";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, primitive, startKernel, TRIANGLE_LIMIT } from "./support";
import { openParts, posedFrom } from "./poseLab";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/*
 * The world turn of a part is its group's turn and its own, combined and stored at 0.01 degrees. Taking the group's turn off again at Done can therefore leave a
 * hundredth of a degree that nobody gave the part (the old half-degree snap used to hide this). A part whose turn was not changed in the session keeps the turn it had.
 */
describe("a part that was moved but not turned", () => {
  let base: WorkplaneShape;
  beforeAll(async () => {
    base = (await buildGroupedShapeFromSelection([primitive("A", "box", { x: 0, width: 20, depth: 10, height: 30 }), primitive("B", "box", { x: 40, width: 30, depth: 12, height: 14 })], TRIANGLE_LIMIT)).group!;
  });
  it.each([
    ["square to a group resized unevenly", [2, 1, 0.7] as [number, number, number], 90],
    ["at an angle in a group that was not resized", [1, 1, 1] as [number, number, number], 30],
  ])("is kept at exactly its stored turn, whatever the group's own turn (%s)", (_label, stretch, turn) => {
    let seed = 20261217;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    const angle = () => Math.round(rnd() * 35000) / 100 + 1;
    const wrong: string[] = [];
    for (let i = 0; i < 400; i += 1) {
      const turned = { ...base, groupedShapes: base.groupedShapes!.map((p, index) => (index === 1 ? { ...p, rotation: turn } : p)) };
      const G = { ...posedFrom(turned, { stretch }), rotation: angle(), rotationX: angle(), rotationZ: angle() } as WorkplaneShape;
      const opened = openParts(G);
      const parts = opened.map((p, index) => (index === 1 ? { ...p, x: p.x + 1 } : p));
      const result = planPoseRebuild(G, parts, opened);
      if (result.kind !== "preserve") { wrong.push(`${G.rotationX},${G.rotation},${G.rotationZ}: ${result.kind === "refuse" ? result.message.split("\n")[0] : result.kind}`); continue; }
      const stored = result.local[1], original = G.groupedShapes![1];
      if (stored.rotation !== original.rotation || stored.rotationX !== original.rotationX || stored.rotationZ !== original.rotationZ) wrong.push(`${G.rotationX},${G.rotation},${G.rotationZ}: stored ${stored.rotationX},${stored.rotation},${stored.rotationZ}`);
    }
    expect(wrong.length, wrong.slice(0, 6).join("\n")).toBe(0);
  });
});
