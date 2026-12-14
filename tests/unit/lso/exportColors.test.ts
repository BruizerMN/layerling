/** A colour export gives each face of a linked object the linked document's colour there. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { meshForShape } from "@/lib/editorMeshCore";
import { linkedExportFaceColors } from "@/lib/lso/exportColors";
import type { WorkplaneShape } from "@/types/layerling";
import { instance, version } from "./fixtures";

const two = () => version([{ at: [0, 0, 0], size: [10, 10, 10], color: "#d41721" }, { at: [30, 0, 0], size: [10, 10, 10], color: "#0098c7" }]);

/** Which colour the faces on each side of the gap between the two bodies were given. */
function colours(shape: WorkplaneShape) {
  const mesh = meshForShape(shape);
  const given = linkedExportFaceColors(mesh, shape)!;
  const middle = new THREE.Box3().setFromPoints(mesh.vertices.map((v) => new THREE.Vector3(...v))).getCenter(new THREE.Vector3());
  const sides = [new Set<string>(), new Set<string>()];
  mesh.faces.forEach((face, at) => sides[face.reduce((sum, vertex) => sum + mesh.vertices[vertex][0], 0) / 3 < middle.x ? 0 : 1].add(given[at]));
  return sides.map((set) => [...set]);
}

describe("colour export", () => {
  it("colours each body as the linked document does, also scaled, moved and mirrored", async () => {
    const accepted = await two();
    expect(colours(instance(accepted))).toEqual([["#d41721"], ["#0098c7"]]);
    expect(colours(instance(accepted, { scale: 3, origin: [50, 5, -9] }))).toEqual([["#d41721"], ["#0098c7"]]);
    expect(colours(instance(accepted, { mirrorX: true }))).toEqual([["#0098c7"], ["#d41721"]]);
  });

  it("leaves an object in its own colour to the ordinary export", async () => {
    const shape = instance(await two(), { multicolor: false });
    expect(linkedExportFaceColors(meshForShape(shape), shape)).toBeNull();
  });
});
