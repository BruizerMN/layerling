// @vitest-environment jsdom
/*
 * 053: the Hand. A persistent tool (`hand` in ribbon.state / ribbon.invoke) and a temporary one (Space held). Camera state only: no document change, no history.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { isHandActive, isHandPersistent, resetHandTool } from "@/lib/handTool";

let app: App;
afterEach(() => { app?.close(); resetHandTool(); });

const h = () => (window as any).__layerlingViewportHandlers.current;
const doc = () => JSON.stringify(h().documentState().shapes);
const space = (type: "keydown" | "keyup", init: KeyboardEventInit = {}, target: EventTarget = window) =>
  target.dispatchEvent(new KeyboardEvent(type, { key: " ", code: "Space", bubbles: true, cancelable: true, ...init }));
const esc = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
type Tool = { id: string; enabled: boolean; active: boolean };
const handTool = (): Tool | undefined => {
  const post = [...app.posts].reverse().find((entry) => entry.type === "ribbon.state");
  const groups = (post?.payload as { state: { groups: Array<{ tools: Tool[] }> } }).state.groups;
  return groups.flatMap((group) => group.tools).find((tool) => tool.id === "hand");
};

async function open() {
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(500);
}

describe("the Hand tool", () => {
  it("is published (enabled, not active), toggles through ribbon.invoke, and Escape puts it down without touching the selection", async () => {
    await open();
    app.select("B");
    await app.settle(300);
    expect(handTool()).toMatchObject({ enabled: true, active: false });
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(400);
    expect(isHandPersistent()).toBe(true);
    expect(handTool()?.active).toBe(true);
    expect(document.documentElement.dataset.hand).toBe("on");
    esc();
    await app.settle(300);
    expect(isHandActive()).toBe(false);
    expect(handTool()?.active).toBe(false);
    expect(h().documentState().selectedIds).toEqual(["B"]);
  });

  it("another tool puts it down", async () => {
    await open();
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(300);
    app.select("A", "B");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "align" });
    await app.settle(500);
    expect(isHandPersistent()).toBe(false);
  });
});

describe("Space is a temporary Hand", () => {
  it("holds while Space is down, ends on key up, and changes nothing in the document or its history", async () => {
    await open();
    const before = doc();
    const steps = h().documentState().history?.entries?.length;
    space("keydown");
    expect(isHandActive()).toBe(true);
    expect(isHandPersistent()).toBe(false);
    space("keydown", { repeat: true });
    expect(isHandActive()).toBe(true);
    space("keyup");
    expect(isHandActive()).toBe(false);
    expect(doc()).toBe(before);
    expect(h().documentState().history?.entries?.length).toBe(steps);
  });

  it("does not start in a text field, on a button, with a modifier, or while a pointer button is held", async () => {
    await open();
    const field = document.createElement("input");
    document.body.append(field);
    space("keydown", {}, field);
    expect(isHandActive()).toBe(false);
    const button = document.createElement("button");
    document.body.append(button);
    space("keydown", {}, button);
    expect(isHandActive()).toBe(false);
    space("keydown", { metaKey: true });
    expect(isHandActive()).toBe(false);
    window.dispatchEvent(new MouseEvent("pointerdown", { buttons: 1, bubbles: true }));
    space("keydown");
    expect(isHandActive()).toBe(false);
    window.dispatchEvent(new MouseEvent("pointerup", { buttons: 0, bubbles: true }));
    space("keydown");
    expect(isHandActive()).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(isHandActive()).toBe(false);
    field.remove();
    button.remove();
  });

  it("is not available while sketching", async () => {
    await open();
    app.command("mode.sketch");
    await app.settle(600);
    expect(handTool()).toMatchObject({ enabled: false, active: false });
    space("keydown");
    expect(isHandActive()).toBe(false);
  });
});

describe("053: Hand state transitions cannot leave it stuck", () => {
  it("nothing is on by default, and a Hand left on in one document does not carry to the next (cursor attribute included)", async () => {
    await open();
    expect(isHandActive()).toBe(false);
    expect(document.documentElement.dataset.hand).toBeUndefined();
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(300);
    expect(document.documentElement.dataset.hand).toBe("on");
    app.close();
    resetHandTool();
    await open();
    expect(document.documentElement.dataset.hand).toBeUndefined();
    expect(isHandActive()).toBe(false);
  });
  it("Space then Esc: the Hand ends with the key up; Space while the persistent Hand toggles: both clear independently", async () => {
    await open();
    space("keydown");
    esc();
    space("keyup");
    expect(isHandActive()).toBe(false);
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(300);
    space("keydown");
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(300);
    expect(isHandPersistent()).toBe(false);
    space("keyup");
    expect(isHandActive()).toBe(false);
    expect(document.documentElement.dataset.hand).toBeUndefined();
  });
  it("a lost key up is cleared by window blur, by the page being hidden, and by a host command or tool arriving", async () => {
    await open();
    space("keydown");
    window.dispatchEvent(new Event("blur"));
    expect(isHandActive()).toBe(false);
    space("keydown");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    expect(isHandActive()).toBe(false);
    space("keydown");
    app.command("edit.deselectAll");
    await app.settle(300);
    expect(isHandActive()).toBe(false);
    space("keydown");
    app.send("ribbon.invoke", { toolId: "duplicate" });
    await app.settle(300);
    expect(isHandActive()).toBe(false);
  });
  it("sketch mode puts both ways down", async () => {
    await open();
    app.send("ribbon.invoke", { toolId: "hand" });
    await app.settle(300);
    app.command("mode.sketch");
    await app.settle(700);
    expect(isHandActive()).toBe(false);
    expect(document.documentElement.dataset.hand).toBeUndefined();
    space("keydown");
    expect(isHandActive()).toBe(false);
  });
});
