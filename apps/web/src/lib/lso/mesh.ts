/**
 * A linked instance's own triangles, in the same frame an imported mesh is held in (centred, standing on y = 0) and at
 * the instance's size. Export, measuring, bounds and alignment all read this; nothing may model with it (lso/rules.ts).
 */
import { versionBox } from "@/lib/lso/placement";
import type { WorkplaneShape } from "@/types/layerling";

export function linkedLocalMesh(shape: WorkplaneShape): { vertices: [number, number, number][]; faces: [number, number, number][] } {
  const { geometry, origin } = shape.linked!.version;
  const { size, foot } = versionBox(shape.linked!.version);
  const scale = [shape.width / size[0], shape.height / size[1], shape.depth / size[2]];
  const vertices: [number, number, number][] = [];
  const faces: [number, number, number][] = [];
  const { positions } = geometry;
  for (let index = 0; index < positions.length; index += 3) {
    vertices.push([(positions[index] + origin[0] - foot[0]) * scale[0], (positions[index + 1] + origin[1] - foot[1]) * scale[1], (positions[index + 2] + origin[2] - foot[2]) * scale[2]]);
  }
  for (let first = 0; first + 2 < vertices.length; first += 3) faces.push([first, first + 1, first + 2]);
  return { vertices, faces };
}
