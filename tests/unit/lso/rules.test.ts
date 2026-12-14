/** A linked object may be arranged but never modelled with, whatever tool asks: judged by what an edit leaves behind. */
import { describe, expect, it } from "vitest";
import { expandBundles } from "@/lib/editorBooleans";
import { meshForShape } from "@/lib/editorMeshCore";
import { reviewEdit } from "@/lib/document/commandRules";
import { canPaintShape } from "@/lib/paint";
import { linkedEditRefused, normalizeLinked } from "@/lib/lso/rules";
import { canonicalizeShape, cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { instance, version } from "./fixtures";

const box = (patch: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id: "box", name: "Box", kind: "box", color: "#d41721", x: 30, z: 0, elevation: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0, ...patch }) as WorkplaneShape;
const accepted = () => version([{ at: [0, 0, 0], size: [10, 20, 4] }]);
const link = async (patch: Parameters<typeof instance>[1] = {}) => instance(await accepted(), { id: "link", ...patch });
const group = (operation: string, parts: WorkplaneShape[], patch: Record<string, unknown> = {}) =>
  ({ ...box({ id: "group", name: "Group" }), groupOperation: operation, groupedShapes: parts, groupedBaseWidth: 10, groupedBaseHeight: 10, groupedBaseDepth: 10, ...patch }) as WorkplaneShape;

describe("scale", () => {
  it.each([
    ["a handle pulling the width", { width: 25 }, 2.5],
    ["a typed height", { height: 10 }, 0.5],
    ["a handle pulling the depth in", { depth: 1 }, 0.25],
    ["all three in proportion", { width: 30, height: 60, depth: 12 }, 3],
  ])("reads %s as one even scale", async (_name, patch, scale) => {
    const next = normalizeLinked({ ...(await link()), ...patch });
    expect(next.linked!.scale).toBeCloseTo(scale, 9);
    expect([next.width, next.height, next.depth]).toEqual([10 * scale, 20 * scale, 4 * scale]);
  });

  it("leaves a shape that agrees with itself untouched, and never makes it a hole", async () => {
    const shape = await link({ scale: 2 });
    expect(normalizeLinked(shape)).toBe(shape);
    expect(normalizeLinked({ ...shape, hole: true }).hole).toBeUndefined();
    expect(canonicalizeShape({ ...shape, width: shape.width * 2 }).linked!.scale).toBe(4);
  });

  it("is never taken to nothing or to absurd sizes", async () => {
    expect(normalizeLinked({ ...(await link()), width: 1e9 }).linked!.scale).toBe(1000);
    expect(normalizeLinked({ ...(await link()), width: 1e-9 }).linked!.scale).toBe(0.01);
  });
});

describe("what an edit may leave behind", () => {
  it("allows moving, turning, mirroring, scaling, recolouring, hiding, locking, copying, bundling and deleting", async () => {
    const shape = await link();
    const before = [shape, box()];
    const allowed: [string, WorkplaneShape[]][] = [
      ["move", [{ ...shape, x: 5, rotation: 90, mirrorX: true }, before[1]]],
      ["scale", [canonicalizeShape({ ...shape, width: 20 }), before[1]]],
      ["colour", [{ ...shape, multicolor: false, color: "#000000", hidden: true, locked: true, name: "North window" }, before[1]]],
      ["copy", [...before, cloneWorkplaneShapeTreeWithFreshIds(shape, "copy")]],
      ["bundle", [group("bundle", [shape, box()])]],
      ["delete", [before[1]]],
      ["delete both", []],
    ];
    for (const [name, after] of allowed) expect(linkedEditRefused(before, after), name).toBeNull();
  });

  it.each(["group", "intersection", "hull", "loft"])("refuses a %s holding one, at any depth", async (operation) => {
    const shape = await link();
    expect(linkedEditRefused([shape, box()], [group(operation, [shape, box()])])).not.toBeNull();
    expect(linkedEditRefused([shape, box()], [group(operation, [group("bundle", [shape]), box()])])).not.toBeNull();
    expect(linkedEditRefused([shape, box()], [group("bundle", [group(operation, [shape, box()])])])).not.toBeNull();
  });

  it.each([
    ["a hole", { hole: true }],
    ["paint", { paint: [{}] }],
    ["an edge treatment", { edgeTreatments: [{}] }],
    ["a surface pattern", { surfaceTexture: {} }],
    ["a stored mesh of its own", { importedMesh: {} }],
    ["a twist", { extrudeTwist: 15 }],
    ["another kind", { kind: "mesh" }],
  ])("refuses giving it %s", async (_name, patch) => {
    const shape = await link();
    expect(linkedEditRefused([shape], [{ ...shape, ...patch } as WorkplaneShape])).not.toBeNull();
  });

  it("refuses a tool that turns one into new objects, though deleting it is fine", async () => {
    const shape = await link();
    const piece = box({ id: "piece-1", kind: "mesh" });
    expect(linkedEditRefused([shape], [piece, box({ id: "piece-2" })])).toBe(shape);
    expect(linkedEditRefused([shape, box()], [box()])).toBeNull();
  });

  it("refuses stretching a bundle that holds one unevenly, and allows stretching it evenly", async () => {
    const bundle = group("bundle", [await link(), box()]);
    expect(linkedEditRefused([bundle], [{ ...bundle, width: 20 }])).not.toBeNull();
    expect(linkedEditRefused([bundle], [{ ...bundle, width: 20, height: 20, depth: 20 }])).toBeNull();
  });

  it("is judged at the command boundary, for the whole edit", async () => {
    const shape = await link();
    const review = reviewEdit([shape, box()], [group("group", [shape, box()])], { members: null, canonicalize: canonicalizeShape });
    expect(review).toMatchObject({ outcome: "refused", reason: "linked" });
    expect(reviewEdit([shape], [{ ...shape, x: 4 }], { members: null, canonicalize: canonicalizeShape })).toEqual({ outcome: "apply" });
  });

  it("cannot be painted", async () => {
    expect(canPaintShape(await link())).toBe(false);
  });
});

describe("a linked object inside a bundle", () => {
  it("still exports, at the bundle's even scale, when the bundle is taken apart for export", async () => {
    const part = await link({ origin: [-5, -10, -2] });
    const bundle = group("bundle", [part], { width: 20, height: 40, depth: 8, groupedBaseWidth: 10, groupedBaseHeight: 20, groupedBaseDepth: 4, x: 0, z: 0 });
    const [out] = expandBundles([bundle]);
    // The bundle's stretch becomes part of the instance's own scale; it still shows the same version.
    expect(out.linked!.version).toBe(part.linked!.version);
    const ys = meshForShape(out).vertices.map(([, y]) => y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(40, 6);
  });
});
