import { normalizeDegrees } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * The name a Hundchen document lists in `requiredFeatures` when it stores an angle that Hundchen Layers 0.5.1 and earlier set to
 * zero on load (anything within half a degree of zero). Such a reader would open the design with that part straightened, and
 * keep it straightened at its next save, so it must refuse the file instead. A document without such an angle does not list it.
 */
export const EXACT_ANGLES_FEATURE = "exactAngles";

/** What a 0.5.1 reader makes of a stored angle: 0 where it snaps. */
function straightenedByOlderReaders(value: number | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const rounded = Number(normalizeDegrees(value).toFixed(2));
  if (rounded === 0 || rounded >= 360) return false;
  return rounded < 0.5 || rounded >= 359.5;
}

/**
 * The name a Hundchen document lists in `requiredFeatures` when it stores an angle with more than two decimals (a part turned inside a turned group, worked out to 0.0001 degrees). Hundchen Layers 0.5.1 and 0.5.1.1 round every angle to 0.01 degrees on load, which moves
 * a part of a metre by up to 0.17 mm and keeps that at its next save, so they must refuse the file. A document whose angles all have two decimals or fewer does not list it, and those readers keep opening it.
 */
export const PRECISE_ANGLES_FEATURE = "preciseAngles";

function hasMoreThanTwoDecimals(value: number | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  return Math.abs(value * 100 - Math.round(value * 100)) > 1e-6;
}

type Turns = { rotation?: number; rotationX?: number; rotationZ?: number };
const hasSuchTurn = (turns: Turns) => [turns.rotation, turns.rotationX, turns.rotationZ].some(straightenedByOlderReaders);

/** Whether anything these objects store would be straightened by an older reader: the objects, the parts of groups at any depth, and what a fillet or chamfer keeps of the body before it. */
export function needsExactAngles(shapes: readonly WorkplaneShape[]): boolean {
  return shapes.some((shape) => hasSuchTurn(shape)
    || (shape.groupedShapes ? needsExactAngles(shape.groupedShapes) : false)
    || Boolean(shape.edgeTreatmentHistory?.some((entry) => (entry.appliedFrame ? hasSuchTurn(entry.appliedFrame) : false) || needsExactAngles([entry.before]))));
}

const hasPreciseTurn = (turns: Turns) => [turns.rotation, turns.rotationX, turns.rotationZ].some(hasMoreThanTwoDecimals);

/** Whether anything these objects store has an angle that an older reader would round: the objects, the parts of groups at any depth, and what a fillet or chamfer keeps of the body before it. */
export function needsPreciseAngles(shapes: readonly WorkplaneShape[]): boolean {
  return shapes.some((shape) => hasPreciseTurn(shape)
    || (shape.groupedShapes ? needsPreciseAngles(shape.groupedShapes) : false)
    || Boolean(shape.edgeTreatmentHistory?.some((entry) => (entry.appliedFrame ? hasPreciseTurn(entry.appliedFrame) : false) || needsPreciseAngles([entry.before]))));
}
