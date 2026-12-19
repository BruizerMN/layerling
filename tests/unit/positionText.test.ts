import { describe, expect, it } from "vitest";
import { formatPositionNumber, formatPositionText, parsePositionText } from "@/lib/positionText";

describe("position text", () => {
  it("formats in millimetres with up to four decimals, no trailing zeros, never -0", () => {
    expect(formatPositionText({ x: 12.5, y: -3, z: 0 })).toBe("X 12.5 mm, Y -3 mm, Z 0 mm");
    expect(formatPositionNumber(1 / 3)).toBe("0.3333");
    expect(formatPositionNumber(-0.00001)).toBe("0");
    expect(formatPositionNumber(100)).toBe("100");
  });
  it("round-trips what it writes", () => {
    const text = formatPositionText({ x: -120.25, y: 33.3333, z: 4 });
    expect(parsePositionText(text)).toEqual({ ok: true, position: { x: -120.25, y: 33.3333, z: 4 } });
  });
  it("accepts labels in any order, bare numbers, several separators and units", () => {
    expect(parsePositionText("Z 4, X 1, Y 2")).toEqual({ ok: true, position: { x: 1, y: 2, z: 4 } });
    expect(parsePositionText("1, 2, 3")).toEqual({ ok: true, position: { x: 1, y: 2, z: 3 } });
    expect(parsePositionText("1;2;3")).toEqual({ ok: true, position: { x: 1, y: 2, z: 3 } });
    expect(parsePositionText("1\t2\n3")).toEqual({ ok: true, position: { x: 1, y: 2, z: 3 } });
    expect(parsePositionText("x: 1 cm, y: 0.5 in, z = 2 m")).toEqual({ ok: true, position: { x: 10, y: 12.7, z: 2000 } });
    expect(parsePositionText('1", 2", 3"')).toEqual({ ok: true, position: { x: 25.4, y: 50.8, z: 76.2 } });
  });
  it("refuses anything that is not exactly three numbers", () => {
    for (const text of ["", "hello", "1, 2", "1, 2, 3, 4", "X 1, Y 2", "X 1, X 2, Z 3", "1, two, 3", "1 2 3 nonsense", "X 1, 2, Z 3", "1e999, 2, 3"]) {
      expect(parsePositionText(text).ok, text).toBe(false);
    }
  });
  it("says a copied Layerling object is not a position, and refuses absurd distances", () => {
    expect(parsePositionText('LAYERLING/1\n{"shapes":[]}')).toEqual({ ok: false, reason: "object-copy" });
    expect(parsePositionText("1, 2, 99999999")).toEqual({ ok: false, reason: "out-of-range" });
  });
});
