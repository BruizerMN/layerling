import { displayY, displayYTurn, insideZ, insideZTurn } from "@/lib/displayAxes";
import { meshAabb } from "@/lib/editorMeshCore";
import { signedDegrees } from "@/lib/geometryRotation";
import { t } from "@/lib/i18n";
import { plateOffsetOfShape } from "@/lib/buildPlates";
import { undersideOffset } from "@/lib/positionUnderside";
import { printerPresetById } from "@/lib/printBed";
import { shapePivotFromWorld, shapePivotWorld } from "@/lib/rotationPivot";
import { positionReach } from "@/lib/workplaneSettings";
import type { WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";
import type { RangePropertyConfig, ShapeInspectorUpdate, ShapePropertyConfig } from "@/components/workplane/ShapeInspector";

/**
 * Build 0142: the Position, Rotation and Pivot rows of the Inspector, as a pure function of the object (they were built inline in `ShapeInspector`, with
 * `useMemo`). The React Inspector and the native bridge build them the same way, so a typed X means the same for either, and the bridge can build them for
 * an object that is not selected, from the authoritative shape, at the moment of the commit.
 *
 * One input is Inspector state and not about the object: `positionAtEdge` (X and Y measured from the body's left and front edges instead of its middle,
 * #973). It is a project-independent preference kept in this browser (`useInspectorCard("positionAtEdge")`); the caller passes its current value.
 */
export interface PlacementRows {
  /** X, Y, Z of the body; X and Y relative to its edges when `positionAtEdge` (and the card is open) says so. */
  position: RangePropertyConfig[];
  rotation: ShapePropertyConfig[];
  /** Empty when the body has no pivot of its own. */
  pivot: ShapePropertyConfig[];
  hasPivot: boolean;
  /** True while X and Y are measured from the body's edges (the formulas a field remembers are for the middle, so none is shown then). */
  edgeMode: boolean;
}

export function placementRows(shape: WorkplaneShape, workspace: WorkplaneWorkspaceSettings, onUpdate: ShapeInspectorUpdate, options: { positionAtEdge: boolean; positionOpen: boolean }): PlacementRows {
  const undersideBelow = undersideOffset(shape);
  const plateOffsetX = plateOffsetOfShape(workspace, shape);
  const reachX = workspace.width * 1.5;
  const reachY = workspace.depth * 1.5;
  // Up, the slider reaches as far as the plate does and the printer is high; any number can be typed (#425).
  const reachZ = positionReach(workspace, printerPresetById(workspace.printer)?.height);
  const positionProperties: RangePropertyConfig[] = [
    // X counts from the middle of the body's own build plate (Discussion #456); on the first plate, as always.
    { id: "positionX", label: t("prop.positionX"), value: shape.x - plateOffsetX, min: -reachX, max: reachX, step: 0.5, onChange: (x) => onUpdate({ x: x + plateOffsetX }) },
    // Y counts towards the back, right-handed (#182); inside, z runs towards the viewer.
    { id: "positionY", label: t("prop.positionY"), value: displayY(shape.z), min: -reachY, max: reachY, step: 0.5, onChange: (y) => onUpdate({ z: insideZ(y) }) },
    // Z is the height of the underside as the body stands, also tilted (Discussion #1303).
    { id: "positionZ", label: t("prop.positionZ"), value: (shape.elevation ?? 0) + undersideBelow, min: -Math.max(180, reachZ), max: reachZ, step: 0.5, onChange: (z) => onUpdate({ elevation: z - undersideBelow }) },
  ];
  // The body's turn about X, Y and Z, as it is drawn. A new angle turns it
  // about its centre, or about its own pivot if it has one.
  const turnTo = (patch: Pick<Partial<WorkplaneShape>, "rotation" | "rotationX" | "rotationZ">) => {
    const before = shapePivotWorld(shape);
    const turned = { ...shape, ...patch };
    const after = shapePivotWorld(turned);
    if (!before || !after) {
      onUpdate(patch);
      return;
    }
    onUpdate({
      ...patch,
      x: shape.x + before.x - after.x,
      z: shape.z + before.z - after.z,
      elevation: (shape.elevation ?? 0) + before.y - after.y,
    });
  };
  const rotation: ShapePropertyConfig[] = [
    { id: "rotateX", label: t("prop.rotateX"), value: signedDegrees(shape.rotationX ?? 0), min: -180, max: 180, step: 1, onChange: (rotationX) => turnTo({ rotationX }) },
    // Named like the position: Y runs across the plate (depth), Z is up.
    { id: "rotateY", label: t("prop.rotateY"), value: signedDegrees(displayYTurn(shape.rotationZ ?? 0)), min: -180, max: 180, step: 1, onChange: (yTurn) => turnTo({ rotationZ: insideZTurn(yTurn) }) },
    { id: "rotateZ", label: t("prop.rotateZ"), value: signedDegrees(shape.rotation ?? 0), min: -180, max: 180, step: 1, onChange: (rotation) => turnTo({ rotation }) },
  ];
  // The pivot this body carries, in the same coordinates as its position.
  const pivot = shapePivotWorld(shape);
  const movePivot = (change: Partial<{ x: number; y: number; z: number }>) => {
    if (pivot) onUpdate({ rotationPivot: shapePivotFromWorld(shape, { ...pivot, ...change }) });
  };
  const pivotProperties: ShapePropertyConfig[] = pivot
    ? [
      { id: "pivotX", label: t("prop.pivotX"), value: pivot.x, min: -reachX, max: reachX, step: 0.5, onChange: (x) => movePivot({ x }) },
      { id: "pivotY", label: t("prop.pivotY"), value: displayY(pivot.z), min: -reachY, max: reachY, step: 0.5, onChange: (y) => movePivot({ z: insideZ(y) }) },
      { id: "pivotZ", label: t("prop.pivotZ"), value: pivot.y, min: -Math.max(180, reachZ), max: reachZ, step: 0.5, onChange: (y) => movePivot({ y }) },
    ]
    : [];
  const edges = options.positionAtEdge && options.positionOpen ? meshAabb(shape) : null;
  const shownPositionProperties = edges
    ? positionProperties.map((property): RangePropertyConfig => {
        if (property.id === "positionX") {
          const offset = shape.x - edges.minX;
          return { ...property, label: t("prop.positionXEdge"), value: edges.minX - plateOffsetX, onChange: (x) => onUpdate({ x: x + plateOffsetX + offset }) };
        }
        if (property.id === "positionY") {
          // Y runs towards the back, so the front edge is the smaller Y.
          const front = Math.min(displayY(edges.minZ), displayY(edges.maxZ));
          const offset = displayY(shape.z) - front;
          return { ...property, label: t("prop.positionYEdge"), value: front, onChange: (y) => onUpdate({ z: insideZ(y + offset) }) };
        }
        return property;
      })
    : positionProperties;
  return { position: shownPositionProperties, rotation, pivot: pivotProperties, hasPivot: Boolean(pivot), edgeMode: Boolean(edges) };
}
