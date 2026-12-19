import * as THREE from "three";
import type { PlacementWorkplane } from "@/lib/placementWorkplane";
import { cleanNearZero, cleanRotationDegrees } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

export const GEOMETRY_ROTATION_STEP_DEGREES = 45;
export const GEOMETRY_FINE_ROTATION_STEP_DEGREES = 22.5;

type GeometryRotationShortcutEvent = {
  altKey: boolean;
  code: string;
  ctrlKey: boolean;
  key: string;
  metaKey: boolean;
  shiftKey: boolean;
};

export function geometryRotationDegreesForShortcut(event: GeometryRotationShortcutEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  if (event.code !== "KeyR" && (event.key ?? "").toLowerCase() !== "r") {
    return null;
  }
  return event.shiftKey ? GEOMETRY_FINE_ROTATION_STEP_DEGREES : GEOMETRY_ROTATION_STEP_DEGREES;
}

export function geometryRotationDelta(workplane: PlacementWorkplane, degrees: number) {
  const axis = new THREE.Vector3(workplane.normal.x, workplane.normal.y, workplane.normal.z);
  if (axis.lengthSq() < 0.000001) {
    axis.set(0, 1, 0);
  } else {
    axis.normalize();
  }
  return new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.degToRad(Number.isFinite(degrees) ? degrees : 0));
}

type ShapeRotation = Pick<WorkplaneShape, "rotation"> & { rotationX?: number; rotationZ?: number };

/**
 * Zwei Drehungen hintereinander. Ueber Eulerwinkel liesse sich das nicht
 * ehrlich addieren - ueber Quaternionen schon, und heraus kommen wieder die
 * drei Winkel, die der Datensatz fuehrt.
 */
export function composedShapeRotation(outer: ShapeRotation, inner: ShapeRotation) {
  return rotationPatchFromQuaternion(quaternionForShape(outer).multiply(quaternionForShape(inner)));
}

export function quaternionForShape(shape: ShapeRotation) {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      THREE.MathUtils.degToRad(shape.rotationX ?? 0),
      THREE.MathUtils.degToRad(shape.rotation),
      THREE.MathUtils.degToRad(shape.rotationZ ?? 0),
      "XYZ",
    ),
  );
}

/**
 * Liegt die Richtung auf einer eigenen Achse des Koerpers (in welche Richtung
 * auch immer)? Dann laesst sich ein Zug entlang dieser Richtung als blosses
 * Mass ausdruecken, und die Drehung bleibt stehen (Forum 617212).
 */
export function directionIsOwnShapeAxis(shape: ShapeRotation, direction: { x: number; y: number; z: number }) {
  const wanted = new THREE.Vector3(direction.x, direction.y, direction.z);
  if (wanted.lengthSq() < 1e-12) return false;
  wanted.normalize();
  const quaternion = quaternionForShape(shape);
  return [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]
    .some((axis) => Math.abs(axis.applyQuaternion(quaternion).dot(wanted)) > 1 - 1e-6);
}

/** An angle in degrees between -180 and 180. */
export function signedDegrees(value: number) {
  const wrapped = ((value % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

/**
 * The X, Y and Z angles of a turn, the way a person would write them. Every
 * turn has two sets of XYZ angles - (x, y, z) and (x + 180, 180 - y, z + 180)
 * are the same turn - and the plain conversion sometimes picks the odd one: a
 * quarter and a half turn about Y came out as X 180, Y 45, Z 180. Of the two,
 * the one with the smaller tilts about X and Z is taken.
 */
export function readableEulerDegrees(quaternion: THREE.Quaternion) {
  const euler = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
  const first = [euler.x, euler.y, euler.z].map((angle) => signedDegrees(THREE.MathUtils.radToDeg(angle)));
  const second = [signedDegrees(first[0] + 180), signedDegrees(180 - first[1]), signedDegrees(first[2] + 180)];
  const tilt = ([x, y, z]: number[]) => Math.abs(x) + Math.abs(z) + Math.abs(y) * 1e-6;
  const [x, y, z] = tilt(second) < tilt(first) - 1e-6 ? second : first;
  return { x, y, z };
}

export function rotationPatchFromQuaternion(quaternion: THREE.Quaternion) {
  const { x, y, z } = readableEulerDegrees(quaternion);
  return {
    rotationX: cleanRotationDegrees(x),
    rotation: cleanRotationDegrees(y),
    rotationZ: cleanRotationDegrees(z),
  };
}

type TurnPatch = { rotation: number; rotationX: number; rotationZ: number };
const TURN_FIELD = { x: "rotationX", y: "rotation", z: "rotationZ" } as const;

/**
 * The convenience of the rotate handle: a body that is turned about one axis only, and is let go within half a degree of
 * straight, stands straight. Only for that gesture, on one body, and only when the drag changed the angle: an angle that was
 * typed, or that a body already had, is never rounded away, and bodies turned together stay rigid.
 */
export function snappedToZeroAfterDrag(patch: TurnPatch, start: Partial<TurnPatch>, axis: "x" | "y" | "z"): TurnPatch {
  const field = TURN_FIELD[axis];
  const value = patch[field];
  const others = (Object.values(TURN_FIELD) as (keyof TurnPatch)[]).filter((key) => key !== field);
  if (value === 0 || Math.abs(signedDegrees(value)) >= 0.5) return patch;
  if (value === cleanRotationDegrees(start[field] ?? 0) || others.some((key) => patch[key] !== 0)) return patch;
  return { ...patch, [field]: 0 };
}

/**
 * An angle typed for a rotate arrow (0.5.4) turns the body about the axis the arrow shows - in the frame the arrows stand on, as a drag of it does - and not about whichever
 * stored angle carries the arrow's letter, which is that same axis only for a body turned about one axis alone.
 *
 * `opening` is what the box opens with: the angle the body already stands at about that axis when it is turned about that axis alone (what the box always showed), otherwise 0.
 * `delta(typed)` is the turn to give the body (about `axis`, through its pivot): from `opening` to what was typed, so in the first case "stand at 45" and in the other "turn a further 45".
 */
export function typedTurnAboutAxis(start: THREE.Quaternion, axis: { x: number; y: number; z: number }) {
  const n = new THREE.Vector3(axis.x, axis.y, axis.z).normalize();
  const imaginary = new THREE.Vector3(start.x, start.y, start.z);
  const sine = imaginary.length();
  const alone = sine < 1e-9 || imaginary.clone().cross(n).length() <= 1e-9;
  const standing = alone && sine >= 1e-9 ? signedDegrees(THREE.MathUtils.radToDeg(2 * Math.atan2(imaginary.dot(n), start.w))) : 0;
  const opening = cleanRotationDegrees(standing);
  return {
    opening,
    delta: (typedDegrees: number) => new THREE.Quaternion().setFromAxisAngle(n, THREE.MathUtils.degToRad(typedDegrees - (alone ? standing : 0))),
  };
}

/** The angle a rotate handle shows when it is grabbed: whole degrees, except that a small angle is not called 0. */
export function grabbedAngleLabel(value: number) {
  const signed = signedDegrees(value);
  return `${Math.abs(signed) > 0 && Math.abs(signed) < 0.5 ? Number(signed.toFixed(2)) : Math.round(value)}°`;
}

export function rotatedGeometryShapePatch(
  shape: WorkplaneShape,
  rotationDelta: THREE.Quaternion,
  pivot: THREE.Vector3 | null,
): Partial<WorkplaneShape> {
  const patch: Partial<WorkplaneShape> = rotationPatchFromQuaternion(
    rotationDelta.clone().multiply(quaternionForShape(shape)),
  );

  if (pivot) {
    const startCenter = new THREE.Vector3(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
    const nextCenter = pivot.clone().add(startCenter.sub(pivot).applyQuaternion(rotationDelta));
    patch.x = cleanNearZero(nextCenter.x, 0.0005);
    patch.z = cleanNearZero(nextCenter.z, 0.0005);
    patch.elevation = cleanNearZero(nextCenter.y - shape.height / 2, 0.0005);
  }

  return patch;
}
