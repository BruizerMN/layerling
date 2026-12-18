// @vitest-environment jsdom
/*
 * 053: a duplicate or a paste keeps the exact name of its original ("Holder", not "Holder (copy)"); ids stay unique.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import type { DocumentState } from "@/lib/document/store";

let app: App;
afterEach(() => app?.close());

const h = () => (window as any).__layerlingViewportHandlers.current;
const state = (): DocumentState => h().documentState();
const key = (name: string, ctrl = false) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name, ctrlKey: ctrl, metaKey: false, bubbles: true, cancelable: true }));
const names = () => state().shapes.map((shape) => shape.name);
const ids = () => state().shapes.map((shape) => shape.id);

describe("duplicates keep the exact name", () => {
  it("Duplicate from the menu", async () => {
    app = await App.open([box("Holder"), box("Peg", { x: 90 })]);
    app.select("Holder");
    app.command("edit.duplicate");
    await app.settle(900);
    expect(names().filter((name) => name === "Holder")).toHaveLength(2);
    expect(names().some((name) => /copy/i.test(String(name)))).toBe(false);
    expect(new Set(ids()).size).toBe(ids().length);
  });

  it("Duplicate twice in a row, and Paste after Copy, keep it too", async () => {
    app = await App.open([box("Holder")]);
    app.select("Holder");
    app.command("edit.duplicate");
    await app.settle(900);
    app.command("edit.duplicate");
    await app.settle(900);
    expect(names()).toEqual(["Holder", "Holder", "Holder"]);
    key("c", true);
    await app.settle(300);
    key("v", true);
    await app.settle(900);
    expect(names().every((name) => name === "Holder")).toBe(true);
    expect(names()).toHaveLength(4);
    expect(new Set(ids()).size).toBe(4);
  });

  it("Undo removes only the copy", async () => {
    app = await App.open([box("Holder")]);
    app.select("Holder");
    app.command("edit.duplicate");
    await app.settle(900);
    app.command("edit.undo");
    await app.settle(600);
    expect(names()).toEqual(["Holder"]);
  });
});
