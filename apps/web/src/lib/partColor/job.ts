/**
 * One colouring as plain data, so that it can be handed to a worker: everything the ownership core reads, in arrays
 * that are COPIES made for this job (they are transferred, which empties them here; nothing the document or the
 * renderer holds is ever transferred), and the result as arrays.
 *
 * A source surface keeps its geometry groups: the picking tree is built one root per group, and that order reaches the
 * order of the cut triangles.
 */
import * as THREE from "three";
import { ownershipSteps, partColorProbe } from "@/lib/partColor/ownership";
import type { SourceSurface } from "@/lib/partColor/sources";

export type SourceData = {
  positions: THREE.TypedArray;
  groups: { start: number; count: number; materialIndex?: number }[];
  color: [number, number, number];
  order: number;
  mirrored: boolean;
};

export type ColourInput = {
  positions: THREE.TypedArray;
  normals: THREE.TypedArray | null;
  offsetY: number;
  sources: SourceData[];
};

export type ColourOutput = {
  /** Only where triangles were cut: otherwise the result uses the merged mesh's own positions and normals. */
  positions: Float32Array | null;
  normals: Float32Array | null;
  colors: Float32Array;
  splitTriangles: number;
};

/** The surface as data. Takes over the surface's geometry, whose position array is the job's own. */
export function sourceData({ geometry, color, order, mirrored }: SourceSurface): SourceData {
  const positions = geometry.getAttribute("position").array as THREE.TypedArray;
  const groups = geometry.groups.map(({ start, count, materialIndex }) => ({ start, count, materialIndex }));
  return { positions, groups, color: [color.r, color.g, color.b], order, mirrored };
}

/** A private copy of one attribute of the merged mesh's geometry. */
export const copyOfAttribute = (geometry: THREE.BufferGeometry, name: string): THREE.TypedArray | null =>
  (geometry.getAttribute(name)?.array as THREE.TypedArray | undefined)?.slice() ?? null;

const buffersOf = (arrays: (ArrayBufferView | null)[]) => [...new Set(arrays.flatMap((array) => (array ? [array.buffer as ArrayBuffer] : [])))];
export const inputBuffers = (input: ColourInput) => buffersOf([input.positions, input.normals, ...input.sources.map((source) => source.positions)]);
export const outputBuffers = (output: ColourOutput) => buffersOf([output.positions, output.normals, output.colors]);
export const byteLengthOf = (buffers: ArrayBuffer[]) => buffers.reduce((total, buffer) => total + buffer.byteLength, 0);

/** The computation over a job's data, with the pauses of `ownershipSteps`. */
export function* colourSteps(input: ColourInput): Generator<void, ColourOutput> {
  const base = new THREE.BufferGeometry();
  base.setAttribute("position", new THREE.BufferAttribute(input.positions, 3));
  if (input.normals) base.setAttribute("normal", new THREE.BufferAttribute(input.normals, 3));
  const solids = [];
  for (const source of input.sources) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(source.positions, 3));
    for (const group of source.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
    solids.push(partColorProbe(geometry, new THREE.Color(...source.color), source.order, source.mirrored));
    yield;
  }
  const result = yield* ownershipSteps(base, input.offsetY, solids);
  const split = (result.userData.splitTriangleCount as number | undefined) ?? 0;
  const own = (name: string) => (split ? ((result.getAttribute(name)?.array as Float32Array | undefined) ?? null) : null);
  return { positions: own("position"), normals: own("normal"), colors: result.getAttribute("color").array as Float32Array, splitTriangles: split };
}

/** The coloured body from a job's result, shaped exactly as `colorByOwnership` shapes it. */
export function geometryFromOutput(base: THREE.BufferGeometry, output: ColourOutput): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const normals = base.getAttribute("normal");
  if (!output.splitTriangles) {
    geometry.setAttribute("position", base.getAttribute("position"));
    if (normals) geometry.setAttribute("normal", normals);
  } else {
    geometry.setAttribute("position", new THREE.BufferAttribute(output.positions!, 3));
    if (output.normals) geometry.setAttribute("normal", new THREE.BufferAttribute(output.normals, 3));
    geometry.userData.edgesSource = base;
    geometry.userData.splitTriangleCount = output.splitTriangles;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(output.colors, 3));
  geometry.boundingBox = base.boundingBox?.clone() ?? null;
  geometry.boundingSphere = base.boundingSphere?.clone() ?? null;
  geometry.userData.cached = true;
  return geometry;
}
