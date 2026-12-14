/**
 * When a newer version of a linked document may be put into this one (brief §10 and §11.5, approved Option A).
 *
 * Nothing here reads a file or writes the document. It answers three questions from what it is given: what state a linked
 * document is in, whether automatic mode may accept it unattended, and whether a result that arrives after a wait still
 * fits the document it was asked for.
 */
import { circleRefusal } from "@/lib/lso/dependencies";
import { coveredByConfirmation, linkedInstances, protectedInstances, type ProtectedInstance } from "@/lib/lso/protection";
import { descendsFrom, type PublishedVersion, type VersionRecord } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

export type UpdateMode = "automatic" | "manual";

/** The distinct versions each link's instances show. A link normally shows one. */
export function acceptedVersions(shapes: readonly WorkplaneShape[]): Map<string, PublishedVersion[]> {
  const found = new Map<string, PublishedVersion[]>();
  for (const { shape } of linkedInstances(shapes)) {
    const { version } = shape.linked!;
    const { link } = shape.linked!;
    const list = found.get(link) ?? [];
    if (!list.includes(version)) found.set(link, [...list, version]);
  }
  return found;
}

export const incompleteBodies = (version: VersionRecord) => version.bodies.filter((body) => body.geometry !== "ok" || body.appearance !== "ok");

export type LinkState = "current" | "design-only" | "changed" | "incomplete";

/** How the file's published version compares with the one accepted here. Only published content decides whether copies look different. */
export function linkState(accepted: VersionRecord, detected: VersionRecord): LinkState {
  if (detected.publishedContentHash === accepted.publishedContentHash) return detected.designContentHash === accepted.designContentHash ? "current" : "design-only";
  return incompleteBodies(detected).length > incompleteBodies(accepted).length ? "incomplete" : "changed";
}

/**
 * What this session remembers about offers. Never saved. `declined`: "Not Now". `automatic`: versions already accepted
 * unattended once, so that Undo of an automatic update is not answered by applying it again.
 */
export class UpdateMemory {
  private readonly declined = new Set<string>();
  private readonly automatic = new Set<string>();
  // By link: two links to copies of one document are offered, declined and applied each on its own.
  private static key(link: string, version: VersionRecord) {
    return `${link} ${version.documentId} ${version.publishedContentHash}`;
  }
  decline(link: string, version: VersionRecord) {
    this.declined.add(UpdateMemory.key(link, version));
  }
  isDeclined(link: string, version: VersionRecord) {
    return this.declined.has(UpdateMemory.key(link, version));
  }
  noteAutomatic(link: string, version: VersionRecord) {
    this.automatic.add(UpdateMemory.key(link, version));
  }
  wasAutomatic(link: string, version: VersionRecord) {
    return this.automatic.has(UpdateMemory.key(link, version));
  }
}

/**
 * Whether automatic mode may accept `detected` without asking. `established`: the host says it was read from the very
 * file the link already tracks. Any other file is confirmed by the person, even a later save of the same document.
 */
export function automaticMayAccept(shapes: readonly WorkplaneShape[], link: string, detected: VersionRecord, at: { established: boolean; mode: UpdateMode; memory: UpdateMemory; masterId: string }): boolean {
  const { mode, memory, masterId } = at;
  if (!at.established || mode !== "automatic") return false;
  const accepted = acceptedVersions(shapes).get(link);
  if (!accepted?.length || accepted.some((version) => version.documentId !== detected.documentId)) return false;
  if (accepted.some((version) => linkState(version, detected) !== "changed")) return false;
  // A divergent copy or a restored backup is never taken unasked, whatever it looks like.
  if (accepted.some((version) => !descendsFrom(detected, version))) return false;
  if (memory.isDeclined(link, detected) || memory.wasAutomatic(link, detected)) return false;
  if (circleRefusal(masterId, detected)) return false;
  return protectedInstances(shapes, link).length === 0;
}

export type UpdateTicket = {
  readonly link: string;
  readonly candidate: VersionRecord;
  /** The published content the instances showed when the update was asked for. */
  readonly showing: readonly string[];
  /** The protected instances the person was told about and agreed to; empty when none were. */
  readonly confirmed: readonly ProtectedInstance[];
  /** Bodies with unavailable information the person agreed to accept. */
  readonly acceptedIncomplete: boolean;
  readonly document: { readonly store: object; readonly replacements: number };
  readonly context: number;
};

export type UpdateRefusal =
  | { reason: "document" | "context" | "link-gone" | "already-changed" | "source-unreadable" | "source-moved" | "incomplete" | "circle" }
  | { reason: "confirm"; protected: ProtectedInstance[] };

export function takeUpdateTicket(
  shapes: readonly WorkplaneShape[],
  link: string,
  candidate: VersionRecord,
  at: { document: UpdateTicket["document"]; context: number },
  agreed: { confirmed?: readonly ProtectedInstance[]; incomplete?: boolean } = {},
): UpdateTicket {
  return {
    link,
    candidate,
    showing: (acceptedVersions(shapes).get(link) ?? []).map((version) => version.publishedContentHash).sort(),
    confirmed: agreed.confirmed ?? [],
    acceptedIncomplete: Boolean(agreed.incomplete),
    document: at.document,
    context: at.context,
  };
}

/**
 * Judged at the write, against the document as it is then. `sourceRevisionId` is what the linked file says now, read as
 * late as possible; null when it cannot be read.
 */
export function judgeUpdate(
  ticket: UpdateTicket,
  now: { shapes: readonly WorkplaneShape[]; document: UpdateTicket["document"]; context: number; sourceRevisionId: string | null; masterId: string },
): UpdateRefusal | null {
  if (now.document.store !== ticket.document.store || now.document.replacements !== ticket.document.replacements) return { reason: "document" };
  if (now.context !== ticket.context) return { reason: "context" };
  if (now.sourceRevisionId === null) return { reason: "source-unreadable" };
  if (now.sourceRevisionId !== ticket.candidate.revisionId) return { reason: "source-moved" };
  const accepted = acceptedVersions(now.shapes).get(ticket.link);
  if (!accepted?.length) return { reason: "link-gone" };
  if (accepted.some((version) => version.documentId !== ticket.candidate.documentId || !ticket.showing.includes(version.publishedContentHash))) return { reason: "already-changed" };
  if (circleRefusal(now.masterId, ticket.candidate)) return { reason: "circle" };
  if (!ticket.acceptedIncomplete && accepted.some((version) => linkState(version, ticket.candidate) === "incomplete")) return { reason: "incomplete" };
  const protectedNow = protectedInstances(now.shapes, ticket.link);
  if (!coveredByConfirmation(ticket.confirmed, protectedNow)) return { reason: "confirm", protected: protectedNow };
  return null;
}
