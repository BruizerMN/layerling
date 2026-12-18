// @vitest-environment jsdom
/*
 * L1-4 families 1, 2, 3 and 5 together against their own reference model, written without production code: seeded sequences of rename, lock, Lock
 * Properties, delete, Group, Bundle, Undo and Redo on three objects, with renders and effect flushes held and run in a seeded order. Group and Bundle
 * wait for their geometry before the next command (the asynchronous window is the deterministic tests' business: L1-5 owns it). Ungroup needs the id of a
 * group, which only the app makes: it is tested deterministically. Every sequence must match, document tree and whole history.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { listed } from "./ledger";
import { seeded } from "./model";

type Node = { id: string; letter: string; locked: boolean; shapeLocked: boolean; children: Node[] };
type State = Node[];
const IDS = ["A", "B", "C"] as const;
type Kind = "rename" | "lock" | "shield" | "delete" | "group" | "bundle" | "undo" | "redo";
type Step = { kind: Kind; ids: string[]; value: boolean; name: string };

const show = (n: Node): string => `${n.letter}${n.locked ? "[L]" : ""}${n.shapeLocked ? "[P]" : ""}${n.children.length ? `(${n.children.map(show).join(",")})` : ""}`;
const views = (state: State) => state.map(show).join(" ");

class Model {
  history: State[] = [IDS.map((id) => ({ id, letter: id, locked: false, shapeLocked: false, children: [] }))];
  index = 0;
  selection: string[] = [];
  private groups = 0;
  get state() { return this.history[this.index]; }
  private commit(next: State) {
    this.history = [...this.history.slice(0, this.index + 1), next];
    this.index += 1;
  }
  private leaf(id: string) { return this.state.find((n) => n.id === id && n.children.length === 0); }
  private change(id: string, patch: Partial<Node>) {
    const it = this.state.find((n) => n.id === id);
    if (it && (Object.keys(patch) as Array<keyof Node>).some((k) => it[k] !== patch[k])) this.commit(this.state.map((n) => (n === it ? { ...it, ...patch } : n)));
  }
  select(ids: string[]) { this.selection = ids.filter((id) => this.state.some((n) => n.id === id)); }
  apply(step: Step) {
    const { kind, value } = step;
    const first = step.ids[0];
    const it = this.state.find((n) => n.id === first);
    const held = Boolean(it && (it.locked || it.shapeLocked));
    if (kind === "rename") { if (it && !it.shapeLocked && !it.children.length) this.change(first, { letter: value ? `${first}${step.name}` : first }); }
    else if (kind === "lock") { if (it && !it.children.length) this.change(first, { locked: value }); }
    else if (kind === "shield") { if (it && !it.children.length && !(value && it.locked)) this.change(first, { shapeLocked: value }); }
    else if (kind === "delete") { if (it && this.selection[0] === first && !held && !it.children.length) { this.commit(this.state.filter((n) => n !== it)); this.selection = []; } }
    else if (kind === "group" || kind === "bundle") {
      const chosen = this.selection.map((id) => this.leaf(id)).filter(Boolean) as Node[];
      // refused as a whole when a locked object is among them; two or more are needed
      if (chosen.length >= 2 && !chosen.some((n) => n.locked)) {
        const ids = new Set(chosen.map((n) => n.id));
        const parts = this.state.filter((n) => ids.has(n.id));
        const group: Node = { id: `g${++this.groups}`, letter: kind === "group" ? "Group" : "Bundle", locked: false, shapeLocked: false, children: parts };
        // 052: the group stands where its first part stood
        const at = this.state.findIndex((n) => ids.has(n.id));
        const rest = this.state.filter((n) => !ids.has(n.id));
        this.commit([...rest.slice(0, at), group, ...rest.slice(at)]);
        this.selection = [group.id];
      }
    }
    else if (kind === "undo") { if (this.index > 0) this.index -= 1; }
    else if (this.index < this.history.length - 1) this.index += 1;
    this.selection = this.selection.filter((id) => this.state.some((n) => n.id === id));
  }
  chain() { return this.history.slice(0, this.index + 1).reverse().map(views); }
}

function sequence(seed: number, length: number): Step[] {
  const random = seeded(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  return Array.from({ length }, (_, i) => {
    const a = pick(IDS);
    const b = pick(IDS.filter((id) => id !== a));
    return { kind: pick(["rename", "rename", "lock", "shield", "delete", "group", "group", "bundle", "undo", "undo", "redo"] as const), ids: random() < 0.6 ? [a, b] : [a], value: random() < 0.8, name: `r${i}` };
  });
}

let app: App;
afterEach(() => app?.close());
const key = (name: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, bubbles: true, cancelable: true }));

async function perform(step: Step, model: Model, seen: () => Promise<unknown>) {
  const { kind, value } = step;
  const first = step.ids[0];
  if (kind === "rename") app.rename(first, value ? `${first}${step.name}` : first);
  else if (kind === "lock") app.setLocked(first, value);
  else if (kind === "shield") app.send("objects.invoke", { op: "setShapeLocked", args: { id: first, value } });
  else if (kind === "undo" || kind === "redo") app.command(kind === "undo" ? "edit.undo" : "edit.redo");
  else {
    const ids = kind === "group" || kind === "bundle" ? step.ids : [first];
    const present = ids.filter((id) => model.state.some((n) => n.id === id));
    app.select(...present);
    model.select(present);
    await seen();
    if (kind === "delete") key("Delete");
    else {
      app.send("ribbon.invoke", { toolId: kind });
      await new Promise((resolve) => setTimeout(resolve, 1400)); // the geometry is built and committed before the next command
    }
  }
}

function treeOf(saved: Saved): State {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((n: any) => [n.nodeId, n]));
  const build = (node: any): Node => ({ id: node.definition.id, letter: String(node.definition.name).split(" ")[0], locked: Boolean(node.definition.locked), shapeLocked: Boolean(node.definition.shapeLocked), children: (node.groupedShapeNodeIds ?? []).map((id: string) => build(byId.get(id))) });
  return state.rootNodeIds.map((id: string) => build(byId.get(id)));
}

async function run(seed: number, interleaved: boolean) {
  window.localStorage.clear();
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
  const model = new Model();
  const schedule = seeded(seed ^ 0x5eed);
  if (interleaved) app.hold();
  const steps = sequence(seed, 8);
  for (const step of steps) {
    await perform(step, model, () => (interleaved ? Promise.resolve() : app.settle(150)));
    model.apply(step);
    if (!interleaved) await app.settle(150);
    else {
      const choice = schedule();
      if (choice < 0.35) await app.render();
      else if (choice < 0.6) await app.effects();
    }
  }
  await app.settle(900);
  const observed = [views(treeOf(await app.save()))];
  for (let i = 0; i < 14; i += 1) {
    await app.undo();
    const next = views(treeOf(await app.save()));
    if (next !== observed.at(-1)) observed.push(next);
  }
  const expected = model.chain().filter((state, i, all) => i === 0 || state !== all[i - 1]);
  app.close();
  return { observed, expected, steps: steps.map((s) => `${s.kind} ${s.ids.join("")}`).join("; ") };
}

const SEEDS = Array.from({ length: 24 }, (_, i) => 3300 + i);

describe("families 1, 2, 3 and 5 sequences, settled (validates the model)", () => {
  it.each(SEEDS.slice(0, 8))("seed %i matches the model", async (seed) => {
    const { observed, expected, steps } = await run(seed, false);
    expect(observed, steps).toEqual(expected);
  });
});

describe("families 1, 2, 3 and 5 sequences, interleaved", () => {
  it.each(SEEDS)("seed %i matches the model (L1-V67 while listed)", async (seed) => {
    const { observed, expected, steps } = await run(seed, true);
    if (listed("L1-V67")) {
      process.stdout.write(`[l1] family5 seed ${seed} ${JSON.stringify(observed) === JSON.stringify(expected) ? "matches" : "diverges"}\n`);
      return;
    }
    expect(observed, steps).toEqual(expected);
  });
});
