import { describe, expect, it } from "vitest";
import {
  amendCurrentEntry,
  appendEditorHistorySnapshot,
  editorHistoryEntry,
  finishesHistoryStep,
  markHistoryStep,
  restorationOf,
  withPlateLayout,
  type EditorHistoryEntry,
} from "@/lib/editorHistory";
import { canonicalizeChanged } from "@/lib/document/canonicalOnce";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * L1-6a (P20): the history module's half of the history transactions.
 *  - A command that FINISHES a step by amending it (keep parts, the thread recut, Add to group after Take out) names the step when it starts
 *    (`markHistoryStep`) and may amend it only while that step is still the current AND the newest one (`finishesHistoryStep`). A step added, an Undo, a
 *    Redo, a branch, another history (a group editing session, a document opened) all end that. A rewrite of the step that is not a new step (the
 *    selection it records, the plate layout stamped on it) does not.
 *  - The hollowed-body rebuild NORMALIZES the current step: it replaces it in place (`amendCurrentEntry`) only if that step records the body exactly as the
 *    rebuild read it, keeping when the step was made and its plate layout (before: the rewrite dropped the plate layout, so Redo to that step left the plates
 *    as they were: L1-V90).
 *  - `restorationOf`: what Undo and Redo write, from the entry alone (one function for both directions).
 * The randomized corpus checks `finishesHistoryStep` against an independent model that knows each step by a serial number.
 */

const box = (id: string, x = 0, extra: Partial<WorkplaneShape> = {}): WorkplaneShape => canonicalizeChanged({ id, name: id, kind: "box", color: "#cc4433", x, z: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0, ...extra } as WorkplaneShape);
const entryOf = (shapes: WorkplaneShape[], selected: string[] = [], at?: number) => editorHistoryEntry(shapes, selected, [], undefined, at);

describe("finishing a step: markHistoryStep / finishesHistoryStep", () => {
  const start = () => {
    let entries: EditorHistoryEntry[] = [entryOf([box("A")], [], 1)];
    let index = 0;
    const step = (x: number, at: number) => {
      const result = appendEditorHistorySnapshot(entries, index, entryOf([box("A", x)], ["A"]), "unlimited", at);
      entries = result.entries; index = result.index;
    };
    return { step, get: () => ({ entries, index }), set: (e: EditorHistoryEntry[], i: number) => { entries = e; index = i; } };
  };

  it("the step just made, untouched: may be finished", () => {
    const h = start(); h.step(5, 2);
    const mark = markHistoryStep(h.get().entries, h.get().index)!;
    expect(finishesHistoryStep(mark, h.get().entries, h.get().index)).toBe(true);
  });
  it("a selection-only rewrite of the step is the same step", () => {
    const h = start(); h.step(5, 2);
    const mark = markHistoryStep(h.get().entries, h.get().index)!;
    const { entries, index } = h.get();
    const rewritten = appendEditorHistorySnapshot(entries, index, entryOf([box("A", 5)], []), "unlimited", 3);
    expect(rewritten.changed).toBe(false);
    expect(rewritten.entries[index]).not.toBe(entries[index]);
    expect(finishesHistoryStep(mark, rewritten.entries, rewritten.index)).toBe(true);
  });
  it("a plate layout stamped on the step is the same step", () => {
    const h = start(); h.step(5, 2);
    const mark = markHistoryStep(h.get().entries, h.get().index)!;
    const { entries, index } = h.get();
    const stamped = entries.map((entry, at) => (at === index ? withPlateLayout(entry, { plates: [""], width: 200 }) : entry));
    expect(finishesHistoryStep(mark, stamped, index)).toBe(true);
  });
  it("a step added after it ends it (it is no longer the newest)", () => {
    const h = start(); h.step(5, 2);
    const mark = markHistoryStep(h.get().entries, h.get().index)!;
    h.step(9, 3);
    expect(finishesHistoryStep(mark, h.get().entries, h.get().index)).toBe(false);
  });
  it("an Undo of a later step leaves it current but not the newest: ended (an amendment would throw the Redo away)", () => {
    const h = start(); h.step(5, 2);
    const mark = markHistoryStep(h.get().entries, h.get().index)!;
    h.step(9, 3);
    expect(finishesHistoryStep(mark, h.get().entries, h.get().index - 1)).toBe(false);
  });
  it("an Undo of the step itself ends it; a Redo back to it, with nothing else done, is the same step again", () => {
    const h = start(); h.step(5, 2);
    const { entries, index } = h.get();
    const mark = markHistoryStep(entries, index)!;
    expect(finishesHistoryStep(mark, entries, index - 1)).toBe(false);
    expect(finishesHistoryStep(mark, entries, index)).toBe(true);
  });
  it("a branch (Undo, then another step) replaces it: ended, even at the same position", () => {
    const h = start(); h.step(5, 2);
    const mark = markHistoryStep(h.get().entries, h.get().index)!;
    h.set(h.get().entries, 0);
    h.step(7, 4);
    expect(h.get().index).toBe(mark.index);
    expect(h.get().entries.length).toBe(mark.length);
    expect(finishesHistoryStep(mark, h.get().entries, h.get().index)).toBe(false);
  });
  it("another history (a group editing session's, a document opened) ends it", () => {
    const h = start(); h.step(5, 2);
    const mark = markHistoryStep(h.get().entries, h.get().index)!;
    expect(finishesHistoryStep(mark, [entryOf([box("A", 5)], ["A"], 99)], 0)).toBe(false);
    expect(finishesHistoryStep(mark, [], 0)).toBe(false);
  });
  it("a step that was not the newest when it was marked can never be finished", () => {
    const h = start(); h.step(5, 2); h.step(9, 3);
    const mark = markHistoryStep(h.get().entries, 1)!;
    expect(finishesHistoryStep(mark, h.get().entries, 1)).toBe(false);
  });
});

describe("finishesHistoryStep against an independent model (randomized interleavings)", () => {
  // A seeded generator (mulberry32), so a failing seed can be run again.
  const random = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let seed = 9400; seed < 9416; seed += 1) {
    it(`seed ${seed}`, () => {
      const next = random(seed);
      // The model: the history as serial numbers of steps, and where it stands. A step is ONE serial for its whole life; a rewrite keeps it.
      let serial = 1;
      let model = { steps: [1], index: 0 };
      let entries: EditorHistoryEntry[] = [entryOf([box("A")], [], 1)];
      let index = 0;
      let clock = 10;
      let marked: { mark: ReturnType<typeof markHistoryStep>; serial: number; newest: boolean } | null = null;
      const log: string[] = [];
      for (let move = 0; move < 60; move += 1) {
        const roll = next();
        if (roll < 0.3) {
          // A new step (a different x each time, so a fingerprint is never repeated by chance).
          clock += 1;
          const result = appendEditorHistorySnapshot(entries, index, entryOf([box("A", 1000 + clock)], ["A"]), "unlimited", clock);
          entries = result.entries; index = result.index;
          serial += 1;
          model = { steps: [...model.steps.slice(0, model.index + 1), serial], index: model.index + 1 };
          log.push("step");
        } else if (roll < 0.45 && index > 0) {
          index -= 1; model.index -= 1; log.push("undo");
        } else if (roll < 0.6 && index < entries.length - 1) {
          index += 1; model.index += 1; log.push("redo");
        } else if (roll < 0.7) {
          // A selection-only change: the same step, rewritten.
          const current = entries[index];
          const result = appendEditorHistorySnapshot(entries, index, { ...current, selectedIds: current.selectedIds.length ? [] : current.shapes.map((shape) => shape.id) }, "unlimited", clock);
          entries = result.entries; index = result.index; log.push("select");
        } else if (roll < 0.8) {
          marked = { mark: markHistoryStep(entries, index), serial: model.steps[model.index], newest: model.index === model.steps.length - 1 };
          log.push("mark");
        } else if (marked) {
          const expected = marked.newest && model.steps[model.index] === marked.serial && model.index === model.steps.length - 1;
          expect(finishesHistoryStep(marked.mark!, entries, index), `seed ${seed}: ${log.join(" ")}`).toBe(expected);
          log.push(`judge=${expected}`);
        }
      }
    });
  }
});

describe("normalizing the current step: amendCurrentEntry (the hollowed-body rebuild)", () => {
  const history = () => {
    const stale = box("S", 0, { height: 30 });
    const e0 = entryOf([box("S", 0)], [], 1);
    const e1 = withPlateLayout(entryOf([stale, box("T", 40)], ["S"], 2), { plates: ["", "Second"], width: 180 });
    const e2 = withPlateLayout(entryOf([stale, box("T", 44)], ["T"], 3), { plates: ["", "Second"], width: 180 });
    return { stale, entries: [e0, e1, e2] };
  };
  const rebuiltOf = (stale: WorkplaneShape) => canonicalizeChanged({ ...stale, importedMesh: { positions: [0, 0, 0], triangleCount: 1 } } as unknown as WorkplaneShape);

  it("replaces the current step in place: when it was made, its plate layout and its selection are kept; every other entry is the same object", () => {
    const { stale, entries } = history();
    const next = amendCurrentEntry(entries, 1, stale, (entry) => entryOf(entry.shapes.map((shape) => (shape.id === "S" ? rebuiltOf(stale) : shape)), entry.selectedIds));
    expect(next).not.toBeNull();
    expect(next![1].shapes.find((shape) => shape.id === "S")!.importedMesh).toBeTruthy();
    expect(next![1].at).toBe(2);
    expect(next![1].plateLayout).toEqual({ plates: ["", "Second"], width: 180 });
    expect(next![1].selectedIds).toEqual(["S"]);
    expect(next![0]).toBe(entries[0]);
    expect(next![2]).toBe(entries[2]);
  });
  it("refuses when the current step does not record the body exactly as the rebuild read it", () => {
    const { entries } = history();
    const other = box("S", 0, { height: 31 });
    expect(amendCurrentEntry(entries, 1, other, (entry) => entry)).toBeNull();
    expect(amendCurrentEntry(entries, 0, box("S", 0, { height: 30 }), (entry) => entry)).toBeNull();
  });
});

describe("history entries share the document's canonical objects (A2: Undo and Redo bring back the step's own objects)", () => {
  it("an entry made from canonical objects holds those very objects", () => {
    const shapes = [box("A"), box("B", 30)];
    const entry = entryOf(shapes);
    expect(entry.shapes[0]).toBe(shapes[0]);
    expect(entry.shapes[1]).toBe(shapes[1]);
  });
  it("a shape not yet canonical is canonicalized once, and the result is canonical from then on", () => {
    const raw = { id: "R", name: "R", kind: "cylinder", color: "#fff", x: 0, z: 0, size: 10, width: 10, depth: 14, height: 5, rotation: 0 } as WorkplaneShape;
    const entry = entryOf([raw]);
    expect(entry.shapes[0]).not.toBe(raw);
    expect(entry.shapes[0].depth).toBe(entry.shapes[0].width);
    expect(canonicalizeChanged(entry.shapes[0])).toBe(entry.shapes[0]);
  });
  it("the fingerprint is the same as before (canonicalizing a canonical shape again changes nothing)", () => {
    const raw = [{ id: "R", name: "R", kind: "cylinder", color: "#fff", x: 0.1, z: 0, size: 10, width: 10, depth: 14, height: 5, rotation: 370 } as WorkplaneShape];
    expect(entryOf(raw).fingerprint).toBe(editorHistoryEntry(raw.map(canonicalizeShape).map(canonicalizeShape), []).fingerprint);
  });
});

describe("restorationOf: what Undo and Redo write, from the entry alone", () => {
  const e0 = editorHistoryEntry([box("A")], ["A"], [], undefined, 1);
  const e1 = withPlateLayout(editorHistoryEntry([box("A", 10), box("B")], ["B", "gone"], [{ id: "n1", text: "hi", x: 0, y: 0, z: 0 } as never], undefined, 2), { plates: ["", ""], width: 150 });
  it("Undo: the entry before, its own objects; the membership changes of the step undone", () => {
    const plan = restorationOf([e0, e1], 1, 0);
    expect(plan.index).toBe(0);
    expect(plan.shapes[0]).toBe(e0.shapes[0]);
    expect(plan.selectedIds).toEqual(["A"]);
    expect(plan.membership).toEqual({ entry: e1, direction: "undo" });
    expect(plan.plateLayout).toBeUndefined();
  });
  it("Redo: the entry after, its plates, its selection (only objects it holds), its notes; the membership changes of the step redone", () => {
    const plan = restorationOf([e0, e1], 0, 1);
    expect(plan.shapes.map((shape) => shape.id)).toEqual(["A", "B"]);
    expect(plan.shapes[1]).toBe(e1.shapes[1]);
    expect(plan.selectedIds).toEqual(["B"]);
    expect(plan.notes.length).toBe(1);
    expect(plan.plateLayout).toEqual({ plates: ["", ""], width: 150 });
    expect(plan.membership).toEqual({ entry: e1, direction: "redo" });
    expect(plan.placementElevation).toBe(0);
  });
});
