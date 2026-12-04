import { describe, expect, it } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Build 0151. A group's canonical parts array is made once and handed back afterwards (upstream #1875), so history states and the
 * live design SHARE it. That is only safe if nothing can change it in place: a change would reach into earlier Undo states, and the
 * cache would go on serving the old copy for the changed array. The arrays and their part objects are therefore frozen.
 */
const part = (id: string, more: Partial<WorkplaneShape> = {}) => ({ id, name: id, kind: "box", color: "#123456", x: 0, z: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0, ...more }) as unknown as WorkplaneShape;
const group = () => part("g", { groupedShapes: [part("a"), part("inner", { groupedShapes: [part("b"), part("c")] })] });

describe("shared canonical group parts cannot be changed in place", () => {
  it("shares one array between the design and its history states", () => {
    const live = canonicalizeShape(group());
    const entry = editorHistoryEntry([live], []);
    expect(entry.shapes[0].groupedShapes).toBe(live.groupedShapes);
    expect(entry.shapes[0]).not.toBe(live);
  });

  it("refuses every in-place change, at every depth", () => {
    const live = canonicalizeShape(group());
    const parts = live.groupedShapes!;
    const inner = parts[1].groupedShapes!;
    for (const list of [parts, inner]) {
      expect(() => list.push(part("x"))).toThrow(TypeError);
      expect(() => list.splice(0, 1)).toThrow(TypeError);
      expect(() => list.reverse()).toThrow(TypeError);
      expect(() => { list[0] = part("x"); }).toThrow(TypeError);
      expect(() => { list[0].x = 99; }).toThrow(TypeError);
    }
  });

  it("freezes the array the copy was made from, so it can never differ from the copy served for it", () => {
    const source = group();
    const parts = source.groupedShapes!;
    canonicalizeShape(source);
    expect(() => parts.push(part("x"))).toThrow(TypeError);
    expect(() => { parts[0] = part("x"); }).toThrow(TypeError);
  });

  it("keeps an earlier history state exactly when the design changes the usual way (a new array)", () => {
    const first = canonicalizeShape(group());
    const before = editorHistoryEntry([first], []);
    const changed = canonicalizeShape({ ...first, groupedShapes: first.groupedShapes!.map((child) => (child.id === "a" ? { ...child, x: 5 } : child)) });
    const after = editorHistoryEntry([changed], []);
    expect(before.shapes[0].groupedShapes![0].x).toBe(0);
    expect(after.shapes[0].groupedShapes![0].x).toBe(5);
    expect(after.fingerprint).not.toBe(before.fingerprint);
    expect(after.shapes[0].groupedShapes![1].groupedShapes).toBe(before.shapes[0].groupedShapes![1].groupedShapes);
  });
});
