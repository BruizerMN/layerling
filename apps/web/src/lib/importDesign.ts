import { isVisualGroup, type VisualGroup, type VisualGroupItem, type VisualGroupsRegistry } from "@/lib/visualGroups";
import { createLocalId, localIdBase } from "@/lib/localIds";
import { shapeIdMapping } from "@/lib/workplaneNotes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Import Hundchen Layers (format milestone F2, decision D-1): what a Hundchen design brings beyond the bodies that `placeInsertedDesign` places. Pure.
 * Its Visual Groups come along with fresh ids (their names are labels and are kept as they are), the four places where one object names another are moved
 * to the new ids, and what stays behind is named so the person is told. Nothing keeps a reference to the file it came from.
 */

export interface HundchenExtras {
  visualGroups?: VisualGroupsRegistry;
  attachments?: readonly unknown[];
  savedViews?: readonly unknown[];
  cornerRulers?: readonly unknown[];
  tapeMeasurements?: { points: readonly unknown[] } | null;
  workspace?: { plates?: readonly string[] };
}

/** References to another object by its id. One that leads outside what was imported is dropped: in the open design it could name a different object. */
const REFERENCES = ["surfaceFillOf", "vasePartOf", "gridfinityKeyOf"] as const;

function withReferences(shape: WorkplaneShape, ids: ReadonlyMap<string, string>, bases: ReadonlyMap<string, string>): WorkplaneShape {
  const next: WorkplaneShape = { ...shape };
  for (const key of REFERENCES) {
    const old = next[key];
    if (old === undefined) continue;
    const moved = ids.get(old);
    if (moved) next[key] = moved;
    else delete next[key];
  }
  // A support rib names the part it holds by the part's id as it was before any grouping.
  if (next.supportRibFor !== undefined) {
    const moved = bases.get(next.supportRibFor);
    if (moved) next.supportRibFor = moved;
  }
  if (next.groupedShapes) next.groupedShapes = next.groupedShapes.map((child) => withReferences(child, ids, bases));
  return next;
}

function movedGroup(group: VisualGroup, ids: ReadonlyMap<string, string>): VisualGroup {
  const items: VisualGroupItem[] = [];
  for (const item of group.items) {
    if (isVisualGroup(item)) items.push(movedGroup(item, ids));
    else {
      const object = ids.get(item.object);
      if (object) items.push({ object });
    }
  }
  return { id: createLocalId("vg"), name: group.name, items };
}

/**
 * `source` is the design as read, `placed` its bodies as they will go in (same order, fresh ids). The rib mark of a part that is not in the import stays:
 * it only excuses the rib from two checks and names no object that could be changed.
 */
export function adaptImportedDesign(source: HundchenExtras & { shapes: readonly WorkplaneShape[] }, placed: readonly WorkplaneShape[]) {
  const ids = shapeIdMapping(source.shapes, placed);
  const bases = new Map([...ids].map(([old, now]) => [localIdBase(old), localIdBase(now)]));
  const omitted: string[] = [];
  if (source.attachments?.length) omitted.push("attached files and the design description");
  if (source.savedViews?.length) omitted.push("saved views");
  if (source.tapeMeasurements?.points.length || source.cornerRulers?.length) omitted.push("measurements and corner rulers");
  if ((source.workspace?.plates?.length ?? 0) > 1) omitted.push("the build plate setup");
  return {
    shapes: placed.map((shape) => withReferences(shape, ids, bases)),
    groups: (source.visualGroups?.items ?? []).map((group) => movedGroup(group, ids)),
    omitted,
  };
}
