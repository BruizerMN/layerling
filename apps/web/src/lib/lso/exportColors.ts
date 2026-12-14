/**
 * The colour of each face of an exported linked object, where the format carries colour and the object shows the linked
 * document's colours. Export may have cut or joined the surfaces, so a face takes the colour of the nearest published
 * triangle rather than being matched by position in a list.
 */
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { meshForShape } from "@/lib/editorMeshCore";
import type { WorkplaneShape } from "@/types/layerling";

export function linkedExportFaceColors(mesh: { vertices: readonly (readonly number[])[]; faces: readonly (readonly number[])[] }, source: WorkplaneShape): string[] | null {
  const linked = source.linked;
  if (!linked || source.multicolor === false || source.hole || !linked.version.appearance.length) return null;
  // The same triangles the export started from, in the same order: the published corners, placed as the instance stands.
  const placed = meshForShape(source);
  const positions = new Float32Array(placed.faces.length * 9);
  placed.faces.forEach((face, at) => face.forEach((vertex, corner) => positions.set(placed.vertices[vertex], at * 9 + corner * 3)));
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(positions, 3));
  // Indexed up front, so that building the tree does not reorder the corners the colours are looked up by.
  geometry.setIndex([...Array(positions.length / 3).keys()]);
  const tree = new MeshBVH(geometry);
  const index = geometry.index!;
  const { appearance } = linked.version;
  const centre = new THREE.Vector3();
  const tint = new THREE.Color();
  const hit = { point: new THREE.Vector3(), distance: 0, faceIndex: -1 };
  return mesh.faces.map((face) => {
    centre.set(0, 0, 0);
    for (const vertex of face) centre.add(new THREE.Vector3(mesh.vertices[vertex][0], mesh.vertices[vertex][1], mesh.vertices[vertex][2]));
    centre.divideScalar(3);
    tree.closestPointToPoint(centre, hit);
    // A mirrored object's faces are wound the other way, so only the face, not the order of its corners, is used.
    const corner = index.getX(hit.faceIndex * 3);
    const triangle = Math.floor(corner / 3);
    tint.setRGB(appearance[triangle * 9], appearance[triangle * 9 + 1], appearance[triangle * 9 + 2]);
    return `#${tint.getHexString()}`;
  });
}
