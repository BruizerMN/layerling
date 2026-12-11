// @vitest-environment jsdom
/*
 * Package B (Build 0173): a deferred Inspector edit (a vase body built later) through the REAL native bridge, editor and L1 boundary, with something else
 * happening while it is pending. The worker is a stand-in the test releases by hand, so each interleaving is stated, not hoped for; the asynchronous
 * boundary and the dependency ticket are the real ones.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { makeShapeFromAsset, libraryShapeAssets } from "@/lib/shapeCatalog";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { App, box } from "./harness";

const waiting: Array<() => void> = [];
const g = globalThis as any;
let before: unknown;
beforeAll(() => {
  before = g.Worker;
  g.Worker = class {
    onmessage: any = null; onerror: any = null;
    postMessage(request: any) { if (request?.settings) waiting.push(() => this.onmessage?.({ data: { requestId: request.requestId, error: "stand-in" } })); }
    addEventListener() {} removeEventListener() {} terminate() {}
  };
});
afterAll(() => { g.Worker = before; });

let app: App;
afterEach(() => { waiting.length = 0; app?.close(); });

const vase = () => canonicalizeShape({ ...makeShapeFromAsset(libraryShapeAssets.find((a) => a.kind === "vase")!, { x: -40, z: 0 }), id: "V", name: "V" } as never);
async function opened() {
  app = await App.open([vase(), box("B", { x: 40 })]);
  app.select("V");
  app.send("inspector.watch", { watching: true, handles: ["object"] });
  await app.settle(500);
}
const object = () => (window as any).__layerlingViewportHandlers.current.documentState().shapes.find((s: any) => s.id === "V");
const twist = () => object()?.vase?.twist ?? 0;
const type = (value: string) => app.inspector("V", "vase.twist", "setValue", { text: value });
const built = async () => { for (let i = 0; i < 200 && !waiting.length; i += 1) await app.settle(10); expect(waiting.length).toBeGreaterThan(0); };
const release = () => { waiting.splice(0).forEach((answer) => answer()); };

describe("a deferred Inspector edit", () => {
  it("is not in the document, and not answered, until it is built; then it is one Undo step", async () => {
    await opened();
    const op = type("61");
    await built();
    let answered = false;
    void app.ack(op).then(() => { answered = true; });
    await app.settle(300);
    expect([twist(), answered]).toEqual([0, false]);
    release();
    expect((await app.ack(op)).status).toBe("applied");
    await app.settle(300);
    expect(twist()).toBe(61);
    await app.undo();
    expect(twist()).toBe(0);
  });

  it("keeps a rename made while it was pending", async () => {
    await opened();
    const op = type("62");
    await built();
    app.rename("V", "Renamed");
    await app.settle(300);
    release();
    expect((await app.ack(op)).status).toBe("applied");
    await app.settle(300);
    expect([twist(), object().name]).toEqual([62, "Renamed"]);
  });

  it("is refused when Lock Object arrived while it was pending: nothing of it is written", async () => {
    await opened();
    const op = type("63");
    await built();
    app.setLocked("V", true);
    await app.settle(300);
    release();
    expect((await app.ack(op)).status).toBe("refused");
    await app.settle(300);
    expect([twist(), object().locked]).toEqual([0, true]);
  });

  it("is refused after an Undo took back what it was built on, and never brings it back", async () => {
    await opened();
    const first = type("30");
    await built(); release();
    await app.ack(first);
    await app.settle(300);
    const second = type("64");
    await built();
    await app.undo();
    expect(twist()).toBe(0);
    release();
    expect((await app.ack(second)).status).toBe("refused");
    await app.settle(300);
    expect(twist()).toBe(0);
  });

  it("goes to its own object when the selection has moved on", async () => {
    await opened();
    const op = type("65");
    await built();
    app.select("B");
    await app.settle(300);
    release();
    expect((await app.ack(op)).status).toBe("applied");
    await app.settle(300);
    expect(twist()).toBe(65);
  });

  it("of a drag that a lock interrupts is dropped", async () => {
    await opened();
    const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("V", "vase.twist", "gesture", { gesture: { id: "d1", phase }, ...extra });
    await app.ack(drag("begin"));
    const change = drag("change", { position: 66 });
    await built();
    app.setLocked("V", true);
    await app.settle(300);
    release();
    expect(["interrupted", "refused"]).toContain((await app.ack(change)).status);
    await app.settle(500);
    expect(twist()).toBe(0);
  });

  it("of a drag cancelled while pending leaves no value and no step", async () => {
    await opened();
    const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("V", "vase.twist", "gesture", { gesture: { id: "d2", phase }, ...extra });
    await app.ack(drag("begin"));
    const change = drag("change", { position: 67 });
    await built();
    const cancel = drag("cancel");
    await app.settle(200);
    release();
    await app.ack(change); await app.ack(cancel);
    await app.settle(500);
    expect(twist()).toBe(0);
    await app.undo();
    expect(object()).toBeTruthy();
    expect(twist()).toBe(0);
  });
});
