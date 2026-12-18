import { describe, expect, it } from "vitest";
import { restoreGroupedChildren, groupedShape } from "@/lib/editorBooleans";
import { reparentable, ungroupProblem } from "@/lib/reparent";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive } from "./support";

/* 052: Ungroup of a group whose parts share an id (a legacy or pasted document; a file repairs them on save, memory may still hold them): the id-based primitive stands aside and the position-based check decides. */
const base = () => groupedShape([primitive("a", "box"), primitive("b", "box", { x: 60 })])!;
const sameIds = (g: WorkplaneShape, patch: Partial<WorkplaneShape> = {}) => ({ ...g, id: "G", name: "G", ...patch, groupedShapes: g.groupedShapes!.map((child) => ({ ...child, id: "same" })) }) as WorkplaneShape;

describe("Ungroup with duplicate part ids", () => {
  it("the id-based move cannot tell the parts apart", () => {
    const g = sameIds(base());
    expect(reparentable([g], ["same"])).toBe(false);
  });
  it("turned or evenly stretched: the parts come out exactly where they were (verified by position)", () => {
    for (const patch of [{}, { rotation: 25 }, { rotation: 33.1234, rotationX: 12.3456 }, { mirrorX: true }] as Partial<WorkplaneShape>[]) {
      const g = sameIds(base(), patch);
      expect(ungroupProblem(g, restoreGroupedChildren(g))).toBeNull();
    }
    const stretched = sameIds(base()); const big = { ...stretched, width: stretched.width * 1.5, depth: stretched.depth * 1.5, height: stretched.height * 1.5, size: stretched.size * 1.5 } as WorkplaneShape;
    expect(ungroupProblem(big, restoreGroupedChildren(big))).toBeNull();
  });
  it("an unevenly stretched group with a part at an angle is refused with the reason", () => {
    const angled = groupedShape([primitive("a", "box", { rotation: 30 }), primitive("b", "box", { x: 60 })])!;
    const g = sameIds(angled, { width: angled.width * 2, depth: angled.depth * 0.5 });
    const problem = ungroupProblem(g, restoreGroupedChildren(g));
    expect(problem).toMatch(/would not keep its place and shape/);
  });
  it("a kind that does not follow a stretch is refused in a stretched group, allowed in a turned one", () => {
    const tubed = groupedShape([primitive("a", "box"), primitive("t", "tube" as never, { x: 60 })])!;
    const stretched = sameIds(tubed, { width: tubed.width * 2 });
    expect(ungroupProblem(stretched, restoreGroupedChildren(stretched))).toMatch(/does not follow a stretch/);
    const turned = sameIds(tubed, { rotation: 40 });
    expect(ungroupProblem(turned, restoreGroupedChildren(turned))).toBeNull();
  });
});
