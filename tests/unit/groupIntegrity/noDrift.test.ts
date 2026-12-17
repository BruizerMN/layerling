import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import * as THREE from "three";
import { buildGroupedShapeFromSelection, quaternionForShape, restoreGroupedChildren } from "@/lib/editorBooleans";
import { needsPreciseAngles } from "@/lib/exactAngles";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, primitive, reconstructStrict, startKernel, TRIANGLE_LIMIT } from "./support";
import { openParts, posedFrom } from "./poseLab";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/* 052 precise angles: repeating hierarchy operations on compound rotations does not drift. Measured as the largest distance any corner of any part moves in the world, in millimetres, on parts of a metre. */
const corners = (p: WorkplaneShape) => {
  const q = quaternionForShape(p);
  const c = new THREE.Vector3(p.x, (p.elevation ?? 0) + p.height / 2, p.z);
  return [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((d) => new THREE.Vector3(a * p.width / 2, b * p.height / 2, d * p.depth / 2).applyQuaternion(q).add(c))));
};
const worldDrift = (before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]) => Math.max(...before.map((p, i) => Math.max(...corners(p).map((c, k) => c.distanceTo(corners(after[i])[k])))));

describe("no drift on compound rotations (parts of a metre)", () => {
  let base: WorkplaneShape;
  beforeAll(async () => {
    base = (await buildGroupedShapeFromSelection([primitive("A", "box", { x: 0, width: 1000, depth: 400, height: 300 }), primitive("B", "box", { x: 600, z: 200, width: 700, depth: 300, height: 500, rotation: 17.3 })], TRIANGLE_LIMIT)).group!;
  });
  it("30 times: move a part and move it back, Done each time (turned, compound group)", async () => {
    let G = { ...posedFrom(base, {}), rotation: 33.1234, rotationX: 12.3456, rotationZ: 7.8901 } as WorkplaneShape;
    const start = restoreGroupedChildren(G);
    for (let i = 0; i < 30; i += 1) {
      for (const dx of [37, -37]) {
        const opened = openParts(G);
        const parts = opened.map((p, k) => (k === 1 ? { ...p, x: p.x + dx } : p));
        const result = await reconstructStrict(G, parts, opened);
        expect(result.group, `cycle ${i}: ${String(result.failure)}`).toBeTruthy();
        G = result.group!;
      }
    }
    expect(worldDrift(start, restoreGroupedChildren(G))).toBeLessThan(0.01);
    expect([G.rotation, G.rotationX, G.rotationZ]).toEqual([33.1234, 12.3456, 7.8901]);
  });
  it("20 times: Ungroup then Group again keeps every part where it was", async () => {
    let G = { ...posedFrom(base, {}), rotation: 33.1234, rotationX: 12.3456, rotationZ: 7.8901 } as WorkplaneShape;
    const start = restoreGroupedChildren(G);
    let parts = start;
    for (let i = 0; i < 20; i += 1) {
      G = (await buildGroupedShapeFromSelection(parts.map((p) => ({ ...p })), TRIANGLE_LIMIT)).group!;
      parts = restoreGroupedChildren(G);
    }
    expect(worldDrift(start, parts)).toBeLessThan(0.01);
    expect(typeof needsPreciseAngles(parts)).toBe("boolean");
  });
});
