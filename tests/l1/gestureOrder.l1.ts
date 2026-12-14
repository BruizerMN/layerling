// @vitest-environment jsdom
/*
 * A drag or resize in the 3D view never starts from a state that an earlier typed value has yet to change. Real viewport, real pointer events.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import { pointer, screenOf, sizeTheView } from "./pointer";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await gate.wait; return { ...old, qrCode: settings }; } };
});

let app: App;
afterEach(() => { gate.open?.(); gate.open = null; app?.close(); vi.restoreAllMocks(); });

const objects = () => [box("Q", { x: -60, qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never), box("B"), box("C", { x: 60 })];

async function open() {
  sizeTheView();
  gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
  app = await App.open(objects());
  app.select("Q");
  app.inspectorShown();
  app.send("objects.watch", { watching: true });
  await app.settle(600);
}
/** Q's rebuild is held, so what is typed next waits in the Inspector's queue; B is selected. */
async function rebuilding() {
  await open();
  app.inspector("Q", "qr.text", "setValue", { text: "two" });
  await app.settle();
  app.select("B");
  await app.settle(600);
}
const finish = async () => { gate.open!(); await app.settle(1200); };
const view = () => document.querySelector(".three-workplane-host")!;
const heightHandle = () => document.querySelector("button.transform-handle.height-top:not(.slope-end)")!;
const centreOf = (element: Element) => { const style = (element as HTMLElement).style; return { x: parseFloat(style.getPropertyValue("--overlay-x")), y: parseFloat(style.getPropertyValue("--overlay-y")) }; };
type At = { x: number; y: number };
/** Press, move and let go, as fast as a hand can be: no render waited for. */
function drag(target: Element, from: At, by: At) {
  pointer(target, "pointerdown", from);
  pointer(target, "pointermove", { x: from.x + by.x / 2, y: from.y + by.y / 2 });
  pointer(target, "pointermove", { x: from.x + by.x, y: from.y + by.y });
  pointer(target, "pointerup", { x: from.x + by.x, y: from.y + by.y });
}
const dragHeight = () => { const handle = heightHandle(); drag(handle, centreOf(handle), { x: 0, y: -60 }); };
const dimensionBox = () => document.querySelector<HTMLButtonElement>("button.dimension-label")!;
const dragBody = (x: number) => drag(view(), screenOf(x, 10, 0), { x: 90, y: 0 });
const scene = () => app.scene();

describe("a gesture starts after what was typed before it", () => {
  it("control: with nothing waiting, the height handle and a body drag act at once", async () => {
    await open();
    app.select("B");
    await app.settle(600);
    dragHeight();
    await app.settle(600);
    expect((await scene()).B.height).toBeGreaterThan(20);
    dragBody(0);
    await app.settle(600);
    expect((await scene()).B.x).toBeGreaterThan(0);
  });

  it("a resize starts from the typed height, not over it", async () => {
    await rebuilding();
    const typed = await app.commitField("B", "height", "37");
    dragHeight();
    await app.settle(900);
    await finish();
    expect((await app.ack(typed)).status).toBe("applied");
    const after = (await scene()).B.height;
    expect(after).toBeGreaterThan(38);
    await app.undo(); // Q's rebuild, which landed last
    expect((await scene()).B.height).toBe(after);
    await app.undo();
    expect((await scene()).B.height).toBe(37);
    await app.undo();
    expect((await scene()).B.height).toBe(20);
  });

  it("a move is recorded after the typed value: Undo takes back the move first", async () => {
    await rebuilding();
    await app.commitField("B", "height", "37");
    dragBody(0);
    await app.settle(900);
    await finish();
    const moved = (await scene()).B;
    expect(moved.height).toBe(37);
    expect(moved.x).toBeGreaterThan(0);
    await app.undo(); // Q's rebuild, which landed last
    expect((await scene()).B).toMatchObject({ x: moved.x, height: 37 });
    await app.undo();
    expect((await scene()).B).toMatchObject({ x: 0, height: 37 });
  });
});

const answered = (token: string) => app.posts.some((post) => post.type === "inspector.flushed" && post.payload.token === token);
const selection = () => ([...app.posts].reverse().find((post) => post.type === "objects.selection")?.payload as { ids: string[] }).ids;
/** Q's rebuild is held and Q's own height is queued behind it, so a gesture on Q has to wait; Q is selected. */
async function queuedOnTheRebuildingObject() {
  await rebuilding();
  await app.commitField("Q", "height", "37");
  app.select("Q");
  await app.settle(600);
}

describe("the pressed thing, not the place", () => {
  it("a body that the typed value moves out from under the pointer is still the one dragged", async () => {
    await rebuilding();
    await app.commitField("B", "positionX", "40");
    dragBody(0);
    await app.settle(900);
    await finish();
    const after = await scene();
    expect(after.B.x).toBeGreaterThan(41);
    expect(after.C.x).toBe(60);
    expect(selection()).toEqual(["B"]);
  });

  it("and so is a handle", async () => {
    await rebuilding();
    await app.commitField("B", "positionX", "40");
    dragHeight();
    await app.settle(900);
    await finish();
    const after = (await scene()).B;
    expect(after.x).toBe(40);
    expect(after.height).toBeGreaterThan(21);
  });
});

describe("what a gesture does not pull ahead", () => {
  it("a value queued on the object being rebuilt: the drag waits, and nothing is refused", async () => {
    await queuedOnTheRebuildingObject();
    dragBody(-60);
    await app.settle(600);
    expect((await scene()).Q).toMatchObject({ x: -60, height: 20 });
    await finish();
    const after = (await scene()).Q;
    expect(after.height).toBe(37);
    expect(after.x).toBeGreaterThan(-60);
  });

  it("a drag elsewhere does not wait for that rebuild", async () => {
    await queuedOnTheRebuildingObject();
    app.select("C");
    await app.settle(300);
    dragBody(60);
    await app.settle(600);
    const before = await scene();
    expect(before.C.x).toBeGreaterThan(60);
    expect(before.Q.height).toBe(20);
    await finish();
    expect((await scene()).Q.height).toBe(37);
  });

  it("a held command: the drag waits behind it", async () => {
    await rebuilding();
    await app.commitField("B", "height", "37");
    app.setLocked("C", true);
    dragBody(0);
    await app.settle(600);
    expect((await scene()).B).toMatchObject({ x: 0, height: 37 });
    expect((await scene()).C.locked).toBe(false);
    await finish();
    const after = await scene();
    expect(after.B.x).toBeGreaterThan(0);
    expect(after.C.locked).toBe(true);
  });

  it("Save's barrier still comes after the rebuild that was passed", async () => {
    await rebuilding();
    await app.commitField("B", "height", "37");
    dragBody(0);
    await app.settle(900);
    expect((await scene()).B.x).toBeGreaterThan(0);
    app.send("inspector.flush", { token: "t1" });
    await app.settle(600);
    expect(answered("t1")).toBe(false);
    await finish();
    expect(answered("t1")).toBe(true);
  });
});

describe("a press that is waiting", () => {
  const press = () => { const at = screenOf(-60, 10, 0); pointer(view(), "pointerdown", at); pointer(view(), "pointermove", { x: at.x + 90, y: at.y }); return { x: at.x + 90, y: at.y }; };

  it("waits for its turn before what is typed after it, so the later value stands", async () => {
    await queuedOnTheRebuildingObject();
    dragHeight();
    await app.settle(300);
    await app.commitField("Q", "height", "50");
    await finish();
    await app.settle(900);
    expect((await scene()).Q.height).toBe(50);
  });

  it.each([
    ["Escape", () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }],
    ["the pointer being cancelled", () => { pointer(view(), "pointercancel", { x: 0, y: 0 }); }],
    ["the window losing focus", () => { window.dispatchEvent(new Event("blur")); }],
    ["another selection", () => { app.select("C"); }],
  ])("is dropped by %s, and the queued value still lands", async (_name, cancel) => {
    await queuedOnTheRebuildingObject();
    const to = press();
    await app.settle(200);
    cancel();
    await app.settle(200);
    pointer(view(), "pointerup", to);
    await finish();
    await app.settle(600);
    expect((await scene()).Q).toMatchObject({ x: -60, height: 37 });
    // Escape waits its turn as a key too (U1): it must not then take the selection from under the person.
    if (_name === "Escape") expect(selection()).toEqual(["Q"]);
  });

  it("is not joined by a second press", async () => {
    await queuedOnTheRebuildingObject();
    const to = press();
    pointer(view(), "pointerup", to);
    dragBody(60);
    await finish();
    await app.settle(900);
    const after = await scene();
    expect(after.Q.x).toBeGreaterThan(-60);
    expect(after.C.x).toBe(60);
  });

  it("let go without moving is a click, and waits for nothing", async () => {
    await queuedOnTheRebuildingObject();
    app.select("Q", "C");
    await app.settle(300);
    const at = screenOf(60, 10, 0);
    pointer(view(), "pointerdown", at, { shiftKey: true });
    pointer(view(), "pointerup", at, { shiftKey: true });
    await app.settle(300);
    expect(selection()).toEqual(["Q"]);
    await finish();
    expect((await scene()).C.x).toBe(60);
  });
});

describe("the 3D view's menu and typed boxes take their turn too", () => {
  const rightClick = (x: number) => { const at = screenOf(x, 10, 0); pointer(view(), "pointerdown", at, { button: 2 }); pointer(view(), "pointerup", at, { button: 2 }); };
  /** Right-click at the body, then answer the app's native menu as the person would. */
  async function choose(x: number, key: string) {
    rightClick(x);
    await app.settle(300);
    const menu = [...app.posts].reverse().find((post) => post.type === "menu.show")!.payload;
    app.send("menu.result", { menuId: menu.menuId, key, shift: false });
    await app.settle(300);
  }

  it("Duplicate from the right-click menu copies the object as typed", async () => {
    await rebuilding();
    await app.commitField("B", "height", "37");
    await choose(0, "duplicate");
    expect(Object.keys(await scene())).toHaveLength(3);
    await finish();
    expect(Object.values(await scene()).filter((shape) => shape.height === 37)).toHaveLength(2);
  });

  it("with nothing waiting, the menu acts at once", async () => {
    await open();
    app.select("B");
    await app.settle(600);
    await choose(0, "duplicate");
    expect(Object.keys(await scene())).toHaveLength(4);
  });

  it("a height typed in the 3D view's box stands over one typed before it, and is entered once", async () => {
    await queuedOnTheRebuildingObject();
    dimensionBox().click();
    await app.settle(300);
    const input = document.querySelector<HTMLInputElement>("input.dimension-input, .dimension-editor input, input[class*=dimension]")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "50");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await app.settle(100);
    const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    enter();
    enter();
    await app.settle(300);
    const before = (await scene()).Q;
    expect([before.height, before.width]).toEqual([20, 20]);
    await finish();
    await app.settle(900);
    const after = (await scene()).Q;
    expect([after.height, after.width].sort()).toContain(50);
  });
});

describe("the other handles, several bodies, and Redo", () => {
  const held = () => (window as unknown as { __layerlingViewportHandlers: { current: { documentState(): { shapes: Array<Record<string, any>> } } } }).__layerlingViewportHandlers.current.documentState().shapes;
  const shapeB = () => held().find((shape) => shape.id === "B")!;

  it("a turn starts from the typed height", async () => {
    await rebuilding();
    await app.commitField("B", "height", "37");
    const handle = document.querySelector<HTMLElement>("button.rotate-handle")!;
    const from = centreOf(handle);
    drag(handle, from, { x: 70, y: 50 });
    await app.settle(900);
    await finish();
    const after = shapeB();
    expect(after.height).toBe(37);
    expect(JSON.stringify([after.rotation, after.rotationX, after.rotationZ, after.orientation])).not.toBe(JSON.stringify([0, undefined, undefined, undefined]));
  });

  it("several bodies move together after the typed value, as one step; Redo brings everything back", async () => {
    await rebuilding();
    app.select("B", "C");
    await app.settle(600);
    await app.commitField("B", "height", "37");
    dragBody(0);
    await app.settle(900);
    await finish();
    const moved = await scene();
    expect(moved.B.height).toBe(37);
    expect(moved.B.x).toBeGreaterThan(0);
    expect(moved.C.x - 60).toBeCloseTo(moved.B.x, 5);
    await app.undo(); // Q's rebuild, which landed last
    await app.undo();
    expect([(await scene()).B.x, (await scene()).C.x]).toEqual([0, 60]);
    await app.redo();
    await app.redo();
    expect(await scene()).toEqual(moved);
  });
});
