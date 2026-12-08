// @vitest-environment jsdom
/*
 * The viewport-driven commands of L1-4 family 4: Align (move, size, spread), Mirror, Lay flat, Cruise's set-down and Arrange. The test hook hands the
 * tests the very functions the viewport's props hold (docs/VIEWPORT-VERIFICATION.md): what a handle, a click or the plates bar does, with the inputs the
 * viewport would give, against the document as the page has it. Written to ESTABLISH what these paths do (the inputs are as current as the click: nothing is
 * presumed about a stale pick), not to find a defect that was assumed.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";

let app: App;
afterEach(() => app?.close());

const h = () => (window as any).__layerlingViewportHandlers.current;
const key = (name: string, modifiers: { ctrl?: boolean; shift?: boolean } = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: `Key${name.toUpperCase()}`, ctrlKey: modifiers.ctrl, shiftKey: modifiers.shift, bubbles: true, cancelable: true }));
const WORKPLANE = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } };

function defs(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((id: string) => byId.get(id));
}
const num = (n: number) => String(Math.round(n * 1e6) / 1e6);
const brief = (o: any) => `${o.name.split(" ")[0]}@${num(o.x)},${num(o.z)}${o.elevation ? `^${num(o.elevation)}` : ""}${o.rotation ? `r${num(o.rotation)}` : ""}${o.mirrorX ? "mX" : ""}${o.mirrorZ ? "mZ" : ""}${o.width !== 20 ? ` w${num(o.width)}` : ""}${o.locked ? "[L]" : ""}`;
const scene = async () => defs(await app.save()).map(brief).join(" ");
const plates = async () => (await app.save()).document.editor?.workspace?.plates ?? null;
async function chain(limit = 6) {
  const out = [await scene()];
  for (let i = 0; i < limit; i += 1) {
    await app.undo();
    const next = await scene();
    if (next === out.at(-1)) break;
    out.push(next);
  }
  return out;
}
const settled = async (act: () => void, ms = 600) => { act(); await app.settle(ms); };
const three = () => [box("A", { x: -40 }), box("B", { x: 10, z: 30, width: 30 }), box("C", { x: 40, elevation: 7 })];
async function opened(selected: string[], shapes = three()) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
  app.select(...selected);
  await app.settle(400);
}
const START = "A@-40,0 B@10,30 w30 C@40,0^7";

describe("Align", () => {
  it("moves the second object to the first's left edge (x, min)", async () => {
    await opened(["A", "B"]);
    await settled(() => h().align("x", "min", false));
    expect(await chain()).toEqual(["A@-40,0 B@-35,30 w30 C@40,0^7", START]);
  });
  it("centres in z (z, center)", async () => {
    await opened(["A", "B"]);
    await settled(() => h().align("z", "center", false));
    expect(await chain()).toEqual(["A@-40,15 B@10,15 w30 C@40,0^7", START]);
  });
  it("by size (x, max, stretching)", async () => {
    await opened(["A", "B"]);
    await settled(() => h().align("x", "max", true));
    const steps = await chain();
    expect(steps).toHaveLength(2);
    expect(steps[0]).toContain("w75");
  });
  it("with equal gaps (spread)", async () => {
    await opened(["A", "B", "C"]);
    await settled(() => h().align("x", "center", false, { gap: 5 }));
    expect(await chain()).toEqual(["A@-40,0 B@10,30 w30 C@-15,0^7", START]);
  });
  it("one object is not enough: nothing changes, no step", async () => {
    await opened(["A"]);
    await settled(() => h().align("x", "min", false));
    expect(await chain()).toEqual([START]);
  });
  it("uses the document as it is: an edit not yet drawn survives, the selection made a moment before is the one aligned", async () => {
    await opened(["A"]);
    app.rename("C", "C2");
    app.select("A", "B");
    h().align("x", "min", false);
    await app.settle(900);
    expect(await chain()).toEqual(["A@-40,0 B@-35,30 w30 C2@40,0^7", "A@-40,0 B@10,30 w30 C2@40,0^7", START]);
  });
  it("objects deleted a moment ago are not brought back", async () => {
    await opened(["A", "B"]);
    app.command("edit.delete");
    h().align("x", "min", false);
    await app.settle(900);
    expect(await chain()).toEqual(["C@40,0^7", START]);
  });
  it("a lock made a moment ago holds: the locked object does not move, it is what the other aligns to", async () => {
    await opened(["A", "B"]);
    app.setLocked("B", true);
    h().align("x", "min", false);
    await app.settle(900);
    const steps = await chain();
    expect(steps[0]).toBe("A@5,0 B@10,30 w30[L] C@40,0^7");
  });
  it("already aligned is no change: no step, and Redo is kept", async () => {
    await opened(["A", "B"]);
    await settled(() => h().align("x", "min", false));
    await app.undo();
    await settled(() => h().align("z", "min", false), 400); // a different alignment is a new step: redo gone
    await app.undo();
    await settled(() => h().align("x", "min", false));
    await settled(() => h().align("x", "min", false)); // again: nothing to do
    expect(await chain()).toEqual(["A@-40,0 B@-35,30 w30 C@40,0^7", START]);
  });
  it("one Undo takes back one alignment, and a package taken after it has it", async () => {
    await opened(["A", "B"]);
    await settled(() => h().align("x", "min", false));
    expect(await scene()).toBe("A@-40,0 B@-35,30 w30 C@40,0^7");
    await app.undo();
    expect(await scene()).toBe(START);
    await app.redo();
    expect(await scene()).toBe("A@-40,0 B@-35,30 w30 C@40,0^7");
  });
});

describe("Mirror", () => {
  it("mirrors across x, one step", async () => {
    await opened(["A"]);
    await settled(() => h().mirror("x"));
    expect(await chain()).toEqual(["A@-40,0mX C@40,0^7".replace("A@-40,0mX C", "A@-40,0mX B@10,30 w30 C"), START]);
  });
  it("uses the document as it is: an edit not yet drawn survives; a selection made a moment before is mirrored", async () => {
    await opened(["A"]);
    app.rename("C", "C2");
    app.select("B");
    h().mirror("z");
    await app.settle(900);
    const steps = await chain();
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain("C2@40,0^7");
    expect(steps[0]).toContain("B@10,30mZ w30");
  });
  it("a locked object is refused and stays locked", async () => {
    await opened(["A"]);
    app.setLocked("A", true);
    h().mirror("x");
    await app.settle(900);
    expect((await chain())[0]).toBe("A@-40,0[L] B@10,30 w30 C@40,0^7");
  });
  it("nothing selected: nothing happens", async () => {
    await opened([]);
    await settled(() => h().mirror("x"));
    expect(await chain()).toEqual([START]);
  });
});

describe("Lay flat", () => {
  it("lays the picked face on the workplane, one step", async () => {
    await opened(["A"]);
    key("r");
    await app.settle(300);
    await settled(() => h().layFlat({ shapeId: "A", normal: { x: 1, y: 0, z: 0 }, point: { x: -30, y: 10, z: 0 } }));
    const steps = await chain();
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain("A@-40,0^4.142136");
  });
  it("a pick of an object that is not selected is a miss: nothing changes", async () => {
    await opened(["A"]);
    await settled(() => h().layFlat({ shapeId: "B", normal: { x: 1, y: 0, z: 0 }, point: { x: 10, y: 10, z: 30 } }));
    expect(await chain()).toEqual([START]);
  });
  it("no pick (a click on nothing) changes nothing", async () => {
    await opened(["A"]);
    await settled(() => h().layFlat(null));
    expect(await chain()).toEqual([START]);
  });
  it("an object deleted since the pick is not brought back", async () => {
    await opened(["A"]);
    app.command("edit.delete");
    h().layFlat({ shapeId: "A", normal: { x: 1, y: 0, z: 0 }, point: { x: -30, y: 10, z: 0 } });
    await app.settle(900);
    expect(await chain()).toEqual(["B@10,30 w30 C@40,0^7", START]);
  });
  it("a locked object is refused", async () => {
    await opened(["A"]);
    app.setLocked("A", true);
    h().layFlat({ shapeId: "A", normal: { x: 1, y: 0, z: 0 }, point: { x: -30, y: 10, z: 0 } });
    await app.settle(900);
    expect((await chain())[0]).toBe("A@-40,0[L] B@10,30 w30 C@40,0^7");
  });
  it("EVIDENCE: a pick taken before the object turned is applied as it was taken (the normal is the click's), to the object as it is now", async () => {
    await opened(["A"]);
    const stale = { shapeId: "A", normal: { x: 1, y: 0, z: 0 }, point: { x: -30, y: 10, z: 0 } };
    key("r"); // the object turns after the pick
    await app.settle(300);
    await settled(() => h().layFlat(stale));
    const afterStale = await scene();
    // the same object, picked after it turned: the face the person would click is the turned one
    app.close();
    await opened(["A"]);
    key("r");
    await app.settle(300);
    const turned = { shapeId: "A", normal: { x: Math.SQRT1_2, y: 0, z: -Math.SQRT1_2 }, point: { x: -30, y: 10, z: 0 } };
    await settled(() => h().layFlat(turned));
    const afterFresh = await scene();
    process.stdout.write(`[evidence] lay flat stale pick: ${afterStale} | fresh pick: ${afterFresh}\n`);
    expect(afterStale.startsWith("A@")).toBe(true);
    expect(afterStale).toContain("B@10,30 w30 C@40,0^7");
  });
});

describe("Cruise's set-down", () => {
  const down = { point: { x: 40, y: 27, z: 0 }, normal: { x: 0, y: 1, z: 0 }, workplane: WORKPLANE };
  it("sets the picked-up object down where it was clicked, selected, one step", async () => {
    await opened(["A"]);
    key("c");
    await app.settle(300);
    await settled(() => h().carryDrop(down));
    expect(await chain()).toEqual(["A@40,0^27 B@10,30 w30 C@40,0^7", START]);
  });
  it("an object deleted while it was carried is not put back by being put down", async () => {
    await opened(["A"]);
    key("c");
    await app.settle(300);
    await settled(() => app.command("edit.delete"));
    await settled(() => h().carryDrop(down));
    expect(await chain()).toEqual(["B@10,30 w30 C@40,0^7", START]);
  });
  it("an edit made while it was carried survives", async () => {
    await opened(["A"]);
    key("c");
    await app.settle(300);
    app.rename("C", "C2");
    h().carryDrop(down);
    await app.settle(900);
    expect(await chain()).toEqual(["A@40,0^27 B@10,30 w30 C2@40,0^7", "A@-40,0 B@10,30 w30 C2@40,0^7", START]);
  });
  it("an object locked while it was carried is refused", async () => {
    await opened(["A"]);
    key("c");
    await app.settle(300);
    app.setLocked("A", true);
    h().carryDrop(down);
    await app.settle(900);
    expect((await chain())[0]).toBe("A@-40,0[L] B@10,30 w30 C@40,0^7");
  });
  it("two set-downs: the second has nothing carried", async () => {
    await opened(["A"]);
    key("c");
    await app.settle(300);
    await settled(() => h().carryDrop(down));
    await settled(() => h().carryDrop({ ...down, point: { x: 0, y: 50, z: 0 } }));
    expect(await chain()).toEqual(["A@40,0^27 B@10,30 w30 C@40,0^7", START]);
  });
});

describe("Arrange", () => {
  const big = (n: number) => Array.from({ length: n }, (_, i) => box(`P${i}`, { x: i * 30, width: 150, depth: 150 }));
  it("arranges the bodies onto plates, and the plates it needed are named in the same accepted change", async () => {
    app = await App.open(big(3));
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    expect(await plates()).toBeNull();
    let result: any;
    await settled(() => { result = h().arrange(); }, 800);
    expect(result.arranged).toBe(3);
    expect(await plates()).toEqual(["", "", ""]);
    expect((await chain())[0]).toBe("P0@-20,-20 w150 P1@200,-20 w150 P2@420,-20 w150");
  });
  it("only the selection, when something is selected", async () => {
    app = await App.open(big(3));
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    app.select("P2");
    await app.settle(300);
    let result: any;
    await settled(() => { result = h().arrange(); }, 800);
    expect(result.arranged).toBe(1);
    expect((await scene()).startsWith("P0@0,0 w150 P1@30,0 w150 P2@")).toBe(true);
  });
  it("an edit not yet drawn survives, and the objects deleted a moment ago stay deleted", async () => {
    app = await App.open(big(3));
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    app.rename("P0", "Q0");
    app.select("P1");
    app.command("edit.delete");
    let result: any;
    await settled(() => { result = h().arrange(); }, 900);
    expect(result.arranged).toBe(2);
    expect((await scene()).startsWith("Q0@")).toBe(true);
    expect(await scene()).not.toContain("P1");
  });
  it("a refusal changes nothing: neither the objects nor the plates", async () => {
    app = await App.open([...big(2), box("L", { x: 300, width: 150, depth: 150, locked: true })]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    const before = await scene();
    let result: any;
    await settled(() => { result = h().arrange(); }, 800);
    const after = await scene();
    process.stdout.write(`[evidence] arrange with a locked body: ${JSON.stringify(result)} plates ${JSON.stringify(await plates())} | ${before} -> ${after}\n`);
    if (result.arranged === 0) {
      expect(after).toBe(before);
      expect(await plates()).toBeNull();
    } else {
      expect(await plates()).not.toBeNull();
    }
  });
  it("arranging what is already arranged is no change: no step, plates as they are", async () => {
    app = await App.open(big(2));
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    await settled(() => h().arrange(), 800);
    const arranged = await scene();
    const names = await plates();
    let result: any;
    await settled(() => { result = h().arrange(); }, 800);
    expect(result.arranged).toBe(0);
    expect(await scene()).toBe(arranged);
    expect(await plates()).toEqual(names);
    await app.undo();
    expect(await scene()).not.toBe(arranged); // the one step it made is the one Undo takes back
  });
  // CHANGED BY DECISION (P18, Bill 2026-12-07): until 0161 the plates Arrange added stayed after Undo (a document setting outside the history step). P18
  // made plate operations atomic: the plates Arrange adds are part of its step, and Undo takes them away with the bodies (`platesTx.l1.ts`, L1-V83).
  it("Undo takes the objects back AND the plates Arrange added (one step, P18)", async () => {
    app = await App.open(big(3));
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    await settled(() => h().arrange(), 800);
    await app.undo();
    expect((await scene()).startsWith("P0@0,0 w150")).toBe(true);
    expect(await plates()).toBeNull();
  });
});
