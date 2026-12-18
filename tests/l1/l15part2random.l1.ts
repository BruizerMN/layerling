// @vitest-environment jsdom
/*
 * L1-5 part 2 (P19), randomized, with an INDEPENDENT MODEL: Group (the ribbon's path) while, during the worker's wait, one of: nothing, rename / move /
 * lock / delete an object that is NOT an operand, rename / move / lock / delete an OPERAND. The model knows nothing of tickets or fingerprints; it states
 * the policy: the edit made during the wait always stands; the group is made exactly when no operand changed or disappeared. After every step the saved
 * tree must equal the model; at the end Undo must walk back to the start exactly. Seeds are fixed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box, type Saved } from "./harness";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/geometryWorker", async (original) => {
  const actual = await original<typeof import("@/lib/geometryWorker")>();
  return {
    ...actual,
    buildGroupedShapeOffThread: async (...args: Parameters<typeof actual.buildGroupedShapeOffThread>) => {
      if (gate.wait) await gate.wait;
      return actual.buildGroupedShapeOffThread(...args);
    },
  };
});

let app: App;
afterEach(() => { gate.open?.(); gate.wait = null; app?.close(); });

const SEEDS = Array.from({ length: 16 }, (_, i) => 9300 + i);
const STEPS = 3;
const EVENTS = ["none", "renameOther", "moveOther", "lockOther", "deleteOther", "renameOperand", "moveOperand", "lockOperand", "deleteOperand"] as const;
function rng(seed: number) {
  let x = seed >>> 0;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; };
}
function stateOf(saved: Saved) {
  const d = saved.document;
  return d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
}
function tree(saved: Saved): string {
  const state = stateOf(saved);
  const byId = new Map<string, any>(state.nodes.map((n: any) => [n.nodeId, n]));
  const show = (node: any): string => {
    const kids = (node.groupedShapeNodeIds ?? []).map((id: string) => show(byId.get(id)));
    return `${String(node.definition.name).split(" ")[0]}${node.definition.locked ? "[L]" : ""}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return state.rootNodeIds.map((id: string) => show(byId.get(id))).join(" ");
}
const xs = async () => Object.fromEntries(stateOf(await app.save()).nodes.filter((n: any) => !n.parentNodeId).map((n: any) => [n.definition.id, n.definition.x]));

/** The independent model: the document in list order; a new group stands where its first operand stood (052). */
type Loose = { id: string; name: string; locked: boolean; x: number };
function modelTree(doc: (Loose | string)[]): string {
  return doc.map((o) => (typeof o === "string" ? o : `${o.name}${o.locked ? "[L]" : ""}`)).join(" ");
}

describe("L1-5 part 2 randomized: Group against an independent model", () => {
  it.each(SEEDS)("seed %i", async (seed) => {
    const random = rng(seed);
    const ids = ["A", "B", "C", "D", "E", "F"];
    app = await App.open(ids.map((id, i) => box(id, { x: i * 30 })));
    app.send("ribbon.native", { enabled: true });
    app.inspectorShown();
    await app.settle(500);
    let loose: Loose[] = ids.map((id, i) => ({ id, name: id, locked: false, x: i * 30 }));
    let doc: (Loose | string)[] = [...loose];
    const start = await app.save();
    expect(tree(start)).toBe(modelTree(doc));
    let steps = 0;
    for (let step = 1; step <= STEPS; step += 1) {
      const free = loose.filter((o) => !o.locked);
      if (free.length < 3) break;
      const pick = (from: Loose[]) => from[Math.floor(random() * from.length)];
      const a = pick(free);
      const b = pick(free.filter((o) => o !== a));
      const operands = loose.filter((o) => o === a || o === b);
      const others = loose.filter((o) => o !== a && o !== b);
      const drawn = EVENTS[Math.floor(random() * EVENTS.length)];
      // The edit made during the wait targets an object that is not locked: what Lock Object refuses is its own policy (family1-6, platesTx), not this model's.
      const unlockedOthers = others.filter((o) => !o.locked);
      const target = drawn.endsWith("Operand") ? pick(operands) : unlockedOthers.length ? pick(unlockedOthers) : undefined;
      const event = target || drawn === "none" ? drawn : "none";
      app.select(a.id, b.id);
      await app.settle(400);
      gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
      app.send("ribbon.invoke", { toolId: "group" });
      await app.settle(300);
      if (target && event.startsWith("rename")) { target.name = `${target.id}${step}`; app.rename(target.id, target.name); steps += 1; }
      if (target && event.startsWith("move")) { target.x += 5; app.inspector(target.id, "positionX", "setValue", { text: String(target.x) }); steps += 1; }
      if (target && event.startsWith("lock")) { target.locked = true; app.setLocked(target.id, true); steps += 1; }
      if (target && event.startsWith("delete")) { app.select(target.id); app.command("edit.delete"); loose = loose.filter((o) => o !== target); doc = doc.filter((o) => o !== target); steps += 1; }
      await app.settle(400);
      gate.open!();
      gate.wait = null;
      await app.settle(2500);
      // The policy: the group is made exactly when no operand changed or disappeared.
      if (event === "none" || event.endsWith("Other")) {
        const at = doc.findIndex((o) => typeof o !== "string" && operands.includes(o));
        const rest = doc.filter((o) => typeof o === "string" || !operands.includes(o));
        doc = [...rest.slice(0, at), `Group(${operands.map((o) => o.name).join(",")})`, ...rest.slice(at)];
        loose = loose.filter((o) => !operands.includes(o));
        steps += 1;
      }
      const label = `seed ${seed} step ${step} ${event} ${target?.id ?? ""} on ${a.id}+${b.id}`;
      expect(tree(await app.save()), label).toBe(modelTree(doc));
      const now = await xs();
      for (const o of loose) expect(now[o.id], `${label}: x of ${o.id}`).toBe(o.x);
    }
    for (let i = 0; i < steps + 2; i += 1) await app.undo();
    expect(tree(await app.save()), `seed ${seed} undo to start`).toBe(tree(start));
  });
});
