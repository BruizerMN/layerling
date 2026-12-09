// @vitest-environment jsdom
/*
 * L1-4 (P18 decision 2): the legacy Honeycomb conversion as a NAMED, VALIDATED representation upgrade. It may reach a locked honeycomb, but only when it
 * faithfully preserves it; a honeycomb the hole-pattern form cannot reproduce exactly is kept as it is. Cases with a ledger id reproduce what the accepted
 * 0161 baseline (web 6b7e4a7fc) did: it converted every honeycomb, whether or not the cells came out where they were, and dropped visibility and Lock
 * Properties. The cell-by-cell geometry check is in `tests/unit/honeycombUpgrade.test.ts`; here the editor's path, the locks, history and a save.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { expectViolation } from "./ledger";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());

function defs(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((id: string) => byId.get(id));
}
/** A legacy honeycomb (cell 8, wall 1.6). 10 x 62 with a 1 mm frame: three whole cells and no half cell, which the hole-pattern form can reproduce. */
const honeycomb = (name: string, width: number, depth: number, frame: number, extra: Partial<WorkplaneShape> = {}) =>
  box(name, { kind: "honeycomb", width, depth, size: width, height: 3, honeycombCellSize: 8, honeycombWallThickness: 1.6, honeycombFrameWidth: frame, ...extra } as never);
/** How an object came out: still a honeycomb, or a group with how many holes (its parts are nodes of their own in the package); and what it carries. */
async function seen(id: string) {
  const saved = await app.save();
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const root = state.rootNodeIds.find((nodeId: string) => state.nodes.find((node: any) => node.nodeId === nodeId)?.definition.id === id);
  const o = state.nodes.find((node: any) => node.nodeId === root).definition;
  const parts = state.nodes.filter((node: any) => node.nodeId.startsWith(`${root}/group/`) && !node.nodeId.slice(root.length + 7).includes("/group/"));
  return {
    kind: parts.length ? "group" : o.kind,
    holes: parts.filter((node: any) => node.definition.hole).length,
    name: o.name, color: o.color, locked: Boolean(o.locked), shapeLocked: Boolean(o.shapeLocked), hidden: Boolean(o.hidden),
  };
}
async function opened(shapes: WorkplaneShape[]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  await app.settle(2500);
}

describe("the legacy Honeycomb upgrade (P18 decision 2)", () => {
  it("a honeycomb the hole-pattern form reproduces is upgraded with its cells where they were (L1-V84)", async () => {
    await opened([honeycomb("H", 10, 62, 1), box("B", { x: 60 })]);
    const base = { kind: "group", holes: 3, name: "H", color: "#cc4433", locked: false, shapeLocked: false, hidden: false };
    expectViolation("L1-V84", await seen("H"), base, { ...base, holes: 4 });
  });

  it("a honeycomb with half cells at its frame is KEPT as it is: converting it would change the design (L1-V84)", async () => {
    await opened([honeycomb("H", 60, 60, 3), box("B", { x: 90 })]);
    const kept = { kind: "honeycomb", holes: 0, name: "H", color: "#cc4433", locked: false, shapeLocked: false, hidden: false };
    expectViolation("L1-V84", await seen("H"), kept, { ...kept, kind: "group", holes: 27 });
  });

  it("a LOCKED, hidden honeycomb with Lock Properties is upgraded with its locks and visibility (L1-V85)", async () => {
    await opened([honeycomb("H", 10, 62, 1, { locked: true, shapeLocked: true, hidden: true, color: "#123456" }), box("B", { x: 60 })]);
    const base = { kind: "group", holes: 3, name: "H", color: "#123456", locked: true, shapeLocked: true, hidden: true };
    expectViolation("L1-V85", await seen("H"), base, { ...base, holes: 4, shapeLocked: false, hidden: false });
  });

  it("a LOCKED honeycomb with half cells is kept, locked: the upgrade may reach a locked object only when it is faithful (L1-V84)", async () => {
    await opened([honeycomb("H", 60, 60, 3, { locked: true }), box("B", { x: 90 })]);
    const kept = { kind: "honeycomb", holes: 0, name: "H", color: "#cc4433", locked: true, shapeLocked: false, hidden: false };
    expectViolation("L1-V84", await seen("H"), kept, { ...kept, kind: "group", holes: 27 });
  });

  it("the upgrade is one step: Undo brings back the legacy honeycomb, which then stays as it is (control)", async () => {
    await opened([honeycomb("H", 10, 62, 1), box("B", { x: 60 })]);
    expect((await seen("H")).kind).toBe("group");
    await app.undo();
    await app.settle(2500);
    expect((await seen("H")).kind).toBe("honeycomb");
  });

  it("saved and reopened: an upgraded honeycomb stays upgraded, a kept one stays a honeycomb (L1-V84)", async () => {
    await opened([honeycomb("H", 10, 62, 1), honeycomb("K", 60, 60, 3, { x: 90 })]);
    const bytes = (await app.save()).bytes;
    app.close();
    app = await App.openBytes(bytes);
    await app.settle(2500);
    expectViolation("L1-V84", { H: (await seen("H")).kind, K: (await seen("K")).kind }, { H: "group", K: "honeycomb" }, { H: "group", K: "group" });
  });

  // A25 (P25): the native editor raises only ERRORS (the page shows nothing else); the notice that a legacy honeycomb was KEPT is information the person needs (why it was not
  // converted), so it is raised natively as a footer message (`showInNative`), never a sheet. The documents are exactly as before.
  it("a KEPT legacy honeycomb is announced in the native app (footer message), and the design is as it was", async () => {
    await opened([honeycomb("K", 60, 60, 3), box("B", { x: 90 })]);
    const shown = document.body.textContent ?? "";
    expect(shown).toMatch(/Kept as they are: 1 legacy Honeycomb/);
    expect(shown).toMatch(/not converted/);
    expect((await seen("K")).kind).toBe("honeycomb");
  });

  it("an upgraded honeycomb raises no 'kept' notice (the conversion is a step message the quiet native editor does not show)", async () => {
    await opened([honeycomb("H", 10, 62, 1), box("B", { x: 60 })]);
    expect(document.body.textContent ?? "").not.toMatch(/Kept as they are/);
    expect((await seen("H")).kind).toBe("group");
  });
});
