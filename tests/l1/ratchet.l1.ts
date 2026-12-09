// @vitest-environment node
/*
 * The ratchet: the lists in violations.json may only get shorter. A new mirror effect or a new write built from rendered state
 * fails; so does an entry that no longer exists, until it is removed from the list.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { census, handOffs, rendererMirrorUsers, wholeSceneWriters } from "./census";
import { LEDGER } from "./ledger";

const found = { ...census(), wholeSceneWriters: wholeSceneWriters() };
const handed = handOffs();
const stat = LEDGER.static as Record<string, any>;

describe("L1 ratchet", () => {
  // L1-6c (P22): a mirror effect is either gone or classified RENDERER state with its reason (`rendererMirrors`); the document's own mirrors are all gone.
  const rendererMirrors = Object.keys(stat.rendererMirrors ?? {});
  for (const key of ["mirrorEffects", "renderedWrites", "wholeSceneWriters"] as const) {
    it(`${key}: nothing new`, () => {
      const allowed = key === "mirrorEffects" ? [...LEDGER.static[key], ...rendererMirrors] : LEDGER.static[key];
      expect(found[key].filter((item) => !allowed.includes(item)), `new violations (fix them; do not add them to the list)`).toEqual([]);
    });
    it(`${key}: nothing listed that is gone`, () => {
      const listed = key === "mirrorEffects" ? [...LEDGER.static[key], ...rendererMirrors] : LEDGER.static[key];
      expect(listed.filter((item) => !found[key].includes(item)), `resolved: remove from violations.json`).toEqual([]);
    });
  }
  it("no mirror effect of DOCUMENT or tool-session state is left: what remains is renderer state, each with its reason", () => {
    expect(LEDGER.static.mirrorEffects, "unclassified mirror effects").toEqual([]);
    expect(rendererMirrors.filter((item) => !stat.rendererMirrors[item]), "a renderer mirror without its reason").toEqual([]);
    expect(rendererMirrors.every((item) => /(renderedShapesRef|renderWaitersRef) <= shapes$/.test(item))).toBe(true);
  });
  it("renderer mirrors: no function that can write the document reads them, and every reader is named", () => {
    const used = rendererMirrorUsers();
    expect(used.writers, "a document write that can read what the renderer has drawn").toEqual([]);
    expect(used.users.filter((item) => !(stat.rendererMirrorUsers ?? []).includes(item)), "a new reader of a renderer mirror: name it, with the reason it never writes the document").toEqual([]);
  });
  it("the renderer-mirror census sees a document write that reads a mirror (control)", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "l1-renderer-"));
    writeFileSync(path.join(directory, "New.tsx"), `export function Editor({ commitShapes }) {
      const waitForDraw = () => { return shapesRef.current === renderedShapesRef.current; };
      const bad = () => { if (renderedShapesRef.current) commitShapes([]); };
      const worse = useCallback(() => { renderWaitersRef.current = []; editShapes("x", (c) => ({ shapes: c })); }, []);
    }`);
    try {
      const found = rendererMirrorUsers(["New.tsx"], directory);
      expect(found.writers).toEqual(["New.tsx: bad", "New.tsx: worse"]);
      expect(found.users.length).toBe(3);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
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
  // L1-6c (P22): the product census. The AI bridge (`executeMcpCommand`, its `mcpCommit` adapter) is compiled out of the native product, so the product
  // lists none of its entries; the development census keeps them, named here. Whatever is left in the product has no bridge in it.
  const bridgeUnits: string[] = stat.developmentOnly?.units ?? [];
  const inBridge = (item: string) => bridgeUnits.some((unit) => item.includes(`: ${unit} `) || item.includes(`: ${unit} (`) || item.includes(`: ${unit} ->`));
  it("developmentOnly: the bridge's entries are named, and they are all there is in the development-only part", () => {
    expect(bridgeUnits).toEqual(["executeMcpCommand", "mcpCommit"]);
    expect(stat.developmentOnly?.reason, "the reason the bridge is development only").toMatch(/compiled out/i);
    expect(stat.handedInScenes.filter(inBridge).length, "the mcpCommit adapter is the bridge's only handed-in scene").toBe(1);
  });
  it("the PRODUCT census lists no bridge entry: handed-in scenes and the remaining whole-project guards are all outside executeMcpCommand and mcpCommit", () => {
    const product = (items: string[]) => items.filter((item) => !inBridge(item));
    expect(product(stat.handedInScenes), "a handed-in scene left in the product").toEqual([]);
    expect(product(handed.handedInScenes)).toEqual([]);
    expect(product(handed.wholeProjectFingerprints).every((item) => !/executeMcpCommand|mcpCommit/.test(item))).toBe(true);
    expect(product(handed.wholeProjectFingerprints).length).toBe(handed.wholeProjectFingerprints.filter((item) => !/executeMcpCommand/.test(item)).length);
    // L1-6-PLAN section 0: in the product 7 remain (Done's 4, kept by decision (BUILD-0163 section 5), and the 3 that are not guards); the bridge's 23 are development only.
    expect(handed.wholeProjectFingerprints.filter((item) => /executeMcpCommand/.test(item)).length, "the bridge's guards (development only)").toBe(23);
    expect(product(handed.wholeProjectFingerprints).length, "whole-project fingerprints left in the product").toBe(7);
  });
  it("the bridge test sees a bridge entry and a product entry apart (control)", () => {
    expect(inBridge("LayerlingEditor.tsx: executeMcpCommand (whole project) (7)")).toBe(true);
    expect(inBridge("LayerlingEditor.tsx: mcpCommit -> editShapes (scene handed in, adapter)")).toBe(true);
    expect(inBridge("LayerlingEditor.tsx: finishOpenGroup (whole project)")).toBe(false);
  });
  it("no asynchronous final write is class C (the whole-project fingerprint stands in for a ticket): each is T or D", () => {
    expect((stat.asyncFinalCommits as string[]).filter((item) => !/\[(T|D)\]( \(\d+\))?$/.test(item))).toEqual([]);
    expect(handed.asyncFinalCommits.filter((item: string) => /\[C\]/.test(item))).toEqual([]);
  });
  it("staleHandOffs: no scene composed before a wait is handed in after it", () => {
    expect(handed.staleHandOffs).toEqual([]);
  });
  it("asyncFinalCommits: every asynchronous final write behind the boundary is listed with its L1-5 class, exactly", () => {
    expect(handed.asyncFinalCommits).toEqual(stat.asyncFinalCommits ?? []);
  });
  // L1-5 part 2 (P19): the whole-project fingerprint is the over-broad guard the dependency tickets replace. Shrinks only; each one left has its reason.
  it("wholeProjectFingerprints: nothing new, nothing listed that is gone, and each one left has its reason", () => {
    expect(handed.wholeProjectFingerprints.filter((item) => !(stat.wholeProjectFingerprints ?? []).includes(item)), "a new whole-project guard: give the command a dependency ticket (asyncTicket.ts)").toEqual([]);
    expect((stat.wholeProjectFingerprints ?? []).filter((item: string) => !handed.wholeProjectFingerprints.includes(item)), "resolved: remove from violations.json").toEqual([]);
    expect((stat.wholeProjectFingerprints ?? []).filter((item: string) => !stat.wholeProjectFingerprintReasons?.[item]), "every one left is named WITH its reason").toEqual([]);
  });
  it("the fingerprint census sees a whole-project guard, and not a per-object one (control)", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "l1-fingerprint-"));
    writeFileSync(path.join(directory, "New.tsx"), `export function Editor() {
      const whole = async () => { const before = projectShapesFingerprint(shapesRef.current); await work(); return before === projectShapesFingerprint(shapesRef.current); };
      const one = (shape) => projectShapesFingerprint([shape]);
      const bridge = () => projectShapesFingerprint(currentShapes());
    }`);
    try {
      expect(handOffs(["New.tsx"], directory).wholeProjectFingerprints).toEqual(["New.tsx: bridge (whole project)", "New.tsx: whole (whole project)", "New.tsx: whole (whole project) (2)"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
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
      // L1-5 part 2: the fixture compares no whole-project fingerprint (the fingerprint census has its own control below).
      wholeProjectFingerprints: [],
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
