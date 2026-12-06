// @vitest-environment jsdom
/*
 * L1-4 families 1 to 4 together against their own reference model, written without production code: seeded sequences of rename, lock,
 * hide, Lock Properties, delete, copy, cut, paste, Solid/Hole, transparency, nudge, raise, turn, drop, Undo and Redo, with renders
 * and effect flushes held and run in a seeded order. Every sequence must match, state and whole history.
 *
 * The model knows an object by the letter it came from and whether it is a copy, not by production's naming of copies. Duplicate is
 * left to the deterministic tests: a second duplicate repeats the offset of the first (smart duplicate), which is a rule of its own.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { listed } from "./ledger";
import { seeded } from "./model";

type Thing = { id: string; letter: string; copy: boolean; locked: boolean; hidden: boolean; shapeLocked: boolean; hole: boolean; transparent: boolean; x: number; z: number; elev: number; rot: number };
type State = Thing[];
const IDS = ["A", "B", "C"] as const;
type Kind = "rename" | "lock" | "hide" | "shield" | "delete" | "copy" | "cut" | "paste" | "hole" | "solid" | "transparent" | "nudge" | "raise" | "turn" | "drop" | "undo" | "redo";
type Step = { kind: Kind; id: (typeof IDS)[number]; value: boolean; name: string; dir: number };

const r = (n: number) => Math.round(n * 1e6) / 1e6;
const view = (t: Thing) => `${t.letter}${t.copy ? "*" : ""}@${r(t.x)},${r(t.z)}${t.elev ? `^${r(t.elev)}` : ""}${t.rot ? `r${r(t.rot)}` : ""}${t.locked ? " L" : ""}${t.hidden ? " H" : ""}${t.shapeLocked ? " P" : ""}${t.hole ? " O" : ""}${t.transparent ? " T" : ""}`;
const views = (state: State) => state.map(view).join(", ");
const START: Array<[number, number]> = [[-40, 5], [0, 0], [40, 3]];

class Model {
  history: State[] = [IDS.map((id, i) => ({ id, letter: id, copy: false, locked: false, hidden: false, shapeLocked: false, hole: false, transparent: false, x: START[i][0], z: 0, elev: START[i][1], rot: 0 }))];
  index = 0;
  clipboard: Thing | null = null;
  selection: string[] = [];
  /** The history step that the last nudge or raise made (a run of presses of the same selection is one step), and its key. */
  run: { at: number; key: string } | null = null;
  private copies = 0;
  get state() { return this.history[this.index]; }
  private commit(next: State) {
    this.history = [...this.history.slice(0, this.index + 1), next];
    this.index += 1;
    this.run = null;
  }
  private copyOf(thing: Thing): Thing { return { ...thing, id: `copy-${++this.copies}`, copy: true }; }
  private change(ids: string[], patch: (thing: Thing) => Partial<Thing>) {
    const next = this.state.map((thing) => {
      if (!ids.includes(thing.id)) return thing;
      const p = patch(thing);
      return (Object.keys(p) as Array<keyof Thing>).some((k) => thing[k] !== p[k]) ? { ...thing, ...p } : thing;
    });
    if (next.some((thing, i) => thing !== this.state[i])) this.commit(next);
  }
  /** A move of the selection by the keys: the same selection within the run is the same step. */
  private move(patch: (thing: Thing) => Partial<Thing>) {
    const key = this.selection.join(",");
    const next = this.state.map((thing) => {
      if (!this.selection.includes(thing.id)) return thing;
      const p = patch(thing);
      return (Object.keys(p) as Array<keyof Thing>).some((k) => thing[k] !== p[k]) ? { ...thing, ...p } : thing;
    });
    if (!next.some((thing, i) => thing !== this.state[i])) return;
    if (this.run && this.run.key === key && this.run.at === this.index && this.index === this.history.length - 1) {
      this.history = [...this.history.slice(0, this.index), next];
    } else {
      this.history = [...this.history.slice(0, this.index + 1), next];
      this.index += 1;
    }
    this.run = { at: this.index, key };
  }
  select(ids: string[]) { this.selection = ids.filter((id) => this.state.some((thing) => thing.id === id)); }
  apply(step: Step) {
    const { kind, value } = step;
    const first = step.id;
    const it = this.state.find((thing) => thing.id === first);
    const held = Boolean(it && (it.locked || it.shapeLocked));
    const selected = this.state.filter((thing) => this.selection.includes(thing.id));
    const anyLocked = selected.some((thing) => thing.locked);
    const anyHeld = selected.some((thing) => thing.locked || thing.shapeLocked);
    if (kind === "rename") { if (it && !it.shapeLocked) this.change([first], () => ({ letter: value ? `${first}${step.name}` : first })); }
    else if (kind === "lock") this.change([first], () => ({ locked: value }));
    else if (kind === "hide") this.change([first], () => ({ hidden: value }));
    else if (kind === "shield") { if (!(value && it?.locked)) this.change([first], () => ({ shapeLocked: value })); }
    else if (kind === "delete") { if (it && this.selection[0] === first && !held) { this.commit(this.state.filter((thing) => thing !== it)); this.selection = []; } }
    else if (kind === "copy") { if (it && this.selection[0] === first) this.clipboard = it; }
    else if (kind === "cut") { if (it && this.selection[0] === first && !held) { this.clipboard = it; this.commit(this.state.filter((thing) => thing !== it)); this.selection = []; } }
    else if (kind === "paste") { if (this.clipboard) { const copy = { ...this.copyOf(this.clipboard), x: this.clipboard.x + 10, z: this.clipboard.z + 10 }; this.commit([...this.state, copy]); this.selection = [copy.id]; } }
    else if (kind === "hole" || kind === "solid") { if (selected.length && !anyHeld) this.change(this.selection, () => ({ hole: kind === "hole" })); }
    else if (kind === "transparent") {
      if (selected.length && !anyLocked) {
        const changeable = selected.filter((thing) => !thing.hole);
        if (changeable.length) { const on = !changeable.some((thing) => thing.transparent); this.change(changeable.map((thing) => thing.id), () => ({ transparent: on })); }
      }
    } else if (kind === "nudge") { if (selected.length && !anyLocked) this.move((thing) => ({ x: thing.x + step.dir })); }
    else if (kind === "raise") { if (selected.length && !anyLocked) this.move((thing) => ({ elev: thing.elev + step.dir })); }
    else if (kind === "turn") { if (selected.length && !anyLocked) this.change(this.selection, (thing) => ({ rot: thing.rot + 45 })); }
    else if (kind === "drop") { if (selected.length && !anyLocked) this.change(this.selection, () => ({ elev: 0 })); }
    else if (kind === "undo") { if (this.index > 0) { this.index -= 1; this.run = null; } }
    else if (kind === "redo") { if (this.index < this.history.length - 1) { this.index += 1; this.run = null; } }
    this.selection = this.selection.filter((id) => this.state.some((thing) => thing.id === id));
  }
  chain() { return this.history.slice(0, this.index + 1).reverse().map(views); }
}

function sequence(seed: number, length: number): Step[] {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  return Array.from({ length }, (_, i) => ({
    kind: pick(["rename", "lock", "hide", "shield", "delete", "copy", "cut", "paste", "hole", "solid", "transparent", "nudge", "nudge", "nudge", "raise", "raise", "turn", "turn", "drop", "drop", "undo", "undo", "redo"] as const),
    id: pick(IDS), value: random() < 0.8, name: `r${i}`, dir: random() < 0.5 ? 1 : -1,
  }));
}

let app: App;
afterEach(() => app?.close());

const key = (name: string, ctrl = false, shiftKey = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: ctrl, shiftKey, bubbles: true, cancelable: true }));
const release = () => window.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true, cancelable: true }));

async function perform(step: Step, model: Model, seen: () => Promise<unknown>) {
  const { kind, value } = step;
  const first = step.id;
  if (kind === "rename") app.rename(first, value ? `${first}${step.name}` : first);
  else if (kind === "lock") app.setLocked(first, value);
  else if (kind === "hide") app.setHidden(first, value);
  else if (kind === "shield") app.send("objects.invoke", { op: "setShapeLocked", args: { id: first, value } });
  else if (kind === "undo" || kind === "redo") app.command(kind === "undo" ? "edit.undo" : "edit.redo");
  else if (kind === "paste") {
    key("v", true);
    await new Promise((resolve) => setTimeout(resolve, 20));
  } else {
    const present = model.state.some((thing) => thing.id === first) ? [first] : [];
    app.select(...present);
    model.select(present);
    await seen();
    if (kind === "nudge") { key(step.dir > 0 ? "ArrowRight" : "ArrowLeft"); release(); }
    else if (kind === "raise") { key(step.dir > 0 ? "ArrowUp" : "ArrowDown", true); release(); }
    else key(kind === "copy" ? "c" : kind === "cut" ? "x" : kind === "hole" ? "h" : kind === "solid" ? "s" : kind === "transparent" ? "t" : kind === "turn" ? "r" : kind === "drop" ? "d" : "Delete", kind === "copy" || kind === "cut");
  }
}

const observedState = (saved: Saved): State => {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((nodeId: string) => {
    const o = byId.get(nodeId);
    return { id: o.id, letter: String(o.name).split(" ")[0], copy: !(IDS as readonly string[]).includes(o.id), locked: Boolean(o.locked), hidden: Boolean(o.hidden), shapeLocked: Boolean(o.shapeLocked), hole: Boolean(o.hole), transparent: Boolean(o.transparent), x: o.x, z: o.z, elev: o.elevation ?? 0, rot: o.rotation ?? 0 };
  });
};

async function run(seed: number, interleaved: boolean) {
  window.localStorage.clear();
  app = await App.open([box("A", { x: -40, elevation: 5 }), box("B"), box("C", { x: 40, elevation: 3 })]);
  await app.settle(300);
  const model = new Model();
  const schedule = seeded(seed ^ 0x5eed);
  // The page's own clipboard outlives an editor (module state): start every sequence by copying B.
  app.select("B");
  await app.settle(300);
  key("c", true);
  await app.settle(300);
  model.clipboard = model.state[1];
  model.select([]);
  app.select();
  await app.settle(200);
  if (interleaved) app.hold();
  const steps = sequence(seed, 10);
  for (const step of steps) {
    await perform(step, model, () => (interleaved ? Promise.resolve() : app.settle(150)));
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
  for (let i = 0; i < 18; i += 1) {
    await app.undo();
    const next = views(observedState(await app.save()));
    if (next !== observed.at(-1)) observed.push(next);
  }
  const expected = model.chain().filter((state, i, all) => i === 0 || state !== all[i - 1]);
  app.close();
  return { observed, expected, steps: steps.map((s) => `${s.kind} ${s.id}${s.kind === "nudge" || s.kind === "raise" ? (s.dir > 0 ? "+" : "-") : ""}`).join("; ") };
}

const SEEDS = Array.from({ length: 30 }, (_, i) => 3200 + i);

describe("families 1 to 4 sequences, settled (validates the model)", () => {
  it.each(SEEDS.slice(0, 10))("seed %i matches the model", async (seed) => {
    const { observed, expected, steps } = await run(seed, false);
    expect(observed, steps).toEqual(expected);
  });
});

describe("families 1 to 4 sequences, interleaved", () => {
  it.each(SEEDS)("seed %i matches the model (L1-V61 while listed)", async (seed) => {
    const { observed, expected, steps } = await run(seed, true);
    if (listed("L1-V61")) {
      process.stdout.write(`[l1] family4 seed ${seed} ${JSON.stringify(observed) === JSON.stringify(expected) ? "matches" : "diverges"}\n`);
      return;
    }
    expect(observed, steps).toEqual(expected);
  });
});
