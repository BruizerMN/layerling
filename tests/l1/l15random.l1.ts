// @vitest-environment jsdom
/*
 * L1-5 (P18), randomized, with an INDEPENDENT MODEL. Each step asks QR "Make again" for a new text and, while it waits, does one of: nothing, rename the
 * code (compatible), rename the other object (unrelated), select the other object (not a dependency), resize the code (a field the rebuild depends on).
 * The model knows nothing of tickets; it states the policy: a rename or an unrelated edit is kept AND the code is rebuilt; a resize of the code is kept and
 * the rebuild is refused. After each step the document must equal the model; at the end Undo must walk back to the start exactly. Seeds are fixed.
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

const SEEDS = Array.from({ length: 16 }, (_, i) => 9100 + i);
const STEPS = 5;
function rng(seed: number) {
  let x = seed >>> 0;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; };
}
async function look() {
  const saved = await app.save();
  const state = saved.document.states.find((entry: any) => entry.id === saved.document.sceneStateId) ?? saved.document.states.at(-1);
  const defs = state.rootNodeIds.map((id: string) => state.nodes.find((node: any) => node.nodeId === id).definition);
  const q = defs.find((o: any) => o.id === "Q");
  const b = defs.find((o: any) => o.id === "B");
  return { qName: q.name, qText: q.qrCode.text, qWidth: q.width, bName: b.name };
}

describe("L1-5 randomized: QR Make again against an independent model", () => {
  it.each(SEEDS)("seed %i", async (seed) => {
    const random = rng(seed);
    app = await App.open([box("Q", { qrCode: { text: "t0", errorCorrection: "M", style: "code", codeHeight: 2 } } as never), box("B", { x: 90 })]);
    app.inspectorShown();
    await app.settle(600);
    const model = { qName: "Q", qText: "t0", qWidth: 20, bName: "B" };
    const start = await look();
    expect(start).toEqual(model);
    for (let step = 1; step <= STEPS; step += 1) {
      app.select("Q");
      await app.settle(400);
      gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
      const text = `t${step}`;
      const making = app.inspector("Q", "qr.text", "setValue", { text });
      await app.settle();
      expect(app.answered(making), `seed ${seed} step ${step} pending`).toBe(false);
      const event = ["none", "renameQ", "renameB", "selectB", "resizeQ"][Math.floor(random() * 5)];
      if (event === "renameQ") { model.qName = `Q${step}`; app.rename("Q", model.qName); }
      if (event === "renameB") { model.bName = `B${step}`; app.rename("B", model.bName); }
      if (event === "selectB") app.select("B");
      // From the Scale panel: an Inspector edit would wait in the page's queue behind the pending Make again.
      if (event === "resizeQ") { const wide = 20 + step; (window as any).__layerlingViewportHandlers.current.scalePercent(["Q"], (wide / model.qWidth) * 100, "each"); model.qWidth = wide; }
      await app.settle(300);
      gate.open!();
      await app.settle(700);
      // The policy: everything but a change of what the rebuild depends on lets the rebuild apply.
      if (event !== "resizeQ") model.qText = text;
      expect(await look(), `seed ${seed} step ${step} ${event}`).toEqual(model);
    }
    for (let i = 0; i < STEPS * 3 + 3; i += 1) await app.undo();
    expect(await look(), `seed ${seed} undo to start`).toEqual(start);
  });
});
