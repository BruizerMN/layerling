// @vitest-environment node
/*
 * The ratchet: the lists in violations.json may only get shorter. A new mirror effect or a new write built from rendered state
 * fails; so does an entry that no longer exists, until it is removed from the list.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { census, handOffs, wholeSceneWriters } from "./census";
import { LEDGER } from "./ledger";

const found = { ...census(), wholeSceneWriters: wholeSceneWriters() };
const handed = handOffs();
const stat = LEDGER.static as Record<string, any>;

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
  // L1-4 family 6b (P17): scenes built outside the boundary and handed into it (census.ts, `handOffs`).
  it("handedInScenes: nothing new", () => {
    expect(handed.handedInScenes.filter((item) => !stat.handedInScenes.includes(item)), "a scene handed into the boundary: compose it from `current`").toEqual([]);
  });
  it("handedInScenes: nothing listed that is gone, and each listed one has its reason", () => {
    expect(stat.handedInScenes.filter((item: string) => !handed.handedInScenes.includes(item)), "resolved: remove from violations.json").toEqual([]);
    expect(stat.handedInScenes.filter((item: string) => !stat.handedInSceneReasons?.[item]), "every handed-in scene is named WITH its reason").toEqual([]);
  });
  it("every remaining whole-scene writer is accounted for, with the reason it is not behind the boundary (P17)", () => {
    expect(LEDGER.static.wholeSceneWriters.filter((item) => !stat.wholeSceneWriterReasons?.[item]), "a writer without its reason").toEqual([]);
    expect(Object.keys(stat.wholeSceneWriterReasons ?? {}).filter((item) => !LEDGER.static.wholeSceneWriters.includes(item)), "a reason for a writer that is gone").toEqual([]);
  });
  it("staleHandOffs: no scene composed before a wait is handed in after it", () => {
    expect(handed.staleHandOffs).toEqual([]);
  });
  it("asyncFinalCommits: every asynchronous final write behind the boundary is listed with its L1-5 class, exactly", () => {
    expect(handed.asyncFinalCommits).toEqual(stat.asyncFinalCommits ?? []);
  });
  it("the hand-off census sees a handed-in scene, an adapter and a stale hand-off", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "l1-handoff-"));
    writeFileSync(path.join(directory, "New.tsx"), `export function Editor({ editShapes, editAfterWait }) {
      const good = () => editShapes("a", (current) => ({ shapes: current.map((s) => s) }));
      const viaLocal = () => editShapes("b", (now) => { const next = now.slice(); return { shapes: next }; });
      const outside = () => { const scene = shapesRef.current.slice(); editShapes("c", () => ({ shapes: scene })); };
      const adapter = (next, label) => editShapes(label, () => ({ shapes: next }));
      const run = async () => { const early = shapesRef.current.slice(); await work(); adapter(early, "d"); };
      const fresh = async () => { await work(); const late = shapesRef.current.slice(); adapter(late, "e"); };
      const branches = async (kind) => { switch (kind) { case 1: { const x = shapesRef.current; adapter(x, "f"); break; } case 2: { await work(); break; } } };
      const tail = async () => { await work(); editAfterWait("D", "g", (current) => ({ shapes: current })); };
    }`);
    expect(handOffs(["New.tsx"], directory)).toEqual({
      handedInScenes: ["New.tsx: adapter -> editShapes (scene handed in, adapter)", "New.tsx: outside -> editShapes (scene handed in)"],
      staleHandOffs: ["New.tsx: run -> adapter (scene assigned before an await; line 6)"],
      asyncFinalCommits: ["New.tsx: tail -> editAfterWait [D]"],
    });
    rmSync(directory, { recursive: true });
  });
  it("every behavioural violation in the ledger is exercised by a test", () => {
    const sources = readdirSync(__dirname).filter((name) => name.endsWith(".l1.ts")).map((name) => readFileSync(path.join(__dirname, name), "utf8")).join("\n");
    expect(LEDGER.behaviour.filter((entry) => !sources.includes(`"${entry.id}"`)).map((entry) => entry.id)).toEqual([]);
    const ids = LEDGER.behaviour.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
