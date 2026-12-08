// @vitest-environment jsdom
/*
 * L1-4 plates (P18 decision 1): plate operations as ATOMIC document transactions, and Lock Object under a NARROW plate-layout declaration.
 * Written on the accepted 0161 baseline (web 6b7e4a7fc) BEFORE anything changed: cases with a ledger id reproduce what that baseline did.
 *
 * Decided (P18): reordering plates and resizing the plate layout may move a locked body WITH its plate (its plate-relative spot is kept); removing a plate that
 * holds a locked object refuses the whole operation; a plate with only unlocked bodies is removed as before (they go to the first remaining plate at the same
 * spot); nothing is ever deleted by a plate removal. Undo and Redo restore the complete affected state (the plates AND the bodies); a refusal changes nothing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { expectViolation } from "./ledger";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());

const h = () => (window as any).__layerlingViewportHandlers.current;
function stateOf(saved: Saved) {
  const d = saved.document;
  return d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
}
function defs(saved: Saved): any[] {
  const state = stateOf(saved);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((id: string) => byId.get(id));
}
const r = (v: number) => Math.round(v * 1000) / 1000;
/** The bodies' stored X (absolute), what is locked, the plates (names) and the plate width. */
async function look() {
  const saved = await app.save();
  return {
    x: Object.fromEntries(defs(saved).map((o) => [o.id, r(o.x)])),
    locked: defs(saved).filter((o) => o.locked).map((o) => o.id),
    plates: saved.document.editor.workspace.plates ?? [""],
    width: saved.document.editor.workspace.width,
  };
}
async function opened(shapes: WorkplaneShape[]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
}
/** `id` onto a new plate (the plates bar's "to a new plate"), at the same spot on it. */
async function toNewPlate(id: string) {
  app.select(id);
  await app.settle(400);
  h().toPlate(-1);
  await app.settle(600);
}
async function step(run: () => unknown) {
  run();
  await app.settle(600);
}

describe("A. removing a plate", () => {
  it("a plate that holds a LOCKED body is not removed: the whole operation is refused and nothing changes (L1-V78)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await toNewPlate("B");
    app.setLocked("B", true);
    await app.settle(400);
    const before = await look();
    const revision = (await app.save()).revision;
    await step(() => h().plateRemove(1));
    const after = await look();
    expectViolation("L1-V78", { ...after, unchanged: (await app.save()).revision === revision },
      { ...before, unchanged: true },
      { ...before, plates: [""], x: { A: 0, B: 10 }, unchanged: false });
  });

  it("a plate with only unlocked bodies is removed as before: they go to the first remaining plate at the same spot (control)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await toNewPlate("B");
    await step(() => h().plateRemove(1));
    expect(await look()).toMatchObject({ plates: [""], x: { A: 0, B: 10 } });
  });

  it("a locked body on a LATER plate rides with its plate when an earlier plate is removed (control: the plate layout moves it, P18)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 }), box("C", { x: 20 })]);
    await toNewPlate("B");
    await toNewPlate("C");
    app.setLocked("C", true);
    await app.settle(400);
    const pitch = (await look()).width + 20;
    await step(() => h().plateRemove(1));
    expect(await look()).toMatchObject({ plates: ["", ""], x: { A: 0, B: 10, C: 20 + pitch }, locked: ["C"] });
  });

  it("Undo brings back the plate AND its bodies; Redo removes it again (L1-V79)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await toNewPlate("B");
    const before = await look();
    await step(() => h().plateRemove(1));
    const removed = await look();
    await app.undo();
    const undone = await look();
    await app.redo();
    const redone = await look();
    expectViolation("L1-V79", { undone, redone },
      { undone: before, redone: removed },
      { undone: { ...before, plates: [""] }, redone: removed });
  });
});

describe("B. reordering, resizing, adding, renaming", () => {
  it("reordering moves a locked body with its plate (control, P18)", async () => {
    await opened([box("A", { x: 0, locked: true }), box("B", { x: 10 })]);
    await toNewPlate("B");
    const pitch = (await look()).width + 20;
    await step(() => h().plateMove(1, 0));
    expect((await look()).x).toEqual({ A: pitch, B: 10 });
  });

  it("Undo of a reorder brings back the order of the plates and the bodies; Redo repeats it (L1-V80)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await toNewPlate("B");
    await step(() => h().plateRename(1, "Lid"));
    const before = await look();
    await step(() => h().plateMove(1, 0));
    const moved = await look();
    await app.undo();
    const undone = await look();
    await app.redo();
    const redone = await look();
    expectViolation("L1-V80", { undone, redone },
      { undone: before, redone: moved },
      { undone: { ...before, plates: moved.plates }, redone: moved });
  });

  it("another plate size keeps a locked body's spot on its own plate; Undo brings back the size and the spot (L1-V81)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await toNewPlate("B");
    app.setLocked("B", true);
    await app.settle(400);
    const before = await look();
    await step(() => h().workspaceSettings({ width: before.width + 50 }));
    const resized = await look();
    expect(resized.x.B).toBe(10 + before.width + 50 + 20);
    await app.undo();
    const undone = await look();
    expectViolation("L1-V81", undone, before, { ...before, width: resized.width });
  });

  it("Undo of Add Plate takes the plate away again; Undo of a rename brings back the name (L1-V82)", async () => {
    await opened([box("A", { x: 0 })]);
    await step(() => h().plateAdd());
    const added = await look();
    await step(() => h().plateRename(1, "Lid"));
    await app.undo();
    const renameUndone = await look();
    await app.undo();
    const addUndone = await look();
    expectViolation("L1-V82", { added: added.plates, renameUndone: renameUndone.plates, addUndone: addUndone.plates },
      { added: ["", ""], renameUndone: ["", ""], addUndone: [""] },
      { added: ["", ""], renameUndone: ["", "Lid"], addUndone: ["", "Lid"] });
  });

  it("with ONE plate another size is a setting, as before: Undo of an earlier edit does not change it (control)", async () => {
    await opened([box("A", { x: 0 })]);
    app.rename("A", "A2");
    await app.settle(400);
    const width = (await look()).width;
    await step(() => h().workspaceSettings({ width: width + 40 }));
    await app.undo();
    expect((await look()).width).toBe(width + 40);
  });
});

describe("C. plates a command adds", () => {
  it("Undo of 'to a new plate' takes the new plate away with the move (L1-V83)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    const before = await look();
    await toNewPlate("B");
    await app.undo();
    expectViolation("L1-V83", await look(), before, { ...before, plates: ["", ""] });
  });

  it("moving a LOCKED body to another plate is refused (control, V73)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10, locked: true })]);
    await step(() => h().plateAdd());
    const before = await look();
    app.select("B");
    await app.settle(400);
    await step(() => h().toPlate(1));
    expect(await look()).toEqual(before);
  });

  it("Undo of Arrange on plates takes away the plates it added (L1-V83)", async () => {
    await opened([box("A", { x: 0, width: 150, depth: 150 }), box("B", { x: 10, width: 150, depth: 150 }), box("C", { x: 20, width: 150, depth: 150 })]);
    const before = await look();
    await step(() => h().arrange());
    const arranged = await look();
    expect(arranged.plates.length).toBeGreaterThan(1);
    await app.undo();
    expectViolation("L1-V83", await look(), before, { ...before, plates: arranged.plates });
  });
});
