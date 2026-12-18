import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { planReparent } from "@/lib/reparent";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, bodyStats, flatLeaves, maxVertexDeviation, primitive, reconstructStrict, startKernel, TRIANGLE_LIMIT } from "./support";
import { posedFrom } from "./poseLab";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/*
 * 052 Ungroup safety audit. Ungroup of a plain group is the reparent primitive moving every child to the top level. Whatever the group's pose, structure or operation, the answer is one of two:
 * the parts come out where the bodies were (every leaf, in the world, within 0.02 mm of the vertex), or a refusal that names a reason; and a refusal never touches the input.
 */
const rebuild = (original: WorkplaneShape, parts: WorkplaneShape[], opened: readonly WorkplaneShape[] | undefined) => reconstructStrict(original, parts, opened);
const group = async (id: string, parts: WorkplaneShape[], patch: Partial<WorkplaneShape> = {}) => ({ ...(await buildGroupedShapeFromSelection(parts, TRIANGLE_LIMIT, { keepNestedGroups: true })).group!, id, name: id, ...patch }) as WorkplaneShape;
const leafMeshes = (list: readonly WorkplaneShape[]) => new Map(list.flatMap((shape) => flatLeaves(shape)).map((leaf) => [leaf.shape.name, leaf.verts]));
const deviation = (before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]) => {
  const a = leafMeshes(before), b = leafMeshes(after);
  if ([...a.keys()].sort().join() !== [...b.keys()].sort().join()) return Number.POSITIVE_INFINITY;
  return Math.max(...[...a.keys()].map((name) => maxVertexDeviation(a.get(name)!, b.get(name)!)));
};

describe("Ungroup audit", () => {
  const poses: [string, Parameters<typeof posedFrom>[1]][] = [
    ["not posed", {}],
    ["turned", { rotation: 37 }],
    ["compound turn", { rotation: 33.1234, rotationX: 12.3456, rotationZ: 7.8901 }],
    ["mirrored", { mirrorX: true, mirrorZ: true }],
    ["turned and mirrored", { rotation: 123, rotationX: 5, mirrorY: true }],
    ["evenly stretched", { stretch: [1.7, 1.7, 1.7], rotation: 15 }],
    ["unevenly stretched", { stretch: [2, 1, 0.6] }],
    ["unevenly stretched and turned", { stretch: [1.5, 0.8, 1.2], rotation: 30 }],
  ];
  const structures: [string, () => Promise<WorkplaneShape>][] = [
    ["two boxes", () => group("G", [primitive("a", "box", { x: 0 }), primitive("b", "box", { x: 40, width: 14, height: 22 })])],
    ["box, cylinder and a hole", () => group("G", [primitive("a", "box", { width: 60 }), primitive("c", "cylinder", { x: 10, hole: true, width: 12, depth: 12 })])],
    ["nested", async () => group("G", [await group("In", [primitive("a", "box", { x: 0 }), primitive("b", "sphere", { x: 30 })]), primitive("c", "box", { x: 80 })])],
    ["a part at an angle", () => group("G", [primitive("a", "box", { x: 0, rotation: 30 }), primitive("b", "box", { x: 50 })])],
    ["bundle", () => group("G", [primitive("a", "box", { x: 0 }), primitive("b", "cone", { x: 40 })], { groupOperation: "bundle" })],
  ];
  const results: string[] = [];
  for (const [structure, make] of structures) {
    for (const [pose, frame] of poses) {
      it(`${structure}, ${pose}: out exactly or refused, input untouched`, async () => {
        const built = await make();
        const posed = { ...posedFrom(built, frame), id: "G", name: "G" } as WorkplaneShape;
        const doc = [primitive("before", "box", { x: -200 }), posed, primitive("after", "box", { x: 300 })];
        const snapshot = JSON.stringify(doc);
        const children = posed.groupedShapes!.map((child) => child.id);
        const plan = await planReparent(doc, children, { to: "top" }, rebuild);
        expect(JSON.stringify(doc)).toBe(snapshot);
        if (!plan.ok) { expect(plan.message.length).toBeGreaterThan(10); results.push(`${structure} / ${pose}: refused`); return; }
        expect(plan.shapes.map((shape) => shape.id).slice(0, 1)).toEqual(["before"]);
        expect(plan.shapes.at(-1)!.id).toBe("after");
        expect(plan.shapes.some((shape) => shape.id === "G")).toBe(false);
        expect(plan.shapes.map((shape) => shape.id).slice(1, 1 + children.length)).toEqual(children);
        // the group's own bodies and the parts that came out are the same bodies in the same place
        const worst = deviation([posed], plan.shapes.filter((shape) => children.includes(shape.id)));
        expect(worst, `${structure} / ${pose}`).toBeLessThan(0.02);
        // independent of the placement code: the group's own body (as it is drawn) and the parts that came out fill the same box
        if (!structure.includes("hole")) {
          const box = bodyStats(posed).bbox, now = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
          for (const leaf of plan.shapes.filter((shape) => children.includes(shape.id)).flatMap((shape) => flatLeaves(shape))) {
            for (let i = 0; i < leaf.verts.length; i += 3) for (let axis = 0; axis < 3; axis += 1) { now[axis] = Math.min(now[axis], leaf.verts[i + axis]); now[axis + 3] = Math.max(now[axis + 3], leaf.verts[i + axis]); }
          }
          box.forEach((value, i) => expect(Math.abs(value - now[i]), `${structure} / ${pose}: bbox ${i}`).toBeLessThan(0.05));
        }
        results.push(`${structure} / ${pose}: out, ${worst.toFixed(4)} mm`);
      });
    }
  }
  it("tells what was refused and what came out", () => {
    require("node:fs").writeFileSync("/tmp/ungroup-audit.txt", results.join("\n"));
    expect(results.length).toBe(structures.length * poses.length);
  });
});
