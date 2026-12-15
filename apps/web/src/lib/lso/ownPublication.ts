/**
 * Compiling a document's own publication as part of a save. It may never hold the save up or stop it: past its time or
 * size bound, or on any failure, the save goes on without a publication and says so (Bill, P47 item 5).
 *
 * In the app the work is done in a disposable worker (`spawn`), which is terminated at the bound even in the middle of one
 * geometry operation. Without one (the test runner) it runs here, and the bound is only checked between bodies.
 */
import { compilePublication, type PublicationBuilder } from "@/lib/lso/compile";
import { CompilationStopped, compileInWorker, type PublicationWorker } from "@/lib/lso/publicationWorker";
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
  options: { signal?: AbortSignal; budgetMs?: number; maxBytes?: number; now?: () => number; spawn?: () => PublicationWorker; assetBase?: string } = {},
): Promise<OwnPublication> {
  const known = compiled.get(shapes);
  if (known) return { publication: known };
  const now = options.now ?? (() => Date.now());
  const deadline = now() + (options.budgetMs ?? PUBLICATION_BUDGET_MS);
  // Identity and design hash are those of the file being written; the writer puts them in.
  const input = { shapes, documentId: "", revisionId: "", designContentHash: "", algorithm: "hundchen.display/1" };
  try {
    const publication = options.spawn
      ? await compileInWorker(input, { spawn: options.spawn, budgetMs: options.budgetMs ?? PUBLICATION_BUDGET_MS, signal: options.signal, assetBase: options.assetBase, seeds: builder.seeds?.(shapes) })
      : await compilePublication(input, builder, async () => {
        if (options.signal?.aborted) throw new Stopped("cancelled");
        if (now() > deadline) throw new Stopped("timeout");
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    if (publication.geometry.positions.length * 8 > (options.maxBytes ?? PUBLICATION_MAX_BYTES)) return { publication: null, omitted: "too-large" };
    compiled.set(shapes, publication);
    return { publication };
  } catch (error) {
    const reason = error instanceof Stopped || error instanceof CompilationStopped ? error.reason : "failed";
    if (reason === "cancelled") throw error;
    return { publication: null, omitted: reason };
  }
}
