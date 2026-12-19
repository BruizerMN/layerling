import { placementRows } from "@/lib/inspector/placementRows";
import { formatPositionText, type PositionXyz } from "@/lib/positionText";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

/**
 * Copy Position / Paste Position (0.5.4): the position of ONE object, read and written through the Inspector's own Position rows (lib/inspector/placementRows.ts), so the copied numbers are exactly
 * what the Inspector shows (centre or edge mode as set) and a paste applies them with the very formulas a typed X, Y or Z uses. Millimetres, stored precision.
 */
const noUpdate = () => undefined;

export function shownPosition(shape: WorkplaneShape, workspace: WorkplaneWorkspaceSettings, atEdge: boolean): PositionXyz {
  const rows = placementRows(shape, workspace, noUpdate, { positionAtEdge: atEdge, positionOpen: true }).position;
  const value = (id: string) => rows.find((row) => row.id === id)?.value ?? 0;
  return { x: value("positionX"), y: value("positionY"), z: value("positionZ") };
}

export function copyPositionText(shape: WorkplaneShape, workspace: WorkplaneWorkspaceSettings, atEdge: boolean): string {
  return formatPositionText(shownPosition(shape, workspace, atEdge));
}

/** The ONE patch (x, z, elevation) that puts the object at `target` as the Inspector reads it: each row's own change, merged. Nothing else is in it. */
export function positionPatch(shape: WorkplaneShape, workspace: WorkplaneWorkspaceSettings, atEdge: boolean, target: PositionXyz): Partial<WorkplaneShape> {
  const merged: Partial<WorkplaneShape> = {};
  const rows = placementRows(shape, workspace, (patch) => { Object.assign(merged, patch); }, { positionAtEdge: atEdge, positionOpen: true }).position;
  const set = (id: string, value: number) => rows.find((row) => row.id === id)?.onChange(value);
  set("positionX", target.x);
  set("positionY", target.y);
  set("positionZ", target.z);
  return merged;
}
