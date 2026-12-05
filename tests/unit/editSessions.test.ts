import { describe, expect, it } from "vitest";
import { EditSessions } from "@/lib/document/editSessions";
import { DocumentStore, type DocumentState } from "@/lib/document/store";
import { appendEditorHistorySnapshot, editorHistoryEntry, projectSceneFingerprint } from "@/lib/editorHistory";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { EMPTY_VISUAL_GROUPS } from "@/lib/visualGroups";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { seeded } from "../l1/model";

/* L1-3: editing sessions over the document store, with no React, page or host. */

const box = (id: string, x = 0): WorkplaneShape =>
  canonicalizeShape({ id, name: id, kind: "box", color: "#cc4433", x, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0 });

/** `guarded: false`: a store that does not report writes made past the rule, to reach what cancel does about newer work. */
function setup({ guarded = true } = {}) {
  const shapes = [box("A", -40), box("B"), box("C", 40)];
  const store: DocumentStore = new DocumentStore({
    shapes, notes: [], placementWorkplane: horizontalPlacementWorkplane(), placementElevation: 0, snapGrid: DEFAULT_SNAP_GRID,
    workspace: DEFAULT_WORKPLANE_WORKSPACE, assets: [], attachments: [], visualGroups: EMPTY_VISUAL_GROUPS,
    selectedIds: [], history: [editorHistoryEntry(shapes, [])], historyIndex: 0,
  } satisfies DocumentState, { freeze: true, foreignWrite: guarded ? () => sessions.foreignWrite() : undefined });
  const step = (replaceCurrent = false) => store.transact("step", () => {
    const { history, historyIndex, shapes: now, notes, placementWorkplane } = store.state;
    const result = appendEditorHistorySnapshot(history, historyIndex, editorHistoryEntry(now, [], notes, placementWorkplane), "unlimited", 1, replaceCurrent);
    store.set("history", result.entries);
    store.set("historyIndex", result.index);
  });
  const sceneKey = () => projectSceneFingerprint(store.state.shapes, store.state.notes, store.state.placementWorkplane);
  const sessions = new EditSessions({ store, sceneKey });
  const patch = (id: string, change: Partial<WorkplaneShape>) => store.set("shapes", (all) => all.map((shape) => (shape.id === id ? canonicalizeShape({ ...shape, ...change }) : shape)));
  /** An ordinary command: the session before it is completed, then one step of its own. */
  const command = (id: string, change: Partial<WorkplaneShape>) => sessions.independently(() => store.transact("command", () => { patch(id, change); step(); }));
  /** As the editor writes a drag's step: none for a state equal to the one the session began in. */
  const finish = (startKey: string) => { if (sessions && sceneKey() !== startKey) step(); };
  const drag = () => sessions.hold({ finish });
  const move = (id: string, x: number) => sessions.write(() => patch(id, { x }));
  const get = (id: string) => store.state.shapes.find((shape) => shape.id === id);
  /** Every state Undo can reach, newest first, as "A.x/A.name B.x/B.name ...". */
  const chain = () => store.state.history.slice(0, store.state.historyIndex + 1).reverse().map((entry) => entry.shapes.map((shape) => `${shape.name}:${shape.x}`).join(" "));
  return { store, sessions, step, patch, command, drag, move, get, chain };
}

describe("one interaction, one step", () => {
  it("writes are visible at once; history waits for the release", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.move("A", -38);
    expect(t.get("A")!.x).toBe(-38);
    expect(t.store.state.history).toHaveLength(1);
    expect(t.sessions.pending).toBe(true);
    t.sessions.release();
    expect(t.chain()).toEqual(["A:-38 B:0 C:40", "A:-40 B:0 C:40"]);
    expect(t.sessions.active).toBeNull();
    expect(t.sessions.pending).toBe(false);
  });

  it("an interaction that changes nothing, or ends where it began, leaves no step", () => {
    const t = setup();
    t.drag();
    t.sessions.release();
    t.drag();
    t.move("A", -30);
    t.move("A", -40);
    t.sessions.release();
    expect(t.store.state.history).toHaveLength(1);
  });

  it("taking hold again while holding joins the same session (a field's slider)", () => {
    const t = setup();
    const first = t.drag();
    t.move("A", -39);
    expect(t.drag().id).toBe(first.id);
    t.move("A", -38);
    t.sessions.release();
    expect(t.store.state.history).toHaveLength(2);
  });

  it("completing twice, or releasing with nothing held, does nothing", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.sessions.complete();
    t.sessions.complete();
    t.sessions.release();
    expect(t.store.state.history).toHaveLength(2);
  });
});

describe("independent operations", () => {
  it("get a step of their own, after the session's", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.command("B", { name: "B2" });
    expect(t.chain()).toEqual(["A:-39 B2:0 C:40", "A:-39 B:0 C:40", "A:-40 B:0 C:40"]);
  });

  it("while the hold goes on, later writes make a further step and never touch the operation's", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.command("B", { name: "B2" });
    expect(t.sessions.holding).toBe(true);
    expect(t.sessions.capturing).toBe(true);
    t.drag();
    t.move("A", -38);
    t.sessions.release();
    expect(t.chain()).toEqual(["A:-38 B2:0 C:40", "A:-39 B2:0 C:40", "A:-39 B:0 C:40", "A:-40 B:0 C:40"]);
  });

  it("inside `independently` an update does not belong to the hold", () => {
    const t = setup();
    t.drag();
    expect(t.sessions.capturing).toBe(true);
    t.sessions.independently(() => {
      expect(t.sessions.holding).toBe(true);
      expect(t.sessions.capturing).toBe(false);
    });
  });

  it("a write that bypasses the rule still comes after the session's step", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.store.transact("bypass", () => { t.patch("B", { name: "B2" }); t.step(); });
    expect(t.chain()).toEqual(["A:-39 B2:0 C:40", "A:-39 B:0 C:40", "A:-40 B:0 C:40"]);
  });

  it("an aborted bypass leaves the session's step written exactly once", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.store.transact("refused", () => { t.patch("B", { name: "B2" }); t.store.abort(); });
    t.sessions.release();
    expect(t.chain()).toEqual(["A:-39 B:0 C:40", "A:-40 B:0 C:40"]);
  });

  it("an operation that writes nothing leaves the session whole", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.sessions.independently(() => t.store.state.shapes.length);
    t.move("A", -38);
    t.sessions.release();
    expect(t.chain()).toEqual(["A:-38 B:0 C:40", "A:-40 B:0 C:40"]);
  });

  it("selection changes and reads do not end a session", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.store.set("selectedIds", ["B"]);
    expect(t.sessions.active).not.toBeNull();
  });

  it("another kind of session completes the one before it", () => {
    const t = setup();
    t.sessions.begin("keys", { finish: () => t.step() });
    t.move("A", -39);
    t.drag();
    t.move("B", 5);
    t.sessions.release();
    expect(t.chain()).toEqual(["A:-39 B:5 C:40", "A:-39 B:0 C:40", "A:-40 B:0 C:40"]);
  });
});

describe("cancel", () => {
  it("puts back only what the session wrote", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.move("B", 7);
    expect(t.sessions.cancel()).toEqual({ restored: ["A", "B"], kept: [] });
    expect(t.chain()).toEqual(["A:-40 B:0 C:40"]);
    expect(t.get("A")!.x).toBe(-40);
    expect(t.sessions.holding).toBe(true); // letting go is the holder's doing
    t.sessions.release();
    expect(t.store.state.history).toHaveLength(1);
  });

  it("keeps newer work on an object of its own, and everything it never touched", () => {
    // newer work that did not end the session (only possible past the store's guard)
    const t = setup({ guarded: false });
    t.drag();
    t.move("A", -39);
    t.move("B", 7);
    const session = t.sessions.active!;
    t.patch("B", { name: "newer" });
    t.patch("C", { name: "C2" });
    expect(t.sessions.cancel()).toEqual({ restored: ["A"], kept: ["B"] });
    expect(session.status).toBe("cancelled");
    expect([t.get("A")!.x, t.get("B")!.x, t.get("B")!.name, t.get("C")!.name]).toEqual([-40, 7, "newer", "C2"]);
  });

  it("after an independent operation there is nothing of the earlier session left to cancel", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.command("B", { name: "B2" });
    expect(t.sessions.cancel()).toEqual({ restored: [], kept: [] });
    expect(t.get("A")!.x).toBe(-39);
  });

  it("removes what the session added and restores what it removed", () => {
    const t = setup();
    t.drag();
    t.sessions.write(() => t.store.set("shapes", (all) => [...all.filter((shape) => shape.id !== "B"), box("D", 9)]));
    t.sessions.cancel();
    expect(t.store.state.shapes.map((shape) => shape.id).sort()).toEqual(["A", "B", "C"]);
  });
});

describe("replacement", () => {
  it("discarding writes nothing", () => {
    const t = setup();
    t.drag();
    t.move("A", -39);
    t.sessions.discard();
    t.sessions.release();
    expect(t.store.state.history).toHaveLength(1);
  });
});

describe("seeded sequences against an independent model of ownership", () => {
  type Model = { steps: string[]; state: Record<string, number>; open: Record<string, number> | null };
  const key = (state: Record<string, number>) => Object.entries(state).map(([id, x]) => `${id}:${x}`).join(" ");
  for (let seed = 1; seed <= 100; seed += 1) {
    it(`seed ${seed}`, () => {
      const random = seeded(seed);
      const t = setup();
      const model: Model = { state: { A: -40, B: 0, C: 40 }, steps: ["A:-40 B:0 C:40"], open: null };
      /** The model's own rule: a step is kept when the state differs from the newest one. */
      const record = () => { if (key(model.state) !== model.steps[0]) model.steps.unshift(key(model.state)); };
      const finish = () => { if (model.open) { model.open = null; record(); } };
      const log: string[] = [];
      for (let i = 0; i < 40; i += 1) {
        const id = ["A", "B", "C"][Math.floor(random() * 3)];
        const x = Math.floor(random() * 5) - 2;
        const kind = (["take", "move", "move", "move", "release", "command", "cancel"] as const)[Math.floor(random() * 7)];
        log.push(`${kind} ${id} ${x}`);
        if (kind === "take") { t.drag(); model.open ??= { ...model.state }; }
        else if (kind === "move" && t.sessions.holding) {
          t.drag();
          t.move(id, x);
          model.open ??= { ...model.state };
          model.state[id] = x;
        } else if (kind === "release") { t.sessions.release(); finish(); }
        else if (kind === "command") { finish(); t.command(id, { x }); model.state[id] = x; record(); }
        else if (kind === "cancel" && t.sessions.active) { t.sessions.cancel(); model.state = model.open ?? model.state; model.open = null; }
        expect(key(Object.fromEntries(t.store.state.shapes.map((shape) => [shape.id, shape.x]))), log.join("; ")).toBe(key(model.state));
      }
      t.sessions.release();
      finish();
      const chain = t.store.state.history.slice(0, t.store.state.historyIndex + 1).reverse().map((entry) => key(Object.fromEntries(entry.shapes.map((shape) => [shape.id, shape.x]))));
      expect(chain, log.join("; ")).toEqual(model.steps);
    });
  }
});
