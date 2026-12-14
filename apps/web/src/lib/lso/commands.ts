/**
 * The document changes behind Insert Smart Object and Relink, as pure steps the editor hands to its command boundary.
 * Reading and validating the linked file is the host's work; these take the version it read.
 *
 * A LINK is one source relationship of this document: its key is on every instance that belongs to it, and the file it
 * points at is remembered under that key. Several links may carry the same linked identity (two copies of one file);
 * each shows its own version. Pointing instances at another file makes a new link, so Undo brings back the old file as
 * well as the old version, and the instances left behind keep theirs.
 */
import { circleRefusal } from "@/lib/lso/dependencies";
import { linkedSize, placedAtOrigin } from "@/lib/lso/placement";
import { coveredByConfirmation, linkedInstances, protectedInstances, type ProtectedInstance } from "@/lib/lso/protection";
import { movedInstances as moved, type LinkedChange, type LinkedMove } from "@/lib/lso/declared";
import { withLinkedVersion } from "@/lib/lso/replace";
import type { PublishedVersion } from "@/lib/lso/types";
import { createLocalId } from "@/lib/localIds";
import type { WorkplaneShape } from "@/types/layerling";

export type LinkRefusal =
  | { reason: "self" | "circle" | "gone" }
  /** The chosen file is a link this document already has, showing another version of it: the person chooses. */
  | { reason: "version-conflict"; current: PublishedVersion; instances: { id: string; name: string }[] }
  /**
   * Protected instances would change: chosen ones being relinked, or others of the target link taking the newer
   * version. One consolidated confirmation; the locks stay as they are.
   */
  | { reason: "confirm"; protected: ProtectedInstance[] };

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

type Target = {
  version: PublishedVersion;
  /**
   * The key of the link the chosen file already is, when the host knows it as one. Left out, the file is new to this
   * document and gets a link of its own, whatever its identity.
   */
  link?: string;
  onConflict?: ConflictChoice;
  /** The protected instances the person was told an update of the link's version would touch, and agreed to. */
  confirmed?: readonly ProtectedInstance[];
};

/**
 * Which link and version a chosen file comes to. `staying` are the instances that already belong to that link and are
 * not themselves being moved; `shapes` comes back with them updated if the person chose the newer version for all.
 */
function settle(shapes: readonly WorkplaneShape[], moving: ReadonlySet<string>, target: Target):
  | { shapes: WorkplaneShape[]; link: string; version: PublishedVersion; moves: LinkedMove[]; protected: ProtectedInstance[] }
  | { refused: LinkRefusal } {
  const base = shapes as WorkplaneShape[];
  const staying = target.link ? linkedInstances(shapes).filter(({ shape }) => shape.linked!.link === target.link && !moving.has(shape.id)) : [];
  const held = staying[0]?.shape.linked?.version;
  const asItIs = (link: string, version: PublishedVersion) => ({ shapes: base, link, version, moves: [], protected: [] });
  if (!held) return asItIs(target.link ?? newLinkKey(), target.version);
  const link = target.link!;
  if (held.publishedContentHash === target.version.publishedContentHash && held.designContentHash === target.version.designContentHash) return asItIs(link, held);
  if (!target.onConflict) return { refused: { reason: "version-conflict", current: held, instances: staying.map(({ shape }) => ({ id: shape.id, name: shape.name })) } };
  if (target.onConflict === "keep-current") return asItIs(link, held);
  // For the link's other instances this is an update of linked content, so the rule for updates applies (brief §11.3).
  const others = staying.map(({ shape }) => shape.id);
  return {
    shapes: withLinkedVersion(shapes, link, target.version), link, version: target.version,
    moves: [{ ids: others, link, version: target.version }],
    protected: protectedInstances(shapes, link).filter((entry) => !moving.has(entry.id)),
  };
}

const confirmation = (needed: ProtectedInstance[], confirmed: readonly ProtectedInstance[] | undefined): LinkRefusal | null =>
  (coveredByConfirmation(confirmed ?? [], needed) ? null : { reason: "confirm", protected: needed });

/** A command's result: the new objects, and the change to declare to the command boundary so that locks judge it rightly. */
export type LinkedResult = { shapes: WorkplaneShape[]; change: LinkedChange };

export function insertLinked(
  shapes: readonly WorkplaneShape[],
  input: Target & { name: string; origin: { x: number; y: number; z: number }; masterId: string },
): (LinkedResult & { id: string }) | { refused: LinkRefusal } {
  const circle = circleRefusal(input.masterId, input.version);
  if (circle) return { refused: { reason: circle } };
  const settled = settle(shapes, new Set(), input);
  if ("refused" in settled) return settled;
  const ask = confirmation(settled.protected, input.confirmed);
  if (ask) return { refused: ask };
  const added = linkedInstanceShape(settled.link, settled.version, input.name, input.origin);
  return { shapes: [...settled.shapes, added], id: added.id, change: { moves: settled.moves } };
}

/**
 * Relink of chosen instances: only they point at the other file. Placement, rotation, mirroring, scale, name, colour
 * choice, visibility, locks and grouping stay; the new document's origin stands where the old one's stood. A protected
 * instance (its own lock or a group's around it) is changed only after one consolidated confirmation (P49).
 */
export function relinkInstances(
  shapes: readonly WorkplaneShape[],
  input: Target & { ids: readonly string[]; masterId: string },
): LinkedResult | { refused: LinkRefusal } {
  const circle = circleRefusal(input.masterId, input.version);
  if (circle) return { refused: { reason: circle } };
  const chosen = new Set(input.ids);
  const found = linkedInstances(shapes).filter(({ shape }) => chosen.has(shape.id));
  if (!chosen.size || found.length !== chosen.size) return { refused: { reason: "gone" } };
  const settled = settle(shapes, chosen, input);
  if ("refused" in settled) return settled;
  const relinked = [...new Set(found.map(({ shape }) => shape.linked!.link))]
    .filter((link) => link !== settled.link)
    .flatMap((link) => protectedInstances(shapes, link).filter((entry) => chosen.has(entry.id)));
  const ask = confirmation([...relinked, ...settled.protected], input.confirmed);
  if (ask) return { refused: ask };
  return {
    shapes: moved(settled.shapes, chosen, settled.link, settled.version),
    change: { moves: [...settled.moves, { ids: [...chosen], link: settled.link, version: settled.version }] },
  };
}

/** Relink of a whole relationship: every instance of `from`, hidden and nested ones included. */
export function relinkLink(
  shapes: readonly WorkplaneShape[],
  input: Target & { from: string; masterId: string },
): LinkedResult | { refused: LinkRefusal } {
  const ids = linkedInstances(shapes).filter(({ shape }) => shape.linked!.link === input.from).map(({ shape }) => shape.id);
  return relinkInstances(shapes, { ...input, ids });
}

/**
 * Pasted objects as this document can take them. A pasted link whose file this document is known to link already
 * (`sameFile`) joins that link and shows its version: the destination's is kept (brief §12.3), and existing instances
 * never change. Otherwise the pasted relationship stands beside the others, even for the same identity. One that would
 * make this document link itself, directly or through another, is left out.
 */
export function reconcilePasted(
  existing: readonly WorkplaneShape[],
  pasted: readonly WorkplaneShape[],
  masterId: string | null,
  sameFile: (pastedLink: string, heldLink: string) => boolean = () => false,
): { shapes: WorkplaneShape[]; keptVersion: number; refused: number } {
  const held = new Map(linkedInstances(existing).map(({ shape }) => [shape.linked!.link, shape.linked!]));
  let keptVersion = 0;
  let refused = 0;
  let shapes = pasted.filter((shape) => {
    const circles = Boolean(masterId) && linkedInstances([shape]).some(({ shape: link }) => circleRefusal(masterId!, link.linked!.version));
    if (circles) refused += 1;
    return !circles;
  });
  for (const { shape } of linkedInstances(shapes)) {
    const { link, version } = shape.linked!;
    const here = held.get(link) ?? [...held.values()].find((entry) => entry.version.documentId === version.documentId && sameFile(link, entry.link));
    if (!here || (here.link === link && here.version === version)) continue;
    if (here.version.publishedContentHash !== version.publishedContentHash) keptVersion += 1;
    shapes = moved(shapes, new Set([shape.id]), here.link, here.version);
  }
  return { shapes: shapes as WorkplaneShape[], keptVersion, refused };
}
