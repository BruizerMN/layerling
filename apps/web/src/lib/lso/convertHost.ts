/**
 * The page's side of "Convert to Linked Smart Object": the host asks (`linked.extract`) for a group to be written as a document of its own, and
 * gets back what it needs to open the file it writes and to ask for the replacement (`linked.apply` with the operation `convert`). Nothing of the
 * open document changes here: the group is read from its committed state, worked out into a file, uploaded as a save is, and remembered as a
 * TICKET that the replacement later checks against what the document and the file are then.
 *
 * The compilation of the new document's publication has the longer limit this explicit, occasional operation is given (D9), reports its
 * progress as `linked.progress` and can be called off (`linked.extractCancel`, no answer follows). Ordinary Save keeps its own limit.
 */
import type { FileIdentity } from "@/lib/fileIdentity";
import { lacksGeometry } from "@/lib/lso/condition";
import { convertGroup, conversionFingerprint, conversionProblem, extractedGroup, locateGroup, notesToTransfer, type ConvertProblem } from "@/lib/lso/convert";
import { dependenciesOf } from "@/lib/lso/dependencies";
import { linkedInstances } from "@/lib/lso/protection";
import type { LinkHint, LinkHints } from "@/lib/lso/stored";
import { PublishedVersion } from "@/lib/lso/types";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";

/** The ceiling for compiling the new document's publication (D9). A ceiling, not a target. */
export const CONVERT_BUDGET_MS = 180_000;

export type ExtractRequest = {
  requestId: string;
  groupId: string;
  uploadToken: string;
  /** The new document's own identity, made by the host as for any new document. */
  fileIdentity: FileIdentity;
  fileName?: string;
  /** Where the host is going to write it: refused when it is a file this document links. */
  destination?: { absolutePath?: string };
  /** By link key, for the links INSIDE the group: where those sources are, written for the new file's place (relative paths rebased by the host). */
  linkHints?: LinkHints;
};

export type ExtractRefusal = "busy" | "gone" | "ineligible" | "unpublishable" | "incomplete" | "changed" | "too-large" | "overwrites" | "identity" | "circle" | "failed";

/** What a successful extraction leaves behind for the replacement to check. */
export type ConversionTicket = {
  id: string;
  fingerprint: string;
  /** Which document this was extracted from, as the store and its count of replacements stood. */
  store: object;
  replacements: number;
  documentId: string;
  revisionId: string;
  publishedContentHash: string;
  /** Of the bytes uploaded: the file the host opens must be these very bytes. */
  sha256: string;
};

export type ExtractDeps = {
  snapshot(): { shapes: readonly WorkplaneShape[]; notes: readonly WorkplaneNote[]; assets: unknown; workspace: unknown; snapGrid: unknown; store: object; replacements: number };
  /** The bodies the design's tape measurements are fixed to. */
  tapeShapeIds(): ReadonlySet<string>;
  /** Why the editor cannot do this now (presentation, sketch, an open group), or null. */
  busy(): string | null;
  linkState(): { hints: LinkHints; updateMode: string; masterId: string | null };
  compile(shapes: WorkplaneShape[], options: { signal: AbortSignal; budgetMs: number; onProgress: (done: number, total: number) => void }): Promise<{ publication: PublishedVersion | null; omitted?: string }>;
  write(input: Record<string, unknown>): Promise<Uint8Array>;
  upload(bytes: Uint8Array, token: string, signal: AbortSignal): Promise<void>;
  sha256(bytes: Uint8Array): Promise<string>;
  now(): number;
};

type Say = (type: "linked.extracted" | "linked.progress", payload: Record<string, unknown>) => void;

/** The hints a new file carries for the links in it: the host's word for each, else only where the source physically is, never a path relative to another place. */
export function hintsForNewFile(links: readonly string[], parent: LinkHints, host: LinkHints | undefined): LinkHints {
  const out: LinkHints = {};
  for (const link of links) {
    const given = host?.[link];
    if (given) {
      out[link] = given;
      continue;
    }
    const held = parent[link];
    if (!held) continue;
    const { relativePath: _relative, folder: _folder, ...physical }: LinkHint = held;
    if (physical.absolutePath || physical.bookmark) out[link] = physical;
  }
  return out;
}

const normalizedPath = (path: string) => path.replace(/\/+$/, "").normalize("NFC").toLowerCase();

export async function handleExtract(request: ExtractRequest, deps: ExtractDeps, say: Say, signal: AbortSignal): Promise<ConversionTicket | null> {
  const { requestId, groupId, uploadToken, fileIdentity } = request;
  const refuse = (reason: ExtractRefusal, extra: Record<string, unknown> = {}) => { if (!signal.aborted) say("linked.extracted", { requestId, status: "refused", reason, ...extra }); return null; };
  try {
    const busy = deps.busy();
    if (busy) return refuse("busy", { text: busy });
    const snapshot = deps.snapshot();
    const problem: ConvertProblem | null = conversionProblem(snapshot.shapes, groupId, deps.tapeShapeIds());
    if (problem) return refuse(problem === "gone" ? "gone" : "ineligible", { problem });
    const located = locateGroup(snapshot.shapes, groupId)!;
    const state = deps.linkState();
    // The new file is a new design: its identity may not be one this design already holds, and it may not be written over a file this design links.
    const known = new Set<string>([state.masterId ?? "", ...dependenciesOf(snapshot.shapes).map((entry) => entry.documentId)]);
    if (known.has(fileIdentity.documentId)) return refuse("identity");
    // A group that reaches this very design through a link would make the two link each other.
    if (state.masterId && dependenciesOf([located.group]).some((entry) => entry.documentId === state.masterId)) return refuse("circle");
    if (request.destination?.absolutePath) {
      const target = normalizedPath(request.destination.absolutePath);
      if (Object.values(state.hints).some((hint) => hint.absolutePath && normalizedPath(hint.absolutePath) === target)) return refuse("overwrites");
    }
    const fingerprint = conversionFingerprint(snapshot.shapes, snapshot.notes, groupId)!;
    const source = [extractedGroup(located.group)];
    const made = await deps.compile(source, { signal, budgetMs: CONVERT_BUDGET_MS, onProgress: (done, total) => { if (!signal.aborted) say("linked.progress", { requestId, done, total }); } });
    if (signal.aborted) return null;
    const publication = made.publication;
    if (!publication) return refuse(made.omitted === "too-large" ? "too-large" : "unpublishable", { text: made.omitted });
    if (lacksGeometry(publication) || publication.bodies.some((body) => body.appearance !== "ok")) return refuse("incomplete");
    // The replacement itself, rehearsed on the document as it was: what would refuse it is said now, before there is a file.
    const announced = new PublishedVersion({ ...publication.record(), documentId: fileIdentity.documentId, revisionId: fileIdentity.revisionId }, publication.geometry, publication.appearance);
    const rehearsal = convertGroup(snapshot.shapes, snapshot.notes, { expected: { id: groupId, fingerprint }, version: announced, masterId: state.masterId ?? "", tapeShapeIds: deps.tapeShapeIds() });
    if ("refused" in rehearsal) return refuse(rehearsal.refused === "self" ? "identity" : rehearsal.refused, rehearsal.problem ? { problem: rehearsal.problem } : {});
    const links = [...new Set(linkedInstances(source).map(({ shape }) => shape.linked!.link))];
    const hints = hintsForNewFile(links, state.hints, request.linkHints);
    const now = deps.now();
    const bytes = await deps.write({
      identity: "hundchen", projectName: request.fileName ?? located.group.name ?? "Group", createdAt: now, modifiedAt: now,
      shapes: source, notes: notesToTransfer(snapshot.notes, located), assets: snapshot.assets,
      workspace: snapshot.workspace, snapGrid: snapshot.snapGrid, placementElevation: 0, fileIdentity,
      linkHints: hints, linkUpdateMode: state.updateMode, publication,
    });
    if (signal.aborted) return null;
    // The group and its notes must still be the ones that were extracted when the file is handed over.
    const again = deps.snapshot();
    if (again.store !== snapshot.store || again.replacements !== snapshot.replacements || conversionFingerprint(again.shapes, again.notes, groupId) !== fingerprint) return refuse("changed");
    const sha256 = await deps.sha256(bytes);
    await deps.upload(bytes, uploadToken, signal);
    if (signal.aborted) return null;
    const ticket: ConversionTicket = {
      id: groupId, fingerprint, store: snapshot.store, replacements: snapshot.replacements,
      documentId: fileIdentity.documentId, revisionId: fileIdentity.revisionId, publishedContentHash: publication.publishedContentHash, sha256,
    };
    say("linked.extracted", {
      requestId, status: "ok", byteLength: bytes.byteLength, sha256, newDocumentId: fileIdentity.documentId, revisionId: fileIdentity.revisionId,
      publishedContentHash: publication.publishedContentHash, bodies: publication.bodies.length, name: located.group.name ?? "Group",
      links: links.map((link) => ({ link, sourceDocumentId: linkedInstances(source).find(({ shape }) => shape.linked!.link === link)!.shape.linked!.version.documentId })),
      notesTransferred: notesToTransfer(snapshot.notes, located).length,
    });
    return ticket;
  } catch (error) {
    if (signal.aborted) return null;
    return refuse("failed", { text: error instanceof Error ? error.message.slice(0, 300) : "The group could not be extracted" });
  }
}
