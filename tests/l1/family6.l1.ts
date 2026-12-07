// @vitest-environment jsdom
/*
 * L1-4 family 6a: the synchronous tools and panels (docs/L1-4-FAMILY6-CENSUS.md §2b), through the native app's own paths: the ribbon's shape request, the
 * native Objects sidebar, and the panel handlers as the panel holds them after the last render (the compiled-out test hook, decision 5). Written on the
 * accepted 0159 baseline (plus P16) BEFORE the family moved behind `editShapes`: cases with a ledger id reproduce what that baseline did.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { expectViolation } from "./ledger";
import { makeShapeFromAsset, toolbarShapeAssets } from "@/lib/shapeCatalog";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
afterEach(() => app?.close());

const h = () => (window as any).__layerlingViewportHandlers.current;
const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const asset = (id: string, name: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape =>
  ({ ...makeShapeFromAsset(toolbarShapeAssets.find((entry) => entry.id === id)!), id: name, name, ...extra });

function defs(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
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
async function opened(shapes: WorkplaneShape[], selected: string[]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
  app.select(...selected);
  await app.settle(500);
}

const two = () => [box("A", { x: -40 }), box("C", { x: 40 })];
const BOX = () => toolbarShapeAssets.find((entry) => entry.id === "box")!;
const BLOCK = { align: "left" as const, gap: 2, step: 100 };
const DSUB = { width: 19.74, depth: 19.74, height: 11.18, cornerFillet: 0.5, portProfile: "dsub9" };
const wrapped = async () => defs(await app.save()).some((o) => o.cylinderWrap);

describe("A. an edit the screen has not drawn survives the tool (L1-V71)", () => {
  it("Add shape (the library click and the native Shapes popover): a rename of C made just before is kept", async () => {
    await opened(two(), ["A"]);
    app.rename("C", "C2");
    h().addShape(BOX());
    await app.settle(900);
    expectViolation("L1-V71", await chain(), ["A C2 Box", "A C2", "A C"], ["A C Box", "A C2", "A C"]);
  });
  it("Wrap around cylinder: a rename of C made just before is kept", async () => {
    await opened([asset("text", "T"), box("C", { x: 40 })], ["T"]);
    app.rename("C", "C2");
    h().wrap(60, false);
    await app.settle(900);
    expectViolation("L1-V71", { scene: await scene(), wrapped: await wrapped() }, { scene: "T C2", wrapped: true }, { scene: "T C", wrapped: true });
    await app.undo();
    expect({ scene: await scene(), wrapped: await wrapped() }).toEqual({ scene: "T C2", wrapped: false });
  });
});

describe("B. a lock the screen has not drawn (L1-V72)", () => {
  it("Wrap around cylinder: refused, the text stays locked and unwrapped", async () => {
    await opened([asset("text", "T"), box("C", { x: 40 })], ["T"]);
    app.setLocked("T", true);
    h().wrap(60, false);
    await app.settle(900);
    expectViolation("L1-V72", await chain(), ["T[L] C", "T C"], ["T C", "T[L] C", "T C"]);
  });
  it("Text block: refused, the locked text is not replaced", async () => {
    await opened([asset("text", "T"), box("C", { x: 40 })], ["T"]);
    app.setLocked("T", true);
    h().textBlock(["one", "two"], BLOCK);
    await app.settle(900);
    expectViolation("L1-V72", await chain(), ["T[L] C", "T C"], ["one two C", "T[L] C", "T C"]);
  });
  it("Port with screw holes: refused, the locked port is not replaced", async () => {
    await opened([asset("port", "P"), box("C", { x: 40 })], ["P"]);
    app.setLocked("P", true);
    h().portScrews(DSUB);
    await app.settle(900);
    expectViolation("L1-V72", await chain(), ["P[L] C", "P C"], ["D-Sub C", "P[L] C", "P C"]);
  });
});

describe("C. what the tools do (held)", () => {
  it("Text block makes the lines in the text's place, one step", async () => {
    await opened([asset("text", "T"), box("C", { x: 40 })], ["T"]);
    h().textBlock(["one", "two"], BLOCK);
    await app.settle(900);
    expect(await chain()).toEqual(["one two C", "T C"]);
  });
  it("Port with screw holes makes the D-Sub group in the port's place, one step", async () => {
    await opened([asset("port", "P"), box("C", { x: 40 })], ["P"]);
    h().portScrews(DSUB);
    await app.settle(900);
    expect(await chain()).toEqual(["D-Sub C", "P C"]);
  });
  it("Scale by percent: a lock made just before refuses", async () => {
    await opened(two(), ["A"]);
    app.setLocked("A", true);
    expect(h().scalePercent(["A"], 150, "uniform").ok).toBe(false);
    await app.settle(600);
    expect(await chain()).toEqual(["A[L] C", "A C"]);
  });
  it("Scale by percent scales and keeps a rename made just before", async () => {
    await opened(two(), ["A"]);
    app.rename("C", "C2");
    expect(h().scalePercent(["A"], 150, "uniform").ok).toBe(true);
    await app.settle(600);
    const after = defs(await app.save());
    expect(after.map(brief).join(" ")).toBe("A C2");
    expect(after[0].width).toBe(30);
    await app.undo();
    expect(defs(await app.save())[0].width).toBe(20);
    expect(await scene()).toBe("A C2");
  });
  it("the object list's move keeps a rename made just before", async () => {
    await opened(two(), ["A"]);
    app.rename("C", "C2");
    h().moveInList("C", "A");
    await app.settle(600);
    expect(await chain()).toEqual(["C2 A", "A C2", "A C"]);
  });
  it("the native Objects sidebar's reorder keeps a rename made just before", async () => {
    await opened(two(), ["A"]);
    app.rename("A", "A2");
    objects("moveObjects", { ids: ["C"], beforeId: "A" });
    await app.settle(600);
    expect(await chain()).toEqual(["C A2", "A2 C", "A C"]);
  });
  it("the native Objects sidebar's reorder moves a locked object (order is not a property the lock holds)", async () => {
    await opened([box("A", { x: -40, locked: true }), box("C", { x: 40 })], ["C"]);
    objects("moveObjects", { ids: ["A"], beforeId: null });
    await app.settle(600);
    expect(await chain()).toEqual(["C A[L]", "A[L] C"]);
  });
  it("Move to a new plate moves the selection", async () => {
    await opened(two(), ["A"]);
    h().toPlate(-1);
    await app.settle(900);
    expect(defs(await app.save()).map((o) => o.x)).toEqual([180, 40]);
  });
});

describe("D. Move to plate and Lock Object (L1-V73)", () => {
  it("a locked object stays where it is (refused, as every move of it is)", async () => {
    await opened([box("A", { x: -40, locked: true }), box("C", { x: 40 })], ["A"]);
    h().toPlate(-1);
    await app.settle(900);
    expectViolation("L1-V73", { x: defs(await app.save()).map((o) => o.x), plates: ((await app.save()).document.editor?.workspace?.plates ?? []).length }, { x: [-40, 40], plates: 0 }, { x: [180, 40], plates: 2 });
  });
});
