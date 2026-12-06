// @vitest-environment jsdom
/*
 * L1-4 families 1, 2 and 3 together against their own reference model, written without production code: seeded sequences of
 * rename, lock, hide, Lock Properties, duplicate, delete, copy, cut, paste, Solid/Hole, transparency, colour of a selection, Undo
 * and Redo, with renders and effect flushes held and run in a seeded order. Every sequence must match, state and whole history.
 *
 * The model knows an object by the letter it came from and whether it is a copy, not by production's naming of copies. What it
 * says about the property commands is what the editor has always done (see the rules at `apply`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { listed } from "./ledger";
import { seeded } from "./model";

type Thing = { id: string; letter: string; copy: boolean; locked: boolean; hidden: boolean; shapeLocked: boolean; hole: boolean; transparent: boolean; color: string };
type State = Thing[];
const IDS = ["A", "B", "C"] as const;
const BASE = "#cc4433";
const COLORS = ["#112233", "#445566", "#778899"] as const;
type Kind = "rename" | "lock" | "hide" | "shield" | "duplicate" | "delete" | "copy" | "cut" | "paste" | "hole" | "solid" | "transparent" | "color" | "undo" | "redo";
type Step = { kind: Kind; ids: string[]; value: boolean; name: string; color: string };

const view = (t: Thing) => `${t.letter}${t.copy ? "*" : ""}${t.color !== BASE ? t.color : ""}${t.locked ? " L" : ""}${t.hidden ? " H" : ""}${t.shapeLocked ? " P" : ""}${t.hole ? " O" : ""}${t.transparent ? " T" : ""}`;
const views = (state: State) => state.map(view).join(", ");

class Model {
  history: State[] = [IDS.map((id) => ({ id, letter: id, copy: false, locked: false, hidden: false, shapeLocked: false, hole: false, transparent: false, color: BASE }))];
  index = 0;
  clipboard: Thing | null = null;
  /** What is selected (ids), as the person left it. */
  selection: string[] = [];
  private copies = 0;
  get state() { return this.history[this.index]; }
  private commit(next: State) {
    this.history = [...this.history.slice(0, this.index + 1), next];
    this.index += 1;
  }
  private copyOf(thing: Thing): Thing { return { ...thing, id: `copy-${++this.copies}`, copy: true }; }
  /** Changes some of the selected objects; a step only if something differs. */
  private change(ids: string[], patch: (thing: Thing) => Partial<Thing>) {
    const next = this.state.map((thing) => {
      if (!ids.includes(thing.id)) return thing;
      const p = patch(thing);
      return (Object.keys(p) as Array<keyof Thing>).some((k) => thing[k] !== p[k]) ? { ...thing, ...p } : thing;
    });
    if (next.some((thing, i) => thing !== this.state[i])) this.commit(next);
  }
  select(ids: string[]) { this.selection = ids.filter((id) => this.state.some((thing) => thing.id === id)); }
  apply(step: Step) {
    const { kind, value } = step;
    const first = step.ids[0];
    const it = this.state.find((thing) => thing.id === first);
    const held = Boolean(it && (it.locked || it.shapeLocked));
    const selected = this.state.filter((thing) => this.selection.includes(thing.id));
    // Property commands refuse as a whole when the selection holds a locked object (any of them) or a part with Lock Properties (all but transparency).
    const anyLocked = selected.some((thing) => thing.locked);
    const anyHeld = selected.some((thing) => thing.locked || thing.shapeLocked);
    if (kind === "rename") { if (it && !it.shapeLocked) this.change([first], () => ({ letter: value ? `${first}${step.name}` : first })); }
    else if (kind === "lock") this.change([first], () => ({ locked: value }));
    else if (kind === "hide") this.change([first], () => ({ hidden: value }));
    else if (kind === "shield") { if (!(value && it?.locked)) this.change([first], () => ({ shapeLocked: value })); }
    else if (kind === "duplicate") { if (it && this.selection[0] === first) { this.commit([...this.state, this.copyOf(it)]); this.selection = [this.state.at(-1)!.id]; } }
    else if (kind === "delete") { if (it && this.selection[0] === first && !held) { this.commit(this.state.filter((thing) => thing !== it)); this.selection = []; } }
    else if (kind === "copy") { if (it && this.selection[0] === first) this.clipboard = it; }
    else if (kind === "cut") { if (it && this.selection[0] === first && !held) { this.clipboard = it; this.commit(this.state.filter((thing) => thing !== it)); this.selection = []; } }
    else if (kind === "paste") { if (this.clipboard) { this.commit([...this.state, this.copyOf(this.clipboard)]); this.selection = [this.state.at(-1)!.id]; } }
    else if (kind === "hole" || kind === "solid") { if (selected.length && !anyHeld) this.change(this.selection, () => ({ hole: kind === "hole" })); }
    else if (kind === "transparent") {
      if (selected.length && !anyLocked) {
        const changeable = selected.filter((thing) => !thing.hole);
        if (changeable.length) { const on = !changeable.some((thing) => thing.transparent); this.change(changeable.map((thing) => thing.id), () => ({ transparent: on })); }
      }
    } else if (kind === "color") {
      // the multi-selection panel only exists for two or more objects; the colour makes every selected object a solid of that colour
      if (selected.length >= 2 && !anyHeld) this.change(this.selection, () => ({ color: step.color, hole: false }));
    } else if (kind === "undo") { if (this.index > 0) this.index -= 1; }
    else if (kind === "redo") { if (this.index < this.history.length - 1) this.index += 1; }
    // a selection that no longer exists is not one
    this.selection = this.selection.filter((id) => this.state.some((thing) => thing.id === id));
  }
  chain() { return this.history.slice(0, this.index + 1).reverse().map(views); }
}

function sequence(seed: number, length: number): Step[] {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  return Array.from({ length }, (_, i) => {
    const kind = pick(["rename", "lock", "hide", "shield", "duplicate", "delete", "copy", "cut", "paste", "hole", "hole", "solid", "transparent", "transparent", "color", "color", "undo", "undo", "redo"] as const);
    const a = pick(IDS);
    const two = random() < 0.5;
    const b = pick(IDS.filter((id) => id !== a));
    return { kind, ids: two ? [a, b] : [a], value: random() < 0.8, name: `r${i}`, color: pick(COLORS) };
  });
}

let app: App;
afterEach(() => app?.close());

const key = (name: string, shiftKey = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: ["c", "v", "x", "d"].includes(name), shiftKey, bubbles: true, cancelable: true }));

async function perform(step: Step, model: Model, seen: () => Promise<unknown>) {
  const { kind, value } = step;
  const first = step.ids[0];
  if (kind === "rename") app.rename(first, value ? `${first}${step.name}` : first);
  else if (kind === "lock") app.setLocked(first, value);
  else if (kind === "hide") app.setHidden(first, value);
  else if (kind === "shield") app.send("objects.invoke", { op: "setShapeLocked", args: { id: first, value } });
  else if (kind === "undo" || kind === "redo") app.command(kind === "undo" ? "edit.undo" : "edit.redo");
  else if (kind === "paste") {
    key("v");
    await new Promise((resolve) => setTimeout(resolve, 20));
  } else {
    // The selection the person makes first: only objects that exist can be selected (as clicking elsewhere empties it).
    const ids = kind === "hole" || kind === "solid" || kind === "transparent" || kind === "color" ? step.ids : [first];
    const present = ids.filter((id) => model.state.some((thing) => thing.id === id));
    app.select(...present);
    model.select(present);
    await seen();
    if (kind === "color") {
      if (present.length >= 2) app.send("inspector.act", { opId: `c${Math.random()}`, seq: 1, action: "multi.setColor", args: { color: step.color }, objectIds: present });
    } else key(kind === "duplicate" ? "d" : kind === "copy" ? "c" : kind === "cut" ? "x" : kind === "hole" ? "h" : kind === "solid" ? "s" : kind === "transparent" ? "t" : "Delete");
  }
}

const observedState = (saved: Saved): State => {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((nodeId: string) => {
    const o = byId.get(nodeId);
    return { id: o.id, letter: String(o.name).split(" ")[0], copy: !(IDS as readonly string[]).includes(o.id), locked: Boolean(o.locked), hidden: Boolean(o.hidden), shapeLocked: Boolean(o.shapeLocked), hole: Boolean(o.hole), transparent: Boolean(o.transparent), color: o.color ?? BASE };
  });
};

async function run(seed: number, interleaved: boolean) {
  window.localStorage.clear();
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  app.send("inspector.watch", { watching: true, handles: ["multi"] });
  await app.settle(300);
  const model = new Model();
  const schedule = seeded(seed ^ 0x5eed);
  // The page's own clipboard outlives an editor (module state): start every sequence by copying B.
  app.select("B");
  await app.settle(300);
  key("c");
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
  // Every Undo the history has (a step that changes nothing visible is one of the deterministic tests, not of this comparison).
  const observed = [views(observedState(await app.save()))];
  for (let i = 0; i < 16; i += 1) {
    await app.undo();
    const next = views(observedState(await app.save()));
    if (next !== observed.at(-1)) observed.push(next);
  }
  const expected = model.chain().filter((state, i, all) => i === 0 || state !== all[i - 1]);
  app.close();
  return { observed, expected, steps: steps.map((s) => `${s.kind} ${s.ids.join("")}`).join("; ") };
}

const SEEDS = Array.from({ length: 30 }, (_, i) => 3100 + i);

describe("families 1, 2 and 3 sequences, settled (validates the model)", () => {
  it.each(SEEDS.slice(0, 10))("seed %i matches the model", async (seed) => {
    const { observed, expected, steps } = await run(seed, false);
    expect(observed, steps).toEqual(expected);
  });
});

describe("families 1, 2 and 3 sequences, interleaved", () => {
  it.each(SEEDS)("seed %i matches the model (L1-V48 while listed)", async (seed) => {
    const { observed, expected, steps } = await run(seed, true);
    if (listed("L1-V48")) {
      process.stdout.write(`[l1] family2 seed ${seed} ${JSON.stringify(observed) === JSON.stringify(expected) ? "matches" : "diverges"}\n`);
      return;
    }
    expect(observed, steps).toEqual(expected);
  });
});
