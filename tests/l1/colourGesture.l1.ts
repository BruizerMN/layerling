// @vitest-environment jsdom
/*
 * The colour picker's continuous change (I1) in the real editor, together with the person's order (U1): a whole drag of the
 * Colors panel is one Undo step, Undo during it ends it as one step, a command asked for during it does not overtake it, and nothing stays held afterwards.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await gate.wait; return { ...old, qrCode: settings }; } };
});

let app: App;
afterEach(() => { gate.open?.(); gate.wait = null; app?.close(); });

const START = { A: "#112233", B: "#445566", C: "#778899" };
async function open(extra: Parameters<typeof box>[1] = {}) {
  app = await App.open([box("A", { color: START.A }), box("B", { color: START.B, x: 90 }), box("C", { color: START.C, x: -90 }), ...(extra.qrCode ? [box("Q", { x: 180, ...extra })] : [])]);
  app.inspectorShown();
  app.send("objects.watch", { watching: true });
  await app.settle(600);
}
let n = 0;
const colour = (ids: string[], phase: "begin" | "change" | "end" | "cancel", text?: string) => {
  const opId = `colour${++n}`;
  app.send("inspector.invoke", { opId, seq: 1000 + n, objectIds: ids, rowId: ids.length > 1 ? "multi.color" : "shapeColor", op: "gesture", gesture: { id: "picker", phase }, ...(text ? { text } : {}) });
  return opId;
};
const colours = async () => {
  const { document } = await app.save();
  const state = document.states.find((entry: { id: string }) => entry.id === document.sceneStateId) ?? document.states.at(-1);
  const byId = new Map(state.nodes.map((node: { nodeId: string }) => [node.nodeId, node]));
  return Object.fromEntries(state.rootNodeIds.map((id: string) => (byId.get(id) as { definition: { id: string; color: string } }).definition).map((shape: { id: string; color: string }) => [shape.id, shape.color]));
};
const drag = async (ids: string[]) => {
  app.select(...ids);
  await app.settle(300);
  const begin = colour(ids, "begin");
  expect((await app.ack(begin)).status).toBe("applied");
  for (const hex of ["#ff0000", "#00ff00"]) { expect((await app.ack(colour(ids, "change", hex))).status).toBe("applied"); await app.settle(100); }
};

describe.each([["one object", ["A"]], ["a multiple selection", ["A", "B"]]] as const)("the colour drag of %s", (_name, ids) => {
  const changed = (hex: string) => ({ ...START, ...Object.fromEntries(ids.map((id) => [id, hex])) });

  it("is one Undo step, and Redo brings the last colour back", async () => {
    await open();
    await drag([...ids]);
    await app.ack(colour([...ids], "end"));
    await app.settle(300);
    expect(await colours()).toEqual(changed("#00ff00"));
    await app.undo();
    expect(await colours()).toEqual(START);
    await app.redo();
    expect(await colours()).toEqual(changed("#00ff00"));
  });

  it("cancelled, leaves the originals and no step", async () => {
    await open();
    app.rename("C", "Seen");
    await app.settle(300);
    await drag([...ids]);
    await app.ack(colour([...ids], "cancel"));
    await app.settle(300);
    expect(await colours()).toEqual(START);
    await app.undo(); // the rename, not an empty colour step
    expect(((await app.save()).scene).C.name).toBe("C");
  });

  it("Delete asked for with a change still on its way waits for it; Undo returns the colour, then the original", async () => {
    await open();
    await drag([...ids]);
    colour([...ids], "change", "#0000ff");
    app.command("edit.delete"); // no render between the two
    await app.settle(1200);
    expect(Object.keys(await colours()).sort()).toEqual(Object.keys(START).filter((id) => !(ids as readonly string[]).includes(id)));
    await app.undo();
    expect(await colours()).toEqual(changed("#0000ff"));
    await app.undo();
    expect(await colours()).toEqual(START);
  });

  it("Undo asked for during the drag ends it where it is (undoing nothing yet); the next Undo takes back the whole drag", async () => {
    await open();
    await drag([...ids]);
    await app.undo();
    expect(await colours()).toEqual(changed("#00ff00"));
    expect((await app.ack(colour([...ids], "change", "#0000ff"))).status).toBe("interrupted");
    await app.settle(300);
    expect(await colours()).toEqual(changed("#00ff00"));
    await app.undo();
    expect(await colours()).toEqual(START);
    app.rename("C", "Free"); // nothing is left holding the document
    await app.settle(300);
    expect((await app.save()).scene.C.name).toBe("Free");
  });

  it("queued behind a rebuild, it is still one step and a command asked for after it follows it", async () => {
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    await open({ qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never);
    app.select("Q");
    await app.settle(300);
    app.inspector("Q", "qr.text", "setValue", { text: "two" });
    await app.settle();
    app.select(...ids);
    await app.settle(300);
    colour([...ids], "begin");
    colour([...ids], "change", "#ff0000");
    const ended = (colour([...ids], "change", "#00ff00"), colour([...ids], "end"));
    app.command("edit.delete");
    await app.settle(300);
    gate.open!();
    await app.settle(1500);
    expect((await app.ack(ended)).status).not.toBe("refused");
    for (const id of ids) expect(Object.keys(await colours())).not.toContain(id);
    await app.undo();
    expect(await colours()).toMatchObject(changed("#00ff00"));
    await app.undo();
    expect(await colours()).toMatchObject(START);
  });
});
