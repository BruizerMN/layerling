// @vitest-environment jsdom
/*
 * U3: a rebuild that finishes later does not take the person away from what they have selected since (P43). It still
 * selects its object when they stayed on it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";

const gate = vi.hoisted(() => ({ waits: [] as Array<() => void> }));
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await new Promise<void>((resolve) => gate.waits.push(resolve)); return { ...old, qrCode: settings }; } };
});

let app: App;
const release = async () => { gate.waits.splice(0).forEach((resolve) => resolve()); await app.settle(900); };
afterEach(() => { gate.waits.splice(0).forEach((resolve) => resolve()); app?.close(); });

const code = (id: string, x: number) => box(id, { x, qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never);
async function rebuilding() {
  app = await App.open([code("Q", 0), code("R", -90), box("B", { x: 90 })]);
  app.select("Q");
  app.inspectorShown();
  app.send("objects.watch", { watching: true });
  await app.settle(600);
  app.inspector("Q", "qr.text", "setValue", { text: "two" });
  await app.settle();
}
const selection = () => ([...app.posts].reverse().find((post) => post.type === "objects.selection")?.payload as { ids: string[] }).ids;
const textOf = async (id: string) => (((await app.save()).document.states[0].nodes as { definition: { id: string; qrCode?: { text: string } } }[]).find((node) => node.definition.id === id)!.definition.qrCode!.text);

describe("a late rebuild and the selection", () => {
  it("leaves a later selection alone, while its result is still written", async () => {
    await rebuilding();
    app.select("B");
    await app.settle(300);
    await release();
    expect(selection()).toEqual(["B"]);
    expect(await textOf("Q")).toBe("two");
    app.command("edit.delete");
    await app.settle(600);
    expect(Object.keys(await app.scene()).sort()).toEqual(["Q", "R"]);
  });

  it("selects its object as before when the person stayed on it", async () => {
    await rebuilding();
    await release();
    expect(selection()).toEqual(["Q"]);
  });

  it("leaves an added selection and an emptied one alone", async () => {
    await rebuilding();
    app.send("objects.invoke", { op: "select", args: { ids: ["B"], mode: "toggle" } });
    await app.settle(300);
    await release();
    expect([...selection()].sort()).toEqual(["B", "Q"]);
    app.inspector("Q", "qr.text", "setValue", { text: "three" });
    await app.settle();
    app.command("edit.deselectAll");
    await app.settle(300);
    await release();
    expect(selection()).toEqual([]);
  });

  it("stays put when an edit still waiting its turn is refused for the object no longer being selected (existing behaviour)", async () => {
    await rebuilding(); // Q rebuilding; the queue is busy
    const waiting = app.inspector("R", "qr.text", "setValue", { text: "r2" });
    await app.settle();
    app.select("B");
    await app.settle(300);
    await release();
    await release();
    expect(await app.ack(waiting)).toMatchObject({ status: "refused" }); // a card edit works on the selection: NOT fixed here
    expect(selection()).toEqual(["B"]);
    expect(await textOf("R")).toBe("one");
  });

  it("is one step to undo, and Undo gives back the text", async () => {
    await rebuilding();
    app.select("B");
    await app.settle(300);
    await release();
    await app.undo();
    expect(await textOf("Q")).toBe("one");
  });
});
