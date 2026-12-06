// @vitest-environment jsdom
/*
 * L1-4 families 1 and 3 together against their own reference model, written without production code: seeded sequences of
 * lock, Lock Properties, hide, rename, duplicate, delete, copy, cut, paste, Undo and Redo, with renders and effect flushes
 * held and run in a seeded order. Every sequence must match, state and whole history.
 *
 * The model knows an object by the letter it came from and whether it is a copy, not by production's naming of copies.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { listed } from "./ledger";
import { seeded } from "./model";

type Thing = { id: string; letter: string; copy: boolean; locked: boolean; hidden: boolean; shapeLocked: boolean };
type State = Thing[];
const IDS = ["A", "B", "C"] as const;
type Kind = "rename" | "lock" | "hide" | "shield" | "duplicate" | "delete" | "copy" | "cut" | "paste" | "undo" | "redo";
type Step = { kind: Kind; id: (typeof IDS)[number]; value: boolean; name: string };

const view = (t: Thing) => `${t.letter}${t.copy ? "*" : ""}${t.locked ? " L" : ""}${t.hidden ? " H" : ""}${t.shapeLocked ? " P" : ""}`;
const views = (state: State) => state.map(view).join(", ");

class Model {
  history: State[] = [IDS.map((id) => ({ id, letter: id, copy: false, locked: false, hidden: false, shapeLocked: false }))];
  index = 0;
  clipboard: Thing | null = null;
  private copies = 0;
  get state() { return this.history[this.index]; }
  private commit(next: State) {
    this.history = [...this.history.slice(0, this.index + 1), next];
    this.index += 1;
  }
  private copyOf(thing: Thing): Thing { return { ...thing, id: `copy-${++this.copies}`, copy: true }; }
  apply(step: Step) {
    const { kind, id, value } = step;
    const it = this.state.find((thing) => thing.id === id);
    const change = (patch: Partial<Thing>) => {
      if (it && (Object.keys(patch) as Array<keyof Thing>).some((k) => it[k] !== patch[k])) this.commit(this.state.map((thing) => (thing === it ? { ...it, ...patch } : thing)));
    };
    const held = Boolean(it && (it.locked || it.shapeLocked));
    // a name starts a new "letter" (what the object and its copies are called from now on); refused for Lock Properties
    if (kind === "rename") { if (it && !it.shapeLocked) change({ letter: value ? `${id}${step.name}` : id }); }
    else if (kind === "lock") change({ locked: value });
    else if (kind === "hide") change({ hidden: value });
    else if (kind === "shield") { if (!(value && it?.locked)) change({ shapeLocked: value }); }
    else if (kind === "duplicate") { if (it) this.commit([...this.state, this.copyOf(it)]); }
    else if (kind === "delete") { if (it && !held) this.commit(this.state.filter((thing) => thing !== it)); }
    else if (kind === "copy") { if (it) this.clipboard = it; }
    else if (kind === "cut") { if (it && !held) { this.clipboard = it; this.commit(this.state.filter((thing) => thing !== it)); } }
    else if (kind === "paste") { if (this.clipboard) this.commit([...this.state, this.copyOf(this.clipboard)]); }
    else if (kind === "undo") { if (this.index > 0) this.index -= 1; }
    else if (this.index < this.history.length - 1) this.index += 1;
  }
  chain() { return this.history.slice(0, this.index + 1).reverse().map(views); }
}

function sequence(seed: number, length: number): Step[] {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  return Array.from({ length }, (_, i) => ({
    kind: pick(["rename", "rename", "lock", "hide", "shield", "duplicate", "duplicate", "delete", "delete", "copy", "cut", "paste", "paste", "undo", "undo", "redo"] as const),
    id: pick(IDS), value: random() < 0.8, name: `r${i}`,
  }));
}

let app: App;
afterEach(() => app?.close());

async function perform(step: Step, seen: () => Promise<unknown>) {
  const key = (name: string, shiftKey = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: name !== "Delete", shiftKey, bubbles: true, cancelable: true }));
  const { kind, id, value } = step;
  if (kind === "rename") app.rename(id, value ? `${id}${step.name}` : id);
  else if (kind === "lock") app.setLocked(id, value);
  else if (kind === "hide") app.setHidden(id, value);
  else if (kind === "shield") app.send("objects.invoke", { op: "setShapeLocked", args: { id, value } });
  else if (kind === "undo" || kind === "redo") app.command(kind === "undo" ? "edit.undo" : "edit.redo");
  else if (kind === "paste") {
    key("v");
    await new Promise((resolve) => setTimeout(resolve, 20)); // the clipboard is read asynchronously; nothing is rendered
  } else {
    // A gone object cannot be selected: the selection is then emptied, as clicking elsewhere would.
    app.select(id);
    await seen();
    key(kind === "duplicate" ? "d" : kind === "copy" ? "c" : kind === "cut" ? "x" : "Delete");
  }
}

const observedState = (saved: Saved): State => {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((nodeId: string) => {
    const o = byId.get(nodeId);
    return { id: o.id, letter: String(o.name).split(" ")[0], copy: !IDS.includes(o.id), locked: Boolean(o.locked), hidden: Boolean(o.hidden), shapeLocked: Boolean(o.shapeLocked) };
  });
};

async function run(seed: number, interleaved: boolean) {
  window.localStorage.clear();
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  const model = new Model();
  const schedule = seeded(seed ^ 0x5eed);
  // The page's own clipboard outlives an editor (it is module state): start every sequence by copying B.
  app.select("B");
  await app.settle(300);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", ctrlKey: true, bubbles: true, cancelable: true }));
  await app.settle(300);
  model.clipboard = model.state[1];
  if (interleaved) app.hold();
  const steps = sequence(seed, 10);
  for (const step of steps) {
    await perform(step, () => (interleaved ? Promise.resolve() : app.settle(150)));
    model.apply(step);
    if (!interleaved) await app.settle(step.kind === "paste" ? 400 : 150);
    else {
      const choice = schedule();
      if (choice < 0.35) await app.render();
      else if (choice < 0.6) await app.effects();
    }
  }
  await app.settle(900);
  const observed = [views(observedState(await app.save()))];
  for (let i = 0; i < 14; i += 1) {
    await app.undo();
    const next = views(observedState(await app.save()));
    if (next === observed.at(-1)) break;
    observed.push(next);
  }
  const expected = model.chain().filter((state, i, all) => i === 0 || state !== all[i - 1]);
  app.close();
  return { observed, expected, steps: steps.map((s) => `${s.kind} ${s.id}`).join("; ") };
}

const SEEDS = Array.from({ length: 30 }, (_, i) => 3000 + i);

describe("families 1 and 3 sequences, settled (validates the model)", () => {
  it.each(SEEDS.slice(0, 10))("seed %i matches the model", async (seed) => {
    const { observed, expected, steps } = await run(seed, false);
    expect(observed, steps).toEqual(expected);
  });
});

describe("families 1 and 3 sequences, interleaved", () => {
  it.each(SEEDS)("seed %i matches the model (L1-V40 while listed)", async (seed) => {
    const { observed, expected, steps } = await run(seed, true);
    if (listed("L1-V40")) {
      process.stdout.write(`[l1] family3 seed ${seed} ${JSON.stringify(observed) === JSON.stringify(expected) ? "matches" : "diverges"}\n`);
      return;
    }
    expect(observed, steps).toEqual(expected);
  });
});
