// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { InspectorEngine, MULTI_COLOR_ROW, type InvokeRequest } from "@/lib/inspector/engine";
import { loadTextFonts } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";
import { FakeEditor, make } from "./helpers/inspectorFakeEditor";

/** Colour picker: a continuous colour adjustment (the system Colors panel) is ONE history step, for one object and for a multiple selection. */
beforeAll(async () => { await loadTextFonts(); });

let seq = 0;
const send = (ids: string[], rowId: string, phase: "begin" | "change" | "end" | "cancel", text?: string): InvokeRequest =>
  ({ opId: `c${++seq}`, seq, objectIds: ids, rowId, op: "gesture", gesture: { id: "colour", phase }, ...(text !== undefined ? { text } : {}) });

class ColourEditor extends FakeEditor {
  writeShapes(shapes: readonly WorkplaneShape[]) {
    if (this.holdDepth === 0 || !shapes.every((next) => this.shapes.some((s) => s.id === next.id))) return false;
    this.shapes = this.shapes.map((s) => shapes.find((next) => next.id === s.id) ?? s);
    return true;
  }
}
const setup = () => {
  const editor = new ColourEditor([make("box", "A", { color: "#112233" }), make("box", "B", { color: "#445566" }), make("box", "C", { color: "#778899" })], ["A", "B"]);
  return { editor, engine: new InspectorEngine(editor) };
};
const colours = (editor: ColourEditor) => ["A", "B", "C"].map((id) => editor.get(id).color);

describe("one object's colour row", () => {
  it("many colours are one history step with the last colour", async () => {
    const { editor, engine } = setup();
    expect((await engine.invoke(send(["A"], "shapeColor", "begin"))).status).toBe("applied");
    for (const hex of ["#ff0000", "#00ff00", "#0000ff"]) expect((await engine.invoke(send(["A"], "shapeColor", "change", hex))).status).toBe("applied");
    await engine.invoke(send(["A"], "shapeColor", "end"));
    expect(editor.get("A").color).toBe("#0000ff");
    expect(editor.history).toHaveLength(1);
  });

  it("ending where it began makes no step", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send(["A"], "shapeColor", "begin"));
    await engine.invoke(send(["A"], "shapeColor", "change", "#ff0000"));
    await engine.invoke(send(["A"], "shapeColor", "change", "#112233"));
    await engine.invoke(send(["A"], "shapeColor", "end"));
    expect(editor.get("A").color).toBe("#112233");
    expect(editor.history).toHaveLength(0);
  });

  it("invalid text is refused and changes nothing", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send(["A"], "shapeColor", "begin"));
    expect((await engine.invoke(send(["A"], "shapeColor", "change", "#12"))).status).toBe("refused");
    await engine.invoke(send(["A"], "shapeColor", "end"));
    expect(editor.history).toHaveLength(0);
  });
});

describe("a multiple selection", () => {
  it("colours every selected object, not the others, as one step; cancel restores each original", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "begin"));
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "change", "#ff0000"));
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "change", "#00ff00"));
    expect(colours(editor)).toEqual(["#00ff00", "#00ff00", "#778899"]);
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "end"));
    expect(editor.history).toHaveLength(1);

    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "begin"));
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "change", "#0000ff"));
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "cancel"));
    expect(colours(editor)).toEqual(["#00ff00", "#00ff00", "#778899"]);
    expect(editor.history).toHaveLength(1);
  });

  it("a locked member refuses the whole change", async () => {
    const { editor, engine } = setup();
    editor.shapes = editor.shapes.map((s) => (s.id === "B" ? { ...s, locked: true } : s));
    expect((await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "begin"))).status).toBe("refused");
    expect(colours(editor)).toEqual(["#112233", "#445566", "#778899"]);
  });

  it("a changed context or a deleted object ends it; later colours reach nothing", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "begin"));
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "change", "#ff0000"));
    editor.context = "another selection";
    expect((await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "change", "#00ff00"))).status).toBe("interrupted");
    expect(colours(editor)).toEqual(["#ff0000", "#ff0000", "#778899"]);
    expect(editor.holdDepth).toBe(0);

    editor.context = "";
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "begin"));
    editor.shapes = editor.shapes.filter((s) => s.id !== "A");
    expect((await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "change", "#0000ff"))).status).toBe("interrupted");
    expect(editor.get("B").color).toBe("#ff0000");
  });

  it("a host that goes quiet is ended by the watchdog", async () => {
    const { editor, engine } = setup();
    await engine.invoke(send(["A", "B"], MULTI_COLOR_ROW, "begin"));
    editor.advance(5000);
    expect(engine.holding).toBe(false);
    expect(editor.holdDepth).toBe(0);
  });
});
