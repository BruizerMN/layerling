import { describe, expect, it } from "vitest";
import { isEmptyGroup, withoutEmptyGroups } from "@/lib/emptyGroups";
import type { WorkplaneShape } from "@/types/layerling";

const box = (id: string, extra: Partial<WorkplaneShape> = {}) => ({ id, name: id, kind: "box", color: "#888888", x: 0, z: 0, elevation: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0, ...extra }) as WorkplaneShape;

describe("no empty group at rest", () => {
  it("a childless group is empty; a box and a group with a child are not", () => {
    expect(isEmptyGroup(box("a", { groupedShapes: [] }))).toBe(true);
    expect(isEmptyGroup(box("a"))).toBe(false);
    expect(isEmptyGroup(box("a", { groupedShapes: [box("b")] }))).toBe(false);
  });
  it("takes them out at any depth, and a group that held only them goes too", () => {
    const list = [box("keep"), box("empty", { groupedShapes: [] }), box("outer", { groupedShapes: [box("inner", { groupedShapes: [] }), box("leaf")] }), box("hollow", { groupedShapes: [box("e", { groupedShapes: [] })] })];
    const out = withoutEmptyGroups(list);
    expect(out.map((shape) => shape.id)).toEqual(["keep", "outer"]);
    expect(out[1].groupedShapes!.map((shape) => shape.id)).toEqual(["leaf"]);
  });
  it("returns the same array and objects when there is none", () => {
    const list = [box("a"), box("g", { groupedShapes: [box("b")] })];
    expect(withoutEmptyGroups(list)).toBe(list);
  });
});
