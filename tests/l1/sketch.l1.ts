// @vitest-environment jsdom
/*
 * L1-3: the open sketch. Several actions delivered before React has drawn any of them. A person's clicks are further apart
 * than this; what is shown is that no action is built from the sketch as it was last DRAWN. Each case is compared with the
 * same actions with React finishing between them.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import { expectViolation } from "./ledger";

/*
 * jsdom has no geometry worker. Finishing an extrusion is given a stand-in builder that records the profile it was handed
 * and answers when the test lets it: everything around it (what is read, what is committed, when) is the editor's own.
 */
const builder = vi.hoisted(() => ({ held: false, profiles: [] as Array<{ points: unknown[] }>, release: null as null | (() => void) }));
vi.mock("@/lib/editorSketchCad", async (original) => ({
  ...(await original<typeof import("@/lib/editorSketchCad")>()),
  cadShapeFromSketchProfile: async (profile: { points: unknown[] }) => {
    builder.profiles.push(profile);
    if (builder.held) await new Promise<void>((resolve) => { builder.release = resolve; });
    return { id: "sketched", name: "Sketched", kind: "box", color: "#2266aa", x: 30, z: 0, size: 10, width: 10, depth: 10, height: 10, rotation: 0 };
  },
}));

let app: App;
afterEach(() => {
  builder.held = false;
  builder.profiles.length = 0;
  builder.release = null;
  app?.close();
});

const entities = () => document.querySelectorAll('svg.sketch-plate [data-sketch-entity="segment"]').length;
const addButton = (shape: string) => [...document.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") || button.getAttribute("title") || "").startsWith(`Add ${shape} `))!;
const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });

/** The shapes panel closes after a choice; a person opens it again. */
async function panel() {
  if (addButton("Hexagon")) return;
  ribbon("sketch.shapes");
  await app.settle(800);
}

async function openSketch() {
  app = await App.open([box("A")]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
  app.command("mode.sketch");
  await app.settle(800);
  ribbon("sketch.extrude");
  await app.settle(1500);
  await panel();
}

type Action = { adds?: "Rectangle" | "Hexagon"; run?: () => void };
const rectangle: Action = { adds: "Rectangle" };
const hexagon: Action = { adds: "Hexagon" };

const onClick = (shape: "Rectangle" | "Hexagon") => addButton(shape).click();

/** The actions, either one at a time or all before React draws (the shape buttons are then the ones on screen at the start). */
async function perform(rendered: boolean, actions: Action[]) {
  await openSketch();
  const onScreen = { Rectangle: addButton("Rectangle"), Hexagon: addButton("Hexagon") };
  if (!rendered) app.hold();
  for (const action of actions) {
    if (action.adds && rendered) await panel();
    if (action.adds) (rendered ? addButton(action.adds) : onScreen[action.adds]).click();
    else action.run!();
    if (rendered) await app.settle(700);
  }
  await app.settle(1200);
}
// By the keyboard: a toolbar button that still LOOKS disabled does nothing, which is right and not what is tested here.
const press = (key: string, shiftKey = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
const undo: Action = { run: () => press("z") };
const redo: Action = { run: () => press("y") };
const finish: Action = { run: () => ribbon("sketch.finish") };
const cancel: Action = { run: () => ribbon("sketch.cancel") };

async function both(actions: Action[]) {
  await perform(true, actions);
  const expected = { entities: entities(), saved: await outcome() };
  app.close();
  await perform(false, actions);
  return { expected, observed: { entities: entities(), saved: await outcome() } };
}
/** What the DOCUMENT holds: its objects (a finished sketch is one more body) and how many steps Undo can take back. */
async function outcome() {
  const saved = await app.save();
  const bodies = Object.values(saved.scene).map((object) => `${object.width.toFixed(1)}x${object.height}`);
  return { bodies, revision: saved.revision };
}

describe("rapid sketch changes keep every intended edit", () => {
  it("two additions, then Undo", async () => {
    const { expected, observed } = await both([rectangle, hexagon, undo]);
    expect(expected.entities).toBe(4);
    expect(observed).toEqual(expected);
  });
  it("two additions, Undo twice, Redo", async () => {
    const { expected, observed } = await both([rectangle, hexagon, undo, undo, redo]);
    expect(expected.entities).toBe(4);
    expect(observed).toEqual(expected);
  });
  it("an addition after an Undo replaces what was undone", async () => {
    const { expected, observed } = await both([rectangle, undo, hexagon]);
    expect(observed).toEqual(expected);
  });
  it("Finish right after two additions builds from both, as one document step", async () => {
    await perform(false, [rectangle, hexagon, finish]);
    expect(builder.profiles).toHaveLength(1);
    expect(builder.profiles[0].points.length).toBeGreaterThan(8); // the rectangle's four and the hexagon's six
    const saved = await outcome();
    expect(saved.bodies).toHaveLength(2);
    expect(saved.revision).toBe(1);
  });
  it("Cancel right after an addition leaves the document as it was", async () => {
    const { expected, observed } = await both([rectangle, cancel]);
    expect(expected.saved).toEqual({ bodies: ["20.0x20"], revision: 0 });
    expect(observed.saved).toEqual(expected.saved);
  });
});


describe("Finish and the document", () => {
  it("an edit made while the body was being built is kept (L1-V21)", async () => {
    await openSketch();
    builder.held = true;
    onClick("Rectangle");
    await app.settle(500);
    ribbon("sketch.finish");
    await app.settle(300);
    app.rename("A", "A renamed");
    await app.settle(300);
    builder.release!();
    await app.settle(900);
    const saved = await app.save();
    const names = Object.values(saved.scene).map((object) => object.name).sort();
    expectViolation("L1-V21", names, ["A renamed", "Sketched"], ["A", "Sketched"]);
  });
});

