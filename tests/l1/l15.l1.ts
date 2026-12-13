// @vitest-environment jsdom
/*
 * L1-5 (P18): interleavings with a pending asynchronous command, through the editor's production path (QR "Make again", class T: judged by its dependency
 * ticket). The builder is gated so that the edit lands DURING the wait. INVARIANT checks (what must hold), not an independent model; the randomized
 * corpus `l15random.l1.ts` adds an independent model. Rename and resize of the code itself are in invariants.l1.ts (I7); a lock taken during the wait in
 * family6b.l1.ts (L1-V76).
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

async function look() {
  const saved = await app.save();
  const state = saved.document.states.find((entry: any) => entry.id === saved.document.sceneStateId) ?? saved.document.states.at(-1);
  const defs = state.rootNodeIds.map((id: string) => state.nodes.find((node: any) => node.nodeId === id).definition);
  return { objects: Object.fromEntries(defs.map((o: any) => [o.id, { name: o.name, text: o.qrCode?.text ?? null, width: o.width }])), revision: saved.revision };
}
/** "Make again" from the native Inspector: the row qr.text, confirmed. Pending (unanswered) until the builder is let go. */
async function start(text: string) {
  const making = app.inspector("Q", "qr.text", "setValue", { text });
  await app.settle();
  expect(app.answered(making)).toBe(false);
  return making;
}
async function opened() {
  gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
  app = await App.open([box("Q", { qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never), box("B", { x: 90 })]);
  app.select("Q");
  app.inspectorShown();
  await app.settle(600);
}
async function finish() {
  gate.open!();
  await app.settle(700);
}

describe("L1-5: edits made while QR 'Make again' waits", () => {
  it("an unrelated accepted edit is kept, and the code is rebuilt", async () => {
    await opened();
    await start("two");
    app.rename("B", "B2");
    await app.settle(300);
    await finish();
    expect((await look()).objects).toEqual({ Q: { name: "Q", text: "two", width: 20 }, B: { name: "B2", text: null, width: 20 } });
  });

  it("the code deleted during the wait: refused, nothing written, no step (never retargeted)", async () => {
    await opened();
    await start("two");
    app.select("Q");
    app.command("edit.delete");
    await app.settle(300);
    const afterDelete = await look();
    await finish();
    expect(await look()).toEqual(afterDelete);
    expect(afterDelete.objects).toEqual({ B: { name: "B", text: null, width: 20 } });
  });

  it("the selection changes during the wait: the code it was asked for is rebuilt, never the selected object", async () => {
    await opened();
    await start("two");
    app.select("B");
    await app.settle(300);
    await finish();
    expect((await look()).objects).toEqual({ Q: { name: "Q", text: "two", width: 20 }, B: { name: "B", text: null, width: 20 } });
  });

  it("Undo of an earlier, unrelated step during the wait: the Undo stands, the rebuild applies as a step of its own; Undo then walks back cleanly", async () => {
    await opened();
    app.rename("B", "B2");
    await app.settle(300);
    await start("two");
    await app.undo();
    await finish();
    expect((await look()).objects).toEqual({ Q: { name: "Q", text: "two", width: 20 }, B: { name: "B", text: null, width: 20 } });
    await app.undo();
    expect((await look()).objects).toEqual({ Q: { name: "Q", text: "one", width: 20 }, B: { name: "B", text: null, width: 20 } });
  });

  it("overlapping requests: while one is pending the row is published busy and a second Make again waits its turn; the pending one applies first", async () => {
    await opened();
    const first = await start("two");
    expect(app.row("Q", "qr.text").busy).toBe(true);
    const second = app.inspector("Q", "qr.text", "setValue", { text: "three" });
    await app.settle(300);
    expect([app.answered(first), app.answered(second)]).toEqual([false, false]);
    expect((await look()).objects.Q).toEqual({ name: "Q", text: "one", width: 20 });
    await finish();
    expect([(await app.ack(first)).status, (await app.ack(second)).status]).toEqual(["applied", "applied"]);
    expect((await look()).objects.Q).toEqual({ name: "Q", text: "three", width: 20 });
    await app.undo();
    expect((await look()).objects.Q).toEqual({ name: "Q", text: "two", width: 20 });
  });
});
