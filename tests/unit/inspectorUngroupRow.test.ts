import { describe, expect, it } from "vitest";
import { groupedShape } from "@/lib/editorBooleans";
import { generalRows } from "@/lib/inspector/generalRows";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive } from "./groupIntegrity/support";

/* 052: the Inspector's Group section offers Ungroup beside Edit Group, disabled with the reason as its hint. */
const group = () => ({ ...groupedShape([primitive("a", "box"), primitive("b", "box", { x: 40 })])!, id: "G" }) as WorkplaneShape;
const rowOf = (shape: WorkplaneShape, options: Parameters<typeof generalRows>[2]) => generalRows(shape, () => undefined, options).find((entry) => (entry.config as { id?: string }).id === "ungroup");

describe("Inspector Ungroup row", () => {
  it("is offered for a group when the host can ungroup, enabled when nothing blocks it", () => {
    const row = rowOf(group(), { onUngroup: () => undefined, ungroupBlocked: null })!;
    expect(row.section).toBe("group");
    expect((row.config as { disabled?: boolean }).disabled).toBe(false);
  });
  it("is disabled with the reason as its hint", () => {
    const row = rowOf(group(), { onUngroup: () => undefined, ungroupBlocked: "Finish editing first." })!;
    expect((row.config as { disabled?: boolean; hint?: string }).disabled).toBe(true);
    expect((row.config as { hint?: string }).hint).toBe("Finish editing first.");
  });
  it("reads Unbundle for a bundle", () => {
    const bundle = { ...group(), groupOperation: "bundle" } as WorkplaneShape;
    expect((rowOf(bundle, { onUngroup: () => undefined })!.config as { label?: string }).label).toBe("Unbundle");
  });
  it("is not there for a single object, or when the host offers no Ungroup", () => {
    expect(rowOf(primitive("p", "box"), { onUngroup: () => undefined })).toBeUndefined();
    expect(rowOf(group(), {})).toBeUndefined();
  });
});
