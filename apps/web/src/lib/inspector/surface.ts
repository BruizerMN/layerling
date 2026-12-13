import { involuteGearPair, gearPairFitPatches, gearPairKeepPatches } from "@/lib/gearGeometry";
import { normalizeGridfinityType } from "@/lib/gridfinityGeometry";
import { displayShapeName } from "@/lib/shapeCatalog";
import { t } from "@/lib/i18n";
import type { NestedFocusCardData } from "@/lib/objectsFocus";
import { isNonSolidShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { hiddenObjectsLabel } from "@/lib/hiddenObjects";

/**
 * The Inspector's whole-panel contexts besides one object's rows (Native Inspector, Stage 1b): the Project tab, nothing selected, a tool owning the view, an object
 * inside a closed group (nested focus) and several selected objects. This file is the one definition of WHICH context the page is in and of what the multi-selection
 * panel derives from the selected shapes; the React panels (`SelectionInspector`, the dock) and the native Inspector's bridge both read it, so they cannot drift (the 0138 lesson).
 * It carries no React and no AppKit: pure functions of the shapes, the labels come from the page's own `t()` (the engine's strings are localized there).
 */

export type InspectorTab = "project" | "object";
/** `fallback`: one object, whose rows the page's own Inspector still shows (until the native Inspector takes the single-object context over). */
export type SurfaceKind = "project" | "empty" | "tool" | "nested" | "multi" | "fallback" | "object";

/** Which context the Object tab is in. The order is the page's: one object, several, a nested object, otherwise the empty panel (tool-active while something is selected). */
export function surfaceKindFor(input: { tab: InspectorTab; selectedCount: number; blocked: boolean; nested: boolean }): SurfaceKind {
  if (input.tab === "project") return "project";
  if (!input.blocked) {
    if (input.selectedCount === 1) return "fallback";
    if (input.selectedCount > 1) return "multi";
  }
  if (input.nested) return "nested";
  return input.selectedCount >= 1 ? "tool" : "empty";
}

export function plainNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** What the multi-selection panel derives from the selected shapes (several shapes; the caller guarantees at least one). */
export function selectionState(shapes: readonly WorkplaneShape[], solidColors: readonly string[]) {
  const solidKinds = shapes.filter((shape) => !isNonSolidShape(shape));
  const allHidden = shapes.length > 0 && shapes.every((shape) => shape.hidden);
  const anyHidden = shapes.some((shape) => shape.hidden);
  const allLocked = shapes.length > 0 && shapes.every((shape) => shape.locked);
  const anyLocked = shapes.some((shape) => shape.locked);
  const allHoles = solidKinds.length > 0 && solidKinds.every((shape) => shape.hole);
  const noHoles = solidKinds.every((shape) => !shape.hole);
  const solids = solidKinds.filter((shape) => !shape.hole);
  const sharedColor = solids.length > 0 && solids.every((shape) => shape.color.toLowerCase() === solids[0].color.toLowerCase()) ? solids[0].color : null;
  const swatch = sharedColor ?? solids[0]?.color ?? solidColors[0];
  const allTransparent = solids.length > 0 && solids.every((shape) => Boolean(shape.transparent));
  const anyTransparent = solids.some((shape) => Boolean(shape.transparent));
  // Two involute gears: where they mesh (#201); the module that would let them mesh where they stand (#645), unless they mesh there already.
  const gearPair = shapes.length === 2 ? involuteGearPair(shapes[0], shapes[1]) : null;
  const fitModule = gearPair?.fitModule && (gearPair.distance === null || Math.abs(gearPair.distance - gearPair.current) > 0.005) ? gearPair.fitModule : null;
  const gearPairOff = Boolean(gearPair && (gearPair.distance === null || Math.abs(gearPair.distance - gearPair.current) > 0.005));
  // A baseplate and one other shape: the plate can be fitted into what the other stands on (#1061).
  const outlinePlates = shapes.length === 2 ? shapes.filter((shape) => shape.kind === "gridfinity" && normalizeGridfinityType(shape.gridfinityType) === "baseplate") : [];
  const outlineSource = outlinePlates.length === 1 ? shapes.find((shape) => shape !== outlinePlates[0]) : undefined;
  return { solidKinds, solids, allHidden, anyHidden, allLocked, anyLocked, allHoles, noHoles, sharedColor, swatch, allTransparent, anyTransparent, gearPair, fitModule, gearPairOff, outlinePlates, outlineSource };
}
export type SelectionState = ReturnType<typeof selectionState>;

/** The changes "Fit module" makes, with the status message; null when there is nothing to fit. */
export function gearFitChanges(shapes: readonly WorkplaneShape[], fitModule: number | null) {
  if (!fitModule || shapes.length !== 2) return null;
  return { changes: gearPairFitPatches(shapes[0], shapes[1], fitModule), message: t("status.gearPairFitted", { module: plainNumber(fitModule) }) };
}
/** The changes "keep this gear, fit the other" makes (Discussion #1136), with the status message. */
export function gearKeepChanges(shapes: readonly WorkplaneShape[], index: 0 | 1) {
  if (shapes.length !== 2) return null;
  const kept = gearPairKeepPatches(shapes[index], shapes[1 - index]);
  if (!kept) return null;
  return { changes: [kept.patch], message: t("status.gearPairKept", { name: displayShapeName(shapes[index]), module: plainNumber(kept.module), distance: plainNumber(kept.distance) }) };
}

/** Whether the Group command takes these objects (the same rules as its menu item). */
export function canMakeGroup(shapes: readonly WorkplaneShape[]): boolean {
  return shapes.length >= 2 && !shapes.some((shape) => shape.locked || isNonSolidShape(shape));
}

// ---- the models the native Inspector shows (what `inspector.surface` carries) ----

export type TriState = "on" | "off" | "mixed";
export interface SurfaceToggle { id: "hidden" | "locked" | "transparent"; label: string; state: TriState; enabled: boolean; hint?: string }
export interface MultiModel {
  title: string;
  /** The Solid / Hole choice (absent when no selected object can be either). */
  solidHole: { solid: { label: string; active: boolean }; hole: { label: string; active: boolean }; enabled: boolean; mixedNote?: string; groupLabel: string } | null;
  color: { label: string; shared: string | null; swatch: string; enabled: boolean; mixedText: string; ariaLabel: string; customLabel: string; palette: string[]; recent: string[]; kept: string[] } | null;
  toggles: SurfaceToggle[];
  gear: { text?: string; fit?: { label: string; hint: string; enabled: boolean }; keeps: { index: 0 | 1; label: string; hint: string; enabled: boolean }[] };
  outlineFit: { label: string; hint: string; enabled: boolean } | null;
  hint: string;
  /** The Group section: with several parts selected its button makes the group; the rest is disabled (the section keeps its height). */
  group: { title: string; edit: string; editEnabled: boolean; resizeLabel: string; resizeChoices: string[]; separate: string };
}

export function multiModel(shapes: readonly WorkplaneShape[], palette: readonly string[], lists: { recent: readonly string[]; kept: readonly string[] }, canUpdateShapes: boolean, canFitOutline: boolean): MultiModel {
  const s = selectionState(shapes, palette);
  const hasSolidKinds = s.solidKinds.length > 0;
  const gearLines: string[] = [];
  if (s.gearPair) {
    const pair = s.gearPair;
    gearLines.push(pair.distance === null
      ? t("inspector.gearPairMismatch", { a: plainNumber(pair.modules[0]), b: plainNumber(pair.modules[1]) })
      : t(pair.internal ? "inspector.gearPairInternal" : "inspector.gearPair", { distance: plainNumber(pair.distance), current: plainNumber(pair.current) }));
    if (s.fitModule) gearLines.push(t("inspector.gearPairFit", { module: plainNumber(s.fitModule) }));
  }
  const tri = (all: boolean, any: boolean): TriState => (all ? "on" : any ? "mixed" : "off");
  const toggles: SurfaceToggle[] = [
    { id: "hidden", label: "Hidden", state: tri(s.allHidden, s.anyHidden), enabled: true, hint: "Ctrl+H" },
    { id: "locked", label: "Lock Object", state: tri(s.allLocked, s.anyLocked), enabled: true, hint: "Ctrl+L" },
  ];
  if (hasSolidKinds && canUpdateShapes && s.solids.length > 0) toggles.push({ id: "transparent", label: `${t("inspector.transparent")} (T)`, state: tri(s.allTransparent, s.anyTransparent), enabled: !s.anyLocked });
  return {
    title: t("inspector.selectionTitle", { count: shapes.length }),
    solidHole: hasSolidKinds
      ? {
          solid: { label: `${t("inspector.solid")} (S)`, active: s.noHoles },
          hole: { label: `${t("inspector.hole")} (H)`, active: s.allHoles },
          enabled: !s.anyLocked,
          ...(!s.noHoles && !s.allHoles ? { mixedNote: t("inspector.selectionMixed") } : {}),
          groupLabel: t("inspector.shapeMode"),
        }
      : null,
    color: hasSolidKinds
      ? { label: t("inspector.color"), shared: s.sharedColor, swatch: s.swatch, enabled: !s.anyLocked, mixedText: t("inspector.selectionMixedColors"), ariaLabel: t("inspector.shapeColor"), customLabel: t("inspector.custom"), palette: [...palette], recent: [...lists.recent], kept: [...lists.kept] }
      : null,
    toggles,
    gear: {
      ...(gearLines.length ? { text: gearLines.join(" ") } : {}),
      ...(s.fitModule && canUpdateShapes ? { fit: { label: t("inspector.gearPairFitApply"), hint: t("inspector.gearPairFitHint"), enabled: !s.anyLocked } } : {}),
      keeps: s.gearPairOff && canUpdateShapes ? ([0, 1] as const).map((index) => ({ index, label: t("inspector.gearPairKeep", { name: displayShapeName(shapes[index]) }), hint: t("inspector.gearPairKeepHint"), enabled: !s.anyLocked })) : [],
    },
    outlineFit: s.outlineSource && canFitOutline ? { label: t("inspector.gridfinityOutlineFit"), hint: t("inspector.gridfinityOutlineFitHint"), enabled: !s.anyLocked } : null,
    hint: t("inspector.selectionHint"),
    group: { title: "Group", edit: "Make Group", editEnabled: canMakeGroup(shapes), resizeLabel: t("inspector.groupResize"), resizeChoices: [t("inspector.groupResizeStretch"), t("inspector.groupResizeKeepParts")], separate: t("inspector.separateParts") },
  };
}

export interface NestedModel {
  title: string;
  ariaLabel: string;
  name: string;
  nameEnabled: boolean;
  nameHint?: string;
  sectionTitle: string;
  facts: { label: string; value: string; swatch?: string }[];
  path: string;
  notes: string[];
  editGroup: boolean;
  /** Which nested object this shows: a rename names it, so it reaches it even after the focus moved on. */
  targetId?: string;
}

export function nestedModel(card: NestedFocusCardData, canRename: boolean, canEditGroup: boolean): NestedModel {
  const format = (n: number) => String(Math.round(n * 100) / 100);
  const facts: NestedModel["facts"] = [
    { label: "In", value: card.pathNames.slice(0, -1).join(" › ") },
    { label: "Type", value: card.isGroup ? (card.hole ? "Group (hole)" : "Group") : card.hole ? "Hole" : "Solid" },
    { label: "Shape", value: card.kind },
  ];
  if (card.color) facts.push({ label: "Colour", value: card.color, swatch: card.color });
  facts.push({ label: "Size", value: card.size.map(format).join(" × ") }, { label: "Hidden", value: card.hidden ? "Yes" : "No" }, { label: "Shape lock", value: card.shapeLocked ? "On" : "Off" });
  const notes = [`This ${card.isGroup ? "group" : "object"} is inside a closed group, so only its name can be changed here. Use Edit Group to select and change the rest.`];
  if (card.placement === "none") notes.push(card.hidden ? "It is hidden, so nothing is marked in the Workspace." : "Its place is not marked in the Workspace: the group around it is mirrored, deformed or built from its own settings.");
  return {
    title: card.isGroup ? "Group Info" : "Object Info",
    ariaLabel: `Inspector: ${card.name}, inside a group`,
    name: card.name,
    nameEnabled: !(card.shapeLocked || !canRename),
    ...(card.shapeLocked ? { nameHint: "The shape lock keeps this object's name as it is" } : {}),
    sectionTitle: card.isGroup ? "Group Info" : "Object Info",
    facts,
    path: card.pathNames.join(" › "),
    notes,
    editGroup: canEditGroup,
  };
}

export function projectModel(hidden: { count: number; unavailable?: boolean }) {
  return {
    hiddenCount: hidden.count,
    text: hidden.count === 0 ? "No hidden objects" : hiddenObjectsLabel(hidden.count),
    unhideEnabled: hidden.count > 0 && !hidden.unavailable,
    ...(hidden.unavailable ? { unhideHint: "Unavailable while a group is being edited" } : {}),
  };
}

export function emptyModel(toolActive: boolean) {
  return { message: toolActive ? "Finish the current tool to inspect an object" : "Please select an object" };
}
