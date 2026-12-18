// @vitest-environment jsdom
/*
 * 053: picture.v1. The host asks (picture.capture) for a PNG of the current view; the page renders with the one clean renderer, uploads the bytes to the token's endpoint and answers picture.captured with
 * the size, the scale used, the byte length and SHA-256, or picture.failed. The document is never touched.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { sha256Hex } from "@/lib/host/nativeSave";

let app: App;
afterEach(() => { app?.close(); });

// A real 2 x 1 PNG (transparent), as the canvas would give it.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
const doc = () => JSON.stringify((window as any).__layerlingViewportHandlers.current.documentState().shapes);
const reply = (type: string) => app.posts.filter((post) => post.type === type).map((post) => post.payload as Record<string, any>);

async function open() {
  app = await App.open([box("A")]);
  await app.settle(500);
}

describe("picture.capture", () => {
  it("renders with the viewport's clean capture, uploads the PNG and answers with its size, scale, length and hash; the document is untouched", async () => {
    await open();
    const calls: Array<Record<string, unknown>> = [];
    (window as any).layerlingCaptureImage = (options: any) => { calls.push(options); options.report({ width: 2, height: 1, scale: 1.5 }); return PNG; };
    const before = doc();
    const changes = reply("document.changed").length;
    app.send("picture.capture", { requestId: "p1", transparent: true, uploadToken: "tok1" });
    await app.settle(1500);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ transparent: true, scale: 2 });
    expect(typeof calls[0].plate).toBe("boolean");
    const [captured] = reply("picture.captured");
    const bytes = Uint8Array.from(atob(PNG.split(",")[1]), (c) => c.charCodeAt(0));
    expect(captured).toMatchObject({ requestId: "p1", width: 2, height: 1, scale: 1.5, length: bytes.byteLength });
    expect(captured.sha256).toBe(await sha256Hex(bytes));
    const uploaded = app.uploads.get("tok1")!;
    expect(uploaded.reduce((n, chunk) => n + chunk.byteLength, 0)).toBe(bytes.byteLength);
    expect(doc()).toBe(before);
    expect(reply("document.changed")).toHaveLength(changes);
    expect(reply("picture.failed")).toHaveLength(0);
  });

  it("asks for an opaque picture when transparent is off", async () => {
    await open();
    const calls: Array<Record<string, unknown>> = [];
    (window as any).layerlingCaptureImage = (options: any) => { calls.push(options); options.report({ width: 2, height: 1, scale: 2 }); return PNG; };
    app.send("picture.capture", { requestId: "p2", transparent: false, uploadToken: "tok2" });
    await app.settle(1500);
    expect(calls[0]).toMatchObject({ transparent: false });
    expect(reply("picture.captured")).toHaveLength(1);
  });

  it("says why when the capture gives nothing, or the 3D view is not there", async () => {
    await open();
    (window as any).layerlingCaptureImage = () => "";
    app.send("picture.capture", { requestId: "p3", transparent: true, uploadToken: "tok3" });
    await app.settle(1500);
    expect(reply("picture.failed")).toEqual([expect.objectContaining({ requestId: "p3", code: "capture-failed" })]);
    delete (window as any).layerlingCaptureImage;
    app.send("picture.capture", { requestId: "p4", transparent: true, uploadToken: "tok4" });
    await app.settle(1500);
    expect(reply("picture.failed").at(-1)).toMatchObject({ requestId: "p4", code: "unavailable" });
    expect(reply("picture.captured")).toHaveLength(0);
  });
});
