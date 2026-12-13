/**
 * RESEARCH PROTOTYPE (LSO): a publication as the master holds it. One immutable mesh per publication, shared by every
 * instance, so the engine's per-mesh cache gives them one GPU geometry and one picking tree. An instance is an ordinary
 * mesh object (placement, rotation, mirroring, scale, visibility, locks) with no hierarchy below it.
 */
import * as THREE from "three";
import type { Publication } from "@/lib/lso/publication";
import type { ShapeBuilder } from "@/lib/lso/publication";
import type { WorkplaneShape } from "@/types/layerling";

type Mesh = NonNullable<WorkplaneShape["importedMesh"]>;

const meshes = new WeakMap<Publication, Mesh>();
const colours = new WeakMap<object, Uint8Array>();

export function publicationMesh(publication: Publication): Mesh {
  let mesh = meshes.get(publication);
  if (!mesh) {
    mesh = {
      positions: Array.from(publication.positions), normals: Array.from(publication.normals),
      baseWidth: Math.max(0.001, publication.width), baseDepth: Math.max(0.001, publication.depth), baseHeight: Math.max(0.001, publication.height),
      triangleCount: publication.positions.length / 9, sourceFormat: "json",
    };
    meshes.set(publication, mesh);
    colours.set(mesh, publication.colors);
  }
  return mesh;
}

/** The colours compiled with a linked mesh, or undefined for any other mesh. */
export const publishedColours = (mesh: object) => colours.get(mesh);

export function linkedInstance(publication: Publication, placement: { id: string; name: string; x: number; z: number; elevation?: number; scale?: number; rotation?: number; multicolor?: boolean; color?: string }): WorkplaneShape {
  const scale = placement.scale ?? 1;
  return {
    id: placement.id, name: placement.name, kind: "mesh", color: placement.color ?? publication.bodies[0]?.color ?? "#9aa0a6",
    x: placement.x, z: placement.z, elevation: placement.elevation ?? publication.origin.y, rotation: placement.rotation ?? 0,
    width: publication.width * scale, depth: publication.depth * scale, height: publication.height * scale, size: Math.max(publication.width, publication.depth) * scale,
    multicolor: placement.multicolor ?? true,
    importedMesh: publicationMesh(publication),
  } as WorkplaneShape;
}

/** Where the source document's origin lands in the master for this instance. */
function sourceOrigin(instance: WorkplaneShape, publication: Publication, builder: ShapeBuilder): THREE.Vector3 {
  const object = builder.create(instance);
  object.updateMatrixWorld(true);
  let found: THREE.Vector3 | null = null;
  object.traverse((node) => {
    if (found || !(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
    // The geometry is centred on the content; the source's origin is that centre's offset, taken back.
    found = new THREE.Vector3(-publication.origin.x, -publication.origin.y, -publication.origin.z).applyMatrix4(node.matrixWorld);
  });
  builder.dispose(object);
  if (!found) throw new Error("A linked instance has no surface");
  return found;
}

/**
 * The instance after its source changed: same scale, rotation and mirroring, placed so that the source's ORIGIN has not
 * moved in the master. What the source did not move therefore does not move here, however its bounds changed.
 */
export function refreshedInstance(instance: WorkplaneShape, before: Publication, after: Publication, builder: ShapeBuilder): WorkplaneShape {
  const scale = instance.width / Math.max(0.001, before.width);
  const next = { ...instance, width: after.width * scale, depth: after.depth * scale, height: after.height * scale, size: Math.max(after.width, after.depth) * scale, importedMesh: publicationMesh(after) } as WorkplaneShape;
  const shift = sourceOrigin(instance, before, builder).sub(sourceOrigin(next, after, builder));
  return { ...next, x: next.x + shift.x, z: next.z + shift.z, elevation: (next.elevation ?? 0) + shift.y };
}
