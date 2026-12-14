/**
 * The colour queue on its own: order, supersession, cancellation, stale results, failure and fallback, and what it
 * keeps hold of. The runner, the clock's turns and the targets are the test's, so every interleaving is exact.
 */
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentStore } from "@/lib/document/store";
import { PartColorCache } from "@/lib/partColor/contentCache";
import { inputBuffers, type ColourInput, type ColourOutput } from "@/lib/partColor/job";
import { colourWorkerHandler } from "@/lib/partColor/protocol";
import type { ColourRunner, RunnerEvents, RunnerFactory } from "@/lib/partColor/runners";
import { slicedRunner, workerRunner, type WorkerLike } from "@/lib/partColor/runners";
import { ColourScheduler, type ColourTarget } from "@/lib/partColor/scheduler";
import { nextTurn } from "@/lib/partColor/turns";

/** Work waiting for "later", run by the test. */
function turns() {
  const waiting: (() => void)[] = [];
  return { later: (work: () => void) => void waiting.push(work), run: () => { for (let n = 0; waiting.length; n += 1) { if (n > 10_000) throw new Error("never settles"); waiting.shift()!(); } } };
}

const input = (tag: number): ColourInput => ({ positions: new Float32Array([tag, 0, 0, 1, 0, 0, 0, 1, 0]), normals: null, offsetY: 0, sources: [] });
const output = (tag: number): ColourOutput => ({ positions: null, normals: null, colors: new Float32Array([tag]), splitTriangles: 0 });

type Started = { id: number; tag: number; events: RunnerEvents };
/** A runner that only answers when told to. */
function held(kind: "worker" | "slices" = "worker") {
  const started: Started[] = [];
  const cancelled: number[] = [];
  let made = 0;
  let disposed = 0;
  const factory: RunnerFactory = (events) => {
    made += 1;
    const runner: ColourRunner = { kind, start: (id, job) => void started.push({ id, tag: job.positions[0], events }), cancel: (id) => void cancelled.push(id), dispose: () => void (disposed += 1) };
    return runner;
  };
  const last = () => started.at(-1)!;
  return { factory, started, cancelled, answer: () => last().events.result(last().id, output(last().tag), 1), fail: () => last().events.failed(last().id, "no"), crash: (unusable = false) => last().events.crashed("gone", unusable), counts: () => ({ made, disposed }) };
}

/** A view object whose content is a number: the key, the job and the result all carry it. */
function target(content: number, over: Partial<ColourTarget> = {}) {
  const state = { content, document: "d1", delivered: [] as number[], unavailable: 0 };
  const made: ColourTarget = {
    holder: {},
    priority: () => 1,
    key: () => ({ text: `k${state.content}`, arrays: [] }),
    document: () => state.document,
    *prepare() {
      yield;
      return input(state.content);
    },
    wrap: (result) => new THREE.BufferGeometry().setAttribute("color", new THREE.BufferAttribute(result.colors, 1)),
    deliver: (geometry) => void state.delivered.push(geometry!.getAttribute("color").array[0]),
    unavailable: () => void (state.unavailable += 1),
    ...over,
  };
  return { ...made, state };
}

let made: ColourScheduler[] = [];
afterEach(() => {
  made.forEach((scheduler) => scheduler.dispose());
  made = [];
});

function setUp(options: Partial<ConstructorParameters<typeof ColourScheduler>[0]> = {}, Kind = ColourScheduler) {
  const clock = turns();
  const worker = held();
  const fallback = held("slices");
  const cache = new PartColorCache();
  const scheduler = new Kind({ cache, runner: worker.factory, fallback: fallback.factory, later: clock.later, ...options });
  made.push(scheduler);
  const ask = (...targets: ColourTarget[]) => {
    targets.forEach((each) => scheduler.request(each));
    clock.run();
  };
  const answer = () => {
    worker.answer();
    clock.run();
  };
  return { clock, worker, fallback, cache, scheduler, ask, answer };
}

describe("order of work", () => {
  it("one job at a time; the selected first, then what is in view, then the rest; first come first within each", () => {
    const { worker, ask, answer, scheduler } = setUp();
    const [busy, far, near1, near2, chosen] = [1, 2, 3, 4, 5].map((content) => target(content, {}));
    far.priority = () => 2;
    chosen.priority = () => 0;
    ask(busy);
    ask(far, near1, near2, chosen);
    expect(scheduler.stats()).toMatchObject({ active: 1, queued: 4 });
    for (let index = 0; index < 4; index += 1) answer();
    answer();
    expect(worker.started.map((job) => job.tag)).toEqual([1, 5, 3, 4, 2]);
  });

  it("asks the priority when it chooses, not when the job was queued", () => {
    const { worker, ask, answer } = setUp();
    let secondPriority = 2;
    ask(target(1));
    ask(target(2, { priority: () => secondPriority }), target(3));
    secondPriority = 0;
    answer();
    expect(worker.started.map((job) => job.tag)).toEqual([1, 2]);
  });

  it("computes equal content once and delivers it to everyone waiting", () => {
    const { worker, ask, answer, scheduler } = setUp();
    const a = target(7);
    const b = target(7);
    ask(a, b);
    answer();
    expect(worker.started).toHaveLength(1);
    expect([a.state.delivered, b.state.delivered]).toEqual([[7], [7]]);
    const later = target(7);
    ask(later);
    expect(later.state.delivered).toEqual([7]);
    expect(scheduler.stats()).toMatchObject({ queued: 0, active: 0 });
  });
});

describe("work nobody wants", () => {
  it("drops a waiting job when its last holder lets go, and cancels the one in hand", () => {
    const { worker, ask, clock, scheduler } = setUp();
    const a = target(1);
    const b = target(2);
    ask(a, b);
    scheduler.release(b.holder);
    scheduler.release(a.holder);
    clock.run();
    expect(worker.cancelled).toEqual([worker.started[0].id]);
    expect(scheduler.stats()).toMatchObject({ queued: 0, active: 0, cancelled: 2 });
  });

  it("keeps a job that is released and asked for again in the same turn (a view rebuilding its object)", () => {
    const { worker, ask, clock, scheduler, answer } = setUp();
    const first = target(1);
    ask(first);
    scheduler.release(first.holder);
    const rebuilt = target(1);
    scheduler.request(rebuilt);
    clock.run();
    expect(worker.cancelled).toEqual([]);
    answer();
    expect(rebuilt.state.delivered).toEqual([1]);
    expect(first.state.delivered).toEqual([]);
  });

  it("does not grow with repeated edits of one object: only its present content waits", () => {
    const { ask, scheduler, cache } = setUp();
    const holder = {};
    const edited = target(0, { holder });
    ask(target(999));
    for (let content = 1; content <= 200; content += 1) {
      edited.state.content = content;
      ask(edited);
    }
    expect(scheduler.stats()).toMatchObject({ queued: 1, active: 1, cancelled: 199 });
    expect(cache.contents.size).toBe(0);
  });

  it("ignores the answer of a job it has cancelled", () => {
    const { worker, ask, clock, scheduler, cache } = setUp();
    const a = target(1);
    ask(a);
    scheduler.release(a.holder);
    clock.run();
    worker.answer();
    clock.run();
    expect(a.state.delivered).toEqual([]);
    expect(cache.stats().entries).toBe(0);
  });
});

describe("a result that has gone stale", () => {
  it("is kept for its own input but not delivered when the object's input has changed", () => {
    const { ask, answer, worker, cache, scheduler } = setUp();
    const object = target(1);
    ask(object);
    object.state.content = 2; // an environment change the object's identity does not show (a font arrived)
    answer();
    expect(object.state.delivered).toEqual([]);
    expect(cache.get("k1")).toBeTruthy();
    expect(worker.started.map((job) => job.tag)).toEqual([1, 2]);
    answer();
    expect(object.state.delivered).toEqual([2]);
    expect(scheduler.stats().rejectedStale).toBe(1);
  });

  it("is not delivered across a document replacement, also when the content is the same", () => {
    const empty = { shapes: [], history: [], historyIndex: 0 } as unknown as ConstructorParameters<typeof DocumentStore>[0];
    const store = new DocumentStore(empty);
    const name = () => `${store.replacements}`;
    const { ask, answer, scheduler } = setUp();
    const object = target(1, { document: name });
    ask(object);
    store.replace({ ...empty }, "open" as Parameters<DocumentStore["replace"]>[1]);
    expect(store.replacements).toBeGreaterThan(0);
    answer();
    expect(scheduler.stats()).toMatchObject({ rejectedStale: 1 });
    // Asked again under the new document, the same content is already known.
    expect(object.state.delivered).toEqual([1]);
    expect(scheduler.stats()).toMatchObject({ delivered: 0, queued: 0 });
  });

  it("starts a waiting job over when its input changed while it waited", () => {
    const { ask, answer, worker } = setUp();
    const second = target(2);
    ask(target(1), second);
    second.state.content = 3;
    answer();
    expect(worker.started.map((job) => job.tag)).toEqual([1, 3]);
  });

  it("negative control: a queue that publishes without checking is caught", () => {
    class Careless extends ColourScheduler {
      protected override publishable() {
        return true;
      }
    }
    const { ask, answer } = setUp({}, Careless);
    const object = target(1);
    ask(object);
    object.state.content = 2;
    answer();
    expect(object.state.delivered).toEqual([1]); // the old content's colours on the new input: what the check prevents
  });

  it("negative control: a queue that checks the document only is caught", () => {
    class DocumentOnly extends ColourScheduler {
      protected override publishable(each: ColourTarget, document: string) {
        return each.document() === document;
      }
    }
    const { ask, answer } = setUp({}, DocumentOnly);
    const object = target(1);
    ask(object);
    object.state.content = 2; // same document, changed input
    answer();
    expect(object.state.delivered).toEqual([1]);
  });
});

describe("failure", () => {
  it("tries a failing job once more, then marks its input unavailable and never retries it", () => {
    const { worker, ask, clock, scheduler } = setUp();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const object = target(1);
    ask(object);
    worker.fail();
    clock.run();
    worker.fail();
    clock.run();
    expect(object.state.unavailable).toBe(1);
    const again = target(1);
    ask(again);
    expect(again.state.unavailable).toBe(1);
    expect(worker.started).toHaveLength(2);
    expect(scheduler.stats()).toMatchObject({ failedKeys: 1, queued: 0, active: 0 });
    warned.mockRestore();
  });

  it("replaces a crashed worker, and after three crashes uses the fallback for the session", () => {
    const { worker, fallback, ask, clock, scheduler } = setUp();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const content of [1, 2, 3]) {
      ask(target(content));
      worker.crash();
      clock.run();
      if (scheduler.stats().active && content < 3) {
        worker.answer(); // the retry succeeds
        clock.run();
      }
    }
    expect(worker.counts().disposed).toBe(3);
    expect(fallback.counts().made).toBe(1);
    expect(fallback.started.map((job) => job.tag)).toEqual([3]);
    warned.mockRestore();
  });

  it("goes straight to the fallback where no worker can be made or the worker is of another build, losing no job", () => {
    const clock = turns();
    const fallback = held("slices");
    const scheduler = new ColourScheduler({ cache: new PartColorCache(), runner: () => { throw new Error("no workers here"); }, fallback: fallback.factory, later: clock.later });
    made.push(scheduler);
    const object = target(1);
    scheduler.request(object);
    clock.run();
    fallback.answer();
    expect(object.state.delivered).toEqual([1]);

    const second = setUp();
    const stale = target(2);
    second.ask(stale);
    second.worker.crash(true);
    second.clock.run();
    second.fallback.answer();
    expect(stale.state.delivered).toEqual([2]);
  });

  it("counts an unanswered job as failed and replaces the worker", () => {
    vi.useFakeTimers();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { worker, ask, clock, scheduler } = setUp({ timeoutMs: 1000 });
    ask(target(1));
    vi.advanceTimersByTime(1001);
    clock.run();
    expect(worker.counts().disposed).toBe(1);
    expect(worker.started).toHaveLength(2);
    expect(scheduler.stats().crashes).toBe(1);
    warned.mockRestore();
    vi.useRealTimers();
  });

  it("reports a job that cannot be prepared like any other failure", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ask, scheduler } = setUp();
    const broken = target(1, { prepare: () => { throw new Error("bad source"); } });
    ask(broken);
    expect(broken.state.unavailable).toBe(1);
    expect(scheduler.stats()).toMatchObject({ active: 0, queued: 0 });
    warned.mockRestore();
  });
});

describe("turns on the page's own thread", () => {
  const settle = () => new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => (port1.close(), resolve());
    port2.postMessage(null);
  });

  it.each([[false, 0], [true, 3]])("a page hidden: %s - runs %i of 3 turns while timers do not fire", async (hidden, run) => {
    vi.stubGlobal("document", { hidden });
    vi.useFakeTimers();
    try {
      const order: number[] = [];
      [1, 2, 3].forEach((n) => nextTurn(() => order.push(n)));
      expect(order).toEqual([]); // never at once: always a later turn
      await settle();
      expect(order).toEqual([1, 2, 3].slice(0, run));
      vi.runAllTimers();
      expect(order).toEqual([1, 2, 3]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe("slow is not failed", () => {
  const timed = (run: () => void) => {
    vi.useFakeTimers();
    try {
      run();
    } finally {
      vi.useRealTimers();
    }
  };

  it("a worker that keeps saying it is working is left alone, however long the job takes", () => timed(() => {
    const { worker, ask, answer, scheduler } = setUp({ timeoutMs: 600 });
    const slow = target(1);
    ask(slow);
    for (let n = 0; n < 100; n += 1) {
      vi.advanceTimersByTime(500);
      worker.started[0].events.alive!(worker.started[0].id);
    }
    expect(scheduler.stats().crashes).toBe(0);
    answer();
    expect(slow.state.delivered).toEqual([1]);
    // Once it stops saying so, the same allowance ends it.
    ask(target(2));
    vi.advanceTimersByTime(600);
    expect(scheduler.stats().crashes).toBe(1);
  }));

  it("a page that was suspended looks once, not once for every minute it missed", () => timed(() => {
    const { ask, scheduler } = setUp({ timeoutMs: 600 });
    ask(target(1));
    vi.setSystemTime(Date.now() + 3_600_000);
    vi.advanceTimersToNextTimer();
    expect(scheduler.stats().crashes).toBe(0);
  }));

  it("the fallback has no time limit", () => timed(() => {
    const clock = turns();
    const fallback = held("slices");
    const scheduler = new ColourScheduler({ cache: new PartColorCache(), runner: () => { throw new Error("no workers here"); }, fallback: fallback.factory, later: clock.later, timeoutMs: 600 });
    made.push(scheduler);
    const slow = target(1);
    scheduler.request(slow);
    clock.run();
    vi.advanceTimersByTime(3_600_000);
    clock.run();
    expect(slow.state.unavailable).toBe(0);
    expect(scheduler.stats()).toMatchObject({ active: 1, crashes: 0 });
    fallback.answer();
    expect(slow.state.delivered).toEqual([1]);
  }));
});

describe("an idle worker", () => {
  it("is ended after a quiet spell, not during one that work interrupts, and the next job makes another", () => {
    vi.useFakeTimers();
    try {
      const { worker, ask, answer, scheduler } = setUp({ idleMs: 1000, timeoutMs: 600_000 });
      ask(target(1));
      answer();
      vi.advanceTimersByTime(900);
      ask(target(2));
      vi.advanceTimersByTime(5000); // busy: not idle however long it takes
      expect(worker.counts()).toEqual({ made: 1, disposed: 0 });
      answer();
      vi.advanceTimersByTime(1000);
      expect(worker.counts()).toEqual({ made: 1, disposed: 1 });
      expect(scheduler.stats()).toMatchObject({ runner: "none", idleStops: 1, crashes: 0, fallbackOnly: false });
      const next = target(3);
      ask(next);
      answer();
      expect(next.state.delivered).toEqual([3]);
      expect(scheduler.stats()).toMatchObject({ runner: "worker", workersStarted: 2 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("an idle worker that stops on its own", () => {
  it("is counted as a crash, not also as an idle stop", () => {
    vi.useFakeTimers();
    try {
      const { worker, ask, answer, scheduler } = setUp({ idleMs: 1000, timeoutMs: 600_000 });
      ask(target(1));
      answer();
      worker.crash();
      vi.advanceTimersByTime(5000);
      expect(scheduler.stats()).toMatchObject({ crashes: 1, idleStops: 0, runner: "none" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the fallback on a hidden page", () => {
  it("still stops when its job is no longer wanted, and goes on to the next", async () => {
    vi.stubGlobal("document", { hidden: true });
    try {
      const job = (): ColourInput => ({ positions: new Float32Array(9 * 3000), normals: null, offsetY: 0, sources: [{ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), groups: [], color: [1, 0, 0], order: 0, mirrored: false }] });
      const seen: number[] = [];
      let time = 0;
      let slices = 0;
      await new Promise<void>((resolve) => {
        // Every look at the clock is 5 ms: a slice is a step or two, and the job takes many turns.
        const runner = slicedRunner((work) => nextTurn(() => (slices += 1, work())), () => (time += 5))({ result: (id) => (seen.push(id), resolve()), failed: () => seen.push(-1), crashed: () => {} });
        runner.start(1, job());
        // Another event gets in between slices and withdraws the job.
        nextTurn(() => {
          runner.cancel(1);
          runner.start(2, job());
        });
      });
      expect(seen).toEqual([2]);
      expect(slices).toBeGreaterThan(20);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a worker that never starts", () => {
  /** A worker that is created, and fails or stays silent only afterwards: a file that did not load. */
  function unstarted(says: "error" | "nothing") {
    const workers: WorkerLike[] = [];
    const create = () => {
      const worker: WorkerLike = {
        postMessage: (message) => {
          if (message.type === "colour" && says === "error") queued.push(() => worker.onerror?.({ message: "could not load" }));
        },
        terminate: () => {},
        onmessage: null,
        onerror: null,
      };
      workers.push(worker);
      return worker;
    };
    const queued: (() => void)[] = [];
    return { create, workers, arrive: () => { while (queued.length) queued.shift()!(); } };
  }

  function four(runner: RunnerFactory, options: { timeoutMs?: number } = {}) {
    const set = setUp({ runner, ...options });
    const targets = [1, 2, 3, 4].map((content) => target(content));
    set.ask(...targets);
    return { ...set, targets };
  }
  const answerFallback = (set: ReturnType<typeof four>) => {
    for (let n = 0; n < set.targets.length; n += 1) {
      set.fallback.answer();
      set.clock.run();
    }
  };

  it("an error after creation sends every job to the fallback and charges none of them", () => {
    const missing = unstarted("error");
    const set = four(workerRunner(missing.create));
    missing.arrive();
    set.clock.run();
    answerFallback(set);
    expect(missing.workers).toHaveLength(1);
    expect(set.targets.map((each) => each.state.delivered)).toEqual([[1], [2], [3], [4]]);
    expect(set.targets.map((each) => each.state.unavailable)).toEqual([0, 0, 0, 0]);
    expect(set.scheduler.stats()).toMatchObject({ failedKeys: 0, runner: "slices", delivered: 4 });
    // The first job keeps both of its tries: one failure in the fallback does not exhaust it.
    const late = target(9);
    set.ask(late);
    set.fallback.fail();
    set.clock.run();
    expect(late.state.unavailable).toBe(0);
  });

  it("negative control: treated as an ordinary crash, the same failure costs a group its colours", () => {
    const missing = unstarted("error");
    const ordinary: RunnerFactory = (events) => workerRunner(missing.create)({ ...events, crashed: (message) => events.crashed(message, false) });
    const set = four(ordinary);
    for (let n = 0; n < 3; n += 1) {
      missing.arrive();
      set.clock.run();
    }
    answerFallback(set);
    expect(set.targets.reduce((sum, each) => sum + each.state.unavailable, 0)).toBe(1);
  });

  it("a worker that says nothing at all is given up the same way", () => {
    vi.useFakeTimers();
    try {
      const mute = unstarted("nothing");
      const set = four(workerRunner(mute.create), { timeoutMs: 1000 });
      vi.advanceTimersByTime(1000);
      set.clock.run();
      answerFallback(set);
      expect(set.targets.map((each) => each.state.delivered)).toEqual([[1], [2], [3], [4]]);
      expect(set.scheduler.stats()).toMatchObject({ failedKeys: 0, runner: "slices" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("an error from a worker that had started is still the job's failure", () => {
    const started = unstarted("error");
    const set = four(workerRunner(() => {
      const worker = started.create();
      const post = worker.postMessage;
      worker.postMessage = (message, transfer) => {
        worker.onmessage?.({ data: { type: "build", build: "" } });
        post(message, transfer);
      };
      return worker;
    }));
    for (let n = 0; n < 2; n += 1) {
      started.arrive();
      set.clock.run();
    }
    expect(set.targets[0].state.unavailable).toBe(1);
    expect(set.scheduler.stats()).toMatchObject({ failedKeys: 1, crashes: 2 });
  });
});

describe("what it holds", () => {
  it("lets go of every source array when it is disposed, and does nothing more afterwards", () => {
    const { ask, scheduler, cache, worker } = setUp();
    const holding = (n: number) => target(n, { key: () => ({ text: `k${n}`, arrays: [cache.contents.intern(new Float32Array([n, n, n]))] }) });
    ask(holding(1), holding(2), holding(3));
    expect(cache.contents.size).toBe(3);
    scheduler.dispose();
    expect(cache.contents.size).toBe(0);
    expect(worker.counts().disposed).toBe(1);
    ask(holding(4));
    expect(scheduler.stats()).toMatchObject({ queued: 0, active: 0 });
  });

  it("keeps no buffers for waiting jobs, only for the one in hand", () => {
    const { ask, scheduler } = setUp();
    ask(target(1), target(2), target(3));
    expect(scheduler.stats().inputBytesInFlight).toBe(9 * 4);
  });
});

describe("the runners", () => {
  it("the worker runner transfers the job's buffers and turns what the worker says into events", () => {
    const sent: { transfer?: ArrayBuffer[] }[] = [];
    let terminated = 0;
    const worker: WorkerLike = { postMessage: (_message, transfer) => void sent.push({ transfer }), terminate: () => void (terminated += 1), onmessage: null, onerror: null };
    const seen: string[] = [];
    const runner = workerRunner(() => worker)({ result: (id) => seen.push(`result ${id}`), failed: (id) => seen.push(`failed ${id}`), crashed: (_message, unusable) => seen.push(`crashed ${unusable}`) });
    const job = input(1);
    runner.start(4, job);
    expect(sent[0].transfer).toEqual(inputBuffers(job));
    worker.onmessage!({ data: { type: "result", id: 4, output: output(1), computeMs: 1 } });
    worker.onmessage!({ data: { type: "failed", id: 5, message: "x" } });
    worker.onerror!({ message: "boom" });
    worker.onmessage!({ data: { type: "result", id: 6, output: output(1), computeMs: 1 } });
    expect(seen).toEqual(["result 4", "failed 5", "crashed false"]);
    expect(terminated).toBe(1);
  });

  it("the fallback runner works in turns and stops when cancelled", () => {
    const clock = turns();
    const seen: number[] = [];
    let time = 0;
    const runner = slicedRunner(clock.later, () => (time += 5))({ result: (id) => seen.push(id), failed: () => seen.push(-1), crashed: () => {} });
    const triangle = (): ColourInput => ({ positions: new Float32Array(9 * 300), normals: null, offsetY: 0, sources: [{ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), groups: [], color: [1, 0, 0], order: 0, mirrored: false }] });
    runner.start(1, triangle());
    runner.cancel(1);
    clock.run();
    expect(seen).toEqual([]);
    runner.start(2, triangle());
    clock.run();
    expect(seen).toEqual([2]);
  });

  it("the worker says it is still working during a long job, and not during a short one", async () => {
    const job = (): ColourInput => ({ positions: new Float32Array(9 * 300), normals: null, offsetY: 0, sources: [{ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), groups: [], color: [1, 0, 0], order: 0, mirrored: false }] });
    const said = async (msPerLook: number) => {
      let time = 0;
      const posted: string[] = [];
      await new Promise<void>((resolve) => {
        const handle = colourWorkerHandler((message) => {
          posted.push(message.type);
          if (message.type === "result") resolve();
        }, () => Promise.resolve(), () => (time += msPerLook));
        handle({ type: "colour", id: 1, input: job() });
      });
      return posted;
    };
    expect((await said(600)).filter((type) => type === "progress").length).toBeGreaterThan(1);
    expect(await said(0.1)).toEqual(["result"]);
  });
});
