/*
 * Controlled rendering for the L1 tests. React hands each of its units of work (a render with its commit, or the flush of a
 * commit's effects) to the `scheduler` package. Loaded as a vitest setup file, BEFORE react-dom, this lets a test hold those
 * tasks and run them one at a time, so "an edit arrived after the render and before its effects" is something a test states
 * instead of hopes for. In a browser the same orders happen whenever something arrives while React is busy. No production
 * code is changed, and React itself is untouched.
 */
import { createRequire } from "node:module";
import { vi } from "vitest";

type Task = { run: (didTimeout: boolean) => unknown; priority: number; kind: "render" | "effects"; cancelled?: boolean };

const Scheduler = createRequire(import.meta.url)("scheduler");
const realSchedule = Scheduler.unstable_scheduleCallback;
const realCancel = Scheduler.unstable_cancelCallback;
const held: Task[] = [];
let holding = false;

// React names its render task after `performWorkOnRootViaSchedulerTask`; the other task it schedules is the effects flush.
const kindOf = (run: Function): Task["kind"] => (/performWork/.test(run.name) ? "render" : "effects");

Scheduler.unstable_scheduleCallback = (priority: number, run: Task["run"], options?: unknown) => {
  if (!holding) return realSchedule(priority, run, options);
  const task: Task = { run, priority, kind: kindOf(run) };
  held.push(task);
  return task;
};
Scheduler.unstable_cancelCallback = (task: any) => {
  if (task && typeof task.run === "function" && task.kind) {
    task.cancelled = true;
    const index = held.indexOf(task);
    if (index >= 0) held.splice(index, 1);
    return;
  }
  realCancel(task);
};

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const scheduler = {
  hold() {
    holding = true;
  },
  /** The kinds of the tasks React is waiting to run, oldest first. */
  async waiting(): Promise<Array<Task["kind"]>> {
    await pause(); // React schedules its render from a microtask
    return held.map((task) => task.kind);
  },
  /** Runs the oldest held task of `kind`. False when React has none. */
  async run(kind: Task["kind"]): Promise<boolean> {
    await pause();
    const index = held.findIndex((task) => task.kind === kind);
    if (index < 0) return false;
    const [task] = held.splice(index, 1);
    const more = task.run(false);
    if (typeof more === "function" && !task.cancelled) held.push({ ...task, run: more as Task["run"] });
    return true;
  },
  /** Lets React run freely again, starting with whatever was held. */
  release() {
    holding = false;
    for (const task of held.splice(0)) realSchedule(task.priority, task.run);
  },
};
(globalThis as { l1Scheduler?: typeof scheduler }).l1Scheduler = scheduler;

// No WebGL in tests: only three.js's renderer is replaced (fakeGl.ts); the viewport and the web Inspector it draws are the real ones.
vi.mock("three", async (original) => (await import("./fakeGl")).fakeThree(original));
