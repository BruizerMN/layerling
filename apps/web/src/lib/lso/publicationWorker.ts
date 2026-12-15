/**
 * The supervisor of the publication worker. One worker per compilation: it is terminated when it answers, when its time is
 * up, when the save is called off, or when it dies, so nothing of a stalled geometry operation is left running. There is no
 * falling back to the page: work that cannot be bounded is not done, and the document is saved without a publication.
 */
import { buildsDiffer, BUILD_ID, isBuildMessage } from "@/lib/buildStamp";
import { customFontEntry, customFontList } from "@/lib/textFonts";
import { packValue, packedTransfer } from "@/lib/geometryTransfer";
import { getLanguage } from "@/lib/i18n";
import type { ColourSeed, CompileInput } from "@/lib/lso/compile";
import type { PublicationRequest, PublicationResponse } from "@/lib/lso/publicationMessages";
import { PublishedVersion } from "@/lib/lso/types";

export type PublicationWorker = Pick<Worker, "postMessage" | "terminate"> & {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
};

export const spawnPublicationWorker = (): PublicationWorker =>
  new Worker(new URL("../../workers/publication.worker.ts", import.meta.url), { type: "module" }) as PublicationWorker;

/** How long a new worker has to say it is there. One that cannot load says nothing at all, not even an error. */
export const HELLO_BUDGET_MS = 6000;

export class CompilationStopped extends Error {
  constructor(readonly reason: "timeout" | "failed" | "cancelled") {
    super(reason);
  }
}

export function compileInWorker(input: CompileInput, options: { spawn: () => PublicationWorker; budgetMs: number; signal?: AbortSignal; assetBase?: string; seeds?: ColourSeed[]; onProgress?: (done: number, total: number) => void }): Promise<PublishedVersion> {
  const { spawn, budgetMs, signal } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CompilationStopped("cancelled"));
    const worker = spawn();
    const done = () => {
      clearTimeout(timer);
      clearTimeout(hello);
      signal?.removeEventListener("abort", cancel);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    };
    const stop = (reason: CompilationStopped["reason"]) => {
      done();
      reject(new CompilationStopped(reason));
    };
    const cancel = () => stop("cancelled");
    const timer = setTimeout(() => stop("timeout"), budgetMs);
    const hello = setTimeout(() => stop("failed"), HELLO_BUDGET_MS);
    signal?.addEventListener("abort", cancel);
    worker.onerror = (event) => {
      event.preventDefault?.();
      stop("failed");
    };
    worker.onmessageerror = () => stop("failed");
    worker.onmessage = (event: MessageEvent) => {
      if (isBuildMessage(event.data)) {
        clearTimeout(hello);
        // A worker from another build may not build bodies as this page does.
        if (buildsDiffer(BUILD_ID, event.data.build)) return stop("failed");
        try {
          const { shapes, ...rest } = input;
          const packed = packValue(shapes);
          const request: PublicationRequest = {
            language: getLanguage(),
            assetBase: options.assetBase ?? new URL(".", window.location.href).href,
            fonts: customFontList().map(({ id }) => customFontEntry(id)!),
            shapes: packed.value,
            buffers: packed.buffers,
            input: rest,
            ...(options.seeds?.length ? { seeds: options.seeds } : {}),
            ...(options.onProgress ? { wantsProgress: true } : {}),
          };
          const seedBuffers = (options.seeds ?? []).flatMap(({ output }) => [output.positions, output.normals, output.colors].flatMap((array) => (array ? [array.buffer as ArrayBuffer] : [])));
          worker.postMessage(request, [...packedTransfer(packed), ...seedBuffers]);
        } catch {
          stop("failed");
        }
        return;
      }
      const response = event.data as PublicationResponse;
      if (response.type === "progress") {
        options.onProgress?.(response.done, response.total);
        return;
      }
      if (response.type !== "done") return stop("failed");
      done();
      const { record, positions, normals, appearance } = response;
      resolve(new PublishedVersion(record, { positions, normals }, appearance));
    };
  });
}
