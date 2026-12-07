import { describe, expect, it } from "vitest";
import { reviewEdit, replacementRefused, type Replacement } from "@/lib/document/commandRules";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { applyMerge } from "@/lib/visualGroups";
import type { WorkplaneShape } from "@/types/layerling";

/* L1-4 family 5: what the command boundary costs. A structural plan on a large scene: the review of a declared replacement, and the Visual Groups change it carries.
 * The geometry itself (the worker) is not here: it is off the main thread and is measured by the frame gaps of the performance comparison. */
const box = (id: string): WorkplaneShape => canonicalizeShape({ id, name: id, kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0 });
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const time = (fn: () => void, runs = 9) => median(Array.from({ length: runs }, () => { const t = performance.now(); fn(); return performance.now() - t; }));

describe.each([500, 5000])("a scene of %i objects", (n) => {
  const scene = Array.from({ length: n }, (_, i) => box(`s${i}`));
  const from = ["s0", "s1", "s2"];
  const group = canonicalizeShape({ ...box("G"), kind: "group", groupedShapes: from.map((id) => box(id)) });
  const next = [...scene.slice(3), group];
  const declared: Replacement[] = [{ kind: "group", from, to: ["G"] }];
  it("the whole review of a declared Group, and of the same change as a removal", () => {
    const withDeclaration = time(() => { reviewEdit(scene, next, { members: null, canonicalize: (shape) => shape, replaces: declared }); });
    const plain = time(() => { reviewEdit(scene, scene.slice(0, -1), { members: null, canonicalize: (shape) => shape }); });
    const declaredOnly = time(() => { replacementRefused(scene, next, declared); });
    process.stdout.write(`[cost] ${n} objects: review with a declared replacement ${withDeclaration.toFixed(2)} ms, the declaration alone ${declaredOnly.toFixed(2)} ms, a plain removal ${plain.toFixed(2)} ms\n`);
    expect(withDeclaration).toBeLessThan(150);
  });
  it("the Visual Groups change a merge carries", () => {
    const registry = { items: [{ id: "V", name: "V", hidden: false, locked: false, items: scene.map((shape) => ({ object: shape.id })) }] } as never;
    const merge = time(() => { applyMerge(registry, from, "G", "V"); });
    process.stdout.write(`[cost] ${n} objects in one Visual Group: applyMerge ${merge.toFixed(2)} ms\n`);
    expect(merge).toBeLessThan(150);
  });
});
