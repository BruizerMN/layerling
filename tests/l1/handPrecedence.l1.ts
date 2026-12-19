// @vitest-environment jsdom
/*
 * 053: while the Hand is on, NO model interaction exists in the viewport: every press pans (handles, body, overlays), the selection is kept, and normal interaction returns when the Hand ends.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { resetHandTool } from "@/lib/handTool";

let app: App;
let style: HTMLStyleElement | null = null;
afterEach(() => { app?.close(); resetHandTool(); style?.remove(); style = null; });

const h = () => (window as any).__layerlingViewportHandlers.current;
const doc = () => JSON.stringify(h().documentState().shapes);
const selected = (): string[] => h().documentState().selectedIds;
const space = (type: "keydown" | "keyup") => window.dispatchEvent(new KeyboardEvent(type, { key: " ", code: "Space", bubbles: true, cancelable: true }));
const press = (target: Element, type: string, x: number, y: number, buttons = 1) =>
  target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons, bubbles: true, cancelable: true }));
const css = () => {
  style = document.createElement("style");
  style.textContent = readFileSync(path.join(__dirname, "../../apps/web/src/app/globals.css"), "utf8");
  document.head.append(style);
};

async function open() {
  app = await App.open([box("A", { x: -60 }), box("B")]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(500);
  app.select("B");
  await app.settle(400);
}
const overlays = () => [...document.querySelectorAll(".workplane-plane > :not(.three-workplane-host)")];

describe("the Hand takes every press", () => {
  it("with an object selected, a press-drag-release on the viewport changes nothing (persistent Hand and Space), and the selection stays", async () => {
    await open();
    const canvas = document.querySelector(".three-workplane-host")!;
    const before = doc();
    for (const start of [() => app.send("ribbon.invoke", { toolId: "hand" }), () => space("keydown")]) {
      start();
      await app.settle(300);
      press(canvas, "pointerdown", 300, 300);
      press(canvas, "pointermove", 340, 320);
      press(canvas, "pointerup", 340, 320, 0);
      await app.settle(300);
      expect(doc()).toBe(before);
      expect(selected()).toEqual(["B"]);
      if (document.documentElement.dataset.hand) { space("keyup"); app.send("ribbon.invoke", { toolId: "hand" }); await app.settle(300); }
    }
  });

  it("every overlay that lives in the viewport is click-through while the Hand is on, and takes presses again after it", async () => {
    await open();
    css();
    const probe = document.createElement("button");
    probe.className = "handle-probe";
    const plane = document.querySelector(".workplane-plane")!;
    plane.append(probe);
    expect(getComputedStyle(probe).pointerEvents).not.toBe("none");
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(300);
    expect(getComputedStyle(probe).pointerEvents).toBe("none");
    for (const element of overlays()) expect(getComputedStyle(element).pointerEvents, element.className).toBe("none");
    expect(getComputedStyle(document.querySelector(".three-workplane-host")!).pointerEvents).not.toBe("none");
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(300);
    expect(getComputedStyle(probe).pointerEvents).not.toBe("none");
    probe.remove();
  });
});
