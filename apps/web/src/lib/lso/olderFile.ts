/**
 * A source file saved before documents carried a publication, or with one that no longer belongs to its design (brief §5.5):
 * its publication is worked out here from the saved design, in the same disposable worker as a save's, and handed to the
 * document that links it. The file is read and never written; when its own window next saves it, it publishes the same
 * content, so nothing looks updated.
 */
import type { PublicationBuilder } from "@/lib/lso/compile";
import { compileOwnPublication, type PublicationOmitted } from "@/lib/lso/ownPublication";
import type { PublicationWorker } from "@/lib/lso/publicationWorker";
import type { PublishedVersion } from "@/lib/lso/types";
import { readFileToCompile } from "@/lib/lylProject";

/** Ceiling for the read-only background compile of an older document (Bill, 15 Dec). A ceiling, not a target; Save keeps PUBLICATION_BUDGET_MS. */
export const OLDER_FILE_BUDGET_MS = 180_000;

export type OlderFileResult =
  | { status: "ok"; version: PublishedVersion }
  | { status: "unavailable"; reason: PublicationOmitted | "unreadable"; documentId?: string; revisionId?: string };

export async function compileOlderFile(
  bytes: Uint8Array,
  options: { builder: PublicationBuilder; spawn?: () => PublicationWorker; budgetMs?: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void; assetBase?: string },
): Promise<OlderFileResult> {
  const found = await readFileToCompile(bytes);
  if (!found) return { status: "unavailable", reason: "unreadable" };
  const { shapes, ...identity } = found;
  const result = await compileOwnPublication(shapes, options.builder, { ...options, budgetMs: options.budgetMs ?? OLDER_FILE_BUDGET_MS, identity });
  return result.publication
    ? { status: "ok", version: result.publication }
    : { status: "unavailable", reason: result.omitted, documentId: identity.documentId, revisionId: identity.revisionId };
}
