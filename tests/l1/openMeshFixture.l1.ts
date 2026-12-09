// @vitest-environment jsdom
/*
 * A25 (P24): writes the DISPOSABLE open-mesh fixture for the native "Repair Open Meshes with an intervening edit" case (scripts/vm/async-e2e), through the real editor and
 * its real save path, only when HL_OPENMESH_FIXTURE names where to write it (skipped otherwise). One imported mesh that is a 10 mm cube with a T-junction gap (the
 * kind of open mesh the on-load check finds and offers to repair), and one ordinary box. Test infrastructure only.
 */
import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import type { WorkplaneShape } from "@/types/layerling";

const out = process.env.HL_OPENMESH_FIXTURE;
let app: App;
afterEach(() => app?.close());

/** A 10 mm cube whose FRONT face carries an extra vertex M on its top edge that the top face does not share: a T-junction gap (what the on-load check offers to repair). */
function openCube(): number[] {
  const v = (x: number, y: number, z: number): [number, number, number] => [x * 10 - 5, y * 10, z * 10 - 5];
  const q = [v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1), v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1), v(0.5, 1, 0)];
  const tris: Array<[number, number, number]> = [
    [0, 2, 1], [0, 3, 2],                 // bottom
    [4, 5, 6], [4, 6, 7],                 // top (its front edge 4-5 is NOT split)
    [0, 1, 5], [0, 5, 8], [0, 8, 4],     // front, with M (vertex 8) on the edge 4-5
    [1, 2, 6], [1, 6, 5],                 // right
    [2, 3, 7], [2, 7, 6],                 // back
    [3, 0, 4], [3, 4, 7],                 // left
  ];
  return tris.flatMap((t) => t.flatMap((i) => q[i]));
}

describe("the open-mesh fixture", () => {
  it.skipIf(!out)("writes open-mesh.hly", async () => {
    const positions = openCube();
    const mesh = { id: "Open Mesh", name: "Open Mesh", kind: "mesh", color: "#c04040", x: -20, z: 0, elevation: 0, rotation: 0, width: 10, depth: 10, height: 10, size: 10,
      importedMesh: { positions, baseWidth: 10, baseDepth: 10, baseHeight: 10, triangleCount: positions.length / 9, sourceFormat: "stl" } } as unknown as WorkplaneShape;
    app = await App.open([mesh, box("Plain Box", { x: 30, color: "#3070c0" })]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(600);
    const saved = await app.save("save");
    expect(saved.bytes.length).toBeGreaterThan(500);
    writeFileSync(out!, saved.bytes);
  });
});
