/**
 * Where a linked instance stands, and keeps standing.
 *
 * The engine places a shape by the centre of its box: at (x, elevation + height/2, z), turned by its rotation and
 * mirrored about that centre. A linked document's geometry is published in that document's own frame, so the anchor that
 * must not move when a newer version is accepted is the DOCUMENT'S ORIGIN, not the centre of the content: a part added on
 * one side moves the centre and leaves everything already there where it was. (A future user-defined origin is only a
 * different frame for the published positions; nothing here changes.)
 */
import * as THREE from "three";
import { PublishedVersion, type LinkedReference } from "@/lib/lso/types";

export type Placed = {
  x: number;
  z: number;
  elevation?: number;
  width: number;
  depth: number;
  height: number;
  rotation: number;
  rotationX?: number;
  rotationZ?: number;
  mirrorX?: boolean;
  mirrorY?: boolean;
  mirrorZ?: boolean;
};

export const MIN_LINK_SCALE = 0.01;
export const MAX_LINK_SCALE = 1000;
/** A body with no extent on an axis still needs a box to be picked and placed. */
export const MIN_LINKED_SIZE = 0.01;
/** The box of a linked document with nothing in it (the placeholder). */
export const EMPTY_LINKED_SIZE = 10;

export function clampLinkScale(scale: number): number {
  return Number.isFinite(scale) ? Math.min(MAX_LINK_SCALE, Math.max(MIN_LINK_SCALE, scale)) : 1;
}

export const isEmptyVersion = (version: PublishedVersion) => version.geometry.positions.length === 0;

/** The unscaled box of a version's content, and the point of it (centre, foot, centre) the engine places. */
export function versionBox(version: PublishedVersion): { size: [number, number, number]; foot: [number, number, number] } {
  if (isEmptyVersion(version)) return { size: [EMPTY_LINKED_SIZE, EMPTY_LINKED_SIZE, EMPTY_LINKED_SIZE], foot: [0, 0, 0] };
  const { min, max } = version.bounds;
  return {
    size: [Math.max(MIN_LINKED_SIZE, max[0] - min[0]), Math.max(MIN_LINKED_SIZE, max[1] - min[1]), Math.max(MIN_LINKED_SIZE, max[2] - min[2])],
    foot: [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2],
  };
}

/** The shape's size, which is derived from the version and the scale and never set by itself. */
export function linkedSize(linked: LinkedReference): { width: number; height: number; depth: number; size: number } {
  const [w, h, d] = versionBox(linked.version).size;
  const width = w * linked.scale;
  const depth = d * linked.scale;
  return { width, height: h * linked.scale, depth, size: Math.max(width, depth) };
}

const mirror = (flag: boolean | undefined) => (flag ? -1 : 1);

/** Turns a vector given in the shape's own axes into the document's: its mirroring, then its rotation. */
function turned(shape: Placed, vector: THREE.Vector3): THREE.Vector3 {
  return vector
    .multiply(new THREE.Vector3(mirror(shape.mirrorX), mirror(shape.mirrorY), mirror(shape.mirrorZ)))
    .applyEuler(new THREE.Euler(THREE.MathUtils.degToRad(shape.rotationX ?? 0), THREE.MathUtils.degToRad(shape.rotation), THREE.MathUtils.degToRad(shape.rotationZ ?? 0)));
}

/** From the shape's centre to where the linked document's origin appears, for this version at this scale. */
function originOffset(shape: Placed, linked: LinkedReference): THREE.Vector3 {
  const { size, foot } = versionBox(linked.version);
  return turned(shape, new THREE.Vector3(-foot[0] * linked.scale, -foot[1] * linked.scale - (size[1] * linked.scale) / 2, -foot[2] * linked.scale));
}

/** Where the linked document's origin appears in this document. */
export function sourceOrigin(shape: Placed, linked: LinkedReference): THREE.Vector3 {
  return new THREE.Vector3(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z).add(originOffset(shape, linked));
}

const settle = (value: number) => {
  const rounded = Math.round(value * 1e9) / 1e9;
  return rounded === 0 ? 0 : rounded;
};

/** The size and position of a shape whose linked document's origin is to appear at `origin`. */
export function placedAtOrigin(shape: Placed, linked: LinkedReference, origin: { x: number; y: number; z: number }) {
  const size = linkedSize(linked);
  const centre = new THREE.Vector3(origin.x, origin.y, origin.z).sub(originOffset({ ...shape, ...size }, linked));
  return { ...size, x: settle(centre.x), z: settle(centre.z), elevation: settle(centre.y - size.height / 2) };
}
