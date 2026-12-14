/**
 * The document changes behind Insert Smart Object and Relink, as pure steps the editor hands to its command boundary.
 * Reading and validating the linked file is the host's work; these take the version it read.
 *
 * A LINK is one source relationship of this document: its key is on every instance that belongs to it, and the file it
 * points at is remembered under that key. A document holds at most one link per linked identity. Pointing instances at
 * another file makes a new link, so Undo brings back the old file as well as the old version.
 */
import { circleRefusal } from "@/lib/lso/dependencies";
import { linkedSize, placedAtOrigin } from "@/lib/lso/placement";
import { linkedInstances } from "@/lib/lso/protection";
import { instanceWithVersion, reframed } from "@/lib/lso/replace";
import type { PublishedVersion } from "@/lib/lso/types";
import { createLocalId } from "@/lib/localIds";
import type { WorkplaneShape } from "@/types/layerling";

export type LinkRefusal =
  | { reason: "self" | "circle" | "gone" }
  | { reason: "locked"; id: string; name: string }
  /**
   * This document already shows something else of that linked identity: another version of the same file
   * ("version-conflict"), or the chosen file is a different one ("other-file"). The person chooses.
   */
  | { reason: "version-conflict" | "other-file"; current: PublishedVersion; instances: { id: string; name: string }[] };

export type ConflictChoice = "keep-current" | "use-new-for-all";

export const newLinkKey = () => createLocalId("link");

/** A new instance on `link`, its linked document's origin standing at `origin` on the workplane. */
export function linkedInstanceShape(link: string, version: PublishedVersion, name: string, origin: { x: number; y: number; z: number }): WorkplaneShape {
  const linked = { link, version, scale: 1 };
  const base = {
    id: createLocalId("linked"), name, kind: "linked", color: version.bodies.find((body) => body.vertexCount)?.color ?? "#9aa0a6",
    x: 0, z: 0, elevation: 0, rotation: 0, multicolor: true, ...linkedSize(linked), linked,
  } as WorkplaneShape;
  return { ...base, ...placedAtOrigin(base, linked, origin) };
}

/** Moves the named instances to `link` and `version`; groups holding them are re-framed; everything else is untouched. */
function moved(shapes: readonly WorkplaneShape[], ids: ReadonlySet<string>, link: string, version: PublishedVersion): WorkplaneShape[] {
  let changed = false;
  const next = shapes.map((shape) => {
    if (shape.linked) {
      if (!ids.has(shape.id) || (shape.linked.link === link && shape.linked.version === version)) return shape;
      changed = true;
      return instanceWithVersion(shape, version, link);
    }
    if (!shape.groupedShapes?.length) return shape;
    const parts = moved(shape.groupedShapes, ids, link, version);
    if (parts === shape.groupedShapes) return shape;
    changed = true;
    return reframed(shape, parts);
  });
  return changed ? next : (shapes as WorkplaneShape[]);
}

type Target = {
  version: PublishedVersion;
  /** The key of the link the chosen file already is, when the host knows it as one; absent for a file new to this document. */
  link?: string;
  onConflict?: ConflictChoice;
};

/** Which link and version a chosen file comes to, given the instances of the same identity that stay as they are. */
function settle(shapes: readonly WorkplaneShape[], staying: ReturnType<typeof linkedInstances>, target: Target):
  | { link: string; version: PublishedVersion; alsoMove: Set<string> }
  | { refused: LinkRefusal } {
  const held = staying[0]?.shape.linked;
  if (!held) return { link: target.link ?? newLinkKey(), version: target.version, alsoMove: new Set() };
  const sameContent = held.version.publishedContentHash === target.version.publishedContentHash && held.version.designContentHash === target.version.designContentHash;
  const sameFile = target.link === held.link;
  // Identical content from anywhere is the version already here; the link stays as it is.
  if (sameContent) return { link: held.link, version: held.version, alsoMove: new Set() };
  const instances = staying.map(({ shape }) => ({ id: shape.id, name: shape.name }));
  if (!target.onConflict) return { refused: { reason: sameFile ? "version-conflict" : "other-file", current: held.version, instances } };
  if (target.onConflict === "keep-current") return { link: held.link, version: held.version, alsoMove: new Set() };
  // Another file replaces the relationship for all of them, under a new key.
  return { link: sameFile ? held.link : target.link ?? newLinkKey(), version: target.version, alsoMove: new Set(staying.map(({ shape }) => shape.id)) };
}

export function insertLinked(
  shapes: readonly WorkplaneShape[],
  input: Target & { name: string; origin: { x: number; y: number; z: number }; masterId: string },
): { shapes: WorkplaneShape[]; id: string } | { refused: LinkRefusal } {
  const circle = circleRefusal(input.masterId, input.version);
  if (circle) return { refused: { reason: circle } };
  const existing = linkedInstances(shapes).filter(({ shape }) => shape.linked!.version.documentId === input.version.documentId);
  const settled = settle(shapes, existing, input);
  if ("refused" in settled) return settled;
  const base = settled.alsoMove.size ? moved(shapes, settled.alsoMove, settled.link, settled.version) : (shapes as WorkplaneShape[]);
  const added = linkedInstanceShape(settled.link, settled.version, input.name, input.origin);
  return { shapes: [...base, added], id: added.id };
}

/**
 * Points the chosen instances at another file's version. Placement, rotation, mirroring, scale, name, colour choice,
 * visibility, locks and grouping stay; the new document's origin stands where the old one's stood. A lock on an instance,
 * or on a group around it, refuses: unlike an update, this changes a relationship this document owns. That holds for the
 * other instances of the same identity too, if they are to move along.
 */
export function relinkInstances(
  shapes: readonly WorkplaneShape[],
  input: Target & { ids: readonly string[]; masterId: string },
): { shapes: WorkplaneShape[] } | { refused: LinkRefusal } {
  const circle = circleRefusal(input.masterId, input.version);
  if (circle) return { refused: { reason: circle } };
  const chosen = new Set(input.ids);
  const all = linkedInstances(shapes);
  if (!input.ids.length || all.filter(({ shape }) => chosen.has(shape.id)).length !== chosen.size) return { refused: { reason: "gone" } };
  const staying = all.filter(({ shape }) => !chosen.has(shape.id) && shape.linked!.version.documentId === input.version.documentId);
  const settled = settle(shapes, staying, input);
  if ("refused" in settled) return settled;
  const moving = new Set([...chosen, ...settled.alsoMove]);
  for (const { shape, above } of all.filter((entry) => moving.has(entry.shape.id))) {
    const holder = [...above, shape].find((object) => object.locked || object.shapeLocked);
    if (holder) return { refused: { reason: "locked", id: holder.id, name: holder.name } };
  }
  return { shapes: moved(shapes, moving, settled.link, settled.version) };
}

/**
 * Pasted objects as this document can take them. A linked object of a document that is already linked here joins that
 * link and shows its version (the destination's is kept, brief §12.3: existing instances never change); one that would
 * make this document link itself, directly or through another, is left out.
 */
export function reconcilePasted(existing: readonly WorkplaneShape[], pasted: readonly WorkplaneShape[], masterId: string | null): { shapes: WorkplaneShape[]; keptVersion: number; refused: number } {
  const held = new Map(linkedInstances(existing).map(({ shape }) => [shape.linked!.version.documentId, shape.linked!]));
  let keptVersion = 0;
  let refused = 0;
  let shapes = pasted.filter((shape) => {
    const circles = Boolean(masterId) && linkedInstances([shape]).some(({ shape: link }) => circleRefusal(masterId!, link.linked!.version));
    if (circles) refused += 1;
    return !circles;
  });
  for (const { shape } of linkedInstances(shapes)) {
    const here = held.get(shape.linked!.version.documentId);
    if (!here) {
      // Pasted links of one identity agree among themselves too.
      held.set(shape.linked!.version.documentId, shape.linked!);
      continue;
    }
    if (here.link === shape.linked!.link && here.version === shape.linked!.version) continue;
    if (here.version.publishedContentHash !== shape.linked!.version.publishedContentHash) keptVersion += 1;
    shapes = moved(shapes, new Set([shape.id]), here.link, here.version);
  }
  return { shapes: shapes as WorkplaneShape[], keptVersion, refused };
}
