/**
 * Compiling a document's own publication as part of a save. It may never hold the save up or stop it: past its time or
 * size bound, or on any failure, the save goes on without a publication and says so (Bill, P47 item 5). The check of the
 * bounds is between bodies; building one body cannot be interrupted.
 */
import { compilePublication, type PublicationBuilder } from "@/lib/lso/compile";
import type { PublishedVersion } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

export const PUBLICATION_BUDGET_MS = 30_000;
/** The reader's limit for one stored asset. */
export const PUBLICATION_MAX_BYTES = 256 * 1024 * 1024;

export type PublicationOmitted = "timeout" | "too-large" | "failed";
export type OwnPublication = { publication: PublishedVersion; omitted?: undefined } | { publication: null; omitted: PublicationOmitted };

/** Compiled once per committed list of objects: saving again without a change costs nothing. */
const compiled = new WeakMap<readonly WorkplaneShape[], PublishedVersion>();

class Stopped extends Error {
  constructor(readonly reason: PublicationOmitted | "cancelled") {
    super(reason);
  }
}

export async function compileOwnPublication(
  shapes: readonly WorkplaneShape[],
  builder: PublicationBuilder,
  options: { signal?: AbortSignal; budgetMs?: number; maxBytes?: number; now?: () => number } = {},
): Promise<OwnPublication> {
  const known = compiled.get(shapes);
  if (known) return { publication: known };
  const now = options.now ?? (() => Date.now());
  const deadline = now() + (options.budgetMs ?? PUBLICATION_BUDGET_MS);
  try {
    const publication = await compilePublication(
      // Identity and design hash are those of the file being written; the writer puts them in.
      { shapes, documentId: "", revisionId: "", designContentHash: "", algorithm: "hundchen.display/1" },
      builder,
      async () => {
        if (options.signal?.aborted) throw new Stopped("cancelled");
        if (now() > deadline) throw new Stopped("timeout");
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
    );
    if (publication.geometry.positions.length * 8 > (options.maxBytes ?? PUBLICATION_MAX_BYTES)) return { publication: null, omitted: "too-large" };
    compiled.set(shapes, publication);
    return { publication };
  } catch (error) {
    if (error instanceof Stopped && error.reason === "cancelled") throw error;
    return { publication: null, omitted: error instanceof Stopped ? (error.reason as PublicationOmitted) : "failed" };
  }
}
