import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { planPoseRebuild, roundTripMismatch, unposePart } from "@/lib/groupPose";
import type { WorkplaneShape } from "@/types/layerling";
import { restoreGroupedChildren } from "@/lib/editorBooleans";
import { assertKernelLive, primitive, reconstructStrict, startKernel, TRIANGLE_LIMIT } from "./support";
import { loadTextFonts } from "@/lib/textFonts";
import { openParts, posedFrom } from "./poseLab";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); await loadTextFonts(); });

/*
 * 052 Stage C (C5): in a group whose pose is only a turn and/or a mirror, a part of ANY kind may be moved into the group or changed in it: it is verified by putting it back through the group's own forward
 * restore, not looked up in a list. In a group that is stretched the list still decides (only those kinds follow a stretch exactly).
 */
const KINDS = ["wedge", "roundedBox", "halfSphere", "roundRoof", "text", "tube", "star", "torus"] as const;
describe("a part of any kind in a turned or mirrored group", () => {
  let base: WorkplaneShape;
  beforeAll(async () => {
    base = (await buildGroupedShapeFromSelection([primitive("A", "box", { x: 0, width: 20, depth: 10, height: 30 }), primitive("B", "box", { x: 40, width: 30, depth: 12, height: 14 })], TRIANGLE_LIMIT)).group!;
  });
  const withNew = (G: WorkplaneShape, kind: string) => {
    const opened = openParts(G);
    const added = { ...primitive("N", kind as WorkplaneShape["kind"], { x: 5, z: 30, width: 16, depth: 12, height: 9 }), locked: false } as WorkplaneShape;
    return { opened, parts: [...opened, added] };
  };
  it.each(KINDS)("%s is accepted by a turned and mirrored group, in 200 random poses", (kind) => {
    let seed = 20261217;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    const wrong: string[] = [];
    for (let i = 0; i < 200; i += 1) {
      const G = { ...posedFrom(base, { mirrorX: rnd() < 0.5, mirrorZ: rnd() < 0.3 }), rotation: Math.round(rnd() * 35000) / 100 + 1, rotationX: Math.round(rnd() * 3000) / 100, rotationZ: Math.round(rnd() * 3000) / 100 } as WorkplaneShape;
      const { opened, parts } = withNew(G, kind);
      const plan = planPoseRebuild(G, parts, opened);
      if (plan.kind !== "preserve") wrong.push(`${G.rotationX},${G.rotation},${G.rotationZ}: ${plan.kind === "refuse" ? plan.message.split("\n")[0] : plan.kind}`);
    }
    expect(wrong.length, wrong.slice(0, 4).join("\n")).toBe(0);
  });
  it("the same part in a group that is stretched is still decided by the list", () => {
    const G = { ...posedFrom(base, { stretch: [1.5, 1.5, 1.5] }), rotation: 20 } as WorkplaneShape;
    const { opened, parts } = withNew(G, "wedge");
    expect(planPoseRebuild(G, parts, opened).kind).toBe("refuse");
    const box = withNew(G, "box");
    expect(planPoseRebuild(G, box.parts, box.opened).kind).toBe("preserve");
  });
  it.each(["wedge", "roundedBox", "tube"] as const)("Done really rebuilds a turned, mirrored group with a new %s, and reopening shows it where it was", async (kind) => {
    const G = { ...posedFrom(base, { mirrorX: true }), rotation: 33, rotationX: 7 } as WorkplaneShape;
    const { opened, parts } = withNew(G, kind);
    const result = await reconstructStrict(G, parts, opened);
    expect(result.group, String(result.failure)).toBeTruthy();
    const again = restoreGroupedChildren(result.group!).find((p) => p.kind === kind)!;
    const was = parts.find((p) => p.id === "N")!;
    for (const key of ["x", "z", "elevation", "width", "depth", "height"] as const) expect(Math.abs((again[key] ?? 0) - (was[key] ?? 0)), key).toBeLessThan(0.01);
  });
  it("the round trip names what does not come back", () => {
    const G = { ...posedFrom(base, {}), rotation: 40 } as WorkplaneShape;
    const [part] = openParts(G);
    const local = unposePart(G, part).part;
    expect(roundTripMismatch(G, part, local)).toBeNull();
    expect(roundTripMismatch(G, { ...part, x: part.x + 1 }, local)).toBe("position");
    expect(roundTripMismatch(G, part, { ...local, color: "#123456" })).toBe("color");
  });
});
