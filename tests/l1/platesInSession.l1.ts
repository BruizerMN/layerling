// @vitest-environment jsdom
/*
 * A23 (P22): PLATE OPERATIONS DURING GROUP EDITING. What the commands do while a group is open, and what Cancel gives back.
 *
 * Established on Build 0165 (web c444a447b) by running every plate command inside a session (probe, then these tests):
 *  - Add, Rename, Move and Remove a plate, Arrange, and another plate size are REFUSED during Group Editing (`refuseWholeDesign`, "document-wide
 *    commands are unavailable"): nothing changes. Pinned below as regression protection.
 *  - "Move to plate" of a selected member (an existing plate) is available: it is an ordinary move of the member; Cancel gives everything back.
 *  - "Move to a NEW plate" of a selected member is available and ADDS A PLATE (a document-wide workspace setting). Cancel took the bodies back but left
 *    the added plate in the document (found by this test, L1-V92); Undo inside the session did bring it back (every history entry records its layout).
 * Fix: the session remembers the plates it began with; the end of a session that restores the document gives them back through the one restoration.
 *
 * A24 (P23): "Move to a NEW plate" is now REFUSED during Group Editing (a new plate is a document-wide structural operation, like the other plate commands):
 * enforced when it runs, a refusal changes nothing, and moving to an EXISTING plate stays. The L1-V92 restoration stays too and stays tested: with the command
 * refused, nothing in the product changes the plates inside a session any more, so those cases write the plates through the TEST hook (`setPlatesForTest`,
 * compiled out of every build), which is what a future path that did would do.
 */
import manifoldModule from "manifold-3d";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());
beforeAll(async () => { const rt = await manifoldModule(); rt.setup(); rememberManifoldRuntime(rt); });

const h = () => (window as any).__layerlingViewportHandlers.current;
const state = () => h().documentState();
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const part = (name: string, x: number) => ({ ...box(name, { x }), name });
const GEOMETRY = 2500;

/** Group A (A-box, A-cyl), loose X and Y, two plates. */
async function design(plates = 2) {
  const built = await buildGroupedShapeFromSelection([part("A-box", 0), part("A-cyl", 30)], 100_000);
  const group = { ...built.group!, id: "A", name: "A", multicolor: true };
  app = await App.open([group as WorkplaneShape, box("X", { x: 200 }), box("Y", { x: 240 })]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(600);
  for (let n = 1; n < plates; n += 1) { h().plateAdd(); await app.settle(600); }
}
async function openA() {
  objects("openGroup", { rootId: "A", indices: [] });
  await app.settle(GEOMETRY);
}
const plates = () => state().workspace.plates as string[];
const brief = () => { const s = state(); return JSON.stringify({ plates: s.workspace.plates, width: s.workspace.width, xs: s.shapes.map((x: any) => [x.name, Math.round(x.x)]) }); };
const selectMember = (name: string) => app.select(state().shapes.find((shape: any) => shape.name === name).id);

describe("whole-design plate commands are refused during Group Editing (regression protection)", () => {
  const refused: Array<[string, () => unknown]> = [
    ["Add plate", () => h().plateAdd()],
    ["Rename plate", () => h().plateRename(0, "Zed")],
    ["Move plate", () => h().plateMove(0, 1)],
    ["Remove plate", () => h().plateRemove(1)],
    ["Arrange", () => h().arrange()],
    ["another plate size", () => h().workspaceSettings({ width: 260 })],
  ];
  for (const [name, run] of refused) {
    it(`${name}: nothing changes (document, plates, history, selection)`, async () => {
      await design();
      await openA();
      const before = { brief: brief(), history: state().history, index: state().historyIndex, shapes: state().shapes, workspace: state().workspace, selected: state().selectedIds };
      run();
      await app.settle(900);
      expect(brief()).toBe(before.brief);
      expect(state().history).toBe(before.history);
      expect(state().historyIndex).toBe(before.index);
      expect(state().shapes).toBe(before.shapes);
      expect(state().workspace).toBe(before.workspace);
      expect(state().selectedIds).toBe(before.selected);
    }, 60_000);
  }
});

describe("moving a member to a plate during Group Editing", () => {
  it("to an EXISTING plate: allowed; Cancel of the session gives back the document exactly", async () => {
    await design();
    const before = brief();
    await openA();
    selectMember("A-box");
    h().toPlate(1);
    await app.settle(900);
    expect(brief()).not.toBe(before);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(brief()).toBe(before);
  }, 60_000);

  it("to an EXISTING plate, then Done: the body stays there; one Undo takes it back", async () => {
    await design();
    await openA();
    selectMember("A-box");
    h().toPlate(1);
    await app.settle(900);
    objects("finishGroup");
    await app.settle(GEOMETRY);
    const moved = brief();
    await app.undo();
    await app.settle(900);
    expect(brief()).not.toBe(moved);
  }, 60_000);

  it("to a NEW plate: REFUSED (A24, P23); nothing changes (document, plates, history, selection)", async () => {
    await design();
    await openA();
    selectMember("A-box");
    const before = { brief: brief(), history: state().history, index: state().historyIndex, shapes: state().shapes, workspace: state().workspace, selected: state().selectedIds };
    const answer = h().toPlate(-1);
    await app.settle(900);
    expect(answer).toBeNull();
    expect(brief()).toBe(before.brief);
    expect(state().history).toBe(before.history);
    expect(state().historyIndex).toBe(before.index);
    expect(state().shapes).toBe(before.shapes);
    expect(state().workspace).toBe(before.workspace);
    expect(state().selectedIds).toBe(before.selected);
  }, 60_000);

  it("to a NEW plate on a design with ONE plate: refused the same way", async () => {
    await design(1);
    await openA();
    selectMember("A-box");
    const before = { workspace: state().workspace, shapes: state().shapes, history: state().history };
    expect(h().toPlate(-1)).toBeNull();
    await app.settle(900);
    expect(state().workspace).toBe(before.workspace);
    expect(state().shapes).toBe(before.shapes);
    expect(state().history).toBe(before.history);
  }, 60_000);

  it("outside Group Editing, \"to a NEW plate\" still works (the refusal is for the editing context only)", async () => {
    await design();
    app.select(state().shapes.find((x: any) => x.name === "X").id);
    await app.settle(400);
    expect(h().toPlate(-1)).not.toBeNull();
    await app.settle(900);
    expect(plates().length).toBe(3);
  }, 60_000);

  it("the right-click menu offers no NEW plate during Group Editing (availability), the execution check is the one that counts", () => {
    const source = readFileSync(path.resolve(__dirname, "../../apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    const entry = source.slice(source.indexOf('key: "plate-new"') - 200, source.indexOf('key: "plate-new"') + 200);
    expect(entry).toMatch(/contextMembers\(\)/);
  });
});

describe("L1-V92 restoration stays (the plates are written through the test hook: no product path changes them inside a session any more)", () => {
  it("whole session: Cancel gives back the plates it began with", async () => {
    await design();
    const before = brief();
    await openA();
    h().setPlatesForTest(["", "", ""]);
    await app.settle(500);
    expect(plates().length).toBe(3);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(plates().length).toBe(2);
    expect(brief()).toBe(before);
  }, 60_000);

  it("one plate at the start: Cancel gives back one plate (no list)", async () => {
    await design(1);
    const before = brief();
    await openA();
    h().setPlatesForTest(["", ""]);
    await app.settle(500);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(state().workspace.plates).toBeUndefined();
    expect(brief()).toBe(before);
  }, 60_000);

  it("a design without a recorded plate layout (as read from a file): Cancel still gives back the plates it began with", async () => {
    await design(1); // no plate operation yet: the document's step carries no layout
    const before = brief();
    await openA();
    h().setPlatesForTest(["", "Extra"]);
    await app.settle(500);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(brief()).toBe(before);
  }, 60_000);

  it("inner level: Cancel of the inner level gives back that level's plates, the outer session stays open", async () => {
    const inner = await buildGroupedShapeFromSelection([part("B2-box", 0), part("B2-cyl", 30)], 100_000);
    const innerGroup = { ...inner.group!, id: "B2", name: "B2", multicolor: true };
    const outer = await buildGroupedShapeFromSelection([innerGroup as WorkplaneShape, part("B-box", 60)], 100_000, { keepNestedGroups: true });
    app = await App.open([{ ...outer.group!, id: "B", name: "B", multicolor: true } as WorkplaneShape, box("X", { x: 200 })]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(600);
    h().plateAdd(); await app.settle(600);
    objects("openGroup", { rootId: state().shapes.find((x: any) => x.name === "B").id, indices: [] });
    await app.settle(GEOMETRY);
    const outerLevel = brief();
    objects("openGroup", { rootId: state().shapes.find((x: any) => x.name === "B2").id, indices: [] });
    await app.settle(GEOMETRY);
    h().setPlatesForTest(["", "", ""]);
    await app.settle(500);
    expect(plates().length).toBe(3);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(plates().length).toBe(2);
    expect(brief()).toBe(outerLevel);
    expect(await app.outline()).toContain("B*(");
  }, 90_000);

  it("and the new plate is refused in the inner level too", async () => {
    const inner = await buildGroupedShapeFromSelection([part("B2-box", 0), part("B2-cyl", 30)], 100_000);
    const innerGroup = { ...inner.group!, id: "B2", name: "B2", multicolor: true };
    const outer = await buildGroupedShapeFromSelection([innerGroup as WorkplaneShape, part("B-box", 60)], 100_000, { keepNestedGroups: true });
    app = await App.open([{ ...outer.group!, id: "B", name: "B", multicolor: true } as WorkplaneShape, box("X", { x: 200 })]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(600);
    objects("openGroup", { rootId: state().shapes.find((x: any) => x.name === "B").id, indices: [] });
    await app.settle(GEOMETRY);
    objects("openGroup", { rootId: state().shapes.find((x: any) => x.name === "B2").id, indices: [] });
    await app.settle(GEOMETRY);
    selectMember("B2-box");
    const before = { workspace: state().workspace, shapes: state().shapes };
    expect(h().toPlate(-1)).toBeNull();
    await app.settle(700);
    expect(state().workspace).toBe(before.workspace);
    expect(state().shapes).toBe(before.shapes);
  }, 90_000);
});
