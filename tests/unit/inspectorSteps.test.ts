import { beforeAll, describe, expect, it } from "vitest";
import { InspectorEngine, type InvokeRequest } from "@/lib/inspector/engine";
import { loadTextFonts } from "@/lib/textFonts";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

/** Build 0149: consecutive steps pressed before the page has answered (the host cannot know the new value): nothing legitimate is lost and the stale and identity safeguards hold. */
beforeAll(async () => { await loadTextFonts(); });

function rig() {
  const editor = new FakeEditor([make("box", "A"), make("box", "B")], ["A"]);
  const engine = new InspectorEngine(Object.assign(editor, { canOpenGroup: () => false, canSeparateParts: () => false, snapStepMm: () => 1 }) as never);
  const height = (id = "A") => editor.shapes.find((s) => s.id === id)!.height!;
  // what a host with delayed answers sends: the figure and baseline it last HEARD (both old), and the seq of the edit it pressed on top of
  const step = (seq: number, extra: Partial<InvokeRequest> = {}, id = "A") =>
    engine.invoke({ opId: `o${seq}`, seq, objectIds: [id], rowId: "height", op: "step", dir: 1, baseline: 20, ...(seq > 1 ? { follows: seq - 1 } : { text: "20.00" }), ...extra } as InvokeRequest);
  return { editor, engine, height, step };
}

describe("steps sent before the previous one was answered", () => {
  it("all apply, one history step each", async () => {
    const { editor, height, step } = rig();
    const steps = editor.history.length;
    const acks = await Promise.all([step(1), step(2), step(3), step(4), step(5)]);
    expect(acks.map((a) => a.status)).toEqual(["applied", "applied", "applied", "applied", "applied"]);
    expect(height()).toBe(25);
    expect(editor.history.length).toBe(steps + 5);
  });

  it("without naming the previous edit an old baseline is still refused (the safeguard)", async () => {
    const { height, step } = rig();
    await step(1);
    const ack = await step(2, { follows: undefined, text: "20.00" });
    expect(ack.status).toBe("stale");
    expect(height()).toBe(21);
  });

  it("a change from elsewhere between two steps still makes the second stale", async () => {
    const { editor, height, step } = rig();
    await step(1);
    editor.updateShape("A", { height: 40 });
    const ack = await step(2);
    expect(ack.status).toBe("stale");
    expect(height()).toBe(40);
    expect(ack.row?.value).toBe(40);
  });

  it("one refused step does not let the next one through on its name", async () => {
    const { editor, height, step } = rig();
    await step(1);
    editor.updateShape("A", { height: 40 });
    expect((await step(2)).status).toBe("stale");
    expect((await step(3)).status).toBe("stale");
    expect(height()).toBe(40);
  });

  it("an edit of another object cannot be continued: identity is part of it", async () => {
    const { height, step } = rig();
    await step(1);
    const ack = await step(2, { baseline: 99 }, "B");
    expect(ack.status).toBe("stale");
    expect(height("B")).toBe(20);
    expect(height("A")).toBe(21);
  });

  it("steps continue after a typed commit that is still unanswered, and from a typed figure the page reads itself", async () => {
    const { engine, height, step } = rig();
    await engine.invoke({ opId: "c", seq: 1, objectIds: ["A"], rowId: "height", op: "setValue", text: "10+20", openedWith: "20.00" });
    expect((await step(2)).status).toBe("applied");
    expect(height()).toBe(31);
    expect((await step(3, { text: "50" })).status).toBe("applied");   // the person typed 50 and pressed Up before the page answered
    expect(height()).toBe(51);
  });

  it("the next queued edit waits for the editor to have rendered the one before; the answer does not wait", async () => {
    const editor = new FakeEditor([make("box", "A")], ["A"]);
    const releases: Array<() => void> = [];
    const engine = new InspectorEngine(Object.assign(editor, { canOpenGroup: () => false, canSeparateParts: () => false, snapStepMm: () => 1, afterRender: () => new Promise<void>((r) => releases.push(r)) }) as never);
    const send = (seq: number) => engine.invoke({ opId: `o${seq}`, seq, objectIds: ["A"], rowId: "height", op: "step", dir: 1, baseline: 20, ...(seq > 1 ? { follows: seq - 1 } : { text: "20.00" }) } as InvokeRequest);
    const first = send(1), second = send(2);
    expect((await first).status).toBe("applied");                       // answered although not rendered yet
    let answered = false; void second.then(() => { answered = true; });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(answered).toBe(false);
    expect(editor.shapes[0].height).toBe(21);
    releases[0]();
    expect((await second).status).toBe("applied");
    expect(editor.shapes[0].height).toBe(22);
  });

  it("downward steps to the lower limit stay accepted", async () => {
    const { height, step } = rig();
    const acks = [] as string[];
    for (let seq = 1; seq <= 30; seq++) acks.push((await step(seq, { dir: -1 })).status);
    expect(acks.every((s) => s === "applied" || s === "unchanged")).toBe(true);
    expect(height()).toBeGreaterThan(0);
    expect(height()).toBeLessThan(1.0001);
  });
});
