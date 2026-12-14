/**
 * The document changes behind Insert Smart Object and Relink, as pure steps the editor hands to its command boundary.
 * Reading and validating the linked file is the host's work; these take the version it read.
 */
import { circleRefusal } from "@/lib/lso/dependencies";
import { linkedSize, placedAtOrigin } from "@/lib/lso/placement";
import { linkedInstances } from "@/lib/lso/protection";
import { instanceWithVersion, reframed, withLinkedVersion } from "@/lib/lso/replace";
import type { PublishedVersion } from "@/lib/lso/types";
import { acceptedVersions } from "@/lib/lso/updates";
import { createLocalId } from "@/lib/localIds";
import type { WorkplaneShape } from "@/types/layerling";

export type LinkRefusal =
  | { reason: "self" | "circle" | "gone" }
  | { reason: "locked"; id: string; name: string }
  /** This document already shows another version of that linked document: the person chooses (brief §12.3). */
  | { reason: "version-conflict"; current: PublishedVersion; instances: { id: string; name: string }[] };

export type ConflictChoice = "keep-current" | "use-new-for-all";

function conflictWith(shapes: readonly WorkplaneShape[], version: PublishedVersion, ignore: ReadonlySet<string>): LinkRefusal | null {
  const others = linkedInstances(shapes).filter(({ shape }) => !ignore.has(shape.id) && shape.linked!.version.documentId === version.documentId);
  const current = others.find(({ shape }) => shape.linked!.version.publishedContentHash !== version.publishedContentHash);
  return current ? { reason: "version-conflict", current: current.shape.linked!.version, instances: others.map(({ shape }) => ({ id: shape.id, name: shape.name })) } : null;
}

/** The version to show for `version`'s document: the one already here when their content is the same, so instances share it. */
function sharedWith(shapes: readonly WorkplaneShape[], version: PublishedVersion): PublishedVersion {
  return acceptedVersions(shapes).get(version.documentId)?.find((held) => held.publishedContentHash === version.publishedContentHash && held.designContentHash === version.designContentHash) ?? version;
}

/** A new instance, its linked document's origin standing at `origin` on the workplane. */
export function linkedInstanceShape(version: PublishedVersion, name: string, origin: { x: number; y: number; z: number }): WorkplaneShape {
  const linked = { version, scale: 1 };
  const base = {
    id: createLocalId("linked"), name, kind: "linked", color: version.bodies.find((body) => body.vertexCount)?.color ?? "#9aa0a6",
    x: 0, z: 0, elevation: 0, rotation: 0, multicolor: true, ...linkedSize(linked), linked,
  } as WorkplaneShape;
  return { ...base, ...placedAtOrigin(base, linked, origin) };
}

export function insertLinked(
  shapes: readonly WorkplaneShape[],
  input: { version: PublishedVersion; name: string; origin: { x: number; y: number; z: number }; masterId: string; onConflict?: ConflictChoice },
): { shapes: WorkplaneShape[]; id: string } | { refused: LinkRefusal } {
  const circle = circleRefusal(input.masterId, input.version);
  if (circle) return { refused: { reason: circle } };
  const conflict = conflictWith(shapes, input.version, new Set());
  let version = sharedWith(shapes, input.version);
  let base = shapes as WorkplaneShape[];
  if (conflict?.reason === "version-conflict") {
    if (!input.onConflict) return { refused: conflict };
    if (input.onConflict === "keep-current") version = conflict.current;
    else base = withLinkedVersion(shapes, version.documentId, version);
  }
  const added = linkedInstanceShape(version, input.name, input.origin);
  return { shapes: [...base, added], id: added.id };
}

/**
 * Points the chosen instances at another linked document's version. Placement, rotation, mirroring, scale, name, colour
 * choice, visibility, locks and grouping stay; the new document's origin stands where the old one's stood. A lock on an
 * instance, or on a group around it, refuses: unlike an update, this changes the relationship this document owns.
 */
export function relinkInstances(
  shapes: readonly WorkplaneShape[],
  input: { ids: readonly string[]; version: PublishedVersion; masterId: string; onConflict?: ConflictChoice },
): { shapes: WorkplaneShape[] } | { refused: LinkRefusal } {
  const circle = circleRefusal(input.masterId, input.version);
  if (circle) return { refused: { reason: circle } };
  const chosen = new Set(input.ids);
  const found = linkedInstances(shapes).filter(({ shape }) => chosen.has(shape.id));
  if (!found.length || found.length !== chosen.size) return { refused: { reason: "gone" } };
  for (const { shape, above } of found) {
    const holder = [...above, shape].find((object) => object.locked || object.shapeLocked);
    if (holder) return { refused: { reason: "locked", id: holder.id, name: holder.name } };
  }
  const conflict = conflictWith(shapes, input.version, chosen);
  let version = sharedWith(shapes, input.version);
  let base = shapes as WorkplaneShape[];
  if (conflict?.reason === "version-conflict") {
    if (!input.onConflict) return { refused: conflict };
    if (input.onConflict === "keep-current") version = conflict.current;
    else base = withLinkedVersion(shapes, version.documentId, version);
  }
  // Each chosen instance is first moved to the other document, then, as for an update, anything holding it is re-framed.
  const relinked = (list: readonly WorkplaneShape[]): WorkplaneShape[] => {
    let changed = false;
    const next = list.map((shape) => {
      if (shape.linked) {
        if (!chosen.has(shape.id)) return shape;
        changed = true;
        return instanceWithVersion(shape, version);
      }
      if (!shape.groupedShapes?.length) return shape;
      const parts = relinked(shape.groupedShapes);
      if (parts === shape.groupedShapes) return shape;
      changed = true;
      return reframed(shape, parts);
    });
    return changed ? next : (list as WorkplaneShape[]);
  };
  return { shapes: relinked(base) };
}
