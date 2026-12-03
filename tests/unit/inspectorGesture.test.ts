// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { shapeWithInspectorPatch } from "@/components/LayerlingEditor";
import { cleanShapePatch } from "@/lib/editorBooleans";
import { InspectorEngine, sameData, type InvokeAck, type InvokeRequest, type UpdateOutcome } from "@/lib/inspector/engine";
import { libraryShapeAssets } from "@/lib/shapeCatalog";
import { loadTextFonts } from "@/lib/textFonts";
import { workplaneShapesEqual } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

/** Build 0150 (Native Inspector, Stage 3A): continuous edits. Queue rules, starting-shape semantics, interruption and late messages. */
beforeAll(async () => { await loadTextFonts(); });

let seq = 0;
const send = (objectId: string, rowId: string, id: string, phase: "begin" | "change" | "end" | "cancel", extra: Partial<InvokeRequest> = {}): InvokeRequest =>
  ({ opId: `g${++seq}`, seq, objectIds: [objectId], rowId, op: "gesture", gesture: { id, phase }, ...extra });
const edit = (objectId: string, rowId: string, extra: Partial<InvokeRequest>): InvokeRequest => ({ opId: `e${++seq}`, seq, objectIds: [objectId], rowId, op: "setValue", ...extra });

/** The test editor with the REAL transformation of a patch (the one `applyShapeUpdate` and the drag preview use), so dependent values clamp exactly as in the app. */
class RealEditor extends FakeEditor {
  private patched(base: WorkplaneShape, patch: Partial<WorkplaneShape>) {
    const next = shapeWithInspectorPatch(base, cleanShapePatch(patch));
    return workplaneShapesEqual(base, next) ? base : next;
  }
  override previewShape(base: WorkplaneShape, patch: Partial<WorkplaneShape>) { return { shape: this.patched(base, patch) }; }
  override updateShape(id: string, patch: Partial<WorkplaneShape>): UpdateOutcome {
    const shape = this.get(id);
    const next = this.patched(shape, patch);
    if (next === shape) return { status: "unchanged" };
    this.shapes = this.shapes.map((s) => (s.id === id ? next : s));
    return { status: "applied" };
  }
}

/** An editor whose renders happen only when the test says so: what is queued behind an unrendered edit waits. */
class SlowEditor extends FakeEditor {
  private renders: Array<() => void> = [];
  hold = false;
  afterRender() { return this.hold ? new Promise<void>((resolve) => { this.renders.push(resolve); }) : Promise.resolve(); }
  async renderAll() { for (let i = 0; i < 50; i += 1) { this.renders.splice(0).forEach((r) => r()); await new Promise((r) => setTimeout(r, 0)); } }
}
const setup = () => {
  const editor = new SlowEditor([make("box", "A", { x: 0 }), make("box", "B", { x: 20 })], ["B"]);
  editor.gestureWatchdogMs = 1000;
  return { editor, engine: new InspectorEngine(editor) };
};
/** Begin, then queue `values` while the first one's render is outstanding, then let everything render. */
async function burst(editor: SlowEditor, engine: InspectorEngine, values: number[], id = "g") {
  await engine.invoke(send("B", "height", id, "begin"));
  editor.hold = true;
  const acks = values.map((value) => engine.invoke(send("B", "height", id, "change", { value })));
  await editor.renderAll();
  editor.hold = false;
  return Promise.all(acks);
}
const statuses = (acks: InvokeAck[]) => acks.map((a) => a.status);

describe("coalescing of absolute drag values", () => {
  it("only the newest waiting value is applied; each replaced one is answered superseded, in order", async () => {
    const { editor, engine } = setup();
    const order: number[] = [];
    await engine.invoke(send("B", "height", "g", "begin"));
    editor.hold = true;
    const acks = [21, 22, 23, 24, 25].map((value) => engine.invoke(send("B", "height", "g", "change", { value })).then((a) => { order.push(a.seq); return a; }));
    await editor.renderAll();
    const done = await Promise.all(acks);
    // nothing had started when the later ones arrived: only the newest ran
    expect(statuses(done)).toEqual(["superseded", "superseded", "superseded", "superseded", "applied"]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(editor.get("B").height).toBe(25);
    expect(done.filter((a) => a.status === "superseded").every((a) => !a.row && !a.message)).toBe(true);
  });

  it("a value that has started is never replaced", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send("B", "height", "g", "begin"));
    editor.hold = true;
    const first = engine.invoke(send("B", "height", "g", "change", { value: 30 }));
    expect((await first).status).toBe("applied");            // it ran; its render is still outstanding
    const rest = [31, 32].map((value) => engine.invoke(send("B", "height", "g", "change", { value })));
    await editor.renderAll();
    expect(statuses(await Promise.all(rest))).toEqual(["superseded", "applied"]);
    expect(editor.get("B").height).toBe(32);
  });

  it("steps are never coalesced, and they end a run of values", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send("B", "height", "g", "begin"));
    editor.hold = true;
    const acks = [
      engine.invoke(send("B", "height", "g", "change", { value: 30 })),
      engine.invoke(send("B", "height", "g", "change", { value: 31 })),
      engine.invoke(send("B", "height", "g", "change", { dir: 1 })),
      engine.invoke(send("B", "height", "g", "change", { dir: 1 })),
      engine.invoke(send("B", "height", "g", "change", { dir: 1 })),
    ];
    await editor.renderAll();
    expect(statuses(await Promise.all(acks))).toEqual(["superseded", "applied", "applied", "applied", "applied"]);
    expect(editor.get("B").height).toBe(34);
  });

  it("end and cancel are never replaced, and the last value before a release is applied", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send("B", "height", "g", "begin"));
    editor.hold = true;
    const a = engine.invoke(send("B", "height", "g", "change", { value: 30 }));
    const b = engine.invoke(send("B", "height", "g", "change", { value: 33 }));
    const end = engine.invoke(send("B", "height", "g", "end"));
    await editor.renderAll();
    expect(statuses(await Promise.all([a, b, end]))).toEqual(["superseded", "applied", "applied"]);
    expect(editor.get("B").height).toBe(33);
    expect(editor.history.length).toBe(1);
  });

  it("a flush (or any queued work) ends the run, so everything sent before it is applied before it resolves", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send("B", "height", "g", "begin"));
    editor.hold = true;
    void engine.invoke(send("B", "height", "g", "change", { value: 30 }));
    void engine.invoke(send("B", "height", "g", "change", { value: 31 }));
    let atFlush = 0;
    const flushed = engine.flush().then(() => { atFlush = editor.get("B").height; });
    void engine.invoke(send("B", "height", "g", "change", { value: 40 }));
    await editor.renderAll();
    await flushed;
    expect(atFlush).toBe(31);                                 // not replaced by the value sent after the flush
    expect(editor.get("B").height).toBe(40);
  });

  it("a value for another object, row or drag neither replaces nor is applied", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send("B", "height", "g", "begin"));
    editor.hold = true;
    const a = engine.invoke(send("B", "height", "g", "change", { value: 30 }));
    const b = engine.invoke(send("B", "height", "g", "change", { value: 31 }));
    const wrongObject = engine.invoke(send("A", "height", "g", "change", { value: 77 }));
    const wrongRow = engine.invoke(send("B", "width", "g", "change", { value: 77 }));
    const wrongDrag = engine.invoke(send("B", "height", "other", "change", { value: 77 }));
    await editor.renderAll();
    expect(statuses(await Promise.all([a, b, wrongObject, wrongRow, wrongDrag]))).toEqual(["superseded", "applied", "refused", "refused", "refused"]);
    expect([editor.get("A").height, editor.get("B").height, editor.get("B").width]).toEqual([20, 31, 20]);
    expect(engine.holding).toBe(true);
  });

  it("pointer distances coalesce too, and give the same result as delivering them all", async () => {
    const run = async (pixels: number[], together: boolean) => {
      const { editor, engine } = setup();
      await engine.invoke(send("B", "height", "g", "begin"));
      if (together) {
        editor.hold = true;
        const all = pixels.map((p) => engine.invoke(send("B", "height", "g", "change", { pixels: p })));
        await editor.renderAll();
        await Promise.all(all);
        editor.hold = false;
      } else for (const p of pixels) await engine.invoke(send("B", "height", "g", "change", { pixels: p }));
      await engine.invoke(send("B", "height", "g", "end"));
      return editor.get("B").height;
    };
    const path = [4, 40, 200, -120, 12, 24];
    expect(await run(path, true)).toBe(await run(path, false));
    expect(await run(path, false)).toBe(26);
  });
});

describe("the starting shape (BD1)", () => {
  it("back at the starting value the object is exactly what it was, and there is no history step", async () => {
    const { editor, engine } = setup();
    const before = editor.get("B");
    await engine.invoke(send("B", "height", "g", "begin"));
    await engine.invoke(send("B", "height", "g", "change", { pixels: 200 }));
    expect(editor.get("B").height).not.toBe(20);
    const back = await engine.invoke(send("B", "height", "g", "change", { pixels: 2 }));
    expect(back.status).toBe("applied");
    expect(editor.get("B")).toBe(before);
    await engine.invoke(send("B", "height", "g", "end"));
    expect(editor.history.length).toBe(0);
  });

  it("every numeric row of every shape gives the same result however the drag got to its last value", async () => {
    const kinds = [...new Set(libraryShapeAssets.map((asset) => asset.kind))];
    let rows = 0; let cumulativeWouldDiffer = 0;
    const problems: string[] = [];
    const exceptions = new Set<string>();
    for (const kind of kinds) for (const proportionLock of [false, true]) {
      const shape = make(kind, "S");
      const probe = new InspectorEngine(new RealEditor([shape], ["S"]));
      const list = (probe.describe("S") ?? []).filter((r) => r.type === "number" && r.enabled && typeof r.min === "number" && typeof r.max === "number");
      for (const row of list) {
        rows += 1;
        const min = row.min as number; const max = row.max as number;
        const target = min + (max - min) * 0.37;
        const run = async (values: number[], cumulative: boolean) => {
          const editor = new RealEditor([make(kind, "S")], ["S"]); editor.proportionLock = proportionLock;
          const engine = new InspectorEngine(editor);
          if (cumulative) { for (const value of values) await engine.invoke(edit("S", row.id, { value })); return editor.get("S"); }
          await engine.invoke(send("S", row.id, "g", "begin"));
          for (const value of values) await engine.invoke(send("S", row.id, "g", "change", { value }));
          await engine.invoke(send("S", row.id, "g", "end"));
          return editor.get("S");
        };
        const direct = await run([target], false);
        const through = await run([max, min, max, min, target], false);
        const strip = (s: WorkplaneShape) => JSON.parse(JSON.stringify({ ...s, importedMesh: undefined }));
        if (!sameData(strip(direct), strip(through))) problems.push(`${kind} ${row.id} lock ${proportionLock}`);
        if (!sameData(strip(await run([target], true)), strip(await run([max, min, max, min, target], true)))) { cumulativeWouldDiffer += 1; exceptions.add(`${kind} | ${row.id}${proportionLock ? " | keep proportions" : ""}`); }
      }
    }
    console.log(`starting-shape determinism: ${rows} row instances, ${problems.length} order-dependent; applying values one on another would differ on ${cumulativeWouldDiffer}`);
    if (process.env.BD1_LIST) (await import("node:fs")).writeFileSync(process.env.BD1_LIST, `${[...exceptions].sort().join("\n")}\n`);
    expect(rows).toBeGreaterThan(200);
    expect(cumulativeWouldDiffer).toBeGreaterThan(0);          // the control: the sweep can see order dependence
    expect(problems).toEqual([]);
  }, 600_000);

  it("a step inside a drag stays relative to the object as it is", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send("B", "height", "g", "begin"));
    await engine.invoke(send("B", "height", "g", "change", { value: 30 }));
    await engine.invoke(send("B", "height", "g", "change", { dir: 1 }));
    expect(editor.get("B").height).toBe(31);
  });
});

describe("cancel, conflicts and interruption", () => {
  const dragging = async () => {
    const s = setup();
    await s.engine.invoke(send("B", "height", "g", "begin"));
    await s.engine.invoke(send("B", "height", "g", "change", { value: 30 }));
    return s;
  };
  /** A change made by someone else while the drag holds the editor (it writes the shapes, not through the engine). */
  const outside = (editor: FakeEditor, id: string, patch: Partial<WorkplaneShape>) => { editor.shapes = editor.shapes.map((s) => (s.id === id ? { ...s, ...patch } : s)); };

  it("cancel restores the dragged object exactly, leaves another object's change alone, and records only that change", async () => {
    const { editor, engine } = await dragging();
    const start = editor.holdStart!.find((s) => s.id === "B")!;
    outside(editor, "A", { x: 55 });
    const ack = await engine.invoke(send("B", "height", "g", "cancel"));
    expect(ack.status).toBe("applied");
    expect(editor.get("B")).toBe(start);
    expect(editor.get("A").x).toBe(55);
    expect(editor.history.length).toBe(1);                       // the other object's change
    expect(editor.cancelNotices).toBe(1);
    expect(editor.holdDepth).toBe(0);
  });

  it("cancel with nothing else changed makes no history step, also with values still queued", async () => {
    const { editor, engine } = setup();
    const start = editor.get("B");
    await engine.invoke(send("B", "height", "g", "begin"));
    editor.hold = true;
    const acks = [30, 31, 32].map((value) => engine.invoke(send("B", "height", "g", "change", { value })));
    const cancel = engine.invoke(send("B", "height", "g", "cancel"));
    await editor.renderAll();
    await Promise.all([...acks, cancel]);
    expect(editor.get("B")).toBe(start);
    expect(editor.history.length).toBe(0);
  });

  it("a change of the dragged object ends the drag: nothing is restored or overwritten", async () => {
    for (const phase of ["change", "cancel"] as const) {
      const { editor, engine } = await dragging();
      outside(editor, "B", { name: "renamed meanwhile" });
      const ack = await engine.invoke(send("B", "height", "g", phase, phase === "change" ? { value: 45 } : {}));
      expect(ack.status).toBe("interrupted");
      expect(ack.message).toBe(phase === "cancel" ? "Not restored: the object was changed meanwhile." : "The drag stopped: the object was changed meanwhile.");
      expect([editor.get("B").name, editor.get("B").height]).toEqual(["renamed meanwhile", 30]);
      expect(engine.holding).toBe(false);
      expect(editor.history.length).toBe(1);
      expect((await engine.invoke(send("B", "height", "g", "change", { value: 46 }))).status).toBe("interrupted");
      expect((await engine.invoke(send("B", "height", "g", "end"))).status).toBe("interrupted");
      expect(editor.get("B").height).toBe(30);
    }
  });

  it("another object's change does not end the drag at the engine, and survives every later value", async () => {
    const { editor, engine } = await dragging();
    outside(editor, "A", { x: 55 });
    engine.checkGesture();
    expect(engine.holding).toBe(true);
    await engine.invoke(send("B", "height", "g", "change", { value: 34 }));
    await engine.invoke(send("B", "height", "g", "change", { pixels: 0 }));
    expect([editor.get("A").x, editor.get("B").height]).toEqual([55, 20]);
  });

  it("deletion, locking and a change of context end it (checkGesture, without waiting for the next message)", async () => {
    const cases: Array<[string, (e: SlowEditor) => void, string | undefined]> = [
      ["gone", (e) => { e.shapes = e.shapes.filter((s) => s.id !== "B"); }, "The drag stopped: the object is no longer there."],
      ["locked", (e) => { e.shapes = e.shapes.map((s) => (s.id === "B" ? { ...s, locked: true } : s)); }, "The drag stopped: the object was changed meanwhile."],
      ["context", (e) => { e.context = "another selection"; }, undefined],
    ];
    for (const [name, change, message] of cases) {
      const { editor, engine } = await dragging();
      change(editor);
      engine.checkGesture();
      expect([name, engine.holding]).toEqual([name, false]);
      const late = await engine.invoke(send("B", "height", "g", "change", { value: 45 }));
      expect([name, late.status, late.message]).toEqual([name, "interrupted", message]);
      if (name !== "gone") expect(editor.get("B").height).toBe(30);
    }
  });

  it("a selection change that nothing announced is caught by the next value", async () => {
    const { editor, engine } = await dragging();
    editor.context = "another selection";
    expect((await engine.invoke(send("B", "height", "g", "change", { value: 45 }))).status).toBe("interrupted");
    expect(editor.get("B").height).toBe(30);
  });

  it("any other edit ends the drag first, and each is its own history step", async () => {
    const { editor, engine } = await dragging();
    const ack = await engine.invoke(edit("B", "width", { text: "44" }));
    expect(ack.status).toBe("applied");
    expect([engine.holding, editor.get("B").height, editor.get("B").width, editor.history.length]).toEqual([false, 30, 44, 2]);
  });

  it("a new drag ends the one before", async () => {
    const { editor, engine } = await dragging();
    await engine.invoke(send("A", "height", "h", "begin"));
    expect(editor.history.length).toBe(1);
    expect((await engine.invoke(send("B", "height", "g", "change", { value: 45 }))).status).toBe("interrupted");
    expect(editor.get("B").height).toBe(30);
  });

  it("anything late for a finished or cancelled drag is superseded, not an error, and changes nothing", async () => {
    for (const how of ["end", "cancel"] as const) {
      const { editor, engine } = await dragging();
      await engine.invoke(send("B", "height", "g", how));
      const height = editor.get("B").height;
      for (const phase of ["change", "end", "cancel"] as const) expect((await engine.invoke(send("B", "height", "g", phase, phase === "change" ? { value: 49 } : {}))).status).toBe("superseded");
      expect(editor.get("B").height).toBe(height);
    }
  });

  it("an abandoned drag is ended by the watchdog and keeps its work; traffic waiting in the queue keeps it alive", async () => {
    const { editor, engine } = await dragging();
    editor.advance(900);
    editor.hold = true;
    const waiting = engine.invoke(send("B", "height", "g", "change", { value: 31 }));
    editor.advance(900);
    expect(engine.holding).toBe(true);
    await editor.renderAll();
    await waiting;
    editor.advance(1100);
    expect([engine.holding, editor.history.length]).toEqual([false, 1]);
  });

  it("dispose (the document goes away) keeps what was applied", async () => {
    const { editor, engine } = await dragging();
    engine.dispose();
    expect([engine.holding, editor.get("B").height, editor.history.length]).toEqual([false, 30, 1]);
  });

  it("an older state of the drag's own, shown again by the editor, is not taken for someone else's change", async () => {
    const { editor, engine } = await dragging();
    const at30 = editor.get("B");
    await engine.invoke(send("B", "height", "g", "change", { value: 35 }));
    editor.shapes = editor.shapes.map((s) => (s.id === "B" ? at30 : s));        // architectural debt L1
    engine.checkGesture();
    expect(engine.holding).toBe(true);
    expect((await engine.invoke(send("B", "height", "g", "change", { value: 36 }))).status).toBe("applied");
  });

  it("a locked object cannot be dragged", async () => {
    const { editor, engine } = setup();
    editor.shapes = editor.shapes.map((s) => (s.id === "B" ? { ...s, locked: true } : s));
    expect((await engine.invoke(send("B", "height", "g", "begin"))).status).toBe("refused");
    expect(editor.holdDepth).toBe(0);
  });
});
