// @vitest-environment jsdom
/*
 * 0.5.4 Stage B: Paste to Location (edit.pasteToLocation -> ui.action pasteToLocationPrompt -> paste.location) and the design's own Home View (view.setHome / view.resetHome, editor.homeView).
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { strFromU8, unzipSync } from "fflate";
import type { DocumentState } from "@/lib/document/store";
import type { WorkplaneShape } from "@/types/layerling";
import { readHomeView } from "@/lib/designView";
import { hasDesignHome, resetDesignHome } from "@/lib/designHome";

let app: App;
afterEach(() => { app?.close(); });

const h = () => (window as any).__layerlingViewportHandlers.current;
const state = (): DocumentState => h().documentState();
const key = (name: string, ctrl = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name, ctrlKey: ctrl, bubbles: true, cancelable: true }));
const named = (name: string) => state().shapes.filter((s) => s.name === name);
const actions = (name: string) => app.posts.filter((post) => post.type === "ui.action" && (post.payload as { action: string }).action === name).map((post) => post.payload as Record<string, any>);
const uiState = () => ([...app.posts].reverse().find((post) => post.type === "ui.state")?.payload as { state: { view: Record<string, unknown> | null } }).state;

async function open(shapes: WorkplaneShape[]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  await app.settle(500);
}

describe("Paste to Location", () => {
  it("prompts with where a single object would land (the Inspector's figures), pastes at the typed place as ONE undo step, groups move whole", async () => {
    await open([box("A", { x: 30, z: -45, elevation: 7, width: 22, depth: 14, height: 11 } as never), box("B", { x: -80, z: 10 })]);
    app.select("A");
    await app.settle(300);
    key("c", true);
    await app.settle(300);
    app.command("edit.pasteToLocation");
    await app.settle(800);
    const [prompt] = actions("pasteToLocationPrompt");
    expect(prompt).toMatchObject({ fields: { x: "30.00", y: "45.00", z: "7.00" }, count: 1, from: "centre" });
    const before = state().historyIndex;
    app.send("paste.location", { x: "100", y: "-20 + 5", z: "5*4" });
    await app.settle(900);
    const [, copy] = named("A");
    expect([copy.x, copy.z, copy.elevation ?? 0]).toEqual([100, 15, 20]);
    expect(copy.width).toBe(22);
    expect(state().historyIndex).toBe(before + 1);
    expect(state().selectedIds).toEqual([copy.id]);
    app.command("edit.undo");
    await app.settle(600);
    expect(named("A")).toHaveLength(1);
  });

  it("several objects move together: the set's lowest point and middle (union box) go to the typed place", async () => {
    await open([box("A", { x: 100, z: 40, width: 20, depth: 20, height: 10 }), box("B", { x: 140, z: 40, width: 20, depth: 20, height: 10, elevation: 5 } as never)]);
    app.select("A", "B");
    await app.settle(300);
    key("c", true);
    await app.settle(300);
    app.command("edit.pasteToLocation");
    await app.settle(800);
    const [prompt] = actions("pasteToLocationPrompt");
    expect(prompt).toMatchObject({ fields: { x: "120.00", y: "-40.00", z: "0.00" }, count: 2 });
    app.send("paste.location", { x: "0", y: "0", z: "10" });
    await app.settle(900);
    const [, a2] = named("A");
    const [, b2] = named("B");
    expect([a2.x, a2.z, a2.elevation ?? 0]).toEqual([-20, 0, 10]);
    expect([b2.x, b2.z, b2.elevation ?? 0]).toEqual([20, 0, 15]);
  });

  it("an untouched field keeps the exact value; text that is not a number is refused and nothing is pasted", async () => {
    await open([box("A", { x: 12.3456789, z: 0 })]);
    app.select("A");
    await app.settle(300);
    key("c", true);
    await app.settle(300);
    app.command("edit.pasteToLocation");
    await app.settle(800);
    app.send("paste.location", { x: "wide", y: "0", z: "0" });
    await app.settle(500);
    expect(named("A")).toHaveLength(1);
    expect(actions("pasteToLocationRefused")[0].message).toMatch(/X is not a number/);
    app.send("paste.location", { x: "12.35", y: "0", z: "0" });
    await app.settle(900);
    expect(named("A")).toHaveLength(2);
    expect(named("A")[1].x).toBe(12.3456789);
  });
});

describe("the design's own Home View", () => {
  it("Set as Home View stores the camera, flags it, marks the document modified; Reset removes it", async () => {
    await open([box("A")]);
    expect(uiState().view?.hasCustomHome).toBe(false);
    const changes = () => app.posts.filter((post) => post.type === "document.changed").map((post) => post.payload as { dirty: boolean });
    const before = changes().length;
    app.command("view.setHome");
    await app.settle(700);
    expect(hasDesignHome()).toBe(true);
    expect(uiState().view?.hasCustomHome).toBe(true);
    expect(changes().length).toBeGreaterThan(before);
    expect(changes().at(-1)?.dirty).toBe(true);
    app.command("view.resetHome");
    await app.settle(700);
    expect(hasDesignHome()).toBe(false);
    expect(uiState().view?.hasCustomHome).toBe(false);
  });

  it("survives Save and reopen: written as editor.homeView, restored into the new window, and the file differs from one without it", async () => {
    await open([box("A")]);
    app.command("view.setHome");
    await app.settle(700);
    const saved = await app.save("recovery", { documentId: "0e0e0e0e-0000-4000-8000-000000000054", revisionId: "0e0e0e0e-0000-4000-8000-000000000554" });
    const project = JSON.parse(strFromU8(unzipSync(saved.bytes)["project.json"]));
    expect(project.editor.homeView).toMatchObject({ position: expect.any(Array), target: expect.any(Array), up: expect.any(Array) });
    app.close();
    resetDesignHome();
    app = await App.openBytes(saved.bytes);
    app.send("ribbon.native", { enabled: true });
    await app.settle(700);
    expect(hasDesignHome()).toBe(true);
    expect(readHomeView).toBeTypeOf("function");
    app.command("view.resetHome");
    await app.settle(500);
    const plain = await app.save("recovery", { documentId: "0e0e0e0e-0000-4000-8000-000000000054", revisionId: "0e0e0e0e-0000-4000-8000-000000000555" });
    expect(JSON.parse(strFromU8(unzipSync(plain.bytes)["project.json"])).editor.homeView).toBeUndefined();
  });
});
