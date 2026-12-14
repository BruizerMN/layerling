import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { ArrayContents, type ArrayRecord } from "@/lib/partColor/arrayContents";
import type { WorkplaneShape } from "@/types/layerling";
import { startKernel } from "../groupIntegrity/support";
import { adversarial, compute, difference, equivalences, inputOf, mutations, randomGroup, type Input } from "./harness";
import { CacheUnderTest, type Configuration, type Failure } from "./underTest";

const RANDOM_GROUPS = Number(process.env.PART_COLOR_RANDOM ?? 24);
let corpus: { name: string; group: WorkplaneShape }[] = [];

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  corpus = await adversarial();
  for (let index = 0; index < RANDOM_GROUPS; index += 1) corpus.push({ name: `random ${index}`, group: await randomGroup(20261208 + index) });
}, 600_000);

function run(configuration: Configuration = {}) {
  const failures: Failure[] = [];
  let steps = 0;
  let discriminating = 0;
  for (const { name, group } of corpus) {
    const base = inputOf(group);
    const under = new CacheUnderTest(configuration);
    const baseColours = compute(base);
    const states: Input[] = [base];
    failures.push(...under.step(`${name} / first`, base, "miss"));
    for (const equivalence of equivalences) {
      failures.push(...under.step(`${name} / ${equivalence.name}`, equivalence.make(base), "hit"));
      steps += 1;
    }
    for (const mutation of mutations(name.length)) {
      const changed = mutation.make(base);
      if (!changed) continue;
      if (difference(compute(changed), baseColours)) discriminating += 1;
      failures.push(...under.step(`${name} / ${mutation.name}`, changed, "miss"));
      states.push(changed);
      steps += 1;
    }
    // Back to earlier states, as Undo would, through new objects.
    for (const state of states) {
      failures.push(...under.step(`${name} / back to an earlier state`, structuredClone(state), "hit"));
      steps += 1;
    }
  }
  const byKind: Partial<Record<Failure["kind"], number>> = {};
  for (const failure of failures) byKind[failure.kind] = (byKind[failure.kind] ?? 0) + 1;
  return { steps, discriminating, byKind, first: failures.slice(0, 4) };
}

describe("the Multicolor content cache", () => {
  it("answers every input with exactly what the colouring computes for it, reusing identical content", () => {
    const result = run();
    expect(result.first).toEqual([]);
    expect(result.byKind).toEqual({});
    expect(result.discriminating).toBeGreaterThan(50);
  }, 600_000);
});

/* Doctored keys. Each stands for a way the real key could be wrong. */
const everyPart = (change: (part: WorkplaneShape) => WorkplaneShape) => (parts: WorkplaneShape[]): WorkplaneShape[] =>
  parts.map((part) => change(part.groupedShapes ? { ...part, groupedShapes: everyPart(change)(part.groupedShapes) } : part));
const doctored = (change: (part: WorkplaneShape) => WorkplaneShape): Configuration => ({ doctor: ({ mesh, parts }) => ({ mesh, parts: everyPart(change)(parts) }) });
const sortedByContent = (parts: WorkplaneShape[]): WorkplaneShape[] =>
  everyPart((part) => (part.groupedShapes ? { ...part, groupedShapes: [...part.groupedShapes].sort(byContent) } : part))(parts).sort(byContent);
const byContent = (a: WorkplaneShape, b: WorkplaneShape) => (JSON.stringify({ ...a, id: "", name: "" }) < JSON.stringify({ ...b, id: "", name: "" }) ? -1 : 1);

/** Trusts the hash: the first array with the same one is taken to be equal. */
class TrustingContents extends ArrayContents {
  private first = new Map<number, ArrayRecord>();
  override intern(array: ArrayLike<number>): ArrayRecord {
    const bucket = array.length % 4;
    const known = this.first.get(bucket);
    if (known) return known;
    const record = super.intern(array);
    this.first.set(bucket, record);
    return record;
  }
  override release() {}
  override drop() {}
}

describe("negative controls: the harness catches a faulty key", () => {
  const controls: [string, Configuration, Failure["kind"]][] = [
    ["colours left out", doctored((part) => ({ ...part, color: "#000000" })), "wrong-reuse"],
    ["a nested group's size left out", doctored((part) => (part.groupedShapes ? { ...part, width: 1, groupedBaseWidth: 1 } : part)), "wrong-reuse"],
    ["list order forgotten", { doctor: ({ mesh, parts }) => ({ mesh, parts: sortedByContent(parts) }) }, "wrong-reuse"],
    ["mesh coordinates left out", { doctor: ({ mesh, parts }) => ({ mesh: { ...mesh, positions: [] }, parts }) }, "wrong-reuse"],
    ["ids kept (copies never reuse)", doctored((part) => ({ ...part, sourceIdentity: part.id }) as WorkplaneShape), "missed-hit"],
    ["a hash taken as proof of equality", { contents: () => new TrustingContents() }, "wrong-reuse"],
  ];
  it.each(controls)("%s", (_name, configuration, expected) => {
    expect(run(configuration).byKind[expected] ?? 0).toBeGreaterThan(0);
  }, 600_000);

  it("but a hash that collides every time is harmless, because equality is checked", () => {
    expect(run({ contents: () => new ArrayContents(() => "same") }).byKind).toEqual({});
  }, 600_000);
});
