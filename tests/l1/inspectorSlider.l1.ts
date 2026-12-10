// @vitest-environment jsdom
/*
 * Package A: slider drags through the REAL native bridge and editor. One Undo step per completed drag, none for a cancelled one or one that ends where it
 * began; every value is judged by the common command review (P31); locks and Group Editing hold; numeric-entry-only rows refuse a slider.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const slide = (phase: string, extra: Record<string, unknown> = {}, id = "A", row = "rotateZ") => app.inspector(id, row, "gesture", { gesture: { id: "s1", phase }, ...extra });
async function opened(extra: Record<string, unknown> = {}) {
  app = await App.open([box("A", { x: -40, ...extra }), box("B", { x: 40 })]);
  app.select("A");
  app.send("inspector.watch", { watching: true, handles: ["object"] });
  await app.settle(500);
}
// The harness's scene summary has no rotation: read the live document, and walk Undo to see every step.
const object = () => (window as any).__layerlingViewportHandlers.current.documentState().shapes.find((shape: any) => shape.id === "A");
async function walk<T>(read: () => T): Promise<T[]> {
  const seen = [read()];
  for (let i = 0; i < 8; i += 1) {
    await app.undo();
    const now = read();
    if (JSON.stringify(now) === JSON.stringify(seen.at(-1))) break;
    seen.push(now);
  }
  return seen;
}
const turns = () => walk(() => Math.round(object().rotation ?? 0));

describe("a slider drag", () => {
  it("is one Undo step for all its values", async () => {
    await opened();
    await app.ack(slide("begin"));
    for (const position of [10, 25, 40]) expect((await app.ack(slide("change", { position }))).status).toBe("applied");
    await app.ack(slide("end"));
    await app.settle(500);
    expect(await turns()).toEqual([40, 0]);
  });

  it("cancelled, leaves the object and no step", async () => {
    await opened();
    await app.ack(slide("begin"));
    await app.ack(slide("change", { position: 40 }));
    await app.ack(slide("cancel"));
    await app.settle(500);
    expect(await turns()).toEqual([0]);
  });

  it("brought back to where the knob began, leaves no step", async () => {
    await opened();
    await app.ack(slide("begin"));
    await app.ack(slide("change", { position: 40 }));
    await app.ack(slide("change", { position: 0 }));
    await app.ack(slide("end"));
    await app.settle(500);
    expect(await turns()).toEqual([0]);
  });

  it("ends when Lock Object arrives before the newest value is drawn: the value is kept, the lock is its own step", async () => {
    await opened();
    await app.ack(slide("begin"));
    await app.ack(slide("change", { position: 20 }));
    app.hold();
    await app.ack(slide("change", { position: 30 }));
    app.setLocked("A", true);
    expect((await app.ack(slide("change", { position: 50 }))).status).toBe("interrupted");
    await app.settle(600);
    const chain = await walk(() => `${Math.round(object().rotation ?? 0)} ${Boolean(object().locked)}`);
    expect(chain).toEqual(["30 true", "30 false", "0 false"]);
  });

  it("of a locked object is refused at the start", async () => {
    await opened({ locked: true });
    expect((await app.ack(slide("begin"))).status).toBe("refused");
    expect(await turns()).toEqual([0]);
  });

  it("is refused on a property that takes numbers only", async () => {
    await opened();
    await app.ack(slide("begin", {}, "A", "width"));
    expect((await app.ack(slide("change", { position: 55 }, "A", "width"))).status).toBe("refused");
    await app.ack(slide("end", {}, "A", "width"));
    await app.settle(500);
    expect((await app.scene()).A.width).toBe(20);
  });
});

/* Package A, 3D: a group is edited as one object; its parts array and mesh stay the very same objects (the A2 identity invariant). */
describe("a slider drag on a group", () => {
  const part = (id: string, x: number) => box(id, { x });
  async function grouped(extra: Record<string, unknown> = {}) {
    app = await App.open([box("A", { groupedShapes: [part("p1", -5), part("p2", 5)], multicolor: true, ...extra }), box("B", { x: 60 })]);
    app.select("A");
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(600);
  }

  it("keeps the parts array and every part, through the drag and its Undo", async () => {
    await grouped();
    const parts = object().groupedShapes;
    expect(parts).toHaveLength(2);
    expect((await app.ack(slide("begin"))).status).toBe("applied");
    expect((await app.ack(slide("change", { position: 30 }))).status).toBe("applied");
    expect(object().groupedShapes).toBe(parts);
    await app.ack(slide("end"));
    await app.settle(500);
    expect(object().groupedShapes).toBe(parts);
    await app.undo();
    expect(object().groupedShapes).toBe(parts);
    expect(Math.round(object().rotation)).toBe(0);
  });

  it("of a locked group is refused", async () => {
    await grouped({ locked: true });
    expect((await app.ack(slide("begin"))).status).toBe("refused");
  });
});
