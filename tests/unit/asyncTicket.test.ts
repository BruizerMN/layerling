import { describe, expect, it } from "vitest";
import { ALWAYS_COMPATIBLE, PLACEMENT_FIELDS, changedFields, judgeTicket, rebuilt, takeTicket } from "@/lib/document/asyncTicket";
import type { WorkplaneShape } from "@/types/layerling";

/* L1-5 (P18): the dependency ticket, on its own. The editor's paths are exercised in tests/l1 (l15*.l1.ts, invariants I7). */

const shape = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id, name: id, kind: "box", color: "#123456", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra } as WorkplaneShape);
const store = {};
const doc = { store, replacements: 3 };
const now = (shapes: WorkplaneShape[], extra: Partial<{ document: typeof doc; context: number }> = {}) => ({ document: doc, context: 7, shapes, ...extra });

describe("what a ticket depends on", () => {
  const base = shape("A");
  const ticket = takeTicket("t", doc, 7, [{ base, use: "rebuild", compatible: PLACEMENT_FIELDS }]);
  it("holds: the same document, context and operand (and compatible changes of it)", () => {
    expect(judgeTicket(ticket, now([base, shape("B")]))).toBeNull();
    expect(judgeTicket(ticket, now([{ ...base, name: "renamed", x: 40, hidden: true }]))).toBeNull();
  });
  it("another document: another store, or this one replaced since (open, revert, recovery)", () => {
    expect(judgeTicket(ticket, now([base], { document: { store: {}, replacements: 3 } }))).toEqual({ reason: "document" });
    expect(judgeTicket(ticket, now([base], { document: { store, replacements: 4 } }))).toEqual({ reason: "document" });
  });
  it("another editing context", () => expect(judgeTicket(ticket, now([base], { context: 8 }))).toEqual({ reason: "context" }));
  it("the operand is gone (never retargeted to another object)", () => expect(judgeTicket(ticket, now([shape("B")]))).toEqual({ reason: "gone", id: "A" }));
  it("the operand changed in what the result depends on", () => {
    expect(judgeTicket(ticket, now([{ ...base, width: 30 }]))).toEqual({ reason: "changed", id: "A", fields: ["width"] });
  });
  it("unrelated objects are not dependencies, whatever happens to them", () => {
    expect(judgeTicket(ticket, now([base]))).toBeNull();
    expect(judgeTicket(ticket, now([base, shape("C", { width: 99 })]))).toBeNull();
  });
});

describe("the operand's use", () => {
  it("consume: ANY change refuses (even a rename): what was changed would be lost with it", () => {
    const base = shape("A");
    const ticket = takeTicket("t", doc, 7, [{ base, use: "consume", compatible: PLACEMENT_FIELDS }]);
    expect(judgeTicket(ticket, now([base]))).toBeNull();
    expect(judgeTicket(ticket, now([{ ...base, name: "x" }]))).toMatchObject({ reason: "changed", fields: ["name"] });
  });
  it("input: names, colours, visibility and locks are compatible by default; geometry and place are not", () => {
    const base = shape("A");
    const ticket = takeTicket("t", doc, 7, [{ base, use: "input" }]);
    for (const field of ALWAYS_COMPATIBLE) expect(judgeTicket(ticket, now([{ ...base, [field]: field === "name" || field === "color" ? "zz" : true } as WorkplaneShape]))).toBeNull();
    expect(judgeTicket(ticket, now([{ ...base, x: 5 }]))).toMatchObject({ reason: "changed", fields: ["x"] });
  });
});

describe("rebuild: the result onto the object as it is now (three-way, field by field)", () => {
  const base = shape("Q", { qrCode: { text: "one" } } as never);
  const operand = takeTicket("t", doc, 7, [{ base, use: "rebuild", compatible: PLACEMENT_FIELDS }]).operands[0];
  const result = { ...base, qrCode: { text: "two" } } as WorkplaneShape;
  it("nothing edited meanwhile: the result as it is", () => expect(rebuilt(operand, base, result)).toBe(result));
  it("a compatible edit is KEPT and the result's own fields are written", () => {
    const merged = rebuilt(operand, { ...base, name: "Renamed", x: 40 }, result) as WorkplaneShape;
    expect(merged).toMatchObject({ name: "Renamed", x: 40, qrCode: { text: "two" } });
  });
  it("a field both changed is a conflict (never the stale value over the newer one)", () => {
    expect(rebuilt(operand, { ...base, name: "Renamed" }, { ...result, name: "Q (2)" })).toEqual({ conflict: ["name"] });
  });
  it("a field the result removes is removed (and only that)", () => {
    const withExtra = { ...base, imagePlate: { opacity: 1 } } as never as WorkplaneShape;
    const op = takeTicket("t", doc, 7, [{ base: withExtra, use: "rebuild" }]).operands[0];
    const { imagePlate: _gone, ...without } = withExtra as never as Record<string, unknown>;
    const merged = rebuilt(op, { ...withExtra, name: "kept" }, without as never) as Record<string, unknown>;
    expect("imagePlate" in merged).toBe(false);
    expect(merged.name).toBe("kept");
  });
  it("changedFields treats absent and undefined alike", () => expect(changedFields(shape("A"), { ...shape("A"), hidden: undefined })).toEqual([]));
});
