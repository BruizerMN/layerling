/**
 * A colouring asked for before the page has said which document is on show.
 *
 * The viewport draws in its own mount effect, which React runs before the effect of the editor around it that names the
 * document (`setPartColorDocumentStore`). A job asked for in that first draw therefore carried no document name, and when
 * its result came the name had been given: the result was rejected as belonging to another document, put in the cache,
 * and asked for again, which found it there. The colours were right, but every first result of an opened design went
 * round that way and `delivered` counted none of them.
 *
 * A target asked for under no name belongs to the document that is named first; nothing else is let through: a target
 * asked for under a name keeps it, and a replacement after the naming still rejects.
 */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PartColorCache } from "@/lib/partColor/contentCache";
import type { ColourInput, ColourOutput } from "@/lib/partColor/job";
import type { ColourRunner, RunnerEvents, RunnerFactory } from "@/lib/partColor/runners";
import { ColourScheduler, type ColourTarget } from "@/lib/partColor/scheduler";

const input = (tag: number): ColourInput => ({ positions: new Float32Array([tag, 0, 0, 1, 0, 0, 0, 1, 0]), normals: null, offsetY: 0, sources: [] });
const output = (tag: number): ColourOutput => ({ positions: null, normals: null, colors: new Float32Array([tag]), splitTriangles: 0 });

function setup() {
  const waiting: (() => void)[] = [];
  const started: { id: number; tag: number; events: RunnerEvents }[] = [];
  const factory: RunnerFactory = (events) => ({ kind: "worker", start: (id, job) => void started.push({ id, tag: job.positions[0], events }), cancel: () => {}, dispose: () => {} }) as ColourRunner;
  const scheduler = new ColourScheduler({ cache: new PartColorCache(), runner: factory, fallback: factory, later: (work) => void waiting.push(work), now: () => 0 });
  const run = () => { for (let n = 0; waiting.length; n += 1) { if (n > 10_000) throw new Error("never settles"); waiting.shift()!(); } };
  const answer = () => { const job = started.at(-1)!; job.events.result(job.id, output(job.tag), 1); run(); };
  return { scheduler, run, answer, started };
}

function target(content: number, name: { current: string }) {
  const delivered: number[] = [];
  const made: ColourTarget = {
    holder: {},
    priority: () => 1,
    key: () => ({ text: `k${content}`, arrays: [] }),
    document: () => name.current,
    *prepare() { yield; return input(content); },
    wrap: (result) => new THREE.BufferGeometry().setAttribute("color", new THREE.BufferAttribute(result.colors, 1)),
    deliver: (geometry) => void delivered.push(geometry!.getAttribute("color").array[0]),
    unavailable: () => {},
  };
  return { made, delivered };
}

describe("a colouring asked for before the document has a name", () => {
  it("is what happens now without the naming step: the result is rejected, cached and asked for again", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "" };
    const object = target(1, name);
    scheduler.request(object.made);
    run();
    name.current = "1:0"; // the editor names the document, with no call to the scheduler
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 0, rejectedStale: 1 });
    expect(object.delivered).toEqual([1]); // served by the cache
  });

  it("is delivered when the document is named while it waits", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "" };
    const object = target(1, name);
    scheduler.request(object.made);
    run();
    name.current = "1:0";
    scheduler.adoptDocument("1:0");
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 1, rejectedStale: 0 });
    expect(object.delivered).toEqual([1]);
  });

  it("also while it is only queued behind another", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "" };
    const first = target(1, name);
    const second = target(2, name);
    scheduler.request(first.made);
    scheduler.request(second.made);
    run();
    name.current = "1:0";
    scheduler.adoptDocument("1:0");
    answer();
    run();
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 2, rejectedStale: 0 });
  });

  it("is still not delivered when the document is replaced after the naming", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "" };
    const object = target(1, name);
    scheduler.request(object.made);
    run();
    name.current = "1:0";
    scheduler.adoptDocument("1:0");
    name.current = "1:1"; // the document replaced while the colours are on the way
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 0, rejectedStale: 1 });
  });

  it("does not touch a target that was asked for under a name", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "0:3" };
    const object = target(1, name);
    scheduler.request(object.made);
    run();
    name.current = "0:4";
    scheduler.adoptDocument("0:4"); // naming does nothing for a target that already had a name
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 0, rejectedStale: 1 });
  });

  it("naming an empty name changes nothing", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "" };
    const object = target(1, name);
    scheduler.request(object.made);
    run();
    scheduler.adoptDocument("");
    name.current = "2:0";
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 0, rejectedStale: 1 });
  });

  it("an initialisation that is abandoned before the naming leaves nothing to adopt", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "" };
    const gone = target(1, name);
    scheduler.request(gone.made);
    run();
    scheduler.release(gone.made.holder); // the view went away (unmount) before the document was named
    run();
    name.current = "1:0";
    scheduler.adoptDocument("1:0");
    expect(scheduler.stats().adopted).toBe(0);
    // A later object with the same content is asked for under the name and is served, never given the abandoned one's place.
    const later = target(1, name);
    scheduler.request(later.made);
    run();
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 1, rejectedStale: 0 });
    expect(gone.delivered).toEqual([]);
  });

  it("adopting after the scheduler is disposed does nothing", () => {
    const { scheduler, run } = setup();
    const name = { current: "" };
    scheduler.request(target(1, name).made);
    run();
    scheduler.dispose();
    expect(() => scheduler.adoptDocument("1:0")).not.toThrow();
    expect(scheduler.stats().adopted).toBe(0);
  });

  it("each waiting target is adopted once, and the first name stays", () => {
    const { scheduler, run, answer } = setup();
    const name = { current: "" };
    const object = target(1, name);
    scheduler.request(object.made);
    run();
    name.current = "1:0";
    scheduler.adoptDocument("1:0");
    scheduler.adoptDocument("2:0"); // a second naming does not take the target over
    expect(scheduler.stats().adopted).toBe(1);
    name.current = "2:0";
    answer();
    expect(scheduler.stats()).toMatchObject({ delivered: 0, rejectedStale: 1 }); // it belongs to the first document, which is gone
  });

  it("a target asked for under another name is never taken by a later naming (multiple contexts)", () => {
    const { scheduler, run, answer } = setup();
    const first = { current: "1:0" };
    const second = { current: "" };
    const a = target(1, first);
    const b = target(2, second);
    scheduler.request(a.made);
    scheduler.request(b.made);
    run();
    second.current = "2:0";
    scheduler.adoptDocument("2:0"); // only b was unnamed
    expect(scheduler.stats().adopted).toBe(1);
    first.current = "1:1"; // context one replaced its document
    answer(); // a's job: its result is rejected (and then served from the cache under the new name, as for any stale result)
    expect(scheduler.stats()).toMatchObject({ delivered: 0, rejectedStale: 1 });
    run();
    answer(); // b's job, adopted under "2:0", is delivered
    expect(scheduler.stats()).toMatchObject({ delivered: 1, rejectedStale: 1 });
    expect(b.delivered).toEqual([2]);
  });
});
