/**
 * Where a job is computed. The worker is the way; the sliced runner is the fallback when there is no usable worker:
 * the same computation on the main thread in short slices, slower but never freezing the page.
 */
import { BUILD_ID, buildsDiffer } from "@/lib/buildStamp";
import { colourSteps, inputBuffers, type ColourInput, type ColourOutput } from "@/lib/partColor/job";
import type { FromColourWorker, ToColourWorker } from "@/lib/partColor/protocol";
import { nextTurn } from "@/lib/partColor/turns";

export type RunnerEvents = {
  result: (id: number, output: ColourOutput, computeMs: number) => void;
  /** The job is still being worked on. */
  alive?: (id: number) => void;
  /** This job failed; the runner is still usable. */
  failed: (id: number, message: string) => void;
  /** The runner is gone. `unusable` means another one of its kind would fare no better. */
  crashed: (message: string, unusable: boolean) => void;
};

export type ColourRunner = {
  readonly kind: "worker" | "slices";
  /** False while a worker has not yet said anything: it may never have started. */
  ready?: () => boolean;
  start: (id: number, input: ColourInput) => void;
  cancel: (id: number) => void;
  dispose: () => void;
};

export type RunnerFactory = (events: RunnerEvents) => ColourRunner;

export type WorkerLike = {
  postMessage: (message: ToColourWorker, transfer?: ArrayBuffer[]) => void;
  terminate: () => void;
  onmessage: ((event: { data: FromColourWorker }) => void) | null;
  onerror: ((event: { message?: string; preventDefault?: () => void }) => void) | null;
  onmessageerror?: (() => void) | null;
};

export const workerRunner = (create: () => WorkerLike): RunnerFactory => (events) => {
  const worker = create();
  let gone = false;
  // A worker speaks as soon as it starts. One that fails before that never started (its file or a part of it did not
  // load): that is no job's fault, and another of its kind would fare no better.
  let heard = false;
  const crash = (message: string, unusable: boolean) => {
    if (gone) return;
    gone = true;
    worker.terminate();
    events.crashed(message, unusable);
  };
  worker.onmessage = ({ data }) => {
    if (gone) return;
    heard = true;
    if (data.type === "build") {
      if (buildsDiffer(BUILD_ID, data.build)) crash("the colour worker is from another build", true);
    } else if (data.type === "progress") events.alive?.(data.id);
    else if (data.type === "result") events.result(data.id, data.output, data.computeMs);
    else if (data.type === "failed") events.failed(data.id, data.message);
  };
  worker.onerror = (event) => {
    event.preventDefault?.();
    crash(event.message || "the colour worker stopped", !heard);
  };
  worker.onmessageerror = () => crash("a message to or from the colour worker could not be read", !heard);
  return {
    kind: "worker",
    ready: () => heard,
    start: (id, input) => worker.postMessage({ type: "colour", id, input }, inputBuffers(input)),
    cancel: (id) => worker.postMessage({ type: "cancel", id }),
    dispose: () => {
      gone = true;
      worker.terminate();
    },
  };
};

/** The longest the fallback keeps the main thread at one go. */
export const FALLBACK_SLICE_MS = 8;

export const slicedRunner =
  (later: (work: () => void) => void = nextTurn, now: () => number = () => performance.now()): RunnerFactory =>
  (events) => {
    let current: number | null = null;
    return {
      kind: "slices",
      start(id, input) {
        current = id;
        const steps = colourSteps(input);
        let computeMs = 0;
        const slice = () => {
          if (current !== id) {
            steps.return(undefined as never);
            return;
          }
          try {
            const start = now();
            let step = steps.next();
            while (!step.done && now() - start < FALLBACK_SLICE_MS) step = steps.next();
            computeMs += now() - start;
            if (step.done) {
              current = null;
              events.result(id, step.value, computeMs);
            } else later(slice);
          } catch (error) {
            current = null;
            events.failed(id, error instanceof Error ? error.message : String(error));
          }
        };
        later(slice);
      },
      cancel(id) {
        if (current === id) current = null;
      },
      dispose() {
        current = null;
      },
    };
  };

/** The product's worker. Throws where a page cannot make one. */
export const pageColourWorker = () => new Worker(new URL("../../workers/partColor.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
