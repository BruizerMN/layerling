/**
 * What an export has to know about the linked objects going out (brief §14). A body whose geometry was never published
 * cannot be written, and a file without it would look complete: the export is refused. A linked file that cannot be
 * checked right now does not stop the export, whose geometry is what was accepted, but the person is told.
 */
import { lacksGeometry } from "@/lib/lso/condition";
import type { LinkHints } from "@/lib/lso/stored";
import { linkWarns } from "@/lib/lso/warnings";
import type { WorkplaneShape } from "@/types/layerling";

function written(shapes: readonly WorkplaneShape[]): WorkplaneShape[] {
  return shapes.flatMap((shape) => (shape.hidden || shape.hole ? [] : [...(shape.linked ? [shape] : []), ...written(shape.groupedShapes ?? [])]));
}

const names = (shapes: WorkplaneShape[]) => [...new Set(shapes.map((shape) => shape.name))];

export const linkedMissingGeometry = (shapes: readonly WorkplaneShape[]) => names(written(shapes).filter((shape) => lacksGeometry(shape.linked!.version)));

/** The source's file name as last known, without its ending; the instance's own name when the file's is not known. */
const sourceName = (shape: WorkplaneShape, hints: LinkHints) => {
  const hint = hints[shape.linked!.link];
  const file = (hint?.relativePath ?? hint?.absolutePath)?.split("/").pop()?.replace(/\.hly$/i, "");
  return file || shape.name;
};

export const linkedUnchecked = (shapes: readonly WorkplaneShape[], hints: LinkHints = {}) =>
  [...new Set(written(shapes).filter((shape) => linkWarns(shape.linked!.link)).map((shape) => sourceName(shape, hints)))];
