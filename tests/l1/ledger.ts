/*
 * The violation ledger. `violations.json` lists what is KNOWN to be wrong today, each with an id. A test states both what is
 * correct and exactly what the faulty code does. While the id is listed, the test passes only if the fault is reproduced
 * precisely; if the behaviour has become correct, or has become wrong in some other way, the test FAILS and says which.
 * Once the id is removed from the list, the same test demands the correct behaviour. Nothing is skipped or weakened.
 */
import { isDeepStrictEqual } from "node:util";
import ledger from "./violations.json";

export const LEDGER = ledger;
export const listed = (id: string) => ledger.behaviour.some((entry) => entry.id === id);

export function expectViolation<T>(id: string, observed: T, correct: T, recorded: T) {
  if (isDeepStrictEqual(correct, recorded)) throw new Error(`${id}: the test's correct and recorded outcomes are the same, so it can tell nothing`);
  const show = (value: unknown) => JSON.stringify(value);
  const isCorrect = isDeepStrictEqual(observed, correct);
  if (!listed(id)) {
    if (!isCorrect) throw new Error(`${id} is not in violations.json, so it must be correct.\n  expected ${show(correct)}\n  observed ${show(observed)}`);
    return;
  }
  if (isCorrect) throw new Error(`UNEXPECTED PASS: ${id} now behaves correctly. Remove it from tests/l1/violations.json.\n  observed ${show(observed)}`);
  if (!isDeepStrictEqual(observed, recorded)) throw new Error(`UNEXPECTED RESULT: ${id} fails, but not as recorded.\n  recorded ${show(recorded)}\n  observed ${show(observed)}\n  correct  ${show(correct)}`);
  process.stdout.write(`[l1] known violation reproduced: ${id}\n`);
}
