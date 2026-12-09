"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { t } from "@/lib/i18n";
import {
  packOntoPlates,
  plateCenterX,
  plateCount,
  plateName,
  plateOfShape,
  platesMoved,
  platesRemoved,
  platesRenamed,
  platesWithAdded,
  shapeMovedAlongX,
  shapesMovedToPlate,
} from "@/lib/buildPlates";
import { MAX_BUILD_PLATES } from "@/lib/buildPlateNames";
import { placementWorkplaneIsBase, type PlacementPoint, type PlacementWorkplane } from "@/lib/placementWorkplane";
import type { BedOverhang } from "@/lib/printBed";
import type { GridSize, WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";
import type { PlateBarPlate } from "@/components/workplane/PlateBar";
import type { PlatePlan } from "@/components/LayerlingEditor";

/** "Plate 2", or "Plate 2: Lid" for a plate with a name of its own. */
export function plateDisplayLabel(workspace: Pick<WorkplaneWorkspaceSettings, "width" | "depth" | "plates">, index: number) {
  const name = plateName(workspace, index);
  return name ? t("plates.named", { number: index + 1, name }) : t("plates.plate", { number: index + 1 });
}

/**
 * The editor's side of the build plates (Discussion #456): which plate is active, the bar's chips and what
 * its buttons do. The plates are names kept in the design's workplane settings.
 *
 * L1-4 (P18 decision 1): every plate operation that changes the plates or the bodies (add, rename, reorder, remove, to a plate, Arrange) is ONE plate
 * operation through the editor's `editPlates`: the plates and the bodies in one transaction and one history step (Undo and Redo bring back both), judged
 * under a narrow plate-layout declaration (a locked body moves only with its own plate; a plate holding a locked object is not removed). What is only the
 * bar's own state (the active plate, the bar shown, the view framed) follows the outcome and is never part of the document.
 */
export function useBuildPlates({
  workspace,
  workspaceRef,
  snapGridRef,
  shapes,
  shapesRef,
  selectedIdsRef,
  selectedCount,
  overhangs,
  roundPlate,
  editPlates,
  setNotice,
  refuseWholeDesign,
}: {
  workspace: WorkplaneWorkspaceSettings;
  workspaceRef: { readonly current: WorkplaneWorkspaceSettings };
  snapGridRef: { readonly current: GridSize };
  shapes: readonly WorkplaneShape[];
  shapesRef: { readonly current: WorkplaneShape[] };
  selectedIdsRef: { readonly current: string[] };
  selectedCount: number;
  overhangs: readonly BedOverhang[];
  roundPlate: boolean;
  /** The editor's plate operation (L1-4, P18): composed from the document, the plates and the selection as they are now; one transaction, one step. */
  editPlates: (label: string, compose: (current: readonly WorkplaneShape[], workspace: WorkplaneWorkspaceSettings, selected: readonly string[]) => PlatePlan) => "applied" | "unchanged" | "refused";
  setNotice: (message: string, warn?: boolean) => void;
  /** Build 0130 (native): the plates (their number, names, order, and what stands on each) are the whole design's: unavailable while a group is being edited. True when refused (the notice is said). */
  refuseWholeDesign?: () => boolean;
}) {
  const count = plateCount(workspace);
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const [wanted, setWanted] = useState(false);
  const [hidden, setHidden] = useState(false);
  /** What the export window writes while the design has several plates: all of them, one file per plate, or one plate. */
  const [exportPlate, setExportPlate] = useState<"all" | "each" | number>("all");
  useEffect(() => {
    if (typeof exportPlate === "number" && exportPlate >= count) setExportPlate("all");
  }, [count, exportPlate]);
  // A plate removed under the active one: the last remaining one is active.
  useEffect(() => {
    if (active >= count) {
      activeRef.current = count - 1;
      setActive(count - 1);
    }
  }, [active, count]);
  const barOpen = !hidden && (count > 1 || wanted);

  const plates: PlateBarPlate[] = useMemo(() => {
    const bodies = Array.from({ length: count }, () => 0);
    const outside = Array.from({ length: count }, () => 0);
    for (const shape of shapes) bodies[plateOfShape(workspace, shape)] += 1;
    for (const overhang of overhangs) outside[plateOfShape(workspace, overhang.shape)] += 1;
    return Array.from({ length: count }, (_, index) => ({
      label: plateDisplayLabel(workspace, index),
      name: plateName(workspace, index),
      bodies: bodies[index],
      overhangs: outside[index],
    }));
  }, [count, overhangs, shapes, workspace]);

  /** Each plate where it was (no plate moves): the map of an operation that adds, renames or moves only bodies. */
  const unmoved = (workspace: WorkplaneWorkspaceSettings) => Array.from({ length: plateCount(workspace) }, (_, index) => index);
  /** The workplane settings with these plate names (none: one unnamed plate). */
  const withPlates = (workspace: WorkplaneWorkspaceSettings, names: readonly string[] | undefined): WorkplaneWorkspaceSettings => {
    const { plates: _plates, ...rest } = workspace;
    const normal = names && (names.length > 1 || (names.length === 1 && names[0])) ? [...names] : undefined;
    return normal ? { ...rest, plates: normal } : rest;
  };

  const frame = useCallback((from: number, to = from) => {
    // The view is rebuilt with the new plates first, then looks at them.
    window.setTimeout(() => window.layerlingFramePlates?.(from, to), 0);
  }, []);

  const select = useCallback((index: number) => {
    activeRef.current = index;
    setActive(index);
    frame(index);
  }, [frame]);

  const add = useCallback(() => {
    if (refuseWholeDesign?.()) return null;
    let index = -1;
    const outcome = editPlates("add plate", (current, workspace) => {
      const names = platesWithAdded(workspace);
      if (!names) return { refused: t("plates.full", { max: MAX_BUILD_PLATES }), sticky: true };
      index = names.length - 1;
      return { workspace: withPlates(workspace, names), map: unmoved(workspace), shapes: current, message: t("status.plateAdded", { plate: plateDisplayLabel({ ...workspace, plates: names }, index) }) };
    });
    if (outcome !== "applied") return null;
    activeRef.current = index;
    setActive(index);
    setWanted(true);
    setHidden(false);
    frame(index);
    return index;
  }, [editPlates, frame, refuseWholeDesign]);

  const rename = useCallback((index: number, name: string) => {
    if (refuseWholeDesign?.()) return;
    editPlates("rename plate", (current, workspace) => ({ workspace: withPlates(workspace, platesRenamed(workspace, index, name)), map: unmoved(workspace), shapes: current }));
  }, [editPlates, refuseWholeDesign]);

  const move = useCallback((index: number, to: number) => {
    if (refuseWholeDesign?.()) return;
    const outcome = editPlates("move plate", (current, workspace, selected) => {
      const count = plateCount(workspace);
      if (index < 0 || index >= count || to < 0 || to >= count || index === to) return null;
      // Where each plate goes: the same order `platesMoved` makes.
      const order = Array.from({ length: count }, (_, at) => at);
      const [moved] = order.splice(index, 1);
      order.splice(to, 0, moved);
      const map = Array.from({ length: count }, () => 0);
      order.forEach((oldIndex, newIndex) => { map[oldIndex] = newIndex; });
      const result = platesMoved(workspace, current, index, to);
      return { workspace: withPlates(workspace, result.plates), map, shapes: result.shapes, selectedIds: [...selected], message: t("status.plateMoved", { plate: plateDisplayLabel(workspace, index), number: to + 1 }) };
    });
    if (outcome !== "applied") return;
    activeRef.current = to;
    setActive(to);
    frame(to);
  }, [editPlates, frame, refuseWholeDesign]);

  const remove = useCallback((index: number) => {
    if (refuseWholeDesign?.()) return;
    let remaining = plateCount(workspaceRef.current);
    const outcome = editPlates("remove plate", (current, workspace, selected) => {
      const count = plateCount(workspace);
      if (count <= 1 || index < 0 || index >= count) return null;
      const label = plateDisplayLabel(workspace, index);
      const onIt = current.filter((shape) => plateOfShape(workspace, shape) === index).length;
      // Its bodies go to the first remaining plate at the same spot; nothing is ever deleted (P18). A locked object on it refuses the whole removal (the declaration).
      const result = platesRemoved(workspace, current, index, "move");
      const map = Array.from({ length: count }, (_, at) => (at === index ? null : at > index ? at - 1 : at));
      remaining = count - 1;
      return {
        workspace: withPlates(workspace, result.plates),
        map,
        shapes: result.shapes,
        selectedIds: [...selected],
        message: onIt > 0
          ? t("status.plateRemovedMoved", { plate: label, count: onIt, target: plateDisplayLabel({ ...workspace, plates: result.plates }, 0) })
          : t("status.plateRemoved", { plate: label }),
      };
    });
    if (outcome !== "applied") return;
    const next = Math.max(0, Math.min(index, remaining - 1));
    activeRef.current = next;
    setActive(next);
  }, [editPlates, refuseWholeDesign, workspaceRef]);

  /** The selection onto plate `target`, at the same spot on it; -1 puts it on a new plate. */
  const moveSelectionToPlate = useCallback((target: number, only?: readonly string[]): number | null => {
    const ids = new Set(only ?? selectedIdsRef.current);
    if (!ids.size) return null;
    let index = target;
    const addsPlate = target < 0;
    // A24 (P23): a NEW plate is a document-wide structural operation: refused while a group is being edited, like the other plate commands, BEFORE anything is written. Moving to an existing plate stays.
    if (addsPlate && refuseWholeDesign?.()) return null;
    // L1-4 family 6a (V73) and P18: a move like any other (Lock Object refuses it: the declaration moves no plate), composed from the document as it is. A new
    // plate is part of the same step: a refused move leaves the plates as they were, and Undo of the move takes the new plate away with it.
    const outcome = editPlates("move to plate", (current, workspace) => {
      let onto = workspace;
      index = target;
      if (addsPlate) {
        const added = platesWithAdded(workspace);
        if (!added) return { refused: t("plates.full", { max: MAX_BUILD_PLATES }), sticky: true };
        onto = withPlates(workspace, added);
        index = added.length - 1;
      }
      return { workspace: onto, map: unmoved(workspace), shapes: shapesMovedToPlate(onto, current as WorkplaneShape[], ids, index), selectedIds: [...ids], message: t("status.movedToPlate", { count: ids.size, plate: plateDisplayLabel(onto, index) }) };
    });
    if (outcome === "refused") return null;
    if (addsPlate && outcome === "applied") {
      setWanted(true);
      setHidden(false);
    }
    activeRef.current = index;
    setActive(index);
    frame(index);
    return index;
  }, [editPlates, frame, refuseWholeDesign, selectedIdsRef]);

  /** "Arrange on plates": the selection, or every body, row by row onto the plates, adding plates as needed. */
  const arrange = useCallback((only?: readonly string[]) => {
    if (refuseWholeDesign?.()) return { arranged: 0, plates: plateCount(workspaceRef.current), leftOver: [] as string[] };
    let result = { arranged: 0, plates: plateCount(workspaceRef.current), leftOver: [] as string[] };
    let shown = 0;
    const outcome = editPlates("arrange", (current, workspaceNow, selectedNow) => {
      const selection = only ? [...only] : [...selectedNow];
      const ids = new Set(selection.length ? selection : current.map((shape) => shape.id));
      const packed = packOntoPlates(workspaceNow, current as WorkplaneShape[], ids, { round: roundPlate });
      const moved = ids.size - packed.leftOver.length;
      if (moved <= 0) {
        setNotice(t("status.platesArrangeNothing"), true);
        result = { arranged: 0, plates: plateCount(workspaceNow), leftOver: packed.leftOver };
        return null;
      }
      const names = Array.from({ length: packed.plateCount }, (_, index) => plateName(workspaceNow, index));
      const leftOver = packed.leftOver.length ? ` ${t("status.platesArrangedLeftOver", { count: packed.leftOver.length })}` : "";
      result = { arranged: moved, plates: packed.plateCount, leftOver: packed.leftOver };
      shown = packed.plateCount;
      // The plates it needs are part of the same step (P18): Undo of Arrange takes them away with it. No plate moves: a locked body is not packed (Lock Object).
      return {
        workspace: packed.plateCount !== plateCount(workspaceNow) ? withPlates(workspaceNow, names) : workspaceNow,
        map: unmoved(workspaceNow),
        shapes: packed.shapes,
        selectedIds: selection,
        message: t("status.platesArranged", { count: moved, plates: packed.plateCount }) + leftOver,
      };
    });
    if (outcome !== "applied") return { ...result, arranged: 0 };
    setWanted(true);
    setHidden(false);
    frame(0, shown - 1);
    return result;
  }, [editPlates, frame, refuseWholeDesign, roundPlate, setNotice, workspaceRef]);

  const toggleBar = useCallback(() => {
    if (barOpen) {
      setHidden(true);
      setWanted(false);
    } else {
      setHidden(false);
      setWanted(true);
    }
  }, [barOpen]);

  /** Where a shape put in without a spot lands: the middle of the active plate, when the workplane is the plate. */
  const newShapeOrigin = useCallback((workplane: PlacementWorkplane): PlacementPoint => {
    if (!placementWorkplaneIsBase(workplane)) return workplane.origin;
    const index = Math.min(activeRef.current, plateCount(workspaceRef.current) - 1);
    return index > 0 ? { ...workplane.origin, x: workplane.origin.x + plateCenterX(workspaceRef.current, index) } : workplane.origin;
  }, [workspaceRef]);
  /**
   * Bodies that come in around the first plate's middle - an imported file - moved along by as much as the active
   * plate's middle lies further on, so they land on the plate you are on, as a new shape does (#1514).
   */
  const ontoActivePlate = useCallback((bodies: WorkplaneShape[]): WorkplaneShape[] => {
    const index = Math.min(activeRef.current, plateCount(workspaceRef.current) - 1);
    if (index <= 0) return bodies;
    const dx = plateCenterX(workspaceRef.current, index);
    return bodies.map((shape) => shapeMovedAlongX(shape, dx));
  }, [workspaceRef]);

  return {
    count,
    exportPlate: count > 1 ? exportPlate : "all" as const,
    setExportPlate,
    active,
    plates,
    barOpen,
    selectedCount,
    select,
    add,
    rename,
    move,
    remove,
    moveSelectionToPlate,
    arrange,
    toggleBar,
    closeBar: () => {
      setHidden(true);
      setWanted(false);
    },
    showAll: () => frame(0, count - 1),
    newShapeOrigin,
    ontoActivePlate,
  };
}
