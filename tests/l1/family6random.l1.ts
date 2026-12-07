// @vitest-environment jsdom
/*
 * L1-4 family 6a, randomized: sequences that interleave edits the screen has not drawn (rename, lock, unlock) with the family 6 tools that a person or the
 * AI bridge can run at once (Add shape, Scale by percent, the object list's move, the Objects sidebar's reorder, Move to plate, update_object). No
 * independent model: three properties that hold for every sequence. (1) every accepted rename is in the result, (2) an object that was locked when a tool
 * ran is where and as it was, (3) Undo walks back to the starting document exactly. Seeds are fixed (reproducible).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";

let app: App;
beforeAll(() => { App.mcp = true; });
afterAll(() => { App.mcp = false; });
afterEach(() => app?.close());

const h = () => (window as any).__layerlingViewportHandlers.current;
const SEEDS = Array.from({ length: 24 }, (_, i) => 6600 + i);
const STEPS = 14;

function rng(seed: number) {
  let x = seed >>> 0;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; };
}
function defs(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const nodes = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node]));
  return state.rootNodeIds.map((id: string) => nodes.get(id).definition);
}
/** What Lock Object holds: everything but the locks, visibility and the name (commandRules OBJECT_LOCK_KEYS). */
const held = (o: any) => JSON.stringify({ x: o.x, z: o.z, elevation: o.elevation ?? 0, width: o.width, depth: o.depth, height: o.height, rotation: o.rotation ?? 0, kind: o.kind });
const digest = (all: any[]) => JSON.stringify(all.map((o) => [o.id, o.name, Boolean(o.locked), held(o)]));

describe("family 6a, randomized (properties)", () => {
  it.each(SEEDS)("seed %i", async (seed) => {
    const random = rng(seed);
    const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
    app = await App.open([box("A", { x: -60 }), box("B", { x: -20 }), box("C", { x: 20 }), box("D", { x: 60 })]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(500);
    const start = digest(defs(await app.save()));
    const names = new Map<string, string>([["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"]]);
    const locked = new Set<string>();
    let renames = 0;
    for (let step = 0; step < STEPS; step += 1) {
      const ids = [...names.keys()];
      const id = pick(ids);
      const before = defs(await app.save());
      const lockedBefore = new Map(before.filter((o) => o.locked).map((o) => [o.id, held(o)]));
      // An edit the screen has not drawn, then at once (same tick) a tool.
      const edit = random();
      if (edit < 0.45) { const name = `${id}${++renames}`; app.rename(id, name); names.set(id, name); }
      else if (edit < 0.65) { app.setLocked(id, true); locked.add(id); }
      else if (edit < 0.8) { app.setLocked(id, false); locked.delete(id); }
      const target = pick(ids);
      app.select(target);
      const tool = pick(["add", "scale", "list", "sidebar", "plate", "mcp"] as const);
      if (tool === "add") h().addShape(toolbarShapeAssets.find((entry) => entry.id === "box"));
      if (tool === "scale") h().scalePercent([target], pick([80, 125]), "uniform");
      if (tool === "list") h().moveInList(target, pick([...ids, null as unknown as string]) ?? null);
      if (tool === "sidebar") app.send("objects.invoke", { op: "moveObjects", args: { ids: [target], beforeId: pick(ids) } });
      if (tool === "plate") h().toPlate(-1);
      if (tool === "mcp") await app.mcp("update_object", { id: target, width: pick([16, 24]) });
      await app.settle(500);
      const after = defs(await app.save());
      // (1) every accepted rename is there.
      for (const [objectId, name] of names) expect(after.find((o) => o.id === objectId)?.name, `seed ${seed} step ${step} ${tool}`).toBe(name);
      // (2) locked (as accepted before the tool) is held.
      for (const objectId of locked) {
        const was = lockedBefore.get(objectId) ?? held(before.find((o) => o.id === objectId));
        expect(held(after.find((o) => o.id === objectId)), `seed ${seed} step ${step} ${tool} locked ${objectId}`).toBe(was);
      }
      // Added boxes join the run as ordinary objects (named as made).
      for (const o of after) if (!names.has(o.id)) names.set(o.id, o.name);
    }
    // (3) Undo walks back to the start exactly.
    for (let i = 0; i < STEPS * 3 + 4; i += 1) await app.undo();
    expect(digest(defs(await app.save())), `seed ${seed} undo to start`).toBe(start);
  });
});
