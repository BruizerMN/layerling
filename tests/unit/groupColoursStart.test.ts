import { describe, expect, it } from "vitest";
import { contributedColours, groupShouldShowPartColours } from "@/lib/groupColors";
import type { WorkplaneShape } from "@/types/layerling";

/* 052 (item 4): when a NEW group starts with Multicolor on. */
const box = (id: string, color: string, extra: Partial<WorkplaneShape> = {}) => ({ id, name: id, kind: "box", color, x: 0, z: 0, elevation: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0, ...extra }) as WorkplaneShape;
const group = (id: string, parts: WorkplaneShape[], extra: Partial<WorkplaneShape> = {}) => box(id, parts[0].color, { groupedShapes: parts, ...extra });
const RED = "#d41721", BLUE = "#0098c7", WHITE = "#ffffff";

describe("Multicolor at the start of a new group", () => {
  it("two solids of different colours: on; of one colour: off", () => {
    expect(groupShouldShowPartColours([box("a", RED), box("b", BLUE)])).toBe(true);
    expect(groupShouldShowPartColours([box("a", RED), box("b", RED)])).toBe(false);
    expect(groupShouldShowPartColours([box("a", RED), box("b", "#D41721")])).toBe(false);          // the same colour in another spelling
  });
  it("a Multicolour group with another object: on when the colours differ, off when they do not", () => {
    const mc = group("mc", [box("r", RED), box("w", WHITE)], { multicolor: true });
    expect(groupShouldShowPartColours([mc, box("p", BLUE)])).toBe(true);
    expect(groupShouldShowPartColours([mc, box("p", RED)])).toBe(true);                             // red and white inside already differ
    expect(groupShouldShowPartColours([group("one", [box("x", RED), box("y", RED)], { multicolor: true }), box("p", RED)])).toBe(false);
  });
  it("holes do not take part: a Multicolour group and a hole is on, a one-colour group and a hole is off", () => {
    const hole = box("h", "#888888", { hole: true });
    expect(groupShouldShowPartColours([group("mc", [box("r", RED), box("w", WHITE)], { multicolor: true }), hole])).toBe(true);
    expect(groupShouldShowPartColours([group("one", [box("x", RED), box("y", RED)]), hole])).toBe(false);
    expect(groupShouldShowPartColours([box("a", RED), hole])).toBe(false);
    expect(groupShouldShowPartColours([box("a", RED), box("b", BLUE), hole])).toBe(true);
  });
  it("a group Multicolor was switched off for counts as one body in its own colour", () => {
    const off = group("off", [box("r", RED), box("w", WHITE)], { multicolor: false });
    expect(contributedColours(off)).toEqual([RED]);
    expect(groupShouldShowPartColours([off, box("p", RED)])).toBe(false);
    expect(groupShouldShowPartColours([off, box("p", BLUE)])).toBe(true);
  });
  it("counts colours at any depth, and not hidden parts", () => {
    const deep = group("l1", [group("l2", [group("l3", [box("r", RED), box("w", WHITE)], { multicolor: true }), box("x", RED)], { multicolor: true }), box("y", RED)], { multicolor: true });
    expect(groupShouldShowPartColours([deep, box("p", RED)])).toBe(true);
    expect(groupShouldShowPartColours([box("a", RED), box("b", BLUE, { hidden: true })])).toBe(false);
  });
});
