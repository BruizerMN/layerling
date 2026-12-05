/*
 * What the document SHOULD be, written without any production code: objects in order, a history of whole states, an index,
 * and a revision that only ever goes up. One accepted change is one history step; Undo and Redo move the index and are
 * themselves new revisions.
 */
export type ModelObject = { id: string; name: string; locked: boolean; hidden: boolean };
export type ModelState = ModelObject[];

export type Op =
  | { op: "rename"; id: string; name: string }
  | { op: "lock"; id: string; value: boolean }
  | { op: "hide"; id: string; value: boolean }
  | { op: "delete"; id: string }
  | { op: "undo" }
  | { op: "redo" };

export class Model {
  private history: ModelState[];
  private index = 0;
  revision = 0;

  constructor(ids: readonly string[]) {
    this.history = [ids.map((id) => ({ id, name: id, locked: false, hidden: false }))];
  }

  get state(): ModelState { return this.history[this.index]; }

  private commit(next: ModelState) {
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.history = [...this.history.slice(0, this.index + 1), next];
    this.index += 1;
    this.revision += 1;
  }

  private change(id: string, patch: Partial<ModelObject>) {
    this.commit(this.state.map((object) => (object.id === id ? { ...object, ...patch } : object)));
  }

  apply(step: Op) {
    switch (step.op) {
      case "rename": this.change(step.id, { name: step.name }); break;
      case "lock": this.change(step.id, { locked: step.value }); break;
      case "hide": this.change(step.id, { hidden: step.value }); break;
      case "delete": if (!this.state.find((object) => object.id === step.id)?.locked) this.commit(this.state.filter((object) => object.id !== step.id)); break;
      case "undo": if (this.index > 0) { this.index -= 1; this.revision += 1; } break;
      case "redo": if (this.index < this.history.length - 1) { this.index += 1; this.revision += 1; } break;
    }
  }

  /** The states a person reaches by undoing from here, newest first, without repeats. */
  undoChain(): ModelState[] {
    return this.history.slice(0, this.index + 1).reverse();
  }
}

/** mulberry32: the same seed gives the same sequence everywhere. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sequence of edits over objects A, B, C that is meaningful in the model at every step. */
export function sequence(seed: number, length: number): Op[] {
  const random = seeded(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const model = new Model(["A", "B", "C"]);
  const out: Op[] = [];
  for (let i = 0; out.length < length; i += 1) {
    const present = model.state.map((object) => object.id);
    const id = pick(present);
    if (!id) { out.push({ op: "undo" }); model.apply({ op: "undo" }); continue; }
    const object = model.state.find((entry) => entry.id === id)!;
    const kind = pick(["rename", "rename", "lock", "hide", "delete", "undo", "redo"] as const);
    const step: Op =
      kind === "rename" ? { op: "rename", id, name: `${id}${i}` }
      : kind === "lock" ? { op: "lock", id, value: !object.locked }
      : kind === "hide" ? { op: "hide", id, value: !object.hidden }
      : kind === "delete" ? { op: "delete", id }
      : { op: kind };
    out.push(step);
    model.apply(step);
  }
  return out;
}
