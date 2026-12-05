// @vitest-environment node
/*
 * The ratchet: the lists in violations.json may only get shorter. A new mirror effect or a new write built from rendered state
 * fails; so does an entry that no longer exists, until it is removed from the list.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { census, wholeSceneWriters } from "./census";
import { LEDGER } from "./ledger";

const found = { ...census(), wholeSceneWriters: wholeSceneWriters() };

describe("L1 ratchet", () => {
  for (const key of ["mirrorEffects", "renderedWrites", "wholeSceneWriters"] as const) {
    it(`${key}: nothing new`, () => {
      expect(found[key].filter((item) => !LEDGER.static[key].includes(item)), `new violations (fix them; do not add them to the list)`).toEqual([]);
    });
    it(`${key}: nothing listed that is gone`, () => {
      expect(LEDGER.static[key].filter((item) => !found[key].includes(item)), `resolved: remove from violations.json`).toEqual([]);
    });
  }
  it("the inventory of whole-scene writers sees a new caller, however it composes the scene", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "l1-census-"));
    writeFileSync(path.join(directory, "New.tsx"), `export function Editor({ commitShapes, setShapes, store }) {
      const fresh = useCallback(() => { commitShapes(shapesRef.current.slice()); }, [commitShapes]);
      const handed = useThing({ commitShapes });
      const direct = () => store.set("shapes", (all) => all);
      const live = () => setShapes([]);
    }`);
    expect(wholeSceneWriters(directory)).toEqual(["New.tsx: direct -> set(\"shapes\")", "New.tsx: fresh -> commitShapes", "New.tsx: handed -> commitShapes (handed on)", "New.tsx: live -> setShapes"]);
    rmSync(directory, { recursive: true });
  });
  it("every behavioural violation in the ledger is exercised by a test", () => {
    const sources = readdirSync(__dirname).filter((name) => name.endsWith(".l1.ts")).map((name) => readFileSync(path.join(__dirname, name), "utf8")).join("\n");
    expect(LEDGER.behaviour.filter((entry) => !sources.includes(`"${entry.id}"`)).map((entry) => entry.id)).toEqual([]);
    const ids = LEDGER.behaviour.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
