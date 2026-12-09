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
 */
import manifoldModule from "manifold-3d";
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
  it("to an existing plate, then Cancel of the session: the document is exactly as it was", async () => {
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

  it("to a NEW plate, then Cancel of the session: the added plate is taken back with the bodies (L1-V92)", async () => {
    await design();
    const before = brief();
    await openA();
    selectMember("A-box");
    h().toPlate(-1);
    await app.settle(900);
    expect(plates().length).toBe(3);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(plates().length).toBe(2);
    expect(brief()).toBe(before);
  }, 60_000);

  it("to a new plate on a design with ONE plate, then Cancel: back to one plate", async () => {
    await design(1);
    const before = brief();
    await openA();
    selectMember("A-box");
    h().toPlate(-1);
    await app.settle(900);
    expect(plates().length).toBe(2);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(state().workspace.plates).toBeUndefined(); // one plate: no list
    expect(brief()).toBe(before);
  }, 60_000);

  it("to a new plate, then Undo inside the session: the plate goes with the body (already so on 0165)", async () => {
    await design();
    await openA();
    const inSession = brief();
    selectMember("A-box");
    h().toPlate(-1);
    await app.settle(900);
    await app.undo();
    await app.settle(900);
    expect(brief()).toBe(inSession);
  }, 60_000);

  it("to a new plate, then Done: the body and the plate it asked for stay (the user's own step); Undo takes both back", async () => {
    await design();
    await openA();
    selectMember("A-box");
    h().toPlate(-1);
    await app.settle(900);
    objects("finishGroup");
    await app.settle(GEOMETRY);
    expect(plates().length).toBe(3);
    await app.undo();
    await app.settle(900);
    expect(plates().length).toBe(2);
  }, 60_000);

  it("a design without a recorded plate layout (as read from a file): Cancel still gives back the plates it began with", async () => {
    await design(1); // no plate operation yet: the document's step carries no layout
    const before = brief();
    await openA();
    selectMember("A-cyl");
    h().toPlate(-1);
    await app.settle(900);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(brief()).toBe(before);
  }, 60_000);
});

describe("a nested level (Cancel of the inner level only)", () => {
  async function nestedDesign() {
    const inner = await buildGroupedShapeFromSelection([part("B2-box", 0), part("B2-cyl", 30)], 100_000);
    const innerGroup = { ...inner.group!, id: "B2", name: "B2", multicolor: true };
    const outer = await buildGroupedShapeFromSelection([innerGroup as WorkplaneShape, part("B-box", 60)], 100_000, { keepNestedGroups: true });
    const outerGroup = { ...outer.group!, id: "B", name: "B", multicolor: true };
    app = await App.open([outerGroup as WorkplaneShape, box("X", { x: 200 })]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(600);
    h().plateAdd(); await app.settle(600);
  }
  it("a body of the inner level moved to a NEW plate, then Cancel of the inner level only: the plate goes back, the outer session stays open", async () => {
    await nestedDesign();
    objects("openGroup", { rootId: state().shapes.find((x: any) => x.name === "B").id, indices: [] });
    await app.settle(GEOMETRY);
    const outerLevel = brief();
    objects("openGroup", { rootId: state().shapes.find((x: any) => x.name === "B2").id, indices: [] });
    await app.settle(GEOMETRY);
    const atInnerOpen = brief();
    selectMember("B2-box");
    h().toPlate(-1);
    await app.settle(900);
    expect(plates().length).toBe(3);
    objects("cancelGroupConfirmed");
    await app.settle(GEOMETRY);
    expect(plates().length).toBe(2);
    expect(brief()).toBe(outerLevel);
    expect(await app.outline()).toContain("B*(");
    expect(atInnerOpen).toBeTruthy();
  }, 90_000);
});

