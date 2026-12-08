// @vitest-environment jsdom
/*
 * P17 decision 1 (plates and Lock Object): an INVESTIGATION. Plate behaviour is not changed (docs/PLATE-ARCHITECTURE.md in the native repository). These
 * tests measure what the plates do today through the production handlers of the plates bar (the compiled-out test hook) so that the explanation rests on
 * measurement, not only on reading the source. They pass on the code as it is and must keep passing until Bill decides; where what they record is
 * questionable it is said in the comment and in the report, never "fixed" here.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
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
/** Each object's stored X (absolute, world) and lock, and the design's plates (names, "" for an unnamed plate). */
async function look() {
  const saved = await app.save();
  return {
    x: Object.fromEntries(defs(saved).map((o) => [o.id, Math.round(o.x * 1000) / 1000])),
    locked: defs(saved).filter((o) => o.locked).map((o) => o.id),
    plates: saved.document.editor.workspace.plates ?? [""],
    pitch: saved.document.editor.workspace.width + 20,
  };
}
async function opened(shapes: WorkplaneShape[]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
}
/** B onto a new plate 2 (the plates bar's "to a new plate"), at the same spot on it. */
async function twoPlates() {
  app.select("B");
  await app.settle(400);
  h().toPlate(-1);
  await app.settle(600);
}

describe("plates today (investigation, P17 decision 1)", () => {
  it("coordinates are absolute: a body on plate 2 stores X = its spot on the plate + the plate's pitch; membership is derived from X", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    const start = await look();
    await twoPlates();
    const after = await look();
    expect(after.plates.length).toBe(2);
    expect(after.x).toEqual({ A: 0, B: 10 + start.pitch });
  });

  it("removing plate 2 moves its bodies onto plate 1 at the same spot (absolute X shifts back by the pitch); nothing is deleted", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await twoPlates();
    h().plateRemove(1);
    await app.settle(600);
    const after = await look();
    expect({ plates: after.plates.length, x: after.x }).toEqual({ plates: 1, x: { A: 0, B: 10 } });
  });

  // CHANGED BY DECISION (P18, Bill 2026-12-07): until 0161 a locked body on a removed plate was moved with it (measured here, the named transitional
  // exception). P18 decided that removing a plate that holds a locked object refuses the whole operation; `platesTx.l1.ts` (L1-V78) is the full case.
  it("a LOCKED body on a removed plate: the removal is refused and the body stays (P18; before P18 it was moved)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await twoPlates();
    app.setLocked("B", true);
    await app.settle(400);
    const before = await look();
    h().plateRemove(1);
    await app.settle(600);
    expect(await look()).toEqual(before);
  });

  it("moving plate 2 before plate 1 moves the bodies of both plates, a locked one included (absolute X changes)", async () => {
    await opened([box("A", { x: 0, locked: true }), box("B", { x: 10 })]);
    await twoPlates();
    const pitch = (await look()).pitch;
    h().plateMove(1, 0);
    await app.settle(600);
    expect((await look()).x).toEqual({ A: pitch, B: 10 });
  });

  it("Undo after removing a plate: what it restores (recorded as measured; see the report)", async () => {
    await opened([box("A", { x: 0 }), box("B", { x: 10 })]);
    await twoPlates();
    const before = await look();
    h().plateRemove(1);
    await app.settle(600);
    await app.undo();
    const undone = await look();
    // Recorded, not judged here: the history keeps the bodies (and notes, selection, workplane), not the plates themselves, which are a document setting.
    process.stdout.write(`[plates] before remove ${JSON.stringify(before)} | after undo ${JSON.stringify(undone)}\n`);
    expect(undone.x).toEqual(before.x);
  });
});
