/** What the page and the colour worker say to each other, and the worker's side of it. */
import { colourSteps, outputBuffers, type ColourInput, type ColourOutput } from "@/lib/partColor/job";
import type { BuildMessage } from "@/lib/buildStamp";

export type ToColourWorker = { type: "colour"; id: number; input: ColourInput } | { type: "cancel"; id: number };
export type FromColourWorker =
  | BuildMessage
  | { type: "progress"; id: number }
  | { type: "result"; id: number; output: ColourOutput; computeMs: number }
  | { type: "failed"; id: number; message: string }
  | { type: "cancelled"; id: number };

/** How long the worker computes before it looks for a cancellation. */
const WORKER_SLICE_MS = 10;
/** How often a working worker says so. The page judges it by silence, not by how long the job takes. */
const PROGRESS_MS = 1000;

type Post = (message: FromColourWorker, transfer?: ArrayBuffer[]) => void;

/** The worker's message handler. `pause` lets waiting messages arrive. */
export function colourWorkerHandler(post: Post, pause: () => Promise<void>, now: () => number = () => performance.now()) {
  const cancelled = new Set<number>();
  const running = new Set<number>();

  async function run(id: number, input: ColourInput) {
    running.add(id);
    let computeMs = 0;
    try {
      const steps = colourSteps(input);
      let said = now();
      for (;;) {
        const start = now();
        let step = steps.next();
        while (!step.done && now() - start < WORKER_SLICE_MS) step = steps.next();
        computeMs += now() - start;
        if (step.done) {
          post({ type: "result", id, output: step.value, computeMs }, outputBuffers(step.value));
          return;
        }
        if (now() - said >= PROGRESS_MS) {
          said = now();
          post({ type: "progress", id });
        }
        await pause();
        if (cancelled.has(id)) {
          steps.return(undefined as never);
          post({ type: "cancelled", id });
          return;
        }
      }
    } catch (error) {
      post({ type: "failed", id, message: error instanceof Error ? error.message : String(error) });
    } finally {
      running.delete(id);
      cancelled.delete(id);
    }
  }

  return (message: ToColourWorker) => {
    if (message.type === "cancel") {
      if (running.has(message.id)) cancelled.add(message.id);
    } else {
      void run(message.id, message.input);
    }
  };
}
