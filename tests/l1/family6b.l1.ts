// @vitest-environment jsdom
/*
 * L1-4 family 6b (P17): the asynchronous commands' FINAL WRITES behind the command boundary, the reference-image decision (P17 decision 2), the Array panel's
 * loose copies and Insert Design's notes transaction. Written on the accepted 0160 baseline (web b8041f404) BEFORE anything moved: cases with a ledger id
 * reproduce what that baseline did.
 *
 * 6b is MECHANICAL. These tests check what the boundary itself enforces at the final write (Lock Object, the rules every command has) and that nothing else
 * changed. They do NOT check the L1-5 conflict policy: a result computed before the wait is still written over an edit made to its own target during the wait
 * where the command's guard lets it through (L1-V12 stays listed; `invariants.l1.ts` I7 reproduces it, unchanged).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box, type Saved } from "./harness";
import { expectViolation } from "./ledger";
import type { WorkplaneShape } from "@/types/layerling";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
// As in invariants.l1.ts: the stand-in builds the new body from the shape it is HANDED, like the real QR builder (which needs the geometry worker).
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await gate.wait; return { ...old, qrCode: settings }; } };
});

let app: App;
afterEach(() => { gate.open?.(); app?.close(); });

const h = () => (window as any).__layerlingViewportHandlers.current;

function stateOf(saved: Saved) {
  const d = saved.document;
  return d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
}
function defs(saved: Saved): any[] {
  const state = stateOf(saved);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((id: string) => byId.get(id));
}
const brief = (o: any) => `${String(o.name).split(" ")[0]}${o.locked ? "[L]" : ""}`;
const scene = async () => defs(await app.save()).map(brief).join(" ");
async function chain(limit = 6) {
  const out = [await scene()];
  for (let i = 0; i < limit; i += 1) {
    await app.undo();
    const next = await scene();
    if (next === out.at(-1)) break;
    out.push(next);
  }
  return out;
}
async function opened(shapes: WorkplaneShape[], selected: string[], extras: Record<string, unknown> = {}) {
  app = await App.open(shapes, extras as never);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
  if (selected.length) app.select(...selected);
  await app.settle(500);
}

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const image = (name: string, extra: Partial<WorkplaneShape> = {}) =>
  box(name, { width: 100, depth: 50, height: 0.2, imagePlate: { dataUrl: PIXEL, mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, opacity: 1 }, ...extra } as never);
const plateOf = async (id: string) => {
  const o = defs(await app.save()).find((entry) => entry.id === id);
  return { width: o.width, opacity: o.imagePlate?.opacity ?? 1, locked: Boolean(o.locked) };
};

describe("A. reference image and Lock Object (P17 decision 2)", () => {
  it("see-through is display: it is taken on a locked image (control: before and after)", async () => {
    await opened([image("I", { locked: true }), box("B", { x: 90 })], ["I"]);
    h().referenceImage.onSeeThrough(40);
    await app.settle(600);
    expect(await plateOf("I")).toEqual({ width: 100, opacity: 0.6, locked: true });
    await app.undo();
    expect(await plateOf("I")).toEqual({ width: 100, opacity: 1, locked: true });
  });

  it("calibration changes the image's size: refused while it is locked (L1-V75)", async () => {
    await opened([image("I", { locked: true }), box("B", { x: 90 })], ["I"]);
    h().referenceImage.onCalibrate();
    await app.settle(300);
    h().calibrationPoint({ x: 0, y: 0, z: 0 });
    h().calibrationPoint({ x: 10, y: 0, z: 0 });
    await app.settle(300);
    h().referenceImage.onCalibrateDistance(20);
    await app.settle(600);
    expectViolation("L1-V75", await plateOf("I"), { width: 100, opacity: 1, locked: true }, { width: 200, opacity: 1, locked: true });
  });

  it("calibration of an image that is not locked is taken (control)", async () => {
    await opened([image("I"), box("B", { x: 90 })], ["I"]);
    h().referenceImage.onCalibrate();
    await app.settle(300);
    h().calibrationPoint({ x: 0, y: 0, z: 0 });
    h().calibrationPoint({ x: 10, y: 0, z: 0 });
    await app.settle(300);
    h().referenceImage.onCalibrateDistance(20);
    await app.settle(600);
    expect(await plateOf("I")).toEqual({ width: 200, opacity: 1, locked: false });
  });

  it("see-through on an image that is not locked keeps an undrawn rename of another object (control for the composition)", async () => {
    await opened([image("I"), box("B", { x: 90 })], ["I"]);
    const controls = h().referenceImage;
    app.rename("B", "B2");
    controls.onSeeThrough(30);
    await app.settle(600);
    expect(await scene()).toBe("I B2");
  });
});

describe("B. an asynchronous command's final write is judged at the boundary (QR 'Make again', class D)", () => {
  async function makeAgain(during: (app: App) => void) {
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    await opened([box("Q", { qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never), box("B", { x: 90 })], ["Q"]);
    app.inspectorShown();
    await app.settle(600);
    const card = document.querySelector(".qr-code-card")!;
    app.type(card.querySelector("textarea")!, "two");
    await app.settle();
    [...card.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Make again")!.click();
    await app.settle();
    during(app);
    await app.settle(300);
    gate.open!();
    await app.settle(600);
    const saved = await app.save();
    const q = defs(saved).find((o) => o.id === "Q");
    return { name: q.name, locked: Boolean(q.locked), text: q.qrCode.text, revision: saved.revision };
  }

  it("Lock Object applied while the code was being built holds: the rebuilt code is refused (L1-V76)", async () => {
    // The lock was taken while the worker ran. The boundary judges the final write like any other: a locked object is not rebuilt. (Before: the result,
    // built from the unlocked copy taken before the wait, replaced the object and silently took its lock off.)
    expectViolation("L1-V76", await makeAgain((a) => a.setLocked("Q", true)),
      { name: "Q", locked: true, text: "one", revision: 1 },
      { name: "Q", locked: false, text: "two", revision: 2 });
  });

  it("an edit to ANOTHER object made while the code was being built is kept (control: the write is composed from the document as it is)", async () => {
    const out = await makeAgain((a) => a.rename("B", "B2"));
    expect(out).toEqual({ name: "Q", locked: false, text: "two", revision: 2 });
    expect(await scene()).toBe("Q B2");
  });
});

describe("C. Array, loose copies (no question, no worker): composed from the document as it is", () => {
  it("a rename of another object made just before Apply is kept (L1-V77)", async () => {
    await opened([box("A", { x: -40 }), box("C", { x: 60 })], ["A"]);
    h().arrayOpen();
    await app.settle(500);
    app.rename("C", "C2");
    h().arrayApply();
    await app.settle(900);
    expectViolation("L1-V77", await chain(), ["A C2 A A A", "A C2", "A C"], ["A C A A A", "A C2", "A C"]);
  });

  it("a locked original is refused before anything is made (control: unchanged eligibility)", async () => {
    await opened([box("A", { x: -40, locked: true }), box("C", { x: 60 })], ["A"]);
    h().arrayOpen();
    await app.settle(500);
    h().arrayApply();
    await app.settle(900);
    expect(await scene()).toBe("A[L] C");
  });
});

describe("D. Insert Design: the notes and the bodies are one transaction", () => {
  async function packageWithNote(): Promise<Uint8Array> {
    const note = { id: "n1", text: "inserted note", x: 1, y: 20, z: 2, anchor: { shapeId: "P", normalized: [0.5, 1, 0.5] } };
    app = await App.open([box("P")], { notes: [note as never] });
    await app.settle(400);
    const bytes = (await app.save("export-layerling")).bytes;
    app.close();
    return bytes;
  }
  const notesOf = async () => (stateOf(await app.save()).notes ?? []).map((n: any) => n.text);

  it("inserted: bodies and notes in one step; one Undo takes both back (control: before and after)", async () => {
    const bytes = await packageWithNote();
    const own = { id: "m1", text: "own note", x: 0, y: 10, z: 0 };
    await opened([box("A", { x: -60 })], [], { notes: [own] });
    const outcome = await h().insertDesigns([{ fileName: "part.hly", load: async () => bytes }]);
    await app.settle(800);
    expect(outcome.imported.length).toBe(1);
    expect({ scene: await scene(), notes: await notesOf() }).toEqual({ scene: "A P", notes: ["own note", "inserted note"] });
    await app.undo();
    expect({ scene: await scene(), notes: await notesOf() }).toEqual({ scene: "A", notes: ["own note"] });
  });

  it("an undrawn rename made just before the insert is kept (control: composed from the document as it is)", async () => {
    const bytes = await packageWithNote();
    await opened([box("A", { x: -60 })], []);
    app.rename("A", "A2");
    await h().insertDesigns([{ fileName: "part.hly", load: async () => bytes }]);
    await app.settle(800);
    expect(await scene()).toBe("A2 P");
  });
});

describe("Package C: the calibration instruction the host keeps on screen", () => {
  const said: any[] = [];
  const listen = () => { said.length = 0; (window as any).webkit = { messageHandlers: { layerlingErrors: { postMessage: (message: any) => said.push(message) } } }; };
  afterEach(() => { delete (window as any).webkit; });
  const shown = () => said.filter((m) => m.type === "instruction").map((m) => m.message);
  const last = () => said.filter((m) => m.type.startsWith("instruction")).at(-1)?.type;

  it("follows each step, ends when the distance is given, and is not also a warning", async () => {
    await opened([image("I"), box("B", { x: 90 })], ["I"]);
    listen();
    h().referenceImage.onCalibrate();
    await app.settle(300);
    expect(shown()).toEqual(["Calibrate: click the first point on the picture."]);
    h().calibrationPoint({ x: 0, y: 0, z: 0 });
    await app.settle(300);
    h().calibrationPoint({ x: 10, y: 0, z: 0 });
    await app.settle(300);
    expect(shown()).toHaveLength(3);
    expect(last()).toBe("instruction");
    h().referenceImage.onCalibrateDistance(20);
    await app.settle(600);
    expect(last()).toBe("instruction.end");
    expect(said.filter((m) => m.type === "error")).toEqual([]);
  });

  it("is cancelled by the host's Cancel button, and by selecting something else", async () => {
    await opened([image("I"), box("B", { x: 90 })], ["I"]);
    listen();
    h().referenceImage.onCalibrate();
    await app.settle(300);
    (window as any).layerlingCancelInstruction();
    await app.settle(300);
    expect(last()).toBe("instruction.end");
    expect((window as any).layerlingCancelInstruction).toBeUndefined();
    h().referenceImage.onCalibrate();
    await app.settle(300);
    expect(last()).toBe("instruction");
    app.select("B");
    await app.settle(400);
    expect(last()).toBe("instruction.end");
    expect(await plateOf("I")).toEqual({ width: 100, opacity: 1, locked: false });
  });
});
