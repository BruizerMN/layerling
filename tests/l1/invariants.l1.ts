// @vitest-environment jsdom
/*
 * The architectural invariants (docs/BUILD-L1-1.md). Those that hold today are ordinary tests and must stay green through the
 * migration; those that do not are in the ledger.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { modelView, perform } from "./actions";
import { App, box, type Scene } from "./harness";
import { expectViolation } from "./ledger";
import { Model, type Op } from "./model";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
// The real QR builder needs the geometry worker. The stand-in keeps the property that matters: like the real one, it builds the
// new body from the shape it is HANDED, taking that shape's place, name and state.
vi.mock("@/lib/editorQrCode", async (original) => {
  const actual = await original<typeof import("@/lib/editorQrCode")>();
  return { ...actual, regeneratedQrCodeShape: async (old: Record<string, unknown>, settings: unknown) => { await gate.wait; return { ...old, qrCode: settings }; } };
});

let app: App;
const scale = (percent: number) => (window as any).__layerlingViewportHandlers.current.scalePercent(["Q"], percent, "each");
/** What the Undo walk does today: Undo reads past the end of a history that a late effect put back, and throws. */
// The deleted B is back: the Lock was built from the scene as last rendered (L1-4).
const RECORDED_V14 = ["A, B, C locked", "A, C", "A, B, C"];
afterEach(() => { gate.open?.(); app?.close(); });

const three = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 })];
const names = (scene: Scene) => Object.values(scene).map((object) => object.name);

async function settledRun(steps: Op[]) {
  app = await App.open(three());
  const model = new Model(["A", "B", "C"]);
  for (const step of steps) {
    await perform(app, step, () => app.settle(200));
    await app.settle(200);
    model.apply(step);
  }
  return model;
}

describe("I1/I3: acknowledged edits and history stay consistent (settled)", () => {
  it("every edit is one step; Undo and Redo restore exactly what was there", async () => {
    const model = await settledRun([
      { op: "rename", id: "A", name: "A1" }, { op: "lock", id: "B", value: true }, { op: "hide", id: "C", value: true },
      { op: "undo" }, { op: "undo" }, { op: "redo" }, { op: "rename", id: "C", name: "C1" }, { op: "delete", id: "A" },
    ]);
    expect(modelView(await app.scene())).toEqual(model.state);
    expect((await app.undoChain()).map(modelView)).toEqual(model.undoChain());
  });
});

describe("I-revisions: revisions are not the history position", () => {
  it("every change, Undo and Redo included, is a new, higher revision", async () => {
    await settledRun([{ op: "rename", id: "A", name: "A1" }, { op: "rename", id: "B", name: "B1" }, { op: "undo" }, { op: "undo" }, { op: "redo" }]);
    const revisions = app.revisions();
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b));
    expect(new Set(revisions).size).toBe(revisions.length);
    expect(revisions.at(-1)).toBe(5);
    expect((await app.save()).revision).toBe(5);
  });
});

describe("I4/I6: rendering and incidental activity do not write the document", () => {
  it("selecting, showing the Inspector, changing tabs, saving and renaming the file change nothing", async () => {
    app = await App.open(three());
    app.rename("A", "A1");
    await app.settle(300);
    const before = await app.save();
    app.select("A"); await app.settle();
    app.inspectorShown(); await app.settle(300);
    app.send("inspector.act", { opId: "t1", seq: 1, action: "tab.select", args: { tab: "project" } }); await app.settle();
    app.select("B", "C"); await app.settle();
    app.select(); await app.settle();
    app.send("document.renamed", { fileName: "Other" }); await app.settle();
    app.send("document.saved", { saveId: "s0", revision: before.revision, signature: before.signature, fileName: "Other" }); await app.settle(300);
    const after = await app.save();
    expect(after.scene).toEqual(before.scene);
    expect(after.revision).toBe(before.revision);
    expect((await app.undoChain()).map(names)).toEqual([["A1", "B", "C"], ["A", "B", "C"]]);
  });
});

describe("I5: Save, recovery and export see one coherent revision", () => {
  for (const [reason, id] of [["save", "L1-V09"], ["recovery", "L1-V10"], ["export-layerling", "L1-V11"]] as const) {
    it(`a ${reason} package taken while a render is outstanding holds every accepted edit (${id})`, async () => {
      app = await App.open(three());
      app.rename("C", "C1");
      await app.settle(400);
      app.hold();
      app.rename("A", "A2");
      await app.render();
      app.rename("B", "B2");
      await app.effects();
      const saved = await app.save(reason);
      expectViolation(id, names(saved.scene), ["A2", "B2", "C1"], ["A2", "B", "C1"]);
    });
  }
  it("control: after React has finished, the same edits are all there", async () => {
    await settledRun([{ op: "rename", id: "A", name: "A2" }, { op: "rename", id: "B", name: "B2" }]);
    for (const reason of ["save", "recovery", "export-layerling"]) expect(names((await app.save(reason)).scene)).toEqual(["A2", "B2", "C"]);
  });
});

describe("I7: an asynchronous operation does not overwrite an edit made while it ran", () => {
  async function run(editWhilePending: boolean | ((app: App) => void)) {
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    app = await App.open([box("Q", { qrCode: { text: "one", errorCorrection: "M", style: "code", codeHeight: 2 } } as never), box("B", { x: 90 })]);
    app.select("Q");
    app.inspectorShown();
    await app.settle(600);
    expect(app.row("Q", "qr.text").confirm).toBe("Make again");
    const making = app.inspector("Q", "qr.text", "setValue", { text: "two" });
    await app.settle();
    expect(app.answered(making)).toBe(false); // the builder is held: the edit below lands during the wait
    if (editWhilePending) {
      if (typeof editWhilePending === "function") editWhilePending(app); else app.rename("Q", "Renamed");
      await app.settle(300);
    }
    gate.open!();
    await app.settle(600);
    const saved = await app.save();
    const state = saved.document.states.find((entry: any) => entry.id === saved.document.sceneStateId) ?? saved.document.states.at(-1);
    const q = state.nodes.map((node: any) => node.definition).find((definition: any) => definition.id === "Q");
    return { name: q.name, text: q.qrCode.text, width: q.width, revision: saved.revision };
  }
  it("Make again keeps a rename made while the code was being built (L1-V12, resolved in L1-5)", async () => {
    // RESOLVED (L1-5, P18). Until L1-5 the rebuilt code, built from the code as it was BEFORE the wait, replaced it and silently dropped the rename. The
    // policy (P9: an asynchronous CONFLICT refuses, with PRECISE dependencies, unrelated edits do not block; P18: compatible intervening edits are kept and the
    // command applies where its intent is still valid): the rebuild does not depend on the code's name, so a rename is not a conflict. Both are kept: the
    // rename AND the rebuilt code. (This test's "correct" outcome was a refusal while no precise dependencies existed; P18 decided the compatible case.)
    // The faulty outcome recorded until L1-5 was { name: "Q", text: "two", revision: 2 }.
    expect(await run(true)).toEqual({ name: "Renamed", text: "two", width: 20, revision: 2 });
  });
  it("Make again REFUSES when the code itself was changed in what the rebuild depends on (its size) while it was being built: the edit stays, no step (P9, P18)", async () => {
    // The resize comes from the Scale panel: an Inspector edit cannot overtake a pending Make again, the page's Inspector queue holds it until the rebuild is done.
    expect(await run(() => scale(150))).toMatchObject({ name: "Q", text: "one", width: 30 });
  });
  it("control: with nothing edited meanwhile", async () => {
    expect(await run(false)).toEqual({ name: "Q", text: "two", width: 20, revision: 1 });
  });
});

describe("I8: gestures and live-edit sessions own their history step", () => {
  it("a whole drag is one Undo step", async () => {
    app = await App.open(three());
    app.select("A");
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("A", "width", "gesture", { gesture: { id: "g1", phase }, ...extra });
    await app.ack(drag("begin"));
    for (const value of [23, 26, 30]) { await app.ack(drag("change", { value })); await app.settle(); }
    await app.ack(drag("end"));
    await app.settle(300);
    expect((await app.undoChain()).map((scene) => scene.A.width)).toEqual([30, 20]);
  });

  it("an unrelated edit during a held arrow key is a step of its own (L1-V13)", async () => {
    app = await App.open(three());
    app.select("A");
    await app.settle(300);
    const key = (type: string, repeat = false) => window.dispatchEvent(new KeyboardEvent(type, { key: "ArrowRight", code: "ArrowRight", bubbles: true, repeat }));
    key("keydown"); await app.settle(100);
    key("keydown", true); await app.settle(100);
    key("keydown", true); await app.settle(100);
    app.rename("B", "B2"); await app.settle(100);
    key("keydown", true); await app.settle(100);
    key("keyup"); await app.settle(400);
    const chain = (await app.undoChain()).map((scene) => `${scene.A.x} ${scene.B.name}`);
    // Correct: the keys before the edit, the edit, the keys after it are separable, and undoing the newest does not take the
    // rename back together with movement made before it.
    expectViolation("L1-V13", chain, ["-36 B2", "-37 B2", "-37 B", "-40 B"], ["-36 B2", "-39 B", "-40 B"]);
  });
});

describe("I2: history and its position stay consistent with each other", () => {
  async function run(interleaved: boolean) {
    app = await App.open(three());
    app.select("B");
    await app.settle(300);
    if (interleaved) app.hold();
    app.command("edit.delete");
    if (interleaved) await app.render();
    else await app.settle(300);
    app.setLocked("C", true);
    await app.settle(500);
    const steps: string[] = [];
    try {
      for (const scene of await app.undoChain()) steps.push(Object.entries(scene).map(([id, object]) => `${id}${object.locked ? " locked" : ""}`).join(", "));
    } catch (error) {
      steps.push((error as Error).message);
    }
    return steps;
  }
  const correct = ["A, C locked", "A, C", "A, B, C"];
  it("Undo still works after an edit that landed between a render and its effects (L1-V14)", async () => {
    expectViolation("L1-V14", await run(true), correct, RECORDED_V14);
  });
  // The half L1-2 fixed, kept on its own so V14's remaining fault cannot hide its return: one step per edit, Undo never throws.
  it("history and its position stay in step across that interleaving", async () => {
    const steps = await run(true);
    expect(steps).toHaveLength(correct.length);
    expect(steps.slice(1)).toEqual(correct.slice(1));
  });
  it("control: with React finishing between them", async () => {
    expect(await run(false)).toEqual(correct);
  });
});

describe("I8: revision and dirty state follow the document, not rendering", () => {
  const changes = () => app.posts.filter((post) => post.type === "document.changed").map((post) => post.payload);
  /** Lets timers run (the shell posts a change one tick later) while React stays held. */
  const posted = () => new Promise((resolve) => setTimeout(resolve, 30));

  async function opened() {
    app = await App.open(three());
    app.rename("A", "A1");
    await app.settle(400);
  }

  it("the host is told of an edit when it is accepted, with React still busy", async () => {
    await opened();
    const before = changes().at(-1)!.revision;
    app.hold();
    app.rename("B", "B2");
    await posted();
    expect((await app.waiting()).length).toBeGreaterThan(0); // React really has not run
    expect(changes().at(-1)).toMatchObject({ revision: before + 1, dirty: true });
  });

  it("an acknowledgement of an earlier save does not mark a later edit clean", async () => {
    await opened();
    const saved = await app.save("save");
    app.hold();
    app.rename("B", "B2");
    app.send("document.saved", { saveId: "s1", revision: saved.revision, signature: saved.signature, fileName: "L1" });
    await posted();
    // what the host heard last is about the LATER content, and says it is not saved
    expect(changes().at(-1)).toMatchObject({ revision: saved.revision + 1, dirty: true });
    await app.release();
    await app.settle(400);
    expect(changes().at(-1)).toMatchObject({ revision: saved.revision + 1, dirty: true });
  });

  it("every accepted edit, Undo and Redo raises the revision; returning to the saved content is clean", async () => {
    await opened();
    app.rename("B", "B2");
    await app.undo();
    await app.undo();
    await app.redo();
    const seen = changes().map((change) => change.revision);
    expect(seen.at(-1)).toBe(5); // A1, B2, Undo, Undo, Redo
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    await app.undo(); // back to what was opened
    expect(changes().at(-1)).toMatchObject({ dirty: false, revision: 6 });
  });

  it("a save taken during a held arrow key holds, and answers for, one and the same state", async () => {
    app = await App.open(three());
    app.select("A");
    await app.settle(300);
    const key = (type: string, repeat = false) => window.dispatchEvent(new KeyboardEvent(type, { key: "ArrowRight", code: "ArrowRight", bubbles: true, repeat }));
    key("keydown"); await app.settle(100);
    key("keydown", true); await app.settle(100);
    key("keydown", true); await app.settle(100);
    const saved = await app.save("save");
    app.send("document.saved", { saveId: "s1", revision: saved.revision, signature: saved.signature, fileName: "L1" });
    key("keyup"); await app.settle(400);
    // The person pressed nothing further: what was written is the document, so it is not modified.
    expect(changes().at(-1)).toMatchObject({ dirty: false });
    expect(saved.scene.A.x).toBe((await app.scene()).A.x);
  });
});
