import { describe, expect, it } from "vitest";
import { groupedShape, restoreGroupedChildren } from "@/lib/editorBooleans";
import { meshForShape } from "@/lib/editorMeshCore";
import { nestedIsolationSupport, placeNestedForIsolation } from "@/lib/nestedIsolation";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Build 0138 Step 1 (failing first): which nested constituents Workspace View Isolation may show. The rule comes from the surface-distance verification on SAUD, Foshay and synthetic hierarchies
 * (docs/WORKSPACE-VIEW-ISOLATION-HARNESS/results-exactness.txt in the native repo): the world-space placement `restoreGroupedChildren` gives is exact (within tessellation, under 0.05 % of the diagonal) for mirrored, rotated,
 * unevenly resized and deeply nested groups, EXCEPT where an ancestor is stretched unevenly and a node below it is turned off the axes: that is a shear, which a stretched primitive cannot represent. Such a path must be
 * REFUSED, never approximated; and every refusal must be a real inexactness (no needless refusals).
 */
const box = (o: Partial<WorkplaneShape>): WorkplaneShape => ({ id: "s" + Math.random().toString(36).slice(2, 8), name: "Part", kind: "box", color: "#2f80ed", x: 0, z: 0, elevation: 0, rotation: 0, width: 20, depth: 20, height: 20, size: 20, ...o });
const leaves = (turn: boolean) => (["box", "cylinder", "cone", "sphere"] as const).map((k, i) => box({
  kind: k as never, x: i * 25, z: (i % 2) * 18, elevation: i * 4, width: 20 + i * 3, depth: k === "box" ? 16 + i * 2 : 20 + i * 3, height: 14 + i * 5,
  rotation: turn ? 33 + i * 17 : (i % 4) * 90, rotationX: turn ? 12 * i : 0, rotationZ: turn ? 9 * i : 0,
}));
type V = number[]; type Mesh = { vertices: V[]; faces: number[][] };
const sub = (a: V, b: V) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; const addv = (a: V, b: V, s: number) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
function tri(p: V, a: V, b: V, c: V): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a); const d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return dot(ap, ap);
  const bp = sub(p, b); const d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return dot(bp, bp);
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const d = sub(p, addv(a, ab, d1 / (d1 - d3))); return dot(d, d); }
  const cp = sub(p, c); const d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return dot(cp, cp);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { const d = sub(p, addv(a, ac, d2 / (d2 - d6))); return dot(d, d); }
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const d = sub(p, addv(b, sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6)))); return dot(d, d); }
  const den = 1 / (va + vb + vc); const d = sub(p, addv(addv(a, ab, vb * den), ac, vc * den)); return dot(d, d);
}
const oneWay = (from: Mesh, to: Mesh) => { const stride = Math.max(1, Math.floor(from.vertices.length / 150)); let w = 0; for (let i = 0; i < from.vertices.length; i += stride) { let b = Infinity; for (const f of to.faces) { const d = tri(from.vertices[i], to.vertices[f[0]], to.vertices[f[1]], to.vertices[f[2]]); if (d < b) b = d; } w = Math.max(w, b); } return Math.sqrt(w); };
const diag = (m: Mesh) => { const lo = [1e18, 1e18, 1e18], hi = [-1e18, -1e18, -1e18]; for (const v of m.vertices) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); } return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1; };
/** The child at `index` as it lies inside the group's own (world) mesh: the groups' meshes are concatenations in child order. */
function slice(group: WorkplaneShape, mesh: Mesh, index: number): Mesh {
  let v0 = 0, f0 = 0; const kids = group.groupedShapes!;
  for (let i = 0; i < kids.length; i++) { const m = meshForShape(kids[i]); if (i === index) return { vertices: mesh.vertices.slice(v0, v0 + m.vertices.length), faces: mesh.faces.slice(f0, f0 + m.faces.length).map((f) => f.map((x) => x - v0)) }; v0 += m.vertices.length; f0 += m.faces.length; }
  throw new Error("no such child");
}
function truth(root: WorkplaneShape, path: number[]): Mesh { let g = root; let m = meshForShape(root); for (const i of path) { m = slice(g, m, i); g = g.groupedShapes![i]; } return m; }
function placed(root: WorkplaneShape, path: number[]) { let p = root; for (const i of path) p = restoreGroupedChildren(p)[i]; return p; }
const deviation = (root: WorkplaneShape, path: number[]) => { const ref = truth(root, path); const mine = meshForShape({ ...placed(root, path), hidden: false }); return Math.max(oneWay(mine, ref), oneWay(ref, mine)) / diag(ref); };

const variants: [string, (g: WorkplaneShape) => WorkplaneShape][] = [
  ["plain", (g) => g],
  ["uniform stretch", (g) => ({ ...g, width: g.width * 1.7, depth: g.depth * 1.7, height: g.height * 1.7 })],
  ["uneven stretch", (g) => ({ ...g, width: g.width * 2.3, depth: g.depth * 0.6, height: g.height * 1.4 })],
  ["mirrored", (g) => ({ ...g, mirrorX: true })],
  ["mirrored, uneven", (g) => ({ ...g, mirrorY: true, width: g.width * 1.5, height: g.height * 0.7 })],
  ["rotated", (g) => ({ ...g, rotation: 37, rotationX: 15 })],
  ["mirrored, rotated, uneven", (g) => ({ ...g, mirrorZ: true, rotation: 61, width: g.width * 1.9, depth: g.depth * 0.8 })],
];
const cases = (turn: boolean) => variants.map(([name, f]) => ({ name: `${name}${turn ? ", parts turned" : ""}`, root: f(groupedShape(leaves(turn))!), turn }));

// The rotation of the stretched group itself (top) is exact; a rotation of a part BELOW the stretch would shear it (refused, covered by the next test).
describe("the gate agrees with the geometry, in both directions", () => {
  for (const turn of [false, true]) for (const c of cases(turn)) {
    it(`depth 1: ${c.name}`, () => {
      for (let i = 0; i < c.root.groupedShapes!.length; i++) {
        const support = nestedIsolationSupport([c.root], { rootId: c.root.id, indices: [i] });
        const d = deviation(c.root, [i]);
        if (support.kind === "exact") expect(d, `${c.name} [${i}] declared exact`).toBeLessThan(0.0005);
        else { expect(support.reason.length).toBeGreaterThan(10); expect(d, `${c.name} [${i}] refused: it must really be inexact (no needless refusal)`).toBeGreaterThan(0.002); }
      }
    });
  }
  it("deep: a rotated, mirrored, unevenly stretched chain of three groups is exact while no part is turned under the stretch", () => {
    const inner = groupedShape(leaves(false))!;
    const mid = { ...groupedShape([inner, box({ kind: "cylinder" as never, x: 60, width: 18, depth: 18, height: 30 })])!, mirrorX: true };
    const topBase = groupedShape([mid, box({ x: -50, z: 10 })])!;
    const top = { ...topBase, width: topBase.width * 1.3, height: topBase.height * 0.9, rotation: 20 };
    for (const path of [[0], [0, 0], [0, 1], [0, 0, 0], [0, 0, 3]]) {
      expect(nestedIsolationSupport([top], { rootId: top.id, indices: path }).kind, JSON.stringify(path)).toBe("exact");
      expect(deviation(top, path)).toBeLessThan(0.0005);
    }
  });
  it("deep: a part turned off the axes anywhere below an unevenly stretched ancestor is refused", () => {
    const inner = groupedShape(leaves(true))!;
    const top0 = groupedShape([groupedShape([inner, box({ x: 70 })])!, box({ x: -50 })])!;
    const top = { ...top0, width: top0.width * 1.3, height: top0.height * 0.9 };
    for (const path of [[0, 0, 0], [0, 0, 1]]) { expect(nestedIsolationSupport([top], { rootId: top.id, indices: path }).kind, JSON.stringify(path)).toBe("refused"); expect(deviation(top, path)).toBeGreaterThan(0.002); }
  });
  it("the placed constituent is handed back at its world position and size, never an ancestor body", () => {
    const g = groupedShape(leaves(false))!;
    const placedShape = placeNestedForIsolation([g], { rootId: g.id, indices: [1] });
    expect(placedShape?.id).not.toBe(g.id);
    expect(placedShape?.groupedShapes?.length ?? 0).toBe(0);
  });
  it("a missing, hidden or unresolved path is refused with a reason, not drawn as something else", () => {
    const g = groupedShape(leaves(false))!;
    expect(nestedIsolationSupport([g], { rootId: "nope", indices: [0] }).kind).toBe("refused");
    expect(nestedIsolationSupport([g], { rootId: g.id, indices: [99] }).kind).toBe("refused");
    const hidden = { ...g, groupedShapes: g.groupedShapes!.map((c, i) => (i === 0 ? { ...c, hidden: true } : c)) };
    expect(nestedIsolationSupport([hidden], { rootId: g.id, indices: [0] }).kind).toBe("refused");
  });
});
