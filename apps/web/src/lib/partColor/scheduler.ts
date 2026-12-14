/**
 * The queue of colourings still to be done, one at a time.
 *
 * PUBLICATION. A result goes into the content cache under the key of the input it was computed from, where it is
 * correct for that input whatever has happened since. It is delivered to an object only if, at that moment, the object
 * still waits for it, belongs to the same document and has that very input. Otherwise the object asks again with the
 * input it has now. A stale result therefore has nowhere to be shown.
 *
 * Display only: nothing here reads or writes the document, its history or a transaction. A target is a view of an
 * object, and `release` is how the view says it no longer needs it.
 *
 * Memory: a waiting job holds its key and references to its targets' shapes, no buffers. Only the one job in hand has
 * copies, and only while it is being prepared and computed.
 */
import type * as THREE from "three";
import type { PartColorCache } from "@/lib/partColor/contentCache";
import type { PartColorKey } from "@/lib/partColor/contentKey";
import { byteLengthOf, inputBuffers, outputBuffers, type ColourInput, type ColourOutput } from "@/lib/partColor/job";
import type { ColourRunner, RunnerFactory } from "@/lib/partColor/runners";
import { nextTurn } from "@/lib/partColor/turns";

export type ColourTarget = {
  /** Identifies the view object that wants the colours; releasing it withdraws the wish. */
  holder: object;
  /** Lower first: 0 what the person is working on, 1 in view, 2 elsewhere. Asked when a job is chosen. */
  priority: () => number;
  /** The key of this object's input as it is NOW. */
  key: () => PartColorKey;
  /** The document the object belongs to, as the host of the view names it. */
  document: () => string;
  /** Copies the input out, pausing between sources. Null: there is nothing to colour. */
  prepare: () => Generator<void, ColourInput | null>;
  /** The coloured body from a result, on this object's merged mesh. */
  wrap: (output: ColourOutput) => THREE.BufferGeometry;
  /** The colours for this object's present input. */
  deliver: (geometry: THREE.BufferGeometry | null) => void;
  /** Colouring this input failed twice; it is not tried again for the session. */
  unavailable: () => void;
};

/**
 * The silence is counted in looks, not read off the clock: a page that was suspended or slowed down looks late, once,
 * and then gets what the worker said meanwhile, so lost time is never held against a job.
 */
const SILENCE_TICKS = 6;

type Waiting = { target: ColourTarget; document: string };
type Job = {
  key: PartColorKey;
  targets: Map<object, Waiting>;
  sequence: number;
  failures: number;
  requestedAt: number;
};
type Active = { job: Job; id: number; bytes: number; startedAt: number; sent: boolean; timeout: ReturnType<typeof setTimeout> | null; silentTicks: number };

export type SchedulerOptions = {
  cache: PartColorCache;
  runner: RunnerFactory;
  fallback: RunnerFactory;
  /** A worker silent for this long counts as failed and is replaced. The fallback has no limit. */
  timeoutMs?: number;
  /** A worker with nothing to do for this long is ended, and its working memory with it. */
  idleMs?: number;
  /** After this many crashes the fallback is used for the rest of the session. */
  maxCrashes?: number;
  later?: (work: () => void) => void;
  now?: () => number;
};

export type SchedulerStats = {
  queued: number;
  active: number;
  /** The size of the copies made for the job in hand (with a worker, they are in the worker's memory). */
  inputBytesInFlight: number;
  failedKeys: number;
  crashes: number;
  runner: "worker" | "slices" | "none";
  /** No worker will be made again in this session. */
  fallbackOnly: boolean;
  workersStarted: number;
  idleStops: number;
  /** Why the runner was last replaced. */
  lastCrash: string | null;
  delivered: number;
  rejectedStale: number;
  cancelled: number;
  completedWithoutTarget: number;
  /** Targets asked for before the document had a name, which took the name it was first given. */
  adopted: number;
};

const PREPARE_SLICE_MS = 8;

export class ColourScheduler {
  private queue = new Map<string, Job>();
  private holders = new Map<object, Job>();
  private active: Active | null = null;
  private runner: ColourRunner | null = null;
  private failed = new Set<string>();
  private fallbackOnly = false;
  private sequence = 0;
  private nextId = 1;
  private sweeping = false;
  private pumping = false;
  private disposed = false;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private workersStarted = 0;
  private idleStops = 0;
  private lastCrash: string | null = null;
  private counts = { crashes: 0, delivered: 0, rejectedStale: 0, cancelled: 0, completedWithoutTarget: 0, adopted: 0 };
  /** For measurements: what each finished job took. */
  onTiming: ((timing: { queuedMs: number; prepareAndComputeMs: number; computeMs: number; inputBytes: number; outputBytes: number }) => void) | null = null;

  private readonly later: (work: () => void) => void;
  private readonly now: () => number;

  constructor(private readonly options: SchedulerOptions) {
    this.later = options.later ?? nextTurn;
    this.now = options.now ?? (() => performance.now());
  }

  request(target: ColourTarget) {
    if (this.disposed) return;
    const key = target.key();
    const current = this.holders.get(target.holder);
    if (current && current.key.text === key.text) return;
    if (current) this.release(target.holder);
    if (this.failed.has(key.text)) {
      this.dropUnheld(key);
      target.unavailable();
      return;
    }
    const known = this.options.cache.get(key.text);
    if (known !== undefined) {
      target.deliver(known);
      return;
    }
    let job = this.active?.job.key.text === key.text ? this.active.job : this.queue.get(key.text);
    if (!job) {
      // The key's arrays stay identified while the job waits.
      this.options.cache.hold(key);
      job = { key, targets: new Map(), sequence: (this.sequence += 1), failures: 0, requestedAt: this.now() };
      this.queue.set(key.text, job);
    }
    job.targets.set(target.holder, { target, document: target.document() });
    this.holders.set(target.holder, job);
    this.pumpLater();
  }

  /** The view no longer needs what this holder asked for. */
  release(holder: object) {
    const job = this.holders.get(holder);
    if (!job) return;
    this.holders.delete(holder);
    job.targets.delete(holder);
    if (job.targets.size || this.sweeping) return;
    // Later, not now: a view that rebuilds an object lets go and asks again in one turn.
    this.sweeping = true;
    this.later(() => this.sweep());
  }

  /**
   * The page has named the document on show. A target asked for before that carries no name (the viewport draws in its
   * mount effect, which runs before the effect of the editor that names the document), and belongs to the document that
   * is named first. A target asked for under a name keeps it, so a replacement after this still rejects its result.
   */
  adoptDocument(name: string) {
    if (!name) return;
    const jobs = this.active ? [this.active.job, ...this.queue.values()] : [...this.queue.values()];
    for (const job of jobs) {
      for (const waiting of job.targets.values()) {
        if (waiting.document !== "") continue;
        waiting.document = name;
        this.counts.adopted += 1;
      }
    }
  }

  /** Whether any holder still waits for this holder's job. */
  waiting(holder: object) {
    return this.holders.has(holder);
  }

  private dropUnheld(key: PartColorKey) {
    this.options.cache.hold(key);
    this.options.cache.unhold(key);
  }

  private sweep() {
    this.sweeping = false;
    for (const [text, job] of this.queue) {
      if (job.targets.size) continue;
      this.queue.delete(text);
      this.options.cache.unhold(job.key);
      this.counts.cancelled += 1;
    }
    const active = this.active;
    if (active && !active.job.targets.size) {
      this.runner?.cancel(active.id);
      this.finish(active);
      this.counts.cancelled += 1;
    }
    this.pumpLater();
  }

  private pumpLater() {
    if (this.pumping || this.disposed) return;
    this.pumping = true;
    this.later(() => {
      this.pumping = false;
      this.pump();
    });
  }

  private pump() {
    if (this.disposed || this.active) return;
    if (!this.queue.size) {
      this.rest();
      return;
    }
    let best: Job | null = null;
    let bestPriority = Number.POSITIVE_INFINITY;
    for (const job of this.queue.values()) {
      if (!job.targets.size) continue;
      const priority = Math.min(...Array.from(job.targets.values(), ({ target }) => target.priority()));
      if (priority < bestPriority || (priority === bestPriority && best && job.sequence < best.sequence)) {
        best = job;
        bestPriority = priority;
      }
    }
    if (!best) return;
    this.queue.delete(best.key.text);
    this.begin(best);
  }

  /** The input may have changed while the job waited (a font arrived): such a target starts over with its new key. */
  private regroup(job: Job): boolean {
    for (const [holder, { target }] of job.targets) {
      if (target.key().text === job.key.text) continue;
      job.targets.delete(holder);
      this.holders.delete(holder);
      this.counts.rejectedStale += 1;
      this.request(target);
    }
    return job.targets.size > 0;
  }

  private begin(job: Job) {
    if (!this.regroup(job)) {
      this.options.cache.unhold(job.key);
      this.pumpLater();
      return;
    }
    this.wake();
    const active: Active = { job, id: (this.nextId += 1), bytes: 0, startedAt: this.now(), sent: false, timeout: null, silentTicks: 0 };
    this.active = active;
    const [first] = job.targets.values();
    let steps: Generator<void, ColourInput | null>;
    try {
      steps = first.target.prepare();
    } catch (error) {
      this.jobFailed(active, String(error));
      return;
    }
    const slice = () => {
      if (this.active !== active) {
        steps.return(null);
        return;
      }
      let input: ColourInput | null;
      try {
        const start = this.now();
        let step = steps.next();
        while (!step.done && this.now() - start < PREPARE_SLICE_MS) step = steps.next();
        if (!step.done) {
          this.later(slice);
          return;
        }
        input = step.value;
      } catch (error) {
        this.jobFailed(active, String(error));
        return;
      }
      if (!input) {
        this.complete(active, null, 0);
        return;
      }
      this.send(active, input);
    };
    slice();
  }

  private send(active: Active, input: ColourInput) {
    active.bytes = byteLengthOf(inputBuffers(input));
    try {
      this.ensureRunner();
      active.sent = true;
      // The fallback runs on this thread: it cannot fall silent while the page can still notice, only be slow.
      if (this.runner!.kind === "worker") this.watch(active);
      this.runner!.start(active.id, input);
    } catch (error) {
      this.replaceRunner(String(error), true);
    }
  }

  /** Nothing to do: the worker is ended if that stays so. The next job makes a new one. */
  private rest() {
    if (this.idle || this.runner?.kind !== "worker") return;
    this.idle = setTimeout(() => {
      this.idle = null;
      this.runner?.dispose();
      this.runner = null;
      this.idleStops += 1;
    }, this.options.idleMs ?? 60_000);
  }

  private wake() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
  }

  private watch(active: Active) {
    active.timeout = setTimeout(() => {
      if (this.active !== active) return;
      active.silentTicks += 1;
      if (active.silentTicks < SILENCE_TICKS) this.watch(active);
      // From a worker that never said anything, the silence is not the job's fault.
      else this.replaceRunner("the colour worker went silent", this.runner?.ready?.() === false);
    }, Math.floor((this.options.timeoutMs ?? 60_000) / SILENCE_TICKS));
  }

  private ensureRunner() {
    if (this.runner) return;
    const events = {
      alive: (id: number) => {
        if (this.active?.id === id) this.active.silentTicks = 0;
      },
      result: (id: number, output: ColourOutput, computeMs: number) => {
        const active = this.active;
        if (active?.id !== id) return; // cancelled or superseded: its buffers go with this message
        this.complete(active, output, computeMs);
      },
      failed: (id: number, message: string) => {
        const active = this.active;
        if (active?.id === id) this.jobFailed(active, message);
      },
      crashed: (message: string, unusable: boolean) => this.replaceRunner(message, unusable),
    };
    if (!this.fallbackOnly) {
      try {
        this.runner = this.options.runner(events);
        if (this.runner.kind === "worker") this.workersStarted += 1;
        return;
      } catch {
        this.fallbackOnly = true;
      }
    }
    this.runner = this.options.fallback(events);
  }

  private replaceRunner(message: string, unusable: boolean) {
    const wasWorker = this.runner?.kind !== "slices";
    this.wake(); // a runner that stopped while idle is not also ended for idleness later
    this.runner?.dispose();
    this.runner = null;
    this.counts.crashes += 1;
    this.lastCrash = message;
    if (wasWorker && (unusable || this.counts.crashes >= (this.options.maxCrashes ?? 3))) this.fallbackOnly = true;
    const active = this.active;
    if (!active) return;
    if (unusable) {
      // The job did nothing wrong: it goes back as it was.
      this.finish(active, true);
      this.queue.set(active.job.key.text, active.job);
      this.pumpLater();
    } else this.jobFailed(active, message);
  }

  /** Ends the job in hand. Its key stays held if the job is to be tried again. */
  private finish(active: Active, keep = false) {
    if (active.timeout) clearTimeout(active.timeout);
    this.active = null;
    if (!keep) this.options.cache.unhold(active.job.key);
  }

  private jobFailed(active: Active, message: string) {
    const { job } = active;
    job.failures += 1;
    if (job.failures < 2 && job.targets.size) {
      this.finish(active, true);
      this.queue.set(job.key.text, job);
    } else {
      console.warn(`Multicolor: colouring failed: ${message}`);
      if (job.failures >= 2) this.failed.add(job.key.text);
      for (const [holder, { target }] of job.targets) {
        this.holders.delete(holder);
        target.unavailable();
      }
      job.targets.clear();
      this.finish(active);
    }
    this.pumpLater();
  }

  private complete(active: Active, output: ColourOutput | null, computeMs: number) {
    const { job } = active;
    let geometry: THREE.BufferGeometry | null = null;
    const [first] = job.targets.values();
    // Correct for its own input, whether or not anyone still waits: kept for the next time this content appears.
    if (first) {
      geometry = output ? first.target.wrap(output) : null;
      this.options.cache.put(job.key, geometry);
    } else this.counts.completedWithoutTarget += 1;
    this.onTiming?.({ queuedMs: active.startedAt - job.requestedAt, prepareAndComputeMs: this.now() - active.startedAt, computeMs, inputBytes: active.bytes, outputBytes: output ? byteLengthOf(outputBuffers(output)) : 0 });
    this.finish(active);
    const again: ColourTarget[] = [];
    for (const [holder, { target, document }] of job.targets) {
      this.holders.delete(holder);
      if (this.publishable(target, document, job)) {
        this.counts.delivered += 1;
        target.deliver(geometry);
      } else {
        this.counts.rejectedStale += 1;
        again.push(target);
      }
    }
    job.targets.clear();
    again.forEach((target) => this.request(target));
    this.pumpLater();
  }

  /** The same document, and the object's input is still the one this result was computed from. */
  protected publishable(target: ColourTarget, document: string, job: { key: PartColorKey }) {
    return target.document() === document && target.key().text === job.key.text;
  }

  stats(): SchedulerStats {
    return {
      queued: this.queue.size,
      active: this.active ? 1 : 0,
      inputBytesInFlight: this.active?.bytes ?? 0,
      failedKeys: this.failed.size,
      runner: this.runner?.kind ?? "none",
      fallbackOnly: this.fallbackOnly,
      workersStarted: this.workersStarted,
      idleStops: this.idleStops,
      lastCrash: this.lastCrash,
      ...this.counts,
    };
  }

  /** The page's view is going away: everything is given up. */
  dispose() {
    if (this.active) {
      this.runner?.cancel(this.active.id);
      this.finish(this.active);
    }
    for (const job of this.queue.values()) this.options.cache.unhold(job.key);
    this.queue.clear();
    this.holders.clear();
    this.wake();
    this.runner?.dispose();
    this.runner = null;
    this.disposed = true;
  }
}
