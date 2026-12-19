import { plateOffsetOfShape } from "@/lib/buildPlates";
import { displayY } from "@/lib/displayAxes";
import { meshAabb } from "@/lib/editorMeshCore";
import { interpretNumericEntry, numericRow, type NumericRow } from "@/lib/inspector/numeric";
import { shownPosition } from "@/lib/inspector/positionClipboard";
import { parseMeasurementInput } from "@/lib/measurementUnits";
import type { PositionXyz } from "@/lib/positionText";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

/**
 * 0.5.4 Paste to Location: where would this paste land in place, in the Inspector's own Position convention (X from the middle of the body's plate, Y towards the back, Z the height of the
 * lowest point; or X and Y from the left and front edges when the Position-from preference says edge), and the move that puts it at a typed X, Y, Z instead.
 *
 * One object: exactly the three numbers the Inspector shows for it. Several: the same three numbers of the whole set taken as one body (the middle of the union box in X and Y, or its
 * left and front edges; the lowest point of all). A pure translation of the top-level objects follows (groups move whole); the sheet's fields are read with the Inspector's own number entry.
 */
export function referenceOfPasted(shapes: readonly WorkplaneShape[], workspace: WorkplaneWorkspaceSettings, atEdge: boolean): PositionXyz | null {
  if (shapes.length === 0) return null;
  if (shapes.length === 1) return shownPosition(shapes[0], workspace, atEdge);
  const boxes = shapes.map((shape) => meshAabb(shape));
  const minX = Math.min(...boxes.map((box) => box.minX));
  const maxX = Math.max(...boxes.map((box) => box.maxX));
  const minZ = Math.min(...boxes.map((box) => box.minZ));
  const maxZ = Math.max(...boxes.map((box) => box.maxZ));
  const minY = Math.min(...boxes.map((box) => box.minY));
  if (![minX, maxX, minZ, maxZ, minY].every(Number.isFinite)) return null;
  const plate = plateOffsetOfShape(workspace, shapes[0]);
  return atEdge
    ? { x: minX - plate, y: Math.min(displayY(minZ), displayY(maxZ)), z: minY }
    : { x: (minX + maxX) / 2 - plate, y: displayY((minZ + maxZ) / 2), z: minY };
}

const FIELD_IDS = ["positionX", "positionY", "positionZ"] as const;
const rowFor = (id: string, value: number, workspace: WorkplaneWorkspaceSettings): NumericRow =>
  numericRow({ id, value, min: -1_000_000, max: 1_000_000, workspace, isLength: true });

/** What the three sheet fields show for a reference, as the Inspector's fields would show it (document units and accuracy). */
export function shownFields(reference: PositionXyz, workspace: WorkplaneWorkspaceSettings): { x: string; y: string; z: string } {
  const show = (id: string, value: number) => { const row = rowFor(id, value, workspace); return row.formatShown(row.controlValue); };
  return { x: show(FIELD_IDS[0], reference.x), y: show(FIELD_IDS[1], reference.y), z: show(FIELD_IDS[2], reference.z) };
}

export type FieldsRead = { ok: true; target: PositionXyz } | { ok: false; message: string };

/** The typed fields as the Inspector reads a typed Position: decimals, fractions and simple calculations, in the document's units (no unit suffixes: the Position fields take none); an untouched field keeps its exact value. */
export function readFields(texts: { x: string; y: string; z: string }, reference: PositionXyz, workspace: WorkplaneWorkspaceSettings): FieldsRead {
  const out: number[] = [];
  const names = ["X", "Y", "Z"] as const;
  const values = [reference.x, reference.y, reference.z];
  for (let index = 0; index < 3; index += 1) {
    const draft = String(texts[(["x", "y", "z"] as const)[index]] ?? "").trim();
    if (draft.length === 0 || !Number.isFinite(parseMeasurementInput(draft))) return { ok: false, message: `${names[index]} is not a number. Type a length in the document's units, such as 12.5, 3/8 or 2 + 3.` };
    const row = rowFor(FIELD_IDS[index], values[index], workspace);
    const entry = interpretNumericEntry(FIELD_IDS[index], row, draft, null);
    out.push(entry.kind === "set" ? entry.modelValue : values[index]);
  }
  return { ok: true, target: { x: out[0], y: out[1], z: out[2] } };
}

/** The move, in the stored axes (x, z = -Y, elevation), that takes the reference to the target. */
export function translationBetween(reference: PositionXyz, target: PositionXyz): { dx: number; dz: number; delevation: number } {
  return { dx: target.x - reference.x, dz: -(target.y - reference.y) || 0, delevation: target.z - reference.z };
}
