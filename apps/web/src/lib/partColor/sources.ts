/**
 * Which surfaces a group's colours come from. The viewport's own object builder is passed in, so this module does not
 * depend on the viewport (and the viewport can depend on it).
 */
import * as THREE from "three";
import { restoreGroupedChildren } from "@/lib/editorBooleans";
import { groupShowsPartColors } from "@/lib/groupColors";
import { partColorProbe, type PartColorSolid } from "@/lib/partColor/ownership";
import type { WorkplaneShape } from "@/types/layerling";

export type PartObjects = { create: (part: WorkplaneShape) => THREE.Object3D; dispose: (object: THREE.Object3D) => void };

/**
 * Build 0135: a part that is itself a group showing its parts in their own colours (a nested Multicolor group) is probed as its parts, in the same frame, so the parent's surface takes the colours of THOSE parts.
 * Probed as one body it gave white: a vertex-coloured material's base colour is white. The editable hierarchy is untouched (this is only the list of colour sources); bundles keep their own rendering, and a group
 * that does not show its part colours stays one body in its colour.
 */
function withOwnPartColors(parts: WorkplaneShape[]): WorkplaneShape[] {
  return parts.flatMap((part) => (
    !part.hole && !part.hidden && part.groupedShapes?.length && part.groupOperation !== "bundle" && groupShowsPartColors(part)
      ? withOwnPartColors(restoreGroupedChildren(part))
      : [part]
  ));
}

/** A source surface in the frame of the merged body. The geometry belongs to whoever receives it. */
export type SourceSurface = { geometry: THREE.BufferGeometry; color: THREE.Color; order: number; mirrored: boolean };

/** The parts that give colours, in tree order: a nested group's parts stand where the group stood. */
export function colourSourceParts(parts: WorkplaneShape[]): { part: WorkplaneShape; order: number }[] {
  return withOwnPartColors(parts).map((part, order) => ({ part, order }));
}

/** The surfaces one source part contributes. */
export function sourceSurfaces({ part, order }: { part: WorkplaneShape; order: number }, objects: PartObjects): SourceSurface[] {
  const surfaces: SourceSurface[] = [];
  if (part.hole || part.hidden) return surfaces;
  const object = objects.create(part);
  object.updateMatrixWorld(true);
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !node.visible) return;
    const source = node.geometry as THREE.BufferGeometry;
    if (!source.getAttribute("position")) return;
    // A bin's letters in a colour of their own (#1308) are the faces of its mesh's second group: each colour's faces
    // are a surface of their own, so a face of the merged body matches the letters' or the bin's, never both.
    const ranges = part.kind === "gridfinity" && Array.isArray(node.material) ? source.groups : [null];
    ranges.forEach((range) => {
      const material = Array.isArray(node.material) ? node.material[range?.materialIndex ?? 0] : node.material;
      const geometry = range
        ? new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(source.getAttribute("position").array.slice(range.start * 3, (range.start + range.count) * 3), 3))
        : source.index ? source.toNonIndexed() : source.clone();
      geometry.applyMatrix4(node.matrixWorld);
      const color = material instanceof THREE.MeshStandardMaterial ? material.color.clone() : new THREE.Color(part.color);
      surfaces.push({ geometry, color, order, mirrored: node.matrixWorld.determinant() < 0 });
    });
  });
  objects.dispose(object);
  return surfaces;
}

/** One probe solid per source surface. */
export function partColorSolids(parts: WorkplaneShape[], objects: PartObjects): PartColorSolid[] {
  return colourSourceParts(parts)
    .flatMap((entry) => sourceSurfaces(entry, objects))
    .map((surface) => partColorProbe(surface.geometry, surface.color, surface.order, surface.mirrored));
}
