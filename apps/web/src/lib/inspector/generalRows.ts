import { wasGroupBeforeEdgeTreatments } from "@/lib/edgeTreatmentHistory";
import { holdsShapeLock } from "@/lib/shapeLock";
import { t } from "@/lib/i18n";
import { isNonSolidShape, normalizeGroupResize } from "@/lib/workplaneShapes";
import { canToggleGroupColors, groupShowsPartColors } from "@/lib/groupColors";
import { groupCanKeepParts, offersGroupResize } from "@/lib/groupScale";
import { cylinderToEllipsePatch } from "@/lib/cylinderToEllipse";
import type { ShapeInspectorUpdate, ShapePropertyConfig } from "@/components/workplane/ShapeInspector";
import { holdsLink } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Build 0147 (Native Inspector, Stage 2): the General and Group sections of the Object Inspector as pure functions: the derived facts, the patches the controls make and the rows the native
 * Inspector shows. The React Inspector calls the same `generalFacts` and `generalPatch` (its tiles and switches), so the two cannot drift; the golden capture of the React Inspector
 * (`tests/golden/inspector/react-9916f9f8f.json`) pins the behavior.
 */

export type GeneralSection = "general" | "group";

/** An action the Inspector offers (a button): Edit Group, Separate Parts. It changes no value; the host asks for it by row id. */
export interface ActionRowConfig {
  type: "action";
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  onInvoke: () => void;
}

export type GeneralRowConfig = ShapePropertyConfig | ActionRowConfig;

/** What the General and Group sections derive from a shape (the React Inspector's own `solidColor`, `singleColorPatch`, `locked`, `shapeLocked`, `frozen`, `showsState`). */
export function generalFacts(shape: WorkplaneShape) {
  const locked = Boolean(shape.locked);
  return {
    solidColor: shape.color,
    // Picking one colour for a group means one colour for all of it, as in similar tools.
    singleColorPatch: (canToggleGroupColors(shape) ? { multicolor: false } : {}) as Partial<WorkplaneShape>,
    locked,
    shapeLocked: Boolean(shape.shapeLocked),
    frozen: locked || holdsShapeLock(shape),
    showsState: shape.groupOperation === "bundle" || !isNonSolidShape(shape),
  };
}

/** The patches the General controls make: the React tiles, switches and the native rows all call these, so they cannot differ. */
export const generalPatch = {
  /** Solid: sending the colour too would paint it onto every part of a group or bundle and lose their own colours. */
  solid: (shape: WorkplaneShape): Partial<WorkplaneShape> => (shape.groupedShapes?.length ? { hole: false } : { hole: false, color: generalFacts(shape).solidColor }),
  hole: (): Partial<WorkplaneShape> => ({ hole: true }),
  color: (shape: WorkplaneShape, color: string): Partial<WorkplaneShape> => ({ color, hole: false, ...generalFacts(shape).singleColorPatch }),
  hidden: (hidden: boolean): Partial<WorkplaneShape> => ({ hidden }),
  locked: (locked: boolean): Partial<WorkplaneShape> => ({ locked }),
  shapeLocked: (shapeLocked: boolean): Partial<WorkplaneShape> => ({ shapeLocked }),
  transparent: (transparent: boolean): Partial<WorkplaneShape> => ({ transparent: transparent || undefined }),
  multicolor: (multicolor: boolean): Partial<WorkplaneShape> => ({ multicolor }),
  groupResize: (mode: string): Partial<WorkplaneShape> => ({ groupResize: normalizeGroupResize(mode) }),
};

export interface GeneralRowOptions {
  /** The editor can open this object's group for editing (Edit Group). */
  canOpenGroup?: boolean;
  canSeparateParts?: boolean;
  /** 052: Ungroup in the Group section (native Inspector only: offered when `onUngroup` is given); `ungroupBlocked` is why it cannot run now, shown as its hint. */
  onUngroup?: () => void;
  ungroupBlocked?: string | null;
  /** Run the actions (the editor's own handlers). */
  onOpenGroup?: () => void;
  onSeparateParts?: () => void;
}

/**
 * The General and Group sections as rows (Build 0147): Solid or Hole, the color, Hidden, Lock Object, Lock Properties, Transparent, Multicolor, and for a group Edit Group, the resize choice and
 * Separate Parts. The name is the engine's own text row. Same enabled rules as the React Inspector (frozen, locked, hole). Rows that do not apply to this shape are left out, except the two
 * group buttons, which stay (disabled) so the section keeps its shape, as the React Inspector's placeholders do.
 */
export function generalRows(shape: WorkplaneShape, onUpdate: ShapeInspectorUpdate, options: GeneralRowOptions = {}): { section: GeneralSection; config: GeneralRowConfig }[] {
  const facts = generalFacts(shape);
  const rows: { section: GeneralSection; config: GeneralRowConfig }[] = [];
  const general = (config: GeneralRowConfig) => rows.push({ section: "general", config });
  const group = (config: GeneralRowConfig) => rows.push({ section: "group", config });
  if (facts.showsState) {
    if (!holdsLink(shape)) general({ type: "select", id: "solidHole", label: t("inspector.shapeMode"), value: shape.hole ? "hole" : "solid", disabled: facts.frozen,
      options: [{ value: "solid", label: `${t("inspector.solid")} (S)` }, { value: "hole", label: `${t("inspector.hole")} (H)` }],
      onChange: (value: string) => onUpdate(value === "hole" ? generalPatch.hole() : generalPatch.solid(shape)) } as ShapePropertyConfig);
    general({ type: "color", id: "shapeColor", label: t("inspector.shapeColor"), value: facts.solidColor, disabled: facts.frozen, onChange: (color: string) => onUpdate(generalPatch.color(shape, color)) } as unknown as ShapePropertyConfig);
  }
  general({ type: "toggle", id: "hidden", label: "Hidden", value: Boolean(shape.hidden), hint: "Ctrl+H", onChange: (v: boolean) => onUpdate(generalPatch.hidden(v)) } as ShapePropertyConfig);
  general({ type: "toggle", id: "locked", label: "Lock Object", value: facts.locked, hint: "Ctrl+L", onChange: (v: boolean) => onUpdate(generalPatch.locked(v)) } as ShapePropertyConfig);
  general({ type: "toggle", id: "shapeLocked", label: "Lock Properties", value: facts.shapeLocked, disabled: facts.locked, hint: "Ctrl+Shift+L", onChange: (v: boolean) => onUpdate(generalPatch.shapeLocked(v)) } as ShapePropertyConfig);
  if (facts.showsState) {
    // Stays in place for a hole, only greyed out, so the card does not jump.
    general({ type: "toggle", id: "transparent", label: `${t("inspector.transparent")} (T)`, value: Boolean(shape.transparent) && !shape.hole, disabled: facts.locked || Boolean(shape.hole), onChange: (v: boolean) => onUpdate(generalPatch.transparent(v)) } as ShapePropertyConfig);
    if (canToggleGroupColors(shape)) general({ type: "toggle", id: "multicolor", label: `${t("inspector.multicolor")} (Shift+M)`, value: groupShowsPartColors(shape), disabled: facts.frozen, onChange: (v: boolean) => onUpdate(generalPatch.multicolor(v)) } as ShapePropertyConfig);
  }
  // A cylinder offered as an ellipse (the React Inspector's "Make it an ellipse" button).
  if (cylinderToEllipsePatch(shape)) general({ type: "action", id: "makeEllipse", label: t("inspector.makeEllipse"), hint: t("inspector.makeEllipseHint"), disabled: facts.frozen, onInvoke: () => { const patch = cylinderToEllipsePatch(shape); if (patch) onUpdate(patch); } });
  const isGroup = Boolean(shape.groupedShapes?.length) || wasGroupBeforeEdgeTreatments(shape);
  group({ type: "action", id: "openGroup", label: isGroup ? `${t(shape.groupOperation === "bundle" ? "group.editBundle" : "group.edit")} (E)` : "Make Group", disabled: facts.frozen || !options.canOpenGroup || !options.onOpenGroup, onInvoke: () => options.onOpenGroup?.() });
  if (offersGroupResize(shape)) {
    group({ type: "select", id: "groupResize", label: t("inspector.groupResize"), value: shape.groupResize ?? "stretch", disabled: facts.frozen,
      options: [{ value: "stretch", label: t("inspector.groupResizeStretch") }, { value: "keepParts", label: t("inspector.groupResizeKeepParts") }],
      hint: shape.groupResize === "keepParts" ? t(groupCanKeepParts(shape) ? "inspector.groupResizeKeepPartsHint" : "inspector.groupResizeStretchedHint") : undefined,
      onChange: (value: string) => onUpdate(generalPatch.groupResize(value)) } as ShapePropertyConfig);
  }
  if (isGroup && options.onUngroup) group({ type: "action", id: "ungroup", label: shape.groupOperation === "bundle" ? "Unbundle" : t("contextMenu.ungroup"), hint: options.ungroupBlocked ?? undefined, disabled: facts.frozen || Boolean(options.ungroupBlocked), onInvoke: () => options.onUngroup?.() });
  group({ type: "action", id: "separateParts", label: t("inspector.separateParts"), disabled: facts.frozen || !options.canSeparateParts || !options.onSeparateParts, onInvoke: () => options.onSeparateParts?.() });
  return rows;
}
