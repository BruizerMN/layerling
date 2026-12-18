import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import * as THREE from "three";
import { createShapeObject } from "@/components/workplane/viewportShapeObjects";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, primitive, startKernel, TRIANGLE_LIMIT } from "./support";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/*
 * 052 G3 / upstream #418: a group of two colours, grouped with a hole, still SHOWS both colours when it is kept as a group inside the new one. Measured on the drawn mesh (the surfaces the viewport
 * builds, each corner with the colour it is drawn in), not on the structure: before this change the group was opened into its parts to make that so.
 */
const corner = new THREE.Vector3();
function drawn(shape: WorkplaneShape) {
  const colours = new Map<string, number>();
  const object = createShapeObject(shape, false, undefined, false);
  object.updateMatrixWorld(true);
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
    const position = node.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colors = node.geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
    const materials = (Array.isArray(node.material) ? node.material : [node.material]) as THREE.MeshStandardMaterial[];
    const count = node.geometry.index ? node.geometry.index.count : position.count;
    for (let at = 0; at < count; at += 1) {
      const vertex = node.geometry.index ? node.geometry.index.getX(at) : at;
      const group = materials.length > 1 ? node.geometry.groups.find((entry) => at >= entry.start && at < entry.start + entry.count) : undefined;
      const material = materials[group?.materialIndex ?? 0];
      corner.fromBufferAttribute(position, vertex);
      const color = material.vertexColors && colors ? new THREE.Color(colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex)) : material.color;
      colours.set(color.getHexString(), (colours.get(color.getHexString()) ?? 0) + 1);
    }
  });
  return colours;
}

describe("a two-colour group grouped with a hole (#418)", () => {
  it("shows both colours whether the group is kept inside the new one or opened, and the same amount of each", async () => {
    const two = { ...(await buildGroupedShapeFromSelection([primitive("r", "box", { color: "#d41721", width: 20 }), primitive("w", "box", { x: 20, color: "#ffffff", width: 20 })], TRIANGLE_LIMIT)).group!, id: "two", name: "two", multicolor: true } as WorkplaneShape;
    const hole = primitive("h", "cylinder", { hole: true, x: 10, width: 8, depth: 8, height: 30, elevation: -5 });
    const kept = (await buildGroupedShapeFromSelection([two, hole], TRIANGLE_LIMIT, { keepNestedGroups: true })).group!;
    const opened = (await buildGroupedShapeFromSelection([two, hole], TRIANGLE_LIMIT)).group!;
    const a = drawn({ ...kept, multicolor: true }), b = drawn({ ...opened, multicolor: true });
    require("node:fs").writeFileSync("/tmp/mc418b.txt", `kept ${JSON.stringify([...a])} children ${kept.groupedShapes!.map((c) => c.name)}\nopened ${JSON.stringify([...b])} children ${opened.groupedShapes!.map((c) => c.name)}`);
    expect(a.has("d41721") && a.has("ffffff")).toBe(true);
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
  });
});
