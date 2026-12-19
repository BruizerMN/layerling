// @vitest-environment jsdom
/*
 * 0.5.4 Stage A: Paste in Place (edit.pasteInPlace) and Copy Position / Paste Position (inspector.act position.copy / position.paste).
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import type { DocumentState } from "@/lib/document/store";
import type { WorkplaneShape } from "@/types/layerling";
import manifoldModule from "manifold-3d";
import { beforeAll } from "vitest";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";

let app: App;
afterEach(() => app?.close());

const h = () => (window as any).__layerlingViewportHandlers.current;
const state = (): DocumentState => h().documentState();
const key = (name: string, ctrl = false) => window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name, ctrlKey: ctrl, bubbles: true, cancelable: true }));
const shapeNamed = (name: string, list: readonly WorkplaneShape[] = state().shapes) => list.filter((s) => s.name === name);
const historyLength = () => state().historyIndex;
const acks = () => app.posts.filter((post) => post.type === "inspector.actAck").map((post) => post.payload as Record<string, any>);
let seq = 0;
async function act(action: string, args: Record<string, unknown> = {}, objectIds?: string[]) {
  const opId = `p${(seq += 1)}`;
  app.send("inspector.act", { opId, seq, action, args, ...(objectIds ? { objectIds } : {}) });
  await app.settle(500);
  return acks().find((ack) => ack.opId === opId)!;
}
async function open(shapes: WorkplaneShape[]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  app.inspectorShown();
  await app.settle(500);
}

describe("Paste in Place", () => {
  it("puts the copy exactly where the original is (x, z, elevation), keeps the rest, one undo step; ordinary Paste still offsets", async () => {
    await open([box("A", { x: 30, z: -45, elevation: 7, width: 22, height: 11, rotation: 25 } as never), box("B", { x: 200 })]);
    app.select("A");
    await app.settle(300);
    key("c", true);
    await app.settle(300);
    const before = historyLength();
    app.command("edit.pasteInPlace");
    await app.settle(900);
    const copies = shapeNamed("A");
    expect(copies).toHaveLength(2);
    const [original, copy] = copies;
    expect([copy.x, copy.z, copy.elevation ?? 0]).toEqual([original.x, original.z, original.elevation ?? 0]);
    expect([copy.width, copy.height, copy.rotation, copy.color]).toEqual([original.width, original.height, original.rotation, original.color]);
    expect(copy.id).not.toBe(original.id);
    expect(state().selectedIds).toEqual([copy.id]);
    expect(historyLength()).toBe(before + 1);
    app.command("edit.undo");
    await app.settle(600);
    expect(shapeNamed("A")).toHaveLength(1);
    app.command("edit.paste");
    await app.settle(900);
    const [, ordinary] = shapeNamed("A");
    expect(ordinary.x).not.toBe(original.x);
  });

  it("is not moved by the 'paste centred' setting, and several objects keep their arrangement", async () => {
    await open([box("A", { x: 100, z: 40 }), box("B", { x: 140, z: 60, elevation: 5 } as never)]);
    app.select("A", "B");
    await app.settle(300);
    key("c", true);
    await app.settle(300);
    app.command("edit.pasteInPlace");
    await app.settle(900);
    const [a1, a2] = shapeNamed("A");
    const [b1, b2] = shapeNamed("B");
    expect([a2.x, a2.z, b2.x, b2.z, b2.elevation ?? 0]).toEqual([a1.x, a1.z, b1.x, b1.z, b1.elevation ?? 0]);
  });
});

describe("Copy Position / Paste Position", () => {
  it("copy gives the position as text in millimetres (the Inspector's X, Y = -z, Z = underside); paste puts another object there in ONE step and changes nothing else", async () => {
    await open([box("A", { x: 30, z: -45, elevation: 7, width: 22, depth: 14, height: 11, rotation: 25 } as never), box("B", { x: -80, z: 10, width: 30, height: 9, color: "#2244cc" } as never)]);
    app.select("A");
    await app.settle(300);
    const copied = await act("position.copy", {}, ["A"]);
    expect(copied.status).toBe("applied");
    expect(copied.text).toBe("X 30 mm, Y 45 mm, Z 7 mm");
    app.select("B");
    await app.settle(300);
    const before = historyLength();
    const pasted = await act("position.paste", { text: copied.text }, ["B"]);
    expect(pasted.status).toBe("applied");
    const [b] = shapeNamed("B");
    expect([b.x, b.z, b.elevation ?? 0]).toEqual([30, -45, 7]);
    expect([b.width, b.height, b.color, b.rotation ?? 0]).toEqual([30, 9, "#2244cc", 0]);
    expect(historyLength()).toBe(before + 1);
    app.command("edit.undo");
    await app.settle(600);
    const [undone] = shapeNamed("B");
    expect([undone.x, undone.z]).toEqual([-80, 10]);
  });

  it("paste understands units and labels, and refuses text that is not a position or an object copy", async () => {
    await open([box("A")]);
    app.select("A");
    await app.settle(300);
    expect((await act("position.paste", { text: "x 1 cm, y 20, z 3" })).status).toBe("applied");
    const [a] = shapeNamed("A");
    expect([a.x, a.z, a.elevation ?? 0]).toEqual([10, -20, 3]);
    const bad = await act("position.paste", { text: "nonsense" });
    expect(bad.status).toBe("refused");
    expect(bad.message).toMatch(/does not hold a position/);
    const objects = await act("position.paste", { text: "LAYERLING/1\n{}" });
    expect(objects.status).toBe("refused");
    expect(objects.message).toMatch(/copied objects/);
    expect(shapeNamed("A")[0].x).toBe(10);
  });

  it("Lock Object refuses a paste (nothing changes); Lock Properties still moves; Copy always reads", async () => {
    await open([box("L", { locked: true, x: 5 } as never), box("P", { shapeLocked: true, x: 6 } as never)]);
    app.select("L");
    await app.settle(300);
    expect((await act("position.copy")).status).toBe("applied");
    const refused = await act("position.paste", { text: "100, 100, 100" });
    expect(refused.status).toBe("refused");
    expect(shapeNamed("L")[0].x).toBe(5);
    app.select("P");
    await app.settle(300);
    expect((await act("position.paste", { text: "100, 100, 100" })).status).toBe("applied");
    expect(shapeNamed("P")[0].x).toBe(100);
  });

  it("is for ONE object: with several selected the act says the selection changed", async () => {
    await open([box("A"), box("B", { x: 60 })]);
    app.select("A", "B");
    await app.settle(300);
    expect((await act("position.copy")).status).toBe("gone");
    expect((await act("position.paste", { text: "1, 2, 3" })).status).toBe("gone");
  });

  it("the Position section carries the two actions: Copy enabled, Paste disabled for a Lock Object", async () => {
    await open([box("A"), box("L", { locked: true, x: 60 } as never)]);
    const rowsOf = async (id: string) => {
      app.select(id);
      await app.settle(500);
      const post = [...app.posts].reverse().find((p) => p.type === "inspector.context" && JSON.stringify(p.payload).includes('"position.copy"'));
      const rows = (post?.payload as any)?.rows as Array<{ id: string; enabled: boolean; section: string }> | undefined;
      return rows?.filter((row) => row.id.startsWith("position.")).map((row) => [row.id, row.section, row.enabled]);
    };
    expect(await rowsOf("A")).toEqual([["position.copy", "position", true], ["position.paste", "position", true]]);
    expect(await rowsOf("L")).toEqual([["position.copy", "position", true], ["position.paste", "position", false]]);
  });
});

describe("Paste in Place inside Group Editing", () => {
  beforeAll(async () => {
    App.mcp = true;
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
  });
  it("lands at the same DOCUMENT coordinates and joins the open group; Done keeps it", async () => {
    // A group built here (no fixture file: this also runs where the Mac's fixture folder does not exist): two parts, group at its own place, so the parts are group-local until it is opened.
    const built = await buildGroupedShapeFromSelection([
      box("Frame red", { x: 15, z: 450, color: "#d41721", width: 24, depth: 24, height: 16 } as never),
      box("Frame blue", { x: 45, z: 450, color: "#0098c7", width: 24, depth: 24, height: 16 } as never),
    ], 100_000, { keepNestedGroups: true });
    await open([{ ...built.group!, id: "G", name: "Frame" } as WorkplaneShape]);
    const frame = shapeNamed("Frame")[0];
    app.send("objects.invoke", { op: "openGroup", args: { rootId: frame.id, indices: [] } });
    await app.settle(1500);
    const member = shapeNamed("Frame red")[0];
    app.select(member.id);
    await app.settle(300);
    key("c", true);
    await app.settle(300);
    app.command("edit.pasteInPlace");
    await app.settle(900);
    const both = shapeNamed("Frame red");
    expect(both).toHaveLength(2);
    expect([both[1].x, both[1].z]).toEqual([both[0].x, both[0].z]);
    app.send("objects.invoke", { op: "finishGroup", args: {} });
    await app.settle(1500);
    const folded = shapeNamed("Frame")[0];
    expect(folded.groupedShapes?.filter((child) => child.name === "Frame red")).toHaveLength(2);
    const kids = folded.groupedShapes!.filter((child) => child.name === "Frame red");
    expect([kids[1].x, kids[1].z]).toEqual([kids[0].x, kids[0].z]);
  });
});
