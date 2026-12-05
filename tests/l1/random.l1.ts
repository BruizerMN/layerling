// @vitest-environment jsdom
/*
 * Seeded random sequences against the reference model, in two schedules. "Settled": React finishes after every action; the
 * editor must match the model (this is also what validates the model). "Interleaved": actions arrive while renders and effect
 * flushes are held and run in a seeded order, as a busy page delivers them. Every number is deterministic.
 */
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { modelView, perform } from "./actions";
import { App, box } from "./harness";
import { LEDGER } from "./ledger";
import { Model, seeded, sequence } from "./model";

const SEEDS = Array.from({ length: 24 }, (_, i) => 1000 + i);
const LENGTH = 8;

let app: App;
afterEach(() => app?.close());

async function run(seed: number, interleaved: boolean) {
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  const model = new Model(["A", "B", "C"]);
  const schedule = seeded(seed ^ 0x5eed);
  let threw: string | null = null;
  if (interleaved) app.hold();
  for (const step of sequence(seed, LENGTH)) {
    // Before Delete: settled runs wait as usual; interleaved runs let everything pending render, so the selection is on screen.
    await perform(app, step, () => (interleaved ? app.drain() : app.settle(120)));
    model.apply(step);
    if (!interleaved) await app.settle(120);
    else {
      const choice = schedule();
      if (choice < 0.35) await app.render();
      else if (choice < 0.6) await app.effects();
    }
  }
  await app.settle(600);
  // An error thrown by the editor itself is an outcome too (interleaved only): it is recorded like any other divergence.
  let observed: unknown;
  try {
    observed = { state: modelView(await app.scene()), chain: (await app.undoChain()).map(modelView) };
  } catch (error) {
    if (!interleaved) throw error;
    threw = (error as Error).message;
    observed = { threw };
  }
  const expected = { state: model.state, chain: model.undoChain() };
  app.close();
  const same = JSON.stringify(observed) === JSON.stringify(expected);
  return { same, observed, expected, digest: createHash("sha256").update(JSON.stringify(observed)).digest("hex").slice(0, 12) };
}

describe("random sequences, settled", () => {
  it.each(SEEDS)("seed %i matches the model", async (seed) => {
    const result = await run(seed, false);
    expect(result.observed).toEqual(result.expected);
  });
});

describe("random sequences, interleaved", () => {
  const recorded = LEDGER.randomInterleaved as Record<string, string>;
  it.each(SEEDS)("seed %i", async (seed) => {
    const result = await run(seed, true);
    if (process.env.L1_RECORD) { process.stdout.write(`[l1] record ${seed} ${result.same ? "-" : result.digest}\n`); return; }
    const known = recorded[String(seed)];
    if (!known) {
      expect(result.observed).toEqual(result.expected);
      return;
    }
    if (result.same) throw new Error(`UNEXPECTED PASS: seed ${seed} now matches the model. Remove it from violations.json (randomInterleaved).`);
    expect(result.digest, `UNEXPECTED RESULT: seed ${seed} still diverges, but not as recorded`).toBe(known);
    process.stdout.write(`[l1] known divergence reproduced: seed ${seed}\n`);
  });
});
