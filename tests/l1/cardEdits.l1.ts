// @vitest-environment jsdom
/*
 * U1, card edits. A card command (QR text, SBC board, text block, name tags, wrap) works on the selected object. One made
 * for an object that is no longer selected when its turn comes must still be applied to THAT object, and what the person
 * selected meanwhile must stay selected.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await gate.wait; return { ...old, qrCode: settings }; } };
});
vi.mock("@/lib/editorSbcBoard", async (original) => {
  const actual = await original<typeof import("@/lib/editorSbcBoard")>();
  return { ...actual, regeneratedSbcBoardShape: async (old: Record<string, unknown>, settings: unknown) => ({ ...old, sbcBoard: settings }) };
});

let app: App;
afterEach(() => { gate.open?.(); app?.close(); });

const code = (text: string) => ({ qrCode: { text, errorCorrection: "M", style: "code", codeHeight: 2 } }) as never;
const objects = () => [
  box("Q", code("one")),
  box("P", { x: 60, ...(code("old") as object) }),
  box("T", { x: -60, kind: "text", text: "Hi", font: "block" } as never),
  box("S", { x: 120, sbcBoard: { board: "pi4", clearance: 0.3, reach: 2 } } as never),
  box("W", { x: -120 }),
  box("C", { x: 180 }),
];
const selection = () => ([...app.posts].reverse().find((post) => post.type === "objects.selection")?.payload as { ids: string[] }).ids;

/** The top-level objects in full, by id, as a saved file holds them. */
async function objectsNow(): Promise<Record<string, any>> {
  const { document } = await app.save();
  const state = document.states.find((entry: any) => entry.id === document.sceneStateId) ?? document.states.at(-1);
  const nodes = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node]));
  return Object.fromEntries(state.rootNodeIds.map((id: string) => nodes.get(id).definition).map((shape: any) => [shape.id, shape]));
}

async function open(target: string) {
  app = await App.open(objects());
  app.select(target);
  app.inspectorShown();
  app.send("objects.watch", { watching: true });
  await app.settle(600);
}
/** The Inspector's queue is kept busy by Q's rebuild until `gate.open`; then `target` is selected. */
async function behindARebuild(target: string) {
  gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
  await open("Q");
  app.inspector("Q", "qr.text", "setValue", { text: "two" });
  await app.settle();
  app.select(target);
  await app.settle(300);
}
const finish = async () => { gate.open!(); await app.settle(2500); };

const cards: [string, string, () => string, (scene: Record<string, any>) => unknown, unknown][] = [
  ["QR text", "P", () => app.inspector("P", "qr.text", "setValue", { text: "new" }), (s) => s.P.qrCode.text, "new"],
  ["SBC board", "S", () => app.inspector("S", "sbc.clearance", "setValue", { value: 0.6 }), (s) => s.S.sbcBoard.clearance, 0.6],
  ["a text block", "T", () => app.inspector("T", "textBlock", "action", { values: { lines: "One\nTwo" } }), (s) => Object.values(s).some((shape: any) => JSON.stringify(shape).includes('"Two"')), true],
  ["name tags", "T", () => app.inspector("T", "nameList", "action", { values: { names: "Ann\nBo" } }), (s) => Object.values(s).some((shape: any) => JSON.stringify(shape).includes('"Bo"')), true],
  ["wrap", "W", () => app.inspector("W", "wrap.apply", "action"), (s) => Boolean(s.W?.cylinderWrap), true],
];

describe("a card edit goes to the object it was typed for", () => {
  it.each(cards)("%s, waiting its turn while something else is selected", async (_name, target, send, read, expected) => {
    await behindARebuild(target);
    const op = send();
    await app.settle();
    app.select("C");
    await app.settle(300);
    await finish();
    const ack = await app.ack(op);
    expect([ack.status, ack.message]).toEqual(["applied", undefined]);
    expect(read(await objectsNow())).toEqual(expected);
    expect(selection()).toEqual(["C"]);
  });

  it.each(cards)("%s, arriving after something else was selected", async (_name, target, send, read, expected) => {
    await open(target);
    app.select("C");
    await app.settle(300);
    const ack = await app.ack(send());
    await app.settle(1200);
    expect([ack.status, ack.message]).toEqual(["applied", undefined]);
    expect(read(await objectsNow())).toEqual(expected);
    expect(selection()).toEqual(["C"]);
  });
});

describe("around a card edit", () => {
  it("keeps what was set up for the object: the wrap diameter typed before something else was selected", async () => {
    await behindARebuild("W");
    app.inspector("W", "wrap.diameter", "setValue", { value: 90 });
    const op = app.inspector("W", "wrap.apply", "action");
    await app.settle();
    app.select("C");
    await app.settle(300);
    await finish();
    expect((await app.ack(op)).status).toBe("applied");
    expect((await objectsNow()).W.cylinderWrap).toMatchObject({ diameter: 90 });
  });

  it("is one step of its own: Undo takes back the card edit and leaves the edit before it", async () => {
    await behindARebuild("P");
    app.inspector("P", "qr.text", "setValue", { text: "new" });
    await app.settle();
    app.select("C");
    await app.settle(300);
    await finish();
    await app.undo();
    const after = await objectsNow();
    expect([after.P.qrCode.text, after.Q.qrCode.text]).toEqual(["old", "two"]);
    await app.redo();
    expect((await objectsNow()).P.qrCode.text).toBe("new");
  });

  it("a Delete asked for just after it acts on what was selected, not on the card's object", async () => {
    await behindARebuild("W");
    app.inspector("W", "wrap.apply", "action");
    await app.settle();
    app.select("C");
    app.command("edit.delete");
    await finish();
    const after = await objectsNow();
    expect([Boolean(after.W?.cylinderWrap), after.C]).toEqual([true, undefined]);
  });
});

describe("an action on several selected objects", () => {
  const answer = async (opId: string) => {
    await app.settle(1200);
    return app.posts.find((post) => post.type === "inspector.actAck" && post.payload.opId === opId)?.payload;
  };
  const act = (action: string, args: Record<string, unknown>) => {
    app.send("inspector.act", { opId: `act-${action}`, seq: 900, action, args, objectIds: ["W", "C"] });
    return `act-${action}`;
  };

  async function queued(action: string, args: Record<string, unknown>) {
    await behindARebuild("W");
    app.select("W", "C");
    await app.settle(300);
    const op = act(action, args);
    await app.settle();
    app.select("T");
    await app.settle(300);
    await finish();
    return (await answer(op))?.status;
  }

  it("a colour chosen for two objects reaches them although something else was selected while it waited", async () => {
    expect(await queued("multi.setColor", { color: "#112233" })).toBe("applied");
    const after = await objectsNow();
    expect([after.W.color, after.C.color]).toEqual(["#112233", "#112233"]);
    expect(selection()).toEqual(["T"]);
  });

  it("Group, chosen for two objects, groups those two and leaves the later selection", async () => {
    expect(await queued("multi.group", {})).toBe("applied");
    const after = await objectsNow();
    expect([after.W, after.C, Boolean(after.T)]).toEqual([undefined, undefined, true]);
    expect(selection()).toEqual(["T"]);
  });

  it("is still not applied when the selection had already changed before it arrived", async () => {
    await open("W");
    app.select("T");
    await app.settle(300);
    expect((await answer(act("multi.setColor", { color: "#112233" })))?.status).toBe("gone");
  });
});

describe("opening a group from the 3D view", () => {
  it("waits for a value still on its way to another object instead of losing it", async () => {
    await open("W");
    app.command("edit.deselectAll");
    app.select("W", "C");
    app.send("ribbon.native", { enabled: true });
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(2500);
    const viewport = () => (window as unknown as { __layerlingViewportHandlers: { current: { documentState(): { shapes: any[] }; openPart(groupId: string, partId: string): void } } }).__layerlingViewportHandlers.current;
    const group = viewport().documentState().shapes.find((shape) => shape.groupedShapes)!;
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    app.select("Q");
    await app.settle(300);
    app.inspector("Q", "qr.text", "setValue", { text: "two" });
    await app.settle();
    app.select("T");
    await app.settle(300);
    const typed = await app.commitField("T", "height", "37");
    app.select(group.id);
    await app.settle(300);
    viewport().openPart(group.id, group.groupedShapes[0].id);
    await app.settle(600);
    await finish();
    expect((await app.ack(typed)).status).toBe("applied");
  });
});
