// @vitest-environment jsdom
/*
 * The system clipboard may refuse the write of a Copy or a Cut. The page's own copy is held at once, so Paste inside the app
 * works; the notice must say so, and name what the fallback did. Undo and Redo never touch the system clipboard.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box, type Saved } from "./harness";

let app: App;
afterEach(() => {
  app?.close();
  delete (navigator as any).clipboard;
  delete (document as any).execCommand;
});

const key = (name: string, ctrl = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: ctrl, bubbles: true, cancelable: true }));
const notice = () => [...document.querySelectorAll("[role=status]")].map((element) => element.textContent?.trim()).filter(Boolean).join(" / ");
const names = (saved: Saved) => Object.values(saved.scene).map((s) => s.name).join(" ");

function clipboard(writeText: (text: string) => Promise<void> | undefined) {
  const calls = vi.fn(writeText as any);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: calls, readText: () => Promise.reject(new Error("no read")) } });
  return calls;
}
async function opened() {
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
  app.select("A");
  await app.settle(400);
}

describe("Copy", () => {
  it("says so when the system refuses the write and the fallback did not work either", async () => {
    const write = clipboard(() => Promise.reject(new Error("denied")));
    await opened();
    key("c", true);
    await app.settle(300);
    expect(write).toHaveBeenCalledTimes(1);
    expect(notice()).toContain("Copied 1 shape");
    expect(notice()).toContain("system clipboard could not be written");
    expect(notice()).toContain("the system refused it and the fallback copy did not work either");
    expect(notice()).toContain("Pasting inside Hundchen still works");
  });
  it("names a refusal that the fallback made good for: nothing is wrong, nothing is said", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    (document as any).execCommand = () => true;
    await opened();
    key("c", true);
    await app.settle(300);
    expect(notice()).not.toContain("could not be written");
  });
  it("says nothing when the write succeeds", async () => {
    clipboard(() => Promise.resolve());
    await opened();
    key("c", true);
    await app.settle(300);
    expect(notice()).not.toContain("could not be written");
  });
  it("names a page without clipboard access", async () => {
    await opened();
    key("c", true);
    await app.settle(300);
    expect(notice()).toContain("this page has no clipboard access and the fallback copy did not work");
  });
});

describe("Cut", () => {
  it("removes the object, keeps the copy for Paste in the app, and says the system clipboard was not written", async () => {
    const write = clipboard(() => Promise.reject(new Error("denied")));
    await opened();
    key("x", true);
    await app.settle(400);
    expect(names(await app.save())).toBe("B C");
    expect(notice()).toContain("Cut");
    expect(notice()).toContain("system clipboard could not be written");
    expect(write).toHaveBeenCalledTimes(1);
    key("v", true);
    await app.settle(500);
    expect(Object.keys((await app.save()).scene)).toHaveLength(3); // the copy came back from the page's own clipboard
  });
  it("Undo and Redo do not write the system clipboard", async () => {
    const write = clipboard(() => Promise.resolve());
    await opened();
    key("x", true);
    await app.settle(400);
    expect(write).toHaveBeenCalledTimes(1);
    await app.undo();
    await app.redo();
    await app.undo();
    expect(write).toHaveBeenCalledTimes(1);
    expect(names(await app.save())).toBe("A B C");
  });
  it("a refused Cut writes nothing and says nothing about the clipboard", async () => {
    const write = clipboard(() => Promise.reject(new Error("denied")));
    await opened();
    app.setLocked("A", true);
    key("x", true);
    await app.settle(400);
    expect(write).not.toHaveBeenCalled();
    expect(notice()).not.toContain("could not be written");
    expect(names(await app.save())).toBe("A B C");
  });
});
