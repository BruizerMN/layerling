// @vitest-environment jsdom
/*
 * L1-3: editing sessions, through the native app's own paths. Written before the sessions were: the cases marked with a
 * ledger id reproduce what the code of Build 0153 did, the others hold what it already did right and must keep.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Scene } from "./harness";
import { expectViolation } from "./ledger";

let app: App;
afterEach(() => app?.close());

const three = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 })];
const changes = () => app.posts.filter((post) => post.type === "document.changed").map((post) => post.payload);
const tick = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
const key = (type: string, repeat = false, name = "ArrowRight") => window.dispatchEvent(new KeyboardEvent(type, { key: name, code: name, bubbles: true, repeat }));
async function holdArrow(repeats: number) {
  for (let i = 0; i < repeats; i += 1) { key("keydown", true); await app.settle(100); }
}
const brief = (scene: Scene) => `${scene.A.x} ${scene.A.height} ${scene.B.name}`;
const chainOf = async () => (await app.undoChain()).map(brief);

async function opened() {
  app = await App.open(three());
  app.select("A");
  await app.settle(300);
}

describe("a held key's run", () => {
  async function started() {
    await opened();
    key("keydown"); await app.settle(100);
    await holdArrow(2);
  }

  it("is one step", async () => {
    await started();
    key("keyup"); await app.settle(400);
    expect(await chainOf()).toEqual(["-37 20 B", "-40 20 B"]);
  });

  it("stays one step when a save is taken in the middle", async () => {
    await started();
    const saved = await app.save("save");
    expect(saved.scene.A.x).toBe(-37);
    await holdArrow(2);
    key("keyup"); await app.settle(400);
    expect(await chainOf()).toEqual(["-35 20 B", "-40 20 B"]);
  });

  it("marks later moves as unsaved at once, not when the key comes up (L1-V16)", async () => {
    await started();
    const saved = await app.save("save");
    app.send("document.saved", { saveId: "s1", revision: saved.revision, signature: saved.signature, fileName: "L1" });
    await tick();
    expect(changes().at(-1)).toMatchObject({ dirty: false });
    await holdArrow(2);
    await tick();
    expectViolation("L1-V16", changes().at(-1)!.dirty, true, false);
    key("keyup"); await app.settle(400);
    expect(changes().at(-1)).toMatchObject({ dirty: true });
  });

  it("a recovery package taken in the middle holds the moves, and the run is still one step", async () => {
    await started();
    const saved = await app.save("recovery");
    expect(saved.scene.A.x).toBe(-37);
    key("keyup"); await app.settle(400);
    expect(await chainOf()).toEqual(["-37 20 B", "-40 20 B"]);
  });

  it("Undo while the key is still down takes the whole run", async () => {
    await started();
    await app.undo();
    expect((await app.scene()).A.x).toBe(-40);
    key("keyup"); await app.settle(400);
    expect((await app.scene()).A.x).toBe(-40);
  });

  it("selecting something else ends the run: the next moves are the new object's, in their own step (L1-V20)", async () => {
    await started();
    app.select("B"); await app.settle(300);
    await holdArrow(1);
    key("keyup"); await app.settle(400);
    const chain = (await app.undoChain()).map((scene) => `${scene.A.x} ${scene.B.x}`);
    expectViolation("L1-V20", chain, ["-37 1", "-37 0", "-40 0"], ["-37 1", "-40 0"]);
  });
});

describe("a value typed in an Inspector field, then an edit from elsewhere", () => {
  async function typed() {
    await opened();
    app.inspectorShown();
    await app.settle(500);
    const height = app.field("Height");
    app.type(height, "37");
    return height;
  }

  it("the typed value is a step of its own, before the other edit (L1-V17)", async () => {
    await typed();
    app.rename("B", "B2");
    await app.settle(600);
    (document.activeElement as HTMLElement | null)?.blur();
    await app.settle(600);
    expectViolation("L1-V17", await chainOf(), ["-40 37 B2", "-40 37 B", "-40 20 B"], ["-40 37 B2", "-40 20 B"]);
  });

  it("the typed value survives into history even where a later command overwrites it (L1-V18)", async () => {
    await typed();
    app.setLocked("A", true);
    await app.settle(600);
    const heights = (await app.undoChain()).map((scene) => scene.A.height);
    expectViolation("L1-V18", heights.includes(37), true, false);
  });
});

describe("a native Inspector gesture, then an edit from elsewhere", () => {
  const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("A", "width", "gesture", { gesture: { id: "g1", phase }, ...extra });
  async function dragging() {
    await opened();
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    await app.ack(drag("begin"));
    await app.ack(drag("change", { value: 30 }));
    await app.settle(300);
  }
  const widths = async () => (await app.undoChain()).map((scene) => `${scene.A.width} ${scene.B.name}`);

  it("the drag is a step of its own, then the edit", async () => {
    await dragging();
    app.rename("B", "B2");
    await app.settle(600);
    expect(await widths()).toEqual(["30 B2", "30 B", "20 B"]);
  });

  it("a save during the drag holds the drag's value and leaves it one step", async () => {
    await dragging();
    const saved = await app.save("recovery");
    expect(saved.scene.A.width).toBe(30);
  });

  it("cancelling takes back the drag's own change and nothing else", async () => {
    await opened();
    app.rename("C", "C2");
    await app.settle(300);
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    await app.ack(drag("begin"));
    await app.ack(drag("change", { value: 30 }));
    await app.ack(drag("cancel"));
    await app.settle(600);
    const scene = await app.scene();
    expect([scene.A.width, scene.C.name]).toEqual([20, "C2"]);
    expect(await app.undoChain()).toHaveLength(2);
  });

  // Held already by Build 0150's interrupt; kept so that sessions cannot lose it.
  it("the drag's newest value is a step of its own even when a lock follows before it is drawn", async () => {
    await dragging();
    app.hold();
    await app.ack(drag("change", { value: 31 }));
    app.setLocked("A", true);
    await app.settle(600);
    const seen = (await app.undoChain()).map((scene) => scene.A.width);
    expect(seen).toContain(31);
  });
});
