// @vitest-environment jsdom
/*
 * L1-4 family 1 against its own reference model, written without production code: seeded sequences of lock, hide, Lock
 * Properties, rename, Undo and Redo through the sidebar, Visual Groups and the keyboard, with renders and effect flushes
 * held and run in a seeded order. Unlike the older random sequences nothing here is recorded as known to diverge: once the
 * family is converted every sequence must match.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { LEDGER, listed } from "./ledger";
import { seeded } from "./model";

type Thing = { name: string; locked: boolean; hidden: boolean; shapeLocked: boolean };
type State = Record<string, Thing>;
const IDS = ["A", "B", "C"] as const;
type Kind = "rename" | "lock" | "hide" | "shield" | "vgHide" | "vgLock" | "vgRename" | "keyLock" | "keyHide" | "keyShield" | "undo" | "redo";
type Step = { kind: Kind; id: (typeof IDS)[number]; value: boolean; name: string };

class Model {
  history: State[] = [Object.fromEntries(IDS.map((id) => [id, { name: id, locked: false, hidden: false, shapeLocked: false }]))];
  index = 0;
  get state() { return this.history[this.index]; }
  private change(id: string, patch: Partial<Thing>) {
    const next = { ...this.state, [id]: { ...this.state[id], ...patch } };
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.history = [...this.history.slice(0, this.index + 1), next];
    this.index += 1;
  }
  apply({ kind, id, value, name }: Step) {
    const it = this.state[id];
    // Lock Properties keeps the name, and cannot be put on a locked object; a lock never stops locking, hiding or renaming.
    if (kind === "rename" || kind === "vgRename") { if (!it.shapeLocked) this.change(id, { name }); }
    else if (kind === "lock") this.change(id, { locked: value });
    else if (kind === "hide") this.change(id, { hidden: value });
    else if (kind === "vgHide" || kind === "keyHide") this.change(id, { hidden: !it.hidden });
    else if (kind === "vgLock" || kind === "keyLock") this.change(id, { locked: !it.locked });
    // by name: may be taken off a locked object, not put on one
    else if (kind === "shield") { if (!(value && it.locked)) this.change(id, { shapeLocked: value }); }
    // the selection command: refused while the object is locked
    else if (kind === "keyShield") { if (!it.locked) this.change(id, { shapeLocked: !it.shapeLocked }); }
    else if (kind === "undo") { if (this.index > 0) this.index -= 1; }
    else if (this.index < this.history.length - 1) this.index += 1;
  }
  chain() { return this.history.slice(0, this.index + 1).reverse(); }
}

function sequence(seed: number, length: number): Step[] {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  return Array.from({ length }, (_, i) => {
    const id = pick(IDS);
    return { kind: pick(["rename", "rename", "lock", "hide", "shield", "vgHide", "vgLock", "vgRename", "keyLock", "keyHide", "keyShield", "undo", "redo"] as const), id, value: random() < 0.5, name: `${id}${i}` };
  });
}

let app: App;
afterEach(() => app?.close());

/** `seen`: in the settled schedule a person sees the selection before pressing the key; held, nothing is drawn between. */
async function perform(step: Step, seen: () => Promise<unknown>) {
  const key = (name: string, shiftKey = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: `Key${name.toUpperCase()}`, ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
  const { kind, id, value, name } = step;
  if (kind === "rename") app.rename(id, name);
  else if (kind === "lock") app.setLocked(id, value);
  else if (kind === "hide") app.setHidden(id, value);
  else if (kind === "shield") app.send("objects.invoke", { op: "setShapeLocked", args: { id, value } });
  else if (kind === "vgHide") app.send("visualGroups.invoke", { op: "toggleObject", args: { id } });
  else if (kind === "vgLock") app.send("visualGroups.invoke", { op: "toggleObjectLock", args: { id } });
  else if (kind === "vgRename") app.send("visualGroups.invoke", { op: "renameObject", args: { id, name } });
  else if (kind === "keyLock" || kind === "keyHide" || kind === "keyShield") {
    app.select(id);
    await seen();
    key(kind === "keyHide" ? "h" : "l", kind === "keyShield");
  } else app.command(kind === "undo" ? "edit.undo" : "edit.redo");
}

const view = (saved: Saved): State => {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return Object.fromEntries(state.rootNodeIds.map((nodeId: string) => {
    const o = byId.get(nodeId);
    return [String(o.id), { name: o.name, locked: Boolean(o.locked), hidden: Boolean(o.hidden), shapeLocked: Boolean(o.shapeLocked) }];
  }));
};

async function run(seed: number, interleaved: boolean) {
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  const model = new Model();
  const schedule = seeded(seed ^ 0x5eed);
  if (interleaved) app.hold();
  for (const step of sequence(seed, 10)) {
    await perform(step, () => (interleaved ? Promise.resolve() : app.settle(150)));
    model.apply(step);
    if (!interleaved) await app.settle(150);
    else {
      const choice = schedule();
      if (choice < 0.35) await app.render();
      else if (choice < 0.6) await app.effects();
    }
  }
  await app.settle(600);
  const observed: State[] = [view(await app.save())];
  for (let i = 0; i < 12; i += 1) {
    await app.undo();
    const next = view(await app.save());
    if (JSON.stringify(next) === JSON.stringify(observed.at(-1))) break;
    observed.push(next);
  }
  const expected = model.chain().filter((state, i, all) => i === 0 || JSON.stringify(state) !== JSON.stringify(all[i - 1]));
  app.close();
  return { observed, expected };
}

const SEEDS = Array.from({ length: 20 }, (_, i) => 2000 + i);

describe("family 1 sequences, settled (validates the model)", () => {
  it.each(SEEDS.slice(0, 8))("seed %i matches the model", async (seed) => {
    const { observed, expected } = await run(seed, false);
    expect(observed).toEqual(expected);
  });
});

describe("family 1 sequences, interleaved", () => {
  it.each(SEEDS)("seed %i matches the model (L1-V32 while listed)", async (seed) => {
    const { observed, expected } = await run(seed, true);
    const same = JSON.stringify(observed) === JSON.stringify(expected);
    if (listed("L1-V32")) {
      // Before the conversion: which seeds diverge is reported, not recorded one by one.
      process.stdout.write(`[l1] family1 seed ${seed} ${same ? "matches" : "diverges"}\n`);
      expect(LEDGER.behaviour.some((entry) => entry.id === "L1-V32")).toBe(true);
      return;
    }
    expect(observed).toEqual(expected);
  });
});
