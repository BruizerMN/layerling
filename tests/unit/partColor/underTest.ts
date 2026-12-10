/**
 * The differential harness for Multicolor: the real key and the real cache against a fresh computation.
 *
 * Equivalences (a copy, fresh ids, the canonical form) must reuse; mutations must not; and whatever the cache answers
 * must equal, bit for bit, what the colouring computes for that exact input now.
 *
 * A negative control breaks the KEY without touching the product: the key is taken from a doctored copy of the input
 * (colours blanked, order forgotten, and so on) while the colouring still sees the real one. The harness must catch it.
 */
import { buildPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import type { ArrayContents } from "@/lib/partColor/arrayContents";
import { PartColorCache } from "@/lib/partColor/contentCache";
import { partColorKey, type PartColorEnvironment } from "@/lib/partColor/contentKey";
import { compute, difference, snapshot, type Input } from "./harness";

export const environment: PartColorEnvironment = { rulerInch: null, displayMeshReady: () => false };

/** How a configuration under test takes its key: the product's way, or doctored for a negative control. */
export type Configuration = { doctor?: (input: Input) => Input; contents?: () => ArrayContents };

export type Failure = { kind: "wrong-reuse" | "missed-hit" | "unexpected-hit"; step: string; detail?: string };

export class CacheUnderTest {
  readonly cache: PartColorCache;
  constructor(private readonly configuration: Configuration = {}) {
    this.cache = new PartColorCache(undefined, configuration.contents?.());
  }

  /** The answer must equal a fresh computation, and hit or miss as expected. */
  step(name: string, input: Input, expected: "hit" | "miss"): Failure[] {
    const keyed = this.configuration.doctor?.(input) ?? input;
    const hits = this.cache.stats().hits;
    const answer = snapshot(this.cache.getOrCompute(partColorKey(keyed.mesh, keyed.parts, this.cache.contents, environment), () => buildPartColoredMeshGeometry(input.mesh, input.parts)));
    const hit = this.cache.stats().hits > hits;
    const failures: Failure[] = [];
    const detail = difference(answer, compute(input), "ignored");
    if (detail) failures.push({ kind: "wrong-reuse", step: name, detail });
    if (expected === "hit" && !hit) failures.push({ kind: "missed-hit", step: name });
    if (expected === "miss" && hit) failures.push({ kind: "unexpected-hit", step: name });
    return failures;
  }
}
