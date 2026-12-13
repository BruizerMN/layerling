// @vitest-environment jsdom
/*
 * D1 to D4 of docs/L1-INVESTIGATION.md, reproduced against the accepted baseline through the native app's own paths: host
 * messages, the native Inspector's edits, and Save. Each has a control: the same actions with React allowed to finish in between,
 * which must be correct on any code (it shows the harness, not the editor, is not at fault).
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Scene } from "./harness";
import { expectViolation } from "./ledger";

let app: App;
afterEach(() => app?.close());

const three = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 })];
const names = (scene: Scene) => Object.values(scene).map((object) => object.name);

describe("D1: a value typed in the Inspector, then the padlock in the sidebar", () => {
  async function run(commitFirst: boolean) {
    app = await App.open(three());
    app.select("A");
    app.inspectorShown();
    await app.settle(500);
    expect(app.row("A", "height").editText).toBe("20.00");
    // The draft is the app's; the page hears of it when the field is left, just before the padlock.
    const typed = await app.commitField("A", "height", "37");
    if (commitFirst) {
      expect((await app.ack(typed)).status).toBe("applied");
      await app.settle(300);
    }
    app.setLocked("A", true);
    await app.settle(500);
    const chain = await app.undoChain();
    return { height: chain[0].A.height, locked: chain[0].A.locked, heightEverInHistory: chain.some((scene) => scene.A.height === 37) };
  }
  it("keeps the typed value (L1-V01)", async () => {
    // L1-3: the typed value is now committed as its own step before the command; the command, composed from the rendered
    // scene, still writes the old value over it (M2, L1-4).
    expectViolation("L1-V01", await run(false), { height: 37, locked: true, heightEverInHistory: true }, { height: 20, locked: true, heightEverInHistory: true });
  });
  it("control: with Return first", async () => {
    expect(await run(true)).toEqual({ height: 37, locked: true, heightEverInHistory: true });
  });
});

describe("D2: locking while a drag's newest value is not yet rendered", () => {
  async function run(renderedFirst: boolean) {
    app = await App.open(three());
    app.select("A");
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("A", "width", "gesture", { gesture: { id: "g1", phase }, ...extra });
    expect((await app.ack(drag("begin"))).status).toBe("applied");
    expect((await app.ack(drag("change", { value: 29 }))).status).toBe("applied");
    await app.settle(300);
    if (!renderedFirst) app.hold();
    expect((await app.ack(drag("change", { value: 30 }))).status).toBe("applied");
    if (renderedFirst) await app.settle(300);
    app.setLocked("A", true);
    await app.settle(600);
    const scene = await app.scene();
    return { width: scene.A.width, locked: scene.A.locked };
  }
  it("locks the object at the value the drag had reached (L1-V02)", async () => {
    expectViolation("L1-V02", await run(false), { width: 30, locked: true }, { width: 29, locked: true });
  });
  it("control: with the value rendered first", async () => {
    expect(await run(true)).toEqual({ width: 30, locked: true });
  });
});

describe("D3: an edit arriving between React's effects and its next render", () => {
  async function run(interleaved: boolean) {
    app = await App.open(three());
    app.rename("C", "C1"); // an earlier edit: afterwards the published UI state no longer changes with each rename
    await app.settle(400);
    if (interleaved) app.hold();
    app.rename("A", "A2");
    if (interleaved) expect(await app.render()).toBe(true);
    else await app.settle();
    app.rename("B", "B2");
    if (interleaved) expect(await app.effects()).toBe(true);
    else await app.settle();
    app.rename("C", "C2");
    await app.settle(400);
    const chain = await app.undoChain();
    return { saved: names(chain[0]), everInHistory: chain.some((scene) => scene.B.name === "B2") };
  }
  it("keeps all three edits, in the design and in history (L1-V03)", async () => {
    expectViolation("L1-V03", await run(true), { saved: ["A2", "B2", "C2"], everInHistory: true }, { saved: ["A2", "B", "C2"], everInHistory: false });
  });
  it("control: with React finishing between edits", async () => {
    expect(await run(false)).toEqual({ saved: ["A2", "B2", "C2"], everInHistory: true });
  });
});

describe("D4: a command acting on A arrives right after an unrendered change to B", () => {
  const commands = {
    lock: { id: "L1-V04", select: ["A"], act: () => app.setLocked("A", true) },
    hide: { id: "L1-V05", select: ["A"], act: () => app.setHidden("A", true) },
    duplicate: { id: "L1-V06", select: ["A"], act: () => app.command("edit.duplicate") },
    delete: { id: "L1-V07", select: ["A"], act: () => app.command("edit.delete") },
    group: { id: "L1-V08", select: ["A", "B"], act: () => app.send("ribbon.invoke", { toolId: "group" }) },
  } as const;

  /** B's name wherever B now is: loose, or inside the new group. */
  async function run(command: keyof typeof commands, renderedFirst: boolean) {
    app = await App.open(three());
    app.send("ribbon.native", { enabled: true });
    await app.settle(300);
    app.select(...commands[command].select);
    await app.settle(300);
    app.rename("B", "B2");
    if (renderedFirst) await app.settle(300);
    commands[command].act();
    await app.settle(command === "group" ? 2500 : 500);
    const saved = await app.save();
    const state = saved.document.states.find((entry: any) => entry.id === saved.document.sceneStateId) ?? saved.document.states.at(-1);
    // Matched by name: parts of a group are stored under ids of their own.
    const found = state.nodes.map((node: any) => node.definition).find((definition: any) => /^B/.test(definition.name));
    const grouped = saved.ids.length === 2 && !saved.ids.includes("B");
    return command === "group" ? { nameOfB: found?.name, grouped } : { nameOfB: found?.name };
  }

  for (const command of Object.keys(commands) as Array<keyof typeof commands>) {
    const correct = command === "group" ? { nameOfB: "B2", grouped: true } : { nameOfB: "B2" };
    const recorded = command === "group" ? { nameOfB: "B", grouped: true } : { nameOfB: "B" };
    it(`${command} leaves B's change alone (${commands[command].id})`, async () => {
      expectViolation(commands[command].id, await run(command, false), correct, recorded);
    });
    it(`control: ${command} after B is rendered`, async () => {
      expect(await run(command, true)).toEqual(correct);
    });
  }
});
