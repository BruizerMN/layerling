import { describe, expect, it } from "vitest";
import { pickSameColour, singleColourOf } from "@/lib/sameColour";
import type { WorkplaneShape } from "@/types/layerling";

const shape = (id: string, color: string, more: Partial<WorkplaneShape> = {}) => ({ id, name: id, kind: "box", color, ...more }) as unknown as WorkplaneShape;
const group = (id: string, color: string, parts: WorkplaneShape[], multicolor: boolean) =>
  shape(id, color, { kind: "group", groupOperation: "group", groupedShapes: parts, ...(multicolor ? { multicolor: true } : {}) } as never);

describe("singleColourOf", () => {
  it("is the colour of a plain shape, case folded", () => {
    expect(singleColourOf(shape("a", "#AABBCC"))).toBe("#aabbcc");
  });
  it("is the shared colour of a group whose parts agree, and nothing for a Multicolour group, a hole or a hidden shape", () => {
    expect(singleColourOf(group("g", "#111111", [shape("p", "#aa0000"), shape("q", "#aa0000")], true))).toBe("#aa0000");
    expect(singleColourOf(group("m", "#111111", [shape("p", "#aa0000"), shape("q", "#0000aa")], true))).toBeNull();
    expect(singleColourOf(shape("h", "#aa0000", { hole: true }))).toBeNull();
    expect(singleColourOf(shape("x", "#aa0000", { hidden: true }))).toBeNull();
  });
});

describe("a Linked Smart Object counts by its bodies' colours", () => {
  const linked = (colours: string[], more: Record<string, unknown> = {}) =>
    shape("l", "#808080", { kind: "linked", linked: { link: "x", scale: 1, version: { bodies: colours.map((color) => ({ color, vertexCount: 3 })) } }, ...more } as never);
  it("one colour, or several bodies that agree, is that colour; two colours is Multicolour; the instance colour counts when Multicolour is switched off", () => {
    expect(singleColourOf(linked(["#AA0000"]))).toBe("#aa0000");
    expect(singleColourOf(linked(["#aa0000", "#aa0000"]))).toBe("#aa0000");
    expect(singleColourOf(linked(["#aa0000", "#0000aa"]))).toBeNull();
    expect(singleColourOf(linked(["#aa0000", "#0000aa"], { multicolor: false, color: "#00aa00" }))).toBe("#00aa00");
  });
});

describe("pickSameColour", () => {
  const pool = [shape("a", "#aa0000"), shape("b", "#aa0000"), shape("c", "#aa0000", { locked: true }), shape("d", "#0000aa"), group("m", "#aa0000", [shape("p", "#aa0000"), shape("q", "#0000aa")], true)];
  it("keeps the selection first, then the matches in document order; locked only when asked", () => {
    expect(pickSameColour([pool[1]], pool, false)?.ids).toEqual(["b", "a"]);
    expect(pickSameColour([pool[1]], pool, true)?.ids).toEqual(["b", "a", "c"]);
  });
  it("a selected locked shape stays selected either way, and a Multicolour group neither refers nor matches", () => {
    expect(pickSameColour([pool[2]], pool, false)?.ids).toEqual(["c", "a", "b"]);
    expect(pickSameColour([pool[4]], pool, true)).toBeNull();
    expect(pickSameColour([pool[0], pool[3]], pool, false)?.ids).toEqual(["a", "d", "b"]);
  });
  it("is unavailable without a usable colour", () => {
    expect(pickSameColour([], pool, false)).toBeNull();
    expect(pickSameColour([shape("h", "#aa0000", { hole: true })], pool, false)).toBeNull();
  });
});
