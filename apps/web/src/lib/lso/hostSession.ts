/**
 * The page side of the host's linked-object messages (`linkedObjects.v1`): what an operation does to the document, and
 * what the host is told about the document's links. Pure; the editor supplies the objects and performs the write.
 *
 * The host reads files, finds them, watches them and owns every dialog. The page validates what it is given and judges
 * locks and dependency circles itself, at the moment of the write, whatever the host concluded earlier.
 */
import { convertGroup } from "@/lib/lso/convert";
import { insertLinked, relinkInstances, type ConflictChoice, type LinkRefusal } from "@/lib/lso/commands";
import type { LinkedChange } from "@/lib/lso/declared";
import { linkedInstances, protectedInstances, type ProtectedInstance } from "@/lib/lso/protection";
import { LinkedUpdateRefused, withLinkedVersion } from "@/lib/lso/replace";
import type { LinkHint, LinkHints } from "@/lib/lso/stored";
import type { PublishedVersion, VersionRecord } from "@/lib/lso/types";
import { automaticMayAccept, incompleteBodies, judgeUpdate, linkState, type UpdateMemory, type UpdateMode } from "@/lib/lso/updates";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";

export type LinkedOperation =
  | { kind: "insert"; name: string; existingLink?: string; hint?: LinkHint }
  /** `ids`: only those instances; without it, the whole relationship. */
  | { kind: "relink"; link: string; ids?: string[]; existingLink?: string; hint?: LinkHint }
  /** `showing`: the published content the host saw on the link when it asked. `sourceRevisionId`: the file's, re-read just before sending. */
  | { kind: "update"; link: string; showing: string[]; sourceRevisionId: string; byPerson: boolean; establishedSource: boolean; descends: boolean; incomplete?: boolean; hint?: LinkHint }
  /** The person's Locate: the document is modified, Undo is not involved. */
  | { kind: "locate"; link: string; hint: LinkHint }
  /** The host's own repair of a hint: written with the next save, not a modification. */
  | { kind: "repairHint"; link: string; hint: LinkHint }
  /** Convert to Linked Smart Object: the group extracted by request `extract` is replaced by an instance of the file just opened (`opened`). */
  | { kind: "convert"; groupId: string; extract: string; hint?: LinkHint };

export type LinkedReason =
  | "ineligible" | "confirm" | "version-conflict" | "ask" | "circle" | "self" | "gone" | "incomplete" | "changed"
  | "unreadable" | "stale" | "busy" | "sketch" | "presentation" | "refused";

export type LinkedRefusal = {
  outcome: "refused";
  reason: LinkedReason;
  /** For a conversion refused as `ineligible`: which of the reasons in `lso/convert.ts`. */
  problem?: string;
  protected?: ProtectedInstance[];
  current?: { revisionId: string; publishedContentHash: string };
  instances?: { id: string; name: string }[];
};

export type LinkedPlan =
  | LinkedRefusal
  | { outcome: "unchanged"; link: string }
  /** `notes`: the document's notes after the change, when it changes them (a conversion); `select`: what is selected afterwards. */
  | { outcome: "apply"; shapes: WorkplaneShape[]; change: LinkedChange; link: string; ids: string[]; notes?: WorkplaneNote[]; select?: string };

export type LinkStatus = "available" | "missing" | "ambiguous" | "divergent" | "unreadable" | "unavailable";

/**
 * Whether the location an operation came with may be recorded for its link. A link that already has a source keeps it:
 * another physical file never takes its place, not even one with identical content, or it would receive the link's
 * automatic updates from then on. Only the established file may refresh where it is; changing the source is Relink or
 * Locate, which the person does.
 */
export const mayRecordHint = (operation: LinkedOperation, held: LinkHint | undefined) => !held || (operation.kind === "update" && operation.establishedSource);

/** At most this many opened files are held; the oldest is let go and its operation then answers "stale". */
export const MAX_OPENED_LINKS = 16;

const refusal = (reason: LinkedReason, extra: Partial<LinkedRefusal> = {}): LinkedRefusal => ({ outcome: "refused", reason, ...extra });

const commandRefusal = (refused: LinkRefusal): LinkedRefusal => {
  if (refused.reason === "confirm") return refusal("confirm", { protected: refused.protected });
  if (refused.reason === "version-conflict") {
    const { revisionId, publishedContentHash } = refused.current;
    return refusal("version-conflict", { current: { revisionId, publishedContentHash }, instances: refused.instances });
  }
  return refusal(refused.reason);
};

const instancesOf = (shapes: readonly WorkplaneShape[], link: string) => linkedInstances(shapes).map(({ shape }) => shape).filter((shape) => shape.linked!.link === link);

export function planLinked(
  shapes: readonly WorkplaneShape[],
  operation: Extract<LinkedOperation, { kind: "insert" | "relink" | "update" | "convert" }>,
  version: PublishedVersion,
  at: { masterId: string; mode: UpdateMode; memory: UpdateMemory; confirmed?: readonly ProtectedInstance[]; onConflict?: ConflictChoice; conversion?: { expected: { id: string; fingerprint: string }; notes: readonly WorkplaneNote[]; tapeShapeIds: ReadonlySet<string> } },
): LinkedPlan {
  const { masterId, confirmed, onConflict } = at;
  if (operation.kind === "convert") {
    if (!at.conversion || at.conversion.expected.id !== operation.groupId) return refusal("stale");
    const result = convertGroup(shapes, at.conversion.notes, { expected: at.conversion.expected, version, masterId, tapeShapeIds: at.conversion.tapeShapeIds });
    if ("refused" in result) {
      if (result.refused === "ineligible") return refusal("ineligible", { problem: result.problem ?? "bundle-frame" });
      return refusal(result.refused);
    }
    return { outcome: "apply", shapes: result.shapes, change: { moves: [] }, link: result.link, ids: [result.id], notes: result.notes, select: result.select };
  }
  if (operation.kind === "insert") {
    const result = insertLinked(shapes, { version, link: operation.existingLink, onConflict, confirmed, masterId, name: operation.name, origin: { x: 0, y: 0, z: 0 } });
    if ("refused" in result) return commandRefusal(result.refused);
    const added = result.shapes.find((shape) => shape.id === result.id)!;
    return { outcome: "apply", shapes: result.shapes, change: result.change, link: added.linked!.link, ids: [result.id] };
  }
  const present = instancesOf(shapes, operation.link);
  if (operation.kind === "relink") {
    const ids = operation.ids ?? present.map((shape) => shape.id);
    const result = relinkInstances(shapes, { version, link: operation.existingLink, onConflict, confirmed, masterId, ids });
    if ("refused" in result) return commandRefusal(result.refused);
    const before = new Map(linkedInstances(shapes).map(({ shape }) => [shape.id, shape.linked!]));
    const after = linkedInstances(result.shapes).map(({ shape }) => shape);
    const link = after.find((shape) => shape.id === ids[0])!.linked!.link;
    const same = after.every((shape) => before.get(shape.id)!.link === shape.linked!.link && before.get(shape.id)!.version === shape.linked!.version);
    return same ? { outcome: "unchanged", link } : { outcome: "apply", shapes: result.shapes, change: result.change, link, ids };
  }

  const { link, byPerson } = operation;
  if (!present.length) return refusal("gone");
  if (present.every((shape) => linkState(shape.linked!.version, version) === "current")) return { outcome: "unchanged", link };
  // Unattended: only the established file's own later version, in automatic mode, with nothing protected.
  if (!byPerson && !(operation.establishedSource && operation.descends && automaticMayAccept(shapes, link, version, { established: true, mode: at.mode, memory: at.memory, masterId }))) {
    return refusal("ask");
  }
  const document = { store: at, replacements: 0 };
  const refused = judgeUpdate(
    { link, candidate: version, showing: operation.showing, confirmed: byPerson ? confirmed ?? [] : [], acceptedIncomplete: Boolean(operation.incomplete), document, context: 0 },
    { shapes, document, context: 0, sourceRevisionId: operation.sourceRevisionId, masterId },
  );
  if (refused) {
    if (refused.reason === "confirm") return refusal("confirm", { protected: refused.protected });
    if (refused.reason === "incomplete" || refused.reason === "circle") return refusal(refused.reason);
    if (refused.reason === "link-gone") return refusal("gone");
    return refusal("changed");
  }
  const ids = present.map((shape) => shape.id);
  try {
    return { outcome: "apply", shapes: withLinkedVersion(shapes, link, version), change: { moves: [{ ids, link, version }] }, link, ids };
  } catch (error) {
    if (error instanceof LinkedUpdateRefused) return refusal("refused");
    throw error;
  }
}

/** The document as it was when a file was opened for it: replaced since (open, revert, recovery, load), nothing held for it is good. */
export type DocumentAt = { readonly store: object; readonly replacements: number };

export class OpenedLinks {
  private readonly held = new Map<string, { version: PublishedVersion; at: DocumentAt; sha256?: string }>();

  private drop(now: DocumentAt) {
    for (const [key, { at }] of this.held) if (at.store !== now.store || at.replacements !== now.replacements) this.held.delete(key);
  }

  /** `at` is the document the file was asked for; `now` the one there is when its reading has finished. */
  put(requestId: string, version: PublishedVersion, at: DocumentAt, now: DocumentAt = at, sha256?: string) {
    this.held.set(requestId, { version, at, sha256 });
    this.drop(now);
    while (this.held.size > MAX_OPENED_LINKS) this.held.delete(this.held.keys().next().value!);
  }

  /** Null: released, let go, or the document it was opened for is gone ("stale"). */
  get(requestId: string, now: DocumentAt): PublishedVersion | null {
    this.drop(now);
    return this.held.get(requestId)?.version ?? null;
  }

  /** The SHA-256 of the bytes the page read for this opened file, when it took it. */
  sha256(requestId: string): string | undefined {
    return this.held.get(requestId)?.sha256;
  }

  release(requestId: string) {
    this.held.delete(requestId);
  }
}

/** What an opened file is, for the host to compare and decide by. */
export const openedSource = (version: VersionRecord) => ({
  sourceDocumentId: version.documentId,
  revisionId: version.revisionId,
  ancestors: version.ancestors,
  publishedContentHash: version.publishedContentHash,
  designContentHash: version.designContentHash,
  incompleteBodies: incompleteBodies(version).length,
});

/** The document's links as they stand, for the host to resolve and watch. One entry per link and version shown. */
export function linkSummary(shapes: readonly WorkplaneShape[], hints: LinkHints) {
  const found = new Map<string, { link: string; version: PublishedVersion; instances: number }>();
  for (const { shape } of linkedInstances(shapes)) {
    const { link, version } = shape.linked!;
    const key = `${link} ${version.publishedContentHash} ${version.designContentHash}`;
    const entry = found.get(key);
    if (entry) entry.instances += 1;
    else found.set(key, { link, version, instances: 1 });
  }
  return [...found.values()].map(({ link, version, instances }) => {
    const { incompleteBodies: _incomplete, ...source } = openedSource(version);
    return { link, ...source, instances, protected: protectedInstances(shapes, link).length, hint: hints[link] ?? {} };
  });
}
