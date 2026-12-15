/** Bodies of a linked instance keep their own heights (found while checking group extraction). */
import { describe, expect, it } from "vitest";
import manifoldModule from "manifold-3d";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { compilePublication } from "@/lib/lso/compile";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { DOC_B, instance, version } from "./fixtures";

describe("a linked instance of several bodies", () => {
  it("publishes each body where its source has it, also one that floats above the lowest", async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
    const source = await version([{ at: [0, 0, 0], size: [10, 10, 10] }, { at: [3, 20, 3], size: [4, 4, 4], color: "#0098c7" }]);
    const published = await compilePublication({ shapes: [instance(source, { id: "i", origin: [100, 50, -30] })], documentId: DOC_B, revisionId: "00000000-0000-4000-8000-000000000001", designContentHash: "a".repeat(64), algorithm: "test" }, publicationBuilder);
    const range = (body: number) => {
      const { firstVertex, vertexCount } = published.bodies[body];
      const lows = [Infinity, Infinity, Infinity], highs = [-Infinity, -Infinity, -Infinity];
      for (let at = firstVertex; at < firstVertex + vertexCount; at += 1) for (let axis = 0; axis < 3; axis += 1) {
        const value = published.geometry.positions[at * 3 + axis] + published.origin[axis];
        lows[axis] = Math.min(lows[axis], value); highs[axis] = Math.max(highs[axis], value);
      }
      return [lows, highs].map((corner) => corner.map((value) => Math.round(value * 1000) / 1000));
    };
    expect(range(0)).toEqual([[100, 50, -30], [110, 60, -20]]);
    // The small body floats at 20..24 in its source, so at 70..74 here, over the middle of the base.
    expect(range(1)).toEqual([[103, 70, -27], [107, 74, -23]]);
  });
});
