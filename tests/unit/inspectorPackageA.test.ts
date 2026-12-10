// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { InspectorEngine, type InvokeRequest } from "@/lib/inspector/engine";
import { nativeObjectSupported, objectNotices } from "@/lib/inspector/nativeCoverage";
import { loadTextFonts } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";
import { corpusTier2, makeShape } from "./helpers/inspectorCorpus";
import { FakeEditor } from "./helpers/inspectorFakeEditor";

/** Package A: Tier 2 coverage and the two view hooks the page passes its rows. */
beforeAll(async () => { await loadTextFonts(); });
const choose = (id: string, rowId: string, value: string): InvokeRequest => ({ opId: "o", seq: 1, objectIds: [id], rowId, op: "choose", value });
const loft = () => corpusTier2().find((s) => s.id === "loft:sections=2")!.shape;

describe("the loft section shown is view state of the Inspector", () => {
  it("choosing another middle section changes the rows and nothing in the document", async () => {
    const shape = loft();
    const editor = new FakeEditor([shape], [shape.id]);
    const engine = new InspectorEngine(editor);
    const outline = () => engine.describe(shape.id)!.find((r) => r.id === "loftSectionOutline")!.value;
    expect(outline()).toBe("round");
    const ack = await engine.invoke(choose(shape.id, "loftSection", "1"));
    expect(ack.status).toBe("applied");
    expect(outline()).toBe("polygon");
    expect(editor.get(shape.id)).toBe(shape);
    engine.resetView();
    expect(outline()).toBe("round");
  });
});

describe("a socket preset with screw holes", () => {
  it("runs the editor command for the port instead of only setting the measures", async () => {
    const shape = makeShape("port");
    const editor = new FakeEditor([shape], [shape.id]);
    const asked: Array<Partial<WorkplaneShape>> = [];
    Object.assign(editor, { portPresetWithScrewHoles: (_id: string, patch: Partial<WorkplaneShape>) => { asked.push(patch); editor.shapes = []; } });
    const engine = new InspectorEngine(editor);
    const preset = engine.describe(shape.id)!.find((r) => r.type === "select" && r.options!.some((o) => /sub|db9|dsub/i.test(o.value)))!;
    const value = preset.options!.find((o) => /sub|db9|dsub/i.test(o.value))!.value;
    const ack = await engine.invoke(choose(shape.id, preset.id, value));
    expect(asked).toHaveLength(1);
    expect(ack.status).toBe("applied");
  });
});

describe("what the native Inspector presents", () => {
  it("every Tier 2 kind, with its card named when it has one", () => {
    for (const sc of corpusTier2()) expect(nativeObjectSupported(sc.shape), sc.id).toBe(true);
    expect(objectNotices(makeShape("gridfinity"))[0]).toContain("Surface texture");
  });
  it("also the objects that kept the page's Inspector until their card was native (Package B)", () => {
    expect(nativeObjectSupported(makeShape("mesh", { layeredIcon: true } as any))).toBe(true);
    expect(nativeObjectSupported(makeShape("box", { imagePlate: { src: "x" } } as any))).toBe(true);
  });
});

describe("group and sketch actions", () => {
  const toggle = (id: string, rowId: string, value: boolean): InvokeRequest => ({ opId: "t", seq: 1, objectIds: [id], rowId, op: "toggle", value });
  it("a hull offers Keep Holes, which asks the editor to rebuild it", async () => {
    const hull = makeShape("mesh", { groupOperation: "hull", groupedShapes: [makeShape("box"), makeShape("cylinder")] } as any);
    const editor = new FakeEditor([hull], [hull.id]);
    const asked: boolean[] = [];
    Object.assign(editor, { setHullKeepHoles: (_id: string, keep: boolean) => asked.push(keep) });
    const engine = new InspectorEngine(editor);
    expect(engine.describe(hull.id)!.find((r) => r.id === "hullKeepHoles")).toMatchObject({ section: "group", value: false, enabled: true });
    expect((await engine.invoke(toggle(hull.id, "hullKeepHoles", true))).status).toBe("applied");
    expect(asked).toEqual([true]);
    expect(nativeObjectSupported(hull)).toBe(true);
  });
  it("a locked hull refuses it, and a plain box has neither row", async () => {
    const hull = makeShape("mesh", { locked: true, groupOperation: "hull", groupedShapes: [makeShape("box")] } as any);
    const editor = new FakeEditor([hull], [hull.id]);
    Object.assign(editor, { setHullKeepHoles: () => { throw new Error("not for a locked body"); }, editSketch: () => undefined });
    expect((await new InspectorEngine(editor).invoke(toggle(hull.id, "hullKeepHoles", true))).status).toBe("refused");
    const box = makeShape("box");
    const rows = new InspectorEngine(Object.assign(new FakeEditor([box], [box.id]), { setHullKeepHoles: () => undefined, editSketch: () => undefined })).describe(box.id)!;
    expect(rows.filter((r) => r.id === "hullKeepHoles" || r.id === "editSketch")).toEqual([]);
  });
  it("a sketch body offers Edit Sketch", async () => {
    const body = makeShape("mesh", { sketchProfile: { loops: [] }, sketchOperation: "extrude" } as any);
    const editor = new FakeEditor([body], [body.id]);
    const asked: string[] = [];
    Object.assign(editor, { editSketch: (id: string) => asked.push(id) });
    const engine = new InspectorEngine(editor);
    await engine.invoke({ opId: "a", seq: 1, objectIds: [body.id], rowId: "editSketch", op: "action" });
    expect(asked).toEqual([body.id]);
  });
});
