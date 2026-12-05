import { describe, expect, it, vi } from "vitest";
import { DocumentStore, PERSISTENT_KEYS, type Commit, type DocumentState } from "@/lib/document/store";
import { appendEditorHistorySnapshot, editorHistoryEntry } from "@/lib/editorHistory";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { EMPTY_VISUAL_GROUPS } from "@/lib/visualGroups";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { Model, sequence, type Op } from "../l1/model";

/* L1-2a: the document store on its own, with no React, page or host. */

const box = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  canonicalizeShape({ id, name: id, kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra });

function initial(shapes = [box("A", { x: -40 }), box("B"), box("C", { x: 40 })]): DocumentState {
  return {
    shapes, notes: [], placementWorkplane: horizontalPlacementWorkplane(), placementElevation: 0, snapGrid: DEFAULT_SNAP_GRID,
    workspace: DEFAULT_WORKPLANE_WORKSPACE, assets: [], attachments: [], visualGroups: EMPTY_VISUAL_GROUPS,
    selectedIds: [], history: [editorHistoryEntry(shapes, [])], historyIndex: 0,
  };
}

const rename = (store: DocumentStore, id: string, name: string) => store.set("shapes", (shapes) => shapes.map((shape) => (shape.id === id ? canonicalizeShape({ ...shape, name }) : shape)));
const names = (store: DocumentStore) => store.state.shapes.map((shape) => shape.name);

describe("authority", () => {
  it("a write is visible to the very next reader, and an update function is given the value as it is", () => {
    const store = new DocumentStore(initial());
    rename(store, "A", "A1");
    rename(store, "B", "B1");
    rename(store, "C", "C1");
    expect(names(store)).toEqual(["A1", "B1", "C1"]);
    expect(store.revision).toBe(3);
  });

  it("a transaction shows nothing outside until it ends, shows its own writes inside, and counts once", () => {
    const store = new DocumentStore(initial());
    const commits: Commit[] = [];
    store.subscribe((commit) => commits.push(commit));
    store.transact("two renames", () => {
      rename(store, "A", "A1");
      expect(names(store)).toEqual(["A1", "B", "C"]);
      expect(store.getSnapshot().shapes.map((shape) => shape.name)).toEqual(["A", "B", "C"]);
      expect(commits).toHaveLength(0);
      store.transact("nested", () => rename(store, "B", "B1"));
      expect(commits).toHaveLength(0);
    });
    expect(commits.map((commit) => [commit.label, commit.revisionChanged])).toEqual([["two renames", true]]);
    expect(store.revision).toBe(1);
  });

  it("abort, or a thrown error, leaves everything exactly as it was, the history frames included", () => {
    const store = new DocumentStore(initial());
    const before = store.getSnapshot();
    const commits: Commit[] = [];
    store.subscribe((commit) => commits.push(commit));
    store.transact("refused", () => {
      store.set("notes", [{ id: "n", text: "t", x: 0, y: 0, z: 0 }]);
      store.pushHistoryFrame([before.history[0]], 0);
      store.transact("inner", () => store.abort());
      rename(store, "A", "after the abort");
    });
    expect(() => store.transact("throws", () => { rename(store, "B", "x"); throw new Error("boom"); })).toThrow("boom");
    expect(store.getSnapshot()).toBe(before);
    expect(store.stashedHistory).toBeNull();
    expect([store.revision, commits.length]).toEqual([0, 0]);
    rename(store, "A", "later");
    expect(names(store)[0]).toBe("later");
  });

  it("writing what is already there is no change: no commit, no revision", () => {
    const store = new DocumentStore(initial());
    const listener = vi.fn();
    store.subscribe(listener);
    store.set("shapes", (shapes) => shapes);
    store.set("placementElevation", 0);
    expect(listener).not.toHaveBeenCalled();
    // another array of the same objects is committed (readers get it) but is not a new revision of the document
    store.set("shapes", (shapes) => [...shapes]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.revision).toBe(0);
  });

  it("a listener that fails does not stop the others or the write", () => {
    const store = new DocumentStore(initial());
    const second = vi.fn();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    store.subscribe(() => { throw new Error("bad listener"); });
    store.subscribe(second);
    rename(store, "A", "A1");
    expect(second).toHaveBeenCalledTimes(1);
    expect(names(store)[0]).toBe("A1");
    error.mockRestore();
  });
});

describe("revisions", () => {
  it("rise for every persistent value, and not for selection, history bookkeeping or position", () => {
    const store = new DocumentStore(initial());
    for (const key of PERSISTENT_KEYS) {
      const before = store.revision;
      store.set(key, (current) => (Array.isArray(current) ? [...current, {} as never] : typeof current === "number" ? current + 1 : typeof current === "string" ? (`${current} ` as never) : { ...(current as object) } as never));
      expect(store.revision, key).toBe(before + 1);
    }
    const at = store.revision;
    store.set("selectedIds", ["A"]);
    store.set("history", (history) => [...history, history[0]]);
    store.set("historyIndex", 1);
    expect(store.revision).toBe(at);
  });

  it("can be told what counts as a change of a value", () => {
    const store = new DocumentStore(initial(), { changed: { workspace: (a, b) => a.printer !== b.printer } });
    store.set("workspace", (workspace) => ({ ...workspace, zoomSpeed: 2 }));
    expect(store.revision).toBe(0);
    expect(store.state.workspace.zoomSpeed).toBe(2);
    store.set("workspace", (workspace) => ({ ...workspace, printer: "other" as never }));
    expect(store.revision).toBe(1);
  });
});

describe("history frames", () => {
  it("a frame stands on the document's history, which comes back untouched", () => {
    const store = new DocumentStore(initial());
    const documentHistory = store.state.history;
    const opening = editorHistoryEntry(store.state.shapes, []);
    store.pushHistoryFrame([opening], 0);
    expect(store.state.history).toEqual([opening]);
    expect(store.stashedHistory?.history).toBe(documentHistory);
    store.pushHistoryFrame([opening, opening], 1);
    expect(store.popHistoryFrame()).toBe(true);
    expect(store.state.history).toEqual([opening]);
    expect(store.popHistoryFrame()).toBe(true);
    expect(store.state.history).toBe(documentHistory);
    expect(store.popHistoryFrame()).toBe(false);
  });
});

describe("replacement", () => {
  it("takes the whole document with a reason, ends frames, and the revision goes on counting", () => {
    const store = new DocumentStore(initial());
    rename(store, "A", "A1");
    store.pushHistoryFrame(store.state.history, 0);
    const commits: Commit[] = [];
    store.subscribe((commit) => commits.push(commit));
    store.replace(initial([box("Z")]), "revert");
    expect(names(store)).toEqual(["Z"]);
    expect(store.stashedHistory).toBeNull();
    expect(store.revision).toBe(2);
    expect(commits[0].replaced).toBe("revert");
    expect(() => store.transact("x", () => store.replace(initial(), "open"))).toThrow(/inside a transaction/);
  });
});

describe("immutability and sharing", () => {
  it("keeps the identity of everything an edit did not touch, in the state and in both history entries", () => {
    const parts = [box("p1"), box("p2", { x: 5 })];
    const group = box("G", { kind: "mesh", groupedShapes: parts });
    const store = new DocumentStore(initial([box("A"), group]), { freeze: true });
    const before = store.state.shapes;
    store.transact("edit", () => {
      rename(store, "A", "A1");
      const entry = editorHistoryEntry(store.state.shapes, []);
      const next = appendEditorHistorySnapshot(store.state.history, store.state.historyIndex, entry, 50, Date.now(), false);
      store.set("history", next.entries);
      store.set("historyIndex", next.index);
    });
    const after = store.state.shapes;
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[1].groupedShapes).toBe(before[1].groupedShapes);
    const [first, second] = store.state.history;
    // A history entry holds its own shallow copy of each top-level object (as editorHistoryEntry always has); what is large,
    // the parts arrays and meshes, is the very same one in the state and in every entry (Build 0151).
    expect(second.shapes[1].groupedShapes).toBe(first.shapes[1].groupedShapes);
    expect(second.shapes[1].groupedShapes).toBe(after[1].groupedShapes);
    expect(first.shapes[0].name).toBe("A");
  });

  it("in development and tests, changing anything the store holds in place throws; typed arrays are left alone", () => {
    const mesh = { positions: new Float32Array([0, 1, 2]) };
    const store = new DocumentStore(initial([box("A", { importedMesh: mesh as never, groupedShapes: [box("p")] })]), { freeze: true });
    const shape = store.state.shapes[0];
    expect(() => { (shape as any).name = "x"; }).toThrow(TypeError);
    expect(() => { (shape.groupedShapes as any).push(box("q")); }).toThrow(TypeError);
    expect(() => { (store.state.shapes as any).length = 0; }).toThrow(TypeError);
    store.set("notes", [{ id: "n", text: "t", x: 0, y: 0, z: 0 }]);
    expect(() => { (store.state.notes[0] as any).text = "y"; }).toThrow(TypeError);
  });

  it("production does not freeze", () => {
    const store = new DocumentStore(initial());
    expect(Object.isFrozen(store.state.shapes)).toBe(false);
  });
});

/* The independent reference model (tests/l1/model.ts, no production code) against the store used as the editor uses it: one
 * transaction per accepted edit, writing the objects and the history together. */
describe("against the reference model", () => {
  function perform(store: DocumentStore, step: Op) {
    const commit = (shapes: WorkplaneShape[]) => {
      store.set("shapes", shapes);
      const entry = editorHistoryEntry(shapes, []);
      const next = appendEditorHistorySnapshot(store.state.history, store.state.historyIndex, entry, 100, Date.now(), false);
      store.set("history", next.entries);
      store.set("historyIndex", next.index);
    };
    store.transact(step.op, () => {
      const { shapes, history, historyIndex } = store.state;
      const change = (id: string, patch: Partial<WorkplaneShape>) => commit(shapes.map((shape) => (shape.id === id ? canonicalizeShape({ ...shape, ...patch }) : shape)));
      if (step.op === "rename") change(step.id, { name: step.name });
      else if (step.op === "lock") change(step.id, { locked: step.value });
      else if (step.op === "hide") change(step.id, { hidden: step.value });
      else if (step.op === "delete") { if (!shapes.find((shape) => shape.id === step.id)?.locked) commit(shapes.filter((shape) => shape.id !== step.id)); }
      else {
        const index = historyIndex + (step.op === "undo" ? -1 : 1);
        if (index >= 0 && index < history.length) {
          store.set("historyIndex", index);
          store.set("shapes", history[index].shapes);
        }
      }
    });
  }
  const view = (shapes: readonly WorkplaneShape[]) => shapes.map((shape) => ({ id: shape.id, name: shape.name, locked: Boolean(shape.locked), hidden: Boolean(shape.hidden) }));

  it.each(Array.from({ length: 200 }, (_, i) => 5000 + i))("seed %i", (seed) => {
    const store = new DocumentStore(initial(), { freeze: true });
    const model = new Model(["A", "B", "C"]);
    let revision = 0;
    for (const step of sequence(seed, 20)) {
      perform(store, step);
      model.apply(step);
      expect(view(store.state.shapes)).toEqual(model.state);
      expect(view(store.state.history[store.state.historyIndex].shapes)).toEqual(model.state);
      expect(store.revision).toBeGreaterThanOrEqual(revision);
      revision = store.revision;
    }
    expect(store.revision).toBe(model.revision);
    expect(store.state.history.slice(0, store.state.historyIndex + 1).reverse().map((entry) => view(entry.shapes))).toEqual(model.undoChain());
  });
});
