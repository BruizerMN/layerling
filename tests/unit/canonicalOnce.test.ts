import { describe, expect, it } from "vitest";
import { canonicalizeChanged } from "@/lib/document/canonicalOnce";
import type { WorkplaneShape } from "@/types/layerling";

const part = { id: "p", name: "p", kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0 } as WorkplaneShape;

describe("canonicalizing only what changed", () => {
  it("hands an object it produced back as the very same object, parts and all", () => {
    const first = canonicalizeChanged({ ...part, id: "g", groupedShapes: [part, { ...part, id: "q" }] });
    const again = canonicalizeChanged(first);
    expect(again).toBe(first);
    expect(again.groupedShapes).toBe(first.groupedShapes);
  });
  it("canonicalizes a changed copy, and leaves what it was copied from alone", () => {
    const first = canonicalizeChanged(part);
    const before = JSON.stringify(first);
    const changed = canonicalizeChanged({ ...first, name: "renamed" });
    expect(changed).not.toBe(first);
    expect(changed.name).toBe("renamed");
    expect(JSON.stringify(first)).toBe(before);
  });
});
