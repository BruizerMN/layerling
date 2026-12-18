import { describe, expect, it } from "vitest";
import { appendEditorHistorySnapshot, editorHistoryEntry, membershipSignature, sameMembership, stepKey, withMembership } from "@/lib/editorHistory";
import type { WorkplaneShape } from "@/types/layerling";

const box = (id: string, x = 0) => ({ id, name: id, kind: "box", color: "#888888", x, z: 0, elevation: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0 }) as WorkplaneShape;
const level = (id: string, childIds: string[]) => ({ original: { id }, childIds });

/* 052 C6: a step records which objects the open levels held, so moving a part between levels is a step of its own and the levels of a step are found again by a key that knows it. */
describe("membership of a history step", () => {
  const shapes = [box("a"), box("b", 20)];
  const base = editorHistoryEntry(shapes, [], []);
  it("outside a session nothing changes: no signature, the same entry, the fingerprint as the key", () => {
    expect(membershipSignature([])).toBe("");
    expect(withMembership(base, "")).toBe(base);
    expect(stepKey(base)).toBe(base.fingerprint);
  });
  it("the signature follows the members, not their order, and tells levels apart", () => {
    const a = membershipSignature([level("G", ["a", "b"])]);
    expect(membershipSignature([level("G", ["b", "a"])])).toBe(a);
    expect(membershipSignature([level("G", ["a"])])).not.toBe(a);
    expect(membershipSignature([level("G", ["a"]), level("H", ["b"])])).not.toBe(membershipSignature([level("G", ["a", "b"])]));
    expect(membershipSignature([level("H", ["a", "b"])])).not.toBe(a);
  });
  it("the same shapes with other members are a new step; with the same members, not", () => {
    const one = withMembership(base, membershipSignature([level("G", ["a", "b"])]));
    const moved = withMembership(base, membershipSignature([level("G", ["a"]), level("H", ["b"])]));
    const first = appendEditorHistorySnapshot([one], 0, moved);
    expect(first.changed).toBe(true);
    expect(first.entries).toHaveLength(2);
    expect(appendEditorHistorySnapshot([one], 0, withMembership(base, membershipSignature([level("G", ["b", "a"])]))).changed).toBe(false);
    expect(sameMembership(undefined, "")).toBe(true);
  });
  it("the two steps are kept apart by the key", () => {
    const one = withMembership(base, membershipSignature([level("G", ["a", "b"])]));
    const moved = withMembership(base, membershipSignature([level("G", ["a"]), level("H", ["b"])]));
    expect(stepKey(one)).not.toBe(stepKey(moved));
    expect(one.fingerprint).toBe(moved.fingerprint);
  });
});

describe("the record of the open levels is read by stepKey only (ratchet)", () => {
  it("no use of openGroupHistoryRef is keyed by a bare fingerprint", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const source = readFileSync(path.resolve(__dirname, "../../apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const lines = source.split("\n").filter((line) => line.includes("openGroupHistoryRef"));
    expect(lines.length).toBeGreaterThan(10);
    expect(lines.filter((line) => /\.fingerprint/.test(line))).toEqual([]);
  });
});
