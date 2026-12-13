// @vitest-environment jsdom
/*
 * Multicolor colouring behind the view, over the editor as the native app runs it (this folder's harness): Inspector
 * edits, locks and Undo/Redo are answered and saved while colours are still on the way, and colouring, when it arrives,
 * changes nothing of the document, its history or what the host is told.
 */
import manifoldModule from "manifold-3d";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { asyncPartColorStats, configureAsyncPartColors, rebuildShapes } from "@/components/workplane/viewportShapeObjects";
import { disposeChildren, type ThreeState } from "@/components/workplane/ViewportOverlays";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import type { DocumentState } from "@/lib/document/store";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { slicedRunner } from "@/lib/partColor/runners";
import type { WorkplaneShape } from "@/types/layerling";
import { check, heldWorker, turns, viewState } from "../unit/partColor/viewCheck";

let app: App;
let view: ThreeState | null = null;
let worker = heldWorker();
afterEach(() => {
  if (view) disposeChildren(view.shapeLayer);
  view = null;
  configureAsyncPartColors({ enabled: false });
  app?.close();
});
beforeAll(async () => {
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});

const state = (): DocumentState => (window as any).__layerlingViewportHandlers.current.documentState();
const byName = (name: string) => state().shapes.find((shape) => shape.name === name)!;
const part = (id: string, x: number, color: string, more: Partial<WorkplaneShape> = {}) =>
  ({ id, name: id, kind: "box", color, x, z: 0, elevation: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0, ...more }) as WorkplaneShape;

let opened = 0;
async function open(asynchronous: boolean) {
  // A colour of its own for every run, so that no run finds the colours another one left in the content cache.
  const red = `#d417${(0x21 + (opened += 1)).toString(16)}`;
  worker = heldWorker();
  configureAsyncPartColors({ enabled: asynchronous, runner: worker.factory, fallback: slicedRunner() });
  const built = await buildGroupedShapeFromSelection([part("a", 0, red), part("b", 10, "#0098c7"), part("h", 5, "#888888", { hole: true, width: 4, depth: 60, height: 4, elevation: 8 })], 100_000);
  app = await App.open([{ ...built.group!, id: "A", name: "A", multicolor: true }, box("X", { x: 200 })]);
  app.inspectorShown();
  await app.settle(600);
  view = viewState();
}
const draw = async () => {
  rebuildShapes(view!, state().shapes, []);
  await turns();
  return asynchronousColours() ? check(view!, state().shapes) : null;
};
const asynchronousColours = () => asyncPartColorStats() !== null;

/** The same hand on the document, drawing after every step. Returns the answers and what was saved. */
async function work() {
  const x = byName("X").id;
  const a = byName("A").id;
  const answers: string[] = [];
  const act = async (opId: string) => {
    const ack = await app.ack(opId);
    answers.push(String(ack.status ?? ack.result ?? ack.ok));
    await app.settle(200);
    await draw();
  };
  await draw();
  await act(app.inspector(x, "positionX", "setValue", { text: "210" }));
  await act(app.inspector(a, "positionX", "setValue", { text: "15" }));
  await act(app.inspector(a, "positionX", "setValue", { text: "25" }));
  app.setLocked(a, true);
  await app.settle(300);
  await draw();
  app.setLocked(a, false);
  await app.settle(300);
  await app.undo();
  await draw();
  await app.undo();
  await draw();
  await app.redo();
  await draw();
  const saved = await app.save();
  return { answers, scene: saved.scene, history: state().history.length, historyIndex: state().historyIndex };
}

describe("Multicolor colouring and the document", () => {
  it("a document opened from a file: the first colours asked for are delivered, none are stale", async () => {
    // The real viewport asks for colours in its mount effect; the editor then names its document store and, on the same mount,
    // hydrates the store from the file (a whole-document replacement). Targets asked for before that must not be rejected.
    await open(true);
    let answered = 0;
    while (worker.answer()) {
      answered += 1;
      await turns();
    }
    await app.settle(400);
    const stats = asyncPartColorStats()!;
    expect(answered, "the view asked the worker at mount").toBeGreaterThan(0);
    expect([stats.rejectedStale, stats.delivered > 0]).toEqual([0, true]);
  });

  it("edits are answered and saved while colours are still on the way, exactly as with the switch off", async () => {
    await open(false);
    const plain = await work();
    app.close();
    await open(true);
    const waiting = await work();
    expect(asyncPartColorStats()!.delivered).toBe(0); // nothing was ever answered by the colour worker
    expect(asyncPartColorStats()!.active).toBe(1);
    expect(waiting).toEqual(plain);
    expect(plain.answers.length).toBe(3);
  });

  it("colours arriving change nothing in the document, its history or what the host hears", async () => {
    await open(true);
    await draw();
    app.inspector(byName("X").id, "positionX", "setValue", { text: "230" });
    await app.settle(400);
    await draw();
    const before = { state: state(), shapes: state().shapes, history: state().history, revisions: app.revisions(), saved: await app.save() };
    let answered = 0;
    while (worker.answer()) {
      answered += 1;
      await turns();
    }
    await app.settle(400);
    expect(answered).toBeGreaterThan(0);
    expect(await draw()).toEqual({ A: "coloured" });
    const after = await app.save();
    expect(state().shapes).toBe(before.shapes);
    expect(state().history).toBe(before.history);
    expect(app.revisions()).toEqual(before.revisions);
    expect([after.revision, after.signature]).toEqual([before.saved.revision, before.saved.signature]);
  });

  it("Undo and Redo give back the same selection while colours are pending, and colours arriving leave it alone (Build 0177)", async () => {
    const selected = () => (([...app.posts].reverse().find((p) => p.type === "objects.selection")?.payload as { ids?: string[] })?.ids) ?? [];
    const names = () => selected().map((id) => state().shapes.find((shape) => shape.id === id)?.name ?? "?").sort();
    const walk = async () => {
      app.send("objects.watch", { watching: true });
      app.send("ribbon.native", { enabled: true });
      await app.settle(300);
      await draw();
      const seen: Array<[number, string[]]> = [];
      for (const step of [() => app.select(byName("A").id), () => app.command("edit.duplicate"), () => app.command("edit.undo"), () => app.command("edit.redo"), () => app.command("edit.undo")]) {
        step();
        await app.settle(1500);
        await draw();
        seen.push([state().shapes.length, names()]);
      }
      return seen;
    };
    await open(false);
    const plain = await walk();
    app.close();
    await open(true);
    const waiting = await walk();
    expect(asyncPartColorStats()!.delivered).toBe(0);
    expect(waiting).toEqual(plain);
    expect(plain[2]).toEqual([2, ["A"]]); // Undo of the duplicate selects the original again
    expect(plain[3][0]).toBe(3);
    const before = { history: state().history, selection: selected() };
    while (worker.answer()) await turns();
    await app.settle(400);
    expect(asyncPartColorStats()!.delivered).toBeGreaterThan(0);
    expect(state().history).toBe(before.history);
    expect(selected()).toEqual(before.selection);
  });

  it("an Inspector answer does not wait for a colour job in hand", async () => {
    await open(true);
    await draw();
    expect(asyncPartColorStats()!.active).toBe(1);
    const ack = await app.ack(app.inspector(byName("A").id, "positionX", "setValue", { text: "40" }));
    expect(ack).toBeTruthy();
    expect(asyncPartColorStats()!.delivered).toBe(0);
    expect((await app.scene())[byName("A").id].x).toBe(40);
  });
});
