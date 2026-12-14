// @vitest-environment jsdom
/*
 * U1: the person's order is kept. An Inspector edit that is still on its way (behind a rebuild) is not overtaken by a
 * command from the Sidebar, Visual Groups, the toolbar or menu, or the keyboard; selecting is not made to wait; and Undo
 * takes the steps back in the order they were done.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await gate.wait; return { ...old, qrCode: settings }; } };
});

let app: App;
afterEach(() => { gate.open?.(); app?.close(); });

/** A code whose rebuild is held, so that the Inspector's queue is busy until `gate.open`; B is selected, its height typed. */
async function typedBehindARebuild() {
  gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
  app = await App.open([box("Q", { qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never), box("B", { x: 90 }), box("C", { x: -90 })]);
  app.select("Q");
  app.inspectorShown();
  app.send("objects.watch", { watching: true });
  await app.settle(600);
  app.inspector("Q", "qr.text", "setValue", { text: "two" });
  await app.settle();
  app.select("B");
  await app.settle(300);
  return app.commitField("B", "height", "37");
}
const finish = async () => { gate.open!(); await app.settle(1200); };
const selection = () => ([...app.posts].reverse().find((post) => post.type === "objects.selection")?.payload as { ids: string[] }).ids;
const key = (init: KeyboardEventInit) => document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const heights = async () => Object.fromEntries(Object.entries(await app.scene()).map(([id, shape]) => [id, shape.height]));

describe("an edit still on its way is not overtaken", () => {
  it.each([
    ["the Sidebar's padlock", () => app.setLocked("B", true)],
    ["Hide in the Sidebar", () => app.setHidden("B", true)],
    ["a Visual Groups padlock", () => app.send("visualGroups.invoke", { op: "toggleObjectLock", args: { id: "B" } })],
  ])("by %s", async (_name, command) => {
    const typed = await typedBehindARebuild();
    command();
    await finish();
    expect((await app.ack(typed)).status).toBe("applied");
    const after = (await app.scene()).B;
    expect([after.height, after.locked || after.hidden]).toEqual([37, true]);
  });

  it("by Delete from the menu; Undo then brings back the object as it was last typed, and the next Undo the height", async () => {
    await typedBehindARebuild();
    app.command("edit.delete");
    await finish();
    expect((await app.scene()).B).toBeUndefined();
    await app.undo();
    expect((await heights()).B).toBe(37);
    await app.undo();
    expect((await heights()).B).toBe(20);
  });

  it("by Duplicate from the menu: the copy is of the object as typed", async () => {
    await typedBehindARebuild();
    app.command("edit.duplicate");
    await finish();
    const after = await app.scene();
    expect(Object.values(after).filter((shape) => shape.height === 37)).toHaveLength(2);
  });

  it("by the Delete key", async () => {
    await typedBehindARebuild();
    key({ key: "Delete" });
    await app.settle(300);
    expect((await app.scene()).B).toBeDefined();
    await finish();
    expect((await app.scene()).B).toBeUndefined();
    await app.undo();
    expect((await heights()).B).toBe(37);
  });

  it("and a command asked for before a selection acts on the selection of its time", async () => {
    await typedBehindARebuild();
    app.command("edit.delete");
    app.select("C");
    await finish();
    const after = await app.scene();
    expect([Object.keys(after).sort(), selection()]).toEqual([["C", "Q"], ["C"]]);
  });

  it("and a click in the 3D view while a command waits is not lost to it", async () => {
    await typedBehindARebuild();
    app.command("edit.delete");
    // The very function the viewport calls on a click: it does not come through the command gate.
    (window as unknown as { __layerlingViewportHandlers: { current: { select(id: string): void } } }).__layerlingViewportHandlers.current.select("C");
    await app.settle(300);
    await finish();
    expect([Object.keys(await app.scene()).sort(), selection()]).toEqual([["C", "Q"], ["C"]]);
  });

  it("selecting is answered at once while only edits are waiting, and the edit still goes to its own object", async () => {
    const typed = await typedBehindARebuild();
    app.select("C");
    await app.settle(300);
    expect(selection()).toEqual(["C"]);
    await finish();
    expect((await app.ack(typed)).status).toBe("applied");
    expect(await heights()).toMatchObject({ B: 37, C: 20 });
  });

  it("and Save's barrier comes after a held command, with nothing stuck", async () => {
    await typedBehindARebuild();
    app.setLocked("B", true);
    const flushed = app.flush();
    await finish();
    await flushed;
    expect((await app.scene()).B).toMatchObject({ height: 37, locked: true });
  });

  it("does not wait for a rebuild that is merely under way: the lock holds and the rebuild is refused, as L1 says", async () => {
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    app = await App.open([box("Q", { qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never)]);
    app.select("Q");
    app.inspectorShown();
    await app.settle(600);
    const rebuild = app.inspector("Q", "qr.text", "setValue", { text: "two" });
    await app.settle(300);
    app.setLocked("Q", true);
    await app.settle(300);
    expect((await app.scene()).Q.locked).toBe(true); // at once, before the rebuild lands
    await finish();
    expect((await app.ack(rebuild)).status).toBe("refused");
  });

  it("with nothing waiting, a command runs as it is delivered", async () => {
    app = await App.open([box("B")]);
    await app.settle(600);
    app.hold();
    app.setLocked("B", true);
    await app.drain();
    app.release();
    expect((await app.scene()).B.locked).toBe(true);
  });
});
