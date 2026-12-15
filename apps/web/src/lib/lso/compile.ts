/**
 * Working out what a document publishes for the documents that link it (brief §3): what it displays, as triangles and
 * colours in its own frame, one body per visible solid top-level object. A bundle and a plain group drawn merged give
 * their parts as separate bodies (never a union); a cut body is its own stored mesh; a linked object inside is baked from
 * the version this document accepted. No hierarchy, history or modelling data goes out. Hidden objects, holes, reference
 * images and rulers give nothing, but hidden links are still listed as dependencies.
 *
 * The viewport's own object builder is passed in, so a body cannot differ from how it is drawn.
 */
import * as THREE from "three";
import { expandBundles } from "@/lib/editorBooleans";
import type { ColourOutput } from "@/lib/partColor/job";
import { linkedBodies } from "@/lib/lso/bodies";
import { dependenciesOf } from "@/lib/lso/dependencies";
import { boundsOf, publishedContentHash } from "@/lib/lso/publication";
import { PublishedVersion, type PublishedBody } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

export type PublicationBuilder = {
  /** The object as the view draws it, colours worked out now. */
  create: (shape: WorkplaneShape) => THREE.Object3D;
  dispose: (object: THREE.Object3D) => void;
  /** True when this body's own colours cannot be worked out here and now. */
  coloursUnavailable: (shape: WorkplaneShape) => boolean;
  /** On the page: what it has already worked out for these objects, for the worker to start from (never worked out here). */
  seeds?: (shapes: readonly WorkplaneShape[]) => ColourSeed[];
  /** In the worker: takes those over before anything is built. */
  plant?: (shapes: readonly WorkplaneShape[], seeds: readonly ColourSeed[]) => void;
};

/** A cut body's part colours, worked out already, for the object at this place in the document's tree. */
export type ColourSeed = { path: number[]; check: string; output: ColourOutput };

export type CompileInput = {
  shapes: readonly WorkplaneShape[];
  documentId: string;
  revisionId: string;
  designContentHash: string;
  algorithm: string;
  ancestors?: readonly string[];
};

const PLAIN = new Set<WorkplaneShape["groupOperation"]>([undefined, "group"]);

/** The objects that become bodies, each placed in the document's frame. */
export function publishedRoots(shapes: readonly WorkplaneShape[]): WorkplaneShape[] {
  // A plain group without a stored body and without holes is its parts, drawn merged: they go out one by one.
  const opened = (list: readonly WorkplaneShape[]): WorkplaneShape[] => expandBundles(list).flatMap((shape) => (
    shape.groupedShapes?.length && !shape.importedMesh && !shape.hole && PLAIN.has(shape.groupOperation) && shape.groupedShapes.every((part) => !part.hole)
      ? opened([{ ...shape, groupOperation: "bundle" }])
      : [shape]
  ));
  return opened(shapes.filter((shape) => !shape.hidden && !shape.imagePlate && shape.kind !== "ruler")).filter((shape) => !shape.hidden && !shape.hole && !shape.imagePlate);
}

type Soup = { positions: number[]; normals: number[]; colors: number[] };

/** Bakes the object's surfaces, and says whether any of them is drawn see-through. */
function bake(object: THREE.Object3D, fallback: string, into: Soup): boolean {
  let seeThrough = false;
  const corner = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const tint = new THREE.Color();
  object.updateMatrixWorld(true);
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !node.visible || !node.userData.shapeSurface || node.userData.notContent) return;
    const source = node.geometry as THREE.BufferGeometry;
    const position = source.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!position) return;
    const sourceNormal = source.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const vertexColor = source.getAttribute("color") as THREE.BufferAttribute | undefined;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    const total = source.index ? source.index.count : position.count;
    const ranges = Array.isArray(node.material) && source.groups.length ? source.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(node.matrixWorld);
    // A mirrored object's triangles are wound back, so what goes out is consistently outward.
    const corners = node.matrixWorld.determinant() < 0 ? [0, 2, 1] : [0, 1, 2];
    for (const range of ranges) {
      const material = (materials[range.materialIndex ?? 0] ?? materials[0]) as THREE.MeshStandardMaterial;
      const perCorner = Boolean(vertexColor) && material?.vertexColors === true;
      seeThrough ||= material?.transparent === true && material.opacity < 1;
      const end = Math.min(range.start + range.count, total);
      for (let first = range.start; first + 2 < end; first += 3) {
        for (const step of corners) {
          const at = source.index ? source.index.getX(first + step) : first + step;
          corner.fromBufferAttribute(position, at).applyMatrix4(node.matrixWorld);
          into.positions.push(corner.x, corner.y, corner.z);
          if (sourceNormal) normal.fromBufferAttribute(sourceNormal, at).applyMatrix3(normalMatrix).normalize();
          else normal.set(0, 1, 0);
          into.normals.push(normal.x, normal.y, normal.z);
          if (perCorner) tint.fromBufferAttribute(vertexColor!, at);
          else if (material?.color) tint.copy(material.color);
          else tint.set(fallback);
          into.colors.push(tint.r, tint.g, tint.b);
        }
      }
    }
  });
  return seeThrough;
}

/**
 * The compilation, one body at a time, so that the caller can leave the page its turns between bodies. A body that cannot
 * be built is published as unavailable and named; it is never left out silently.
 */
export function* compileSteps(input: CompileInput, builder: PublicationBuilder): Generator<void, { geometry: { positions: Float32Array; normals: Float32Array }; origin: [number, number, number]; appearance: Float32Array; bodies: PublishedBody[] }> {
  const soup: Soup = { positions: [], normals: [], colors: [] };
  const bodies: PublishedBody[] = [];
  // A linked object inside goes out as the bodies its source shows, not as one, so they stay apart however deep the links go.
  for (const shape of publishedRoots(input.shapes).flatMap(linkedBodies)) {
    const inner = shape.linked?.version.bodies.length === 1 ? shape.linked.version.bodies[0] : undefined;
    const first = soup.positions.length / 3;
    let geometry: PublishedBody["geometry"] = "ok";
    let appearance: PublishedBody["appearance"] = "ok";
    let transparent = false;
    try {
      // What the linked document could not publish, this one cannot either.
      if (builder.coloursUnavailable(shape) || inner?.appearance === "unavailable") appearance = "unavailable";
      if (inner?.geometry === "unavailable") geometry = "unavailable";
      const object = builder.create(shape);
      try {
        transparent = bake(object, shape.color, soup);
      } finally {
        builder.dispose(object);
      }
    } catch {
      soup.positions.length = soup.normals.length = soup.colors.length = first * 3;
      geometry = appearance = "unavailable";
    }
    const vertexCount = soup.positions.length / 3 - first;
    if (vertexCount === 0 && geometry === "ok") geometry = "unavailable";
    bodies.push({ name: inner?.name ?? shape.name, firstVertex: first, vertexCount, color: shape.color, geometry, appearance, ...(transparent ? { transparent: true as const } : {}) });
    yield;
  }
  // Stored relative to the middle of the content: far from the document's origin, single precision would otherwise coarsen.
  const extent = boundsOf(soup.positions);
  const origin: [number, number, number] = [0, 1, 2].map((axis) => (extent.min[axis] + extent.max[axis]) / 2) as [number, number, number];
  const positions = new Float32Array(soup.positions.length);
  for (let index = 0; index < positions.length; index += 1) positions[index] = soup.positions[index] - origin[index % 3];
  return { geometry: { positions, normals: Float32Array.from(soup.normals) }, origin, appearance: Float32Array.from(soup.colors), bodies };
}

/** `between` is given how many bodies are done and how many there will be. */
export async function compilePublication(input: CompileInput, builder: PublicationBuilder, between: (done: number, total: number) => Promise<void> | void = () => undefined): Promise<PublishedVersion> {
  const total = publishedRoots(input.shapes).flatMap(linkedBodies).length;
  const steps = compileSteps(input, builder);
  let step = steps.next();
  for (let done = 0; !step.done; done += 1) {
    await between(done, total);
    step = steps.next();
  }
  const { geometry, origin, appearance, bodies } = step.value;
  return new PublishedVersion(
    {
      documentId: input.documentId,
      revisionId: input.revisionId,
      designContentHash: input.designContentHash,
      publishedContentHash: await publishedContentHash(geometry, appearance, bodies, origin),
      bodies,
      dependencies: dependenciesOf(input.shapes),
      bounds: boundsOf(geometry.positions, origin),
      origin,
      algorithm: input.algorithm,
      ancestors: input.ancestors ?? [],
    },
    geometry,
    appearance,
  );
}
