// @vitest-environment jsdom
/*
 * L1-4 family 6b, randomized: sequences that interleave edits the screen has not drawn (rename, lock, unlock), and edits made WHILE an asynchronous
 * command waits, with the paths 6b moved behind the boundary: a reference image's see-through and calibration, Array's loose copies, and QR "Make again"
 * (a class D asynchronous command: its builder is gated, so the edit lands during the wait). No independent model: three properties that hold for every
 * sequence. (1) every accepted rename is in the result, (2) an object that was locked when a tool's final write was made is where and as it was (a reference
 * image's see-through is display, P17 decision 2), (3) Undo walks back to the starting document exactly. Seeds are fixed (reproducible).
 *
 * NOT checked here, and not claimed: an edit of the QR code ITSELF (its rename) during its own wait is still overwritten (L1-V12, L1-5). The sequences rename
 * the QR code only outside its wait.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box, type Saved } from "./harness";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await gate.wait; return { ...old, qrCode: settings }; } };
});

let app: App;
afterEach(() => { gate.open?.(); app?.close(); });

const h = () => (window as any).__layerlingViewportHandlers.current;
const SEEDS = Array.from({ length: 24 }, (_, i) => 6700 + i);
const STEPS = 6;

function rng(seed: number) {
  let x = seed >>> 0;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; };
}
function defs(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const nodes = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node]));
  return state.rootNodeIds.map((id: string) => nodes.get(id).definition);
}
/** What Lock Object holds: everything but the locks, visibility, the name and display (a reference image's see-through). */
const held = (o: any) => JSON.stringify({ x: o.x, z: o.z, elevation: o.elevation ?? 0, width: o.width, depth: o.depth, height: o.height, rotation: o.rotation ?? 0, kind: o.kind, qr: o.qrCode?.text ?? null });
const digest = (all: any[]) => JSON.stringify(all.map((o) => [o.id, o.name, Boolean(o.locked), held(o), o.imagePlate?.opacity ?? null]));

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("family 6b, randomized (properties)", () => {
  it.each(SEEDS)("seed %i", async (seed) => {
    const random = rng(seed);
    const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
    app = await App.open([
      box("A", { x: -60 }),
      box("B", { x: -20 }),
      box("Q", { x: 20, qrCode: { text: "q0", errorCorrection: "M", style: "code", codeHeight: 2 } } as never),
      box("I", { x: 80, width: 100, depth: 50, height: 0.2, imagePlate: { dataUrl: PIXEL, mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, opacity: 1 } } as never),
    ]);
    app.send("ribbon.native", { enabled: true });
    app.inspectorShown();
    await app.settle(600);
    const start = digest(defs(await app.save()));
    const names = new Map<string, string>([["A", "A"], ["B", "B"], ["Q", "Q"], ["I", "I"]]);
    let renames = 0;
    let texts = 0;
    /** The lock state the next final write meets: what was locked, changed by the step's own lock or unlock. */
    let lockedAtWrite = new Map<string, string>();
    let before: any[] = [];
    const snapshot = async () => { before = defs(await app.save()); lockedAtWrite = new Map(before.filter((o) => o.locked).map((o) => [o.id, held(o)])); };
    const lock = (id: string, value: boolean) => {
      app.setLocked(id, value);
      const was = before.find((o) => o.id === id);
      if (value && was) lockedAtWrite.set(id, held(was)); else lockedAtWrite.delete(id);
    };
    const edit = (id: string) => {
      const kind = random();
      if (kind < 0.45) { const name = `${id}${++renames}`; app.rename(id, name); names.set(id, name); }
      else if (kind < 0.7) lock(id, true);
      else if (kind < 0.85) lock(id, false);
    };
    for (let step = 0; step < STEPS; step += 1) {
      const tool = pick(["seeThrough", "calibrate", "array", "qr"] as const);
      const target = tool === "qr" ? "Q" : tool === "array" ? pick(["A", "B"]) : "I";
      app.select(target);
      await app.settle(500);
      await snapshot();
      if (tool === "seeThrough") { const controls = h().referenceImage; edit(pick(["A", "B", "Q", "I"])); controls?.onSeeThrough(pick([20, 50, 70])); }
      if (tool === "calibrate") {
        const controls = h().referenceImage;
        controls?.onCalibrate();
        await app.settle(300);
        h().calibrationPoint({ x: 0, y: 0, z: 0 });
        h().calibrationPoint({ x: 10, y: 0, z: 0 });
        await app.settle(300);
        await snapshot();
        const ready = h().referenceImage;
        edit(pick(["A", "B", "Q", "I"]));
        ready?.onCalibrateDistance(pick([15, 20, 30]));
      }
      if (tool === "array") {
        h().arrayOpen();
        await app.settle(500);
        await snapshot();
        const apply = h().arrayApply;
        edit(pick(["A", "B", "Q", "I"]));
        apply?.();
      }
      if (tool === "qr") {
        gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
        // The native Inspector's "Make again" is the row qr.text, disabled while the code is locked. (app.row throws if the rows are not there at all.)
        if (app.row("Q", "qr.text").enabled) {
          const making = app.inspector("Q", "qr.text", "setValue", { text: `q${++texts}` });
          await app.settle();
          expect(app.answered(making), `seed ${seed} step ${step} pending`).toBe(false);
          // During the wait: an edit of another object, or a lock or unlock of the code itself (never its rename: L1-V12).
          await snapshot();
          const who = pick(["A", "B", "I", "Q"]);
          if (who === "Q") lock("Q", random() < 0.6); else edit(who);
          await app.settle(300);
        }
        gate.open?.();
      }
      await app.settle(700);
      const after = defs(await app.save());
      // (1) every accepted rename is there.
      for (const [objectId, name] of names) expect(after.find((o) => o.id === objectId)?.name, `seed ${seed} step ${step} ${tool}`).toBe(name);
      // (2) what was locked when the final write was made is held.
      for (const [objectId, was] of lockedAtWrite) {
        const now = after.find((o) => o.id === objectId);
        expect(Boolean(now?.locked) && held(now), `seed ${seed} step ${step} ${tool} locked ${objectId}`).toBe(was);
      }
      for (const o of after) if (!names.has(o.id)) names.set(o.id, o.name);
    }
    // (3) Undo walks back to the start exactly.
    for (let i = 0; i < STEPS * 4 + 4; i += 1) await app.undo();
    expect(digest(defs(await app.save())), `seed ${seed} undo to start`).toBe(start);
  });
});
