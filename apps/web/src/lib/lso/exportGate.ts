/**
 * What an export has to know about the linked objects going out (brief §14). A body whose geometry was never published
 * cannot be written, and a file without it would look complete: the export is refused. A linked file that cannot be
 * checked right now does not stop the export, whose geometry is what was accepted, but the person is told.
 */
import { linkWarns } from "@/lib/lso/warnings";
import type { WorkplaneShape } from "@/types/layerling";

function written(shapes: readonly WorkplaneShape[]): WorkplaneShape[] {
  return shapes.flatMap((shape) => (shape.hidden || shape.hole ? [] : [...(shape.linked ? [shape] : []), ...written(shape.groupedShapes ?? [])]));
}

const names = (shapes: WorkplaneShape[]) => [...new Set(shapes.map((shape) => shape.name))];

export const linkedMissingGeometry = (shapes: readonly WorkplaneShape[]) => names(written(shapes).filter((shape) => shape.linked!.version.bodies.some((body) => body.geometry !== "ok")));

export const linkedUnchecked = (shapes: readonly WorkplaneShape[]) => names(written(shapes).filter((shape) => linkWarns(shape.linked!.link)));
