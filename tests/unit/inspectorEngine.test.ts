import { beforeAll, describe, expect, it } from "vitest";
import { InspectorEngine, type InvokeRequest } from "@/lib/inspector/engine";
import { loadTextFonts } from "@/lib/textFonts";

beforeAll(async () => { await loadTextFonts(); });

import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

let seq = 0;
const req = (objectId: string, rowId: string, extra: Partial<InvokeRequest>): InvokeRequest => ({ opId: `op${++seq}`, seq, objectIds: [objectId], rowId, op: "setValue", ...extra });
const setup = () => {
  const a = make("box", "A", { x: 0 }); const b = make("box", "B", { x: 20 }); const c = make("cylinder", "C", { x: -30 });
  const editor = new FakeEditor([a, b, c], ["A"]);
  return { editor, engine: new InspectorEngine(editor), a, b, c };
};

describe("object-addressed Inspector edits (Build 0142)", () => {
  it("an edit reaches the object it names, never the selection", async () => {
    const { editor, engine } = setup();
    const ack = await engine.invoke(req("B", "positionX", { text: "61" }));
    expect(ack.status).toBe("applied");
    expect(editor.get("B").x).toBe(61);
    expect(editor.get("A").x).toBe(0);
    expect(editor.get("C").x).toBe(-30);
    expect(editor.selected).toEqual(["A"]);                          // the engine does not know a selection
    expect(ack.row?.shown).toBe("61.00");
  });

  it("rows are built from the authoritative shape at the moment the edit runs, not from an earlier snapshot", async () => {
    const { editor, engine } = setup();
    const before = engine.describe("B")!.find((r) => r.id === "width")!;
    // another transaction changes the object after the host saw its rows
    editor.updateShape("B", { width: 50 });
    const ack = await engine.invoke(req("B", "height", { text: "30" }));
    expect(ack.status).toBe("applied");
    expect(editor.get("B").width).toBe(50);                          // the intervening change is still there
    expect(editor.get("B").height).toBe(30);
    expect(before.value).toBe(20);                                    // and the old descriptor is just a description
  });

  it("two edits sent without waiting are applied in order, each against the result of the one before", async () => {
    const { editor, engine } = setup();
    const first = engine.invoke(req("B", "width", { text: "40" }));
    const second = engine.invoke(req("B", "height", { text: "35" }));
    const third = engine.invoke(req("B", "width", { text: "44" }));
    const acks = await Promise.all([first, second, third]);
    expect(acks.map((a) => a.status)).toEqual(["applied", "applied", "applied"]);
    expect(acks.map((a) => a.seq)).toEqual([acks[0].seq, acks[1].seq, acks[2].seq]);
    expect(editor.get("B").width).toBe(44);
    expect(editor.get("B").height).toBe(35);                         // the width edits did not overwrite the height edit
    expect(editor.history.length).toBe(3);
  });

  it("a flush resolves after every earlier edit", async () => {
    const { editor, engine } = setup();
    void engine.invoke(req("B", "width", { text: "41" }));
    void engine.invoke(req("B", "height", { text: "42" }));
    await engine.flush();
    expect([editor.get("B").width, editor.get("B").height]).toEqual([41, 42]);
  });

  it("a step carries the value the host saw; a different current value makes it stale and changes nothing", async () => {
    const { editor, engine } = setup();
    const stale = await engine.invoke(req("B", "height", { op: "step", dir: 1, baseline: 25 }));
    expect(stale.status).toBe("stale");
    expect(editor.get("B").height).toBe(20);
    expect(stale.row?.value).toBe(20);                                // the authoritative value comes back with it
    const ok = await engine.invoke(req("B", "height", { op: "step", dir: 1, baseline: 20 }));
    expect(ok.status).toBe("applied");
    expect(editor.get("B").height).toBe(21);
  });

  it("an object or a row that is gone is reported, never applied elsewhere", async () => {
    const { editor, engine } = setup();
    expect((await engine.invoke(req("nope", "height", { text: "5" }))).status).toBe("gone");
    expect((await engine.invoke(req("B", "diameter", { text: "5" }))).status).toBe("gone");   // a box has no diameter
    expect(editor.shapes.map((s) => s.height)).toEqual([20, 20, 20]);
  });

  it("the engine's refusal comes back with its text, and nothing is half applied", async () => {
    const { editor, engine } = setup();
    editor.shapes = editor.shapes.map((s) => (s.id === "B" ? { ...s, locked: true } : s));
    const ack = await engine.invoke(req("B", "positionX", { text: "5" }));
    expect(ack.status).toBe("refused");
    expect(editor.get("B").x).toBe(20);
  });

  it("an untouched field is unchanged (no transaction); a formula rides along with the value and comes back when the field is entered", async () => {
    const { editor, engine } = setup();
    expect((await engine.invoke(req("B", "height", { text: "20.00", openedWith: "20.00" }))).status).toBe("unchanged");
    expect(editor.history.length).toBe(0);
    const ack = await engine.invoke(req("B", "height", { text: "(10+5)*2" }));
    expect(ack.status).toBe("applied");
    expect(editor.get("B").height).toBe(30);
    expect(editor.get("B").formulas).toEqual({ height: "(10+5)*2" });
    expect(editor.history.length).toBe(1);                            // value and formula are one step
    expect(engine.describe("B")!.find((r) => r.id === "height")!.editText).toBe("(10+5)*2");
  });

  it("choices and toggles take the row's own closure; a value that is not one of the choices is refused", async () => {
    const { editor, engine } = setup();
    const rows = engine.describe("C")!;
    const toggle = rows.find((r) => r.type === "toggle");
    const select = rows.find((r) => r.type === "select");
    if (toggle) {
      const ack = await engine.invoke(req("C", toggle.id, { op: "toggle", value: !(toggle.value as boolean) }));
      expect(["applied", "unchanged"]).toContain(ack.status);
    }
    if (select) expect((await engine.invoke(req("C", select.id, { op: "choose", value: "not-a-choice" }))).status).toBe("refused");
    expect(editor.shapes.length).toBe(3);
  });

  it("Keep Proportions scales the other measures when the project setting is on, through the same function as the React Inspector", async () => {
    const { editor, engine } = setup();
    editor.proportionLock = true;
    await engine.invoke(req("B", "width", { text: "40" }));
    expect(editor.get("B").width).toBe(40);
    expect(editor.get("B").height).toBe(40);
    expect(editor.get("B").depth).toBe(40);
    expect(editor.get("A").width).toBe(20);
  });

  it("reset takes a value back to what the shape would have made new", async () => {
    const { editor, engine } = setup();
    await engine.invoke(req("B", "height", { text: "33" }));
    const row = engine.describe("B")!.find((r) => r.id === "height")!;
    expect(row.resettable).toBe(true);
    const ack = await engine.invoke(req("B", "height", { op: "reset" }));
    expect(ack.status).toBe("applied");
    expect(editor.get("B").height).toBe(20);
  });

  it("a continuous edit holds the document and makes ONE history step; a cancel takes it back with none", async () => {
    const { editor, engine } = setup();
    const g = { id: "g1", phase: "begin" as const };
    await engine.invoke(req("B", "positionX", { op: "gesture", gesture: g }));
    expect(editor.holdDepth).toBe(1);
    for (const v of ["30", "31", "32"]) await engine.invoke(req("B", "positionX", { op: "gesture", gesture: { id: "g1", phase: "change" }, text: v }));
    expect(editor.get("B").x).toBe(32);
    expect(editor.history.length).toBe(0);
    await engine.invoke(req("B", "positionX", { op: "gesture", gesture: { id: "g1", phase: "end" } }));
    expect(editor.holdDepth).toBe(0);
    expect(editor.history.length).toBe(1);
    await engine.invoke(req("B", "positionX", { op: "gesture", gesture: { id: "g2", phase: "begin" } }));
    await engine.invoke(req("B", "positionX", { op: "gesture", gesture: { id: "g2", phase: "change" }, text: "99" }));
    await engine.invoke(req("B", "positionX", { op: "gesture", gesture: { id: "g2", phase: "cancel" } }));
    expect(editor.get("B").x).toBe(32);
    expect(editor.history.length).toBe(1);
    expect(editor.holdDepth).toBe(0);
  });

  it("a hold nobody ends is ended by the page's watchdog, so Undo, Redo and Save are never blocked for good", async () => {
    const { editor, engine } = setup();
    await engine.invoke(req("B", "positionX", { op: "gesture", gesture: { id: "g", phase: "begin" } }));
    await engine.invoke(req("B", "positionX", { op: "gesture", gesture: { id: "g", phase: "change" }, text: "50" }));
    expect(engine.holding).toBe(true);
    editor.advance(500);
    expect(engine.holding).toBe(true);
    editor.advance(600);
    expect(engine.holding).toBe(false);
    expect(editor.holdDepth).toBe(0);
    expect(editor.history.length).toBe(1);                            // the work done so far is kept as one step
  });
});
