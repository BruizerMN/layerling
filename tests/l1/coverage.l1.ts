// @vitest-environment jsdom
/*
 * L1-2 pre-implementation coverage: what must not change while the document's ownership moves. Group Editing (Done, Cancel,
 * Undo inside and after, nesting), Visual Groups and notes through Undo, sketch history, Save and reopen, and persistent
 * information kept outside the scene.
 */
import { afterEach, describe, expect, it } from "vitest";
import { writeCornerRulers } from "@/lib/cornerRulerStore";
import { writeDesignView, writeSavedViews } from "@/lib/designView";
import { transientProjectId } from "@/lib/host/transientProject";
import { horizontalPlacementWorkplane } from "@/lib/placementWorkplane";
import { writeTape } from "@/lib/tapeStore";
import { App, box, DOCUMENT_ID, type Saved } from "./harness";
import { expectViolation } from "./ledger";

let app: App;
afterEach(() => app?.close());

const three = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 })];

/** The saved current state as one line: names, nested parts in brackets. */
function tree(saved: Saved): string {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node]));
  const walk = (id: string): string => {
    const node = byId.get(id);
    const parts = node.groupedShapeNodeIds ?? [];
    return `${node.definition.name}${parts.length ? `(${parts.map(walk).join(",")})` : ""}`;
  };
  return state.rootNodeIds.map(walk).join(" ");
}
const current = async () => tree(await app.save());
async function undoTrees(limit = 12) {
  const chain = [await current()];
  for (let i = 0; i < limit; i += 1) {
    await app.undo();
    const next = await current();
    if (next === chain.at(-1)) break;
    chain.push(next);
  }
  return chain;
}

async function group(...names: string[]) {
  const ids = await app.ids();
  app.select(...names.map((name) => ids[name]));
  await app.settle(200);
  app.send("ribbon.invoke", { toolId: "group" });
  await app.settle(2500);
}
async function openApp() {
  app = await App.open(three());
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
}
const objects = async (op: string, args: Record<string, unknown> = {}, ms = 2000) => {
  app.send("objects.invoke", { op, args });
  await app.settle(ms);
};
const renameByName = async (from: string, to: string) => {
  app.rename((await app.ids())[from], to);
  await app.settle(300);
};

describe("group editing", () => {
  it("Done keeps the edit as the group; Undo restores the group as it was, then the ungrouped objects", async () => {
    await openApp();
    await group("A", "B");
    const grouped = await current();
    await objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    await renameByName("A", "A1");
    await objects("finishGroup");
    const chain = await undoTrees();
    expect(chain[0]).toBe("C Group(A1,B)");
    expect(chain.at(-1)).toBe("A B C");
    expect(chain).toContain(grouped);
    expect(chain).toEqual(["C Group(A1,B)", grouped, "A B C"]);
  });

  it("Cancel puts the group back and leaves no step of its own", async () => {
    await openApp();
    await group("A", "B");
    const before = await current();
    await objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    await renameByName("A", "A1");
    await objects("cancelGroupConfirmed");
    expect(await current()).toBe(before);
    expect(await undoTrees()).toEqual([before, "A B C"]);
  });

  it("Undo inside a session steps through the session's own edits and stops at the opening", async () => {
    await openApp();
    await group("A", "B");
    await objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    await renameByName("A", "A1");
    await renameByName("B", "B1");
    const seen = [await app.outline()];
    for (let i = 0; i < 4; i += 1) {
      await app.undo();
      seen.push(await app.outline());
    }
    expect(seen).toEqual(["C Group*(A1,B1)", "C Group*(A1,B)", "C Group*(A,B)", "C Group*(A,B)", "C Group*(A,B)"]);
    await app.redo();
    expect(await app.outline()).toBe("C Group*(A1,B)");
    await objects("finishGroup");
    expect(await current()).toBe("C Group(A1,B)");
  });

  it("nested groups: each level finishes into the one around it, and Undo restores the whole frame", async () => {
    await openApp();
    await group("A", "B");
    await group("Group", "C");
    const nested = await current();
    await objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    const outline = await app.outline();
    const rows = [...app.posts].reverse().find((post) => post.type === "objects.tree")!.payload.rows;
    const inner = rows[0].items.find((row: any) => row.name === "Group").id;
    await objects("openGroup", { rootId: inner, indices: [] });
    await renameByName("A", "A1");
    await objects("finishGroup");
    await objects("finishGroup");
    expect({ outline, after: await current() }).toEqual({ outline: "Group*(C,Group(A,B))", after: "Group(C,Group(A1,B))" });
    expect((await undoTrees())[1]).toBe(nested);
  });

  it("while a group is open, Save, recovery and Layerling export are refused", async () => {
    await openApp();
    await group("A", "B");
    await objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    for (const reason of ["save", "recovery", "export-layerling"]) await expect(app.save(reason)).rejects.toThrow(/complete or cancel your group edits/);
  });
});

describe("Visual Groups through Undo and Redo", () => {
  const members = (saved: Saved) => (saved.document.visualGroups?.items ?? []).map((item: any) => JSON.stringify(item)).join("");
  it("deleting a member and Undo restores its membership exactly; Redo removes it again", async () => {
    await openApp();
    app.send("visualGroups.invoke", { op: "assign", args: { objectIds: ["A", "B"], newName: "Pedestal" } });
    await app.settle(500);
    const assigned = await app.save();
    expect(members(assigned)).toContain("Pedestal");
    app.select("A");
    await app.settle(200);
    app.command("edit.delete");
    await app.settle(500);
    const deleted = await app.save();
    await app.undo();
    const undone = await app.save();
    await app.redo();
    const redone = await app.save();
    expect(members(undone)).toBe(members(assigned));
    expect(members(redone)).toBe(members(deleted));
    expect(members(deleted)).not.toBe(members(assigned));
    expect([tree(undone), tree(redone)]).toEqual(["A B C", "B C"]);
  });
});

describe("notes through history", () => {
  const note = { id: "n1", text: "check the lip", x: 1, y: 20, z: 2, anchor: { shapeId: "B", normalized: [0.5, 1, 0.5] } };
  const notesOf = (saved: Saved) => {
    const d = saved.document;
    const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
    return JSON.stringify(state.notes ?? []);
  };
  it("deleting the object a note is pinned to, then Undo and Redo, restores and releases it exactly", async () => {
    app = await App.open(three(), { notes: [note as never] });
    const before = notesOf(await app.save());
    expect(before).toContain("check the lip");
    app.select("B");
    await app.settle(200);
    app.command("edit.delete");
    await app.settle(500);
    const deleted = notesOf(await app.save());
    await app.undo();
    expect(notesOf(await app.save())).toBe(before);
    await app.redo();
    expect(notesOf(await app.save())).toBe(deleted);
    expect(deleted).not.toBe(before);
  });
});

describe("sketch-mode history", () => {
  const entities = () => document.querySelectorAll('svg.sketch-plate [data-sketch-entity="segment"]').length;
  async function openSketch() {
    app = await App.open([box("A")]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(300);
    app.command("mode.sketch");
    await app.settle(800);
    app.send("ribbon.invoke", { toolId: "sketch.extrude" });
    await app.settle(1500);
    await panel();
  }
  async function panel() {
    if (addButton("Hexagon")) return;
    app.send("ribbon.invoke", { toolId: "sketch.shapes" });
    await app.settle(800);
  }
  const addButton = (shape: string) => [...document.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") || button.getAttribute("title") || "").startsWith(`Add ${shape} `))!;
  const add = async (shape: string) => { await panel(); addButton(shape).click(); await app.settle(600); };
  const step = async (toolId: string) => { app.send("ribbon.invoke", { toolId }); await app.settle(500); return entities(); };

  it("has its own Undo and Redo and does not change the document", async () => {
    await openSketch();
    await add("Rectangle");
    const one = entities();
    await add("Hexagon");
    const two = entities();
    expect([one, two]).toEqual([4, 12]); // 12: the outlines cross, and drawing splits crossed lines
    expect([await step("sketch.undo"), await step("sketch.undo"), await step("sketch.redo")]).toEqual([4, 0, 4]);
    expect(app.revisions()).toEqual([0]);
  });

  async function addBoth(rendered: boolean) {
    await openSketch();
    if (rendered) {
      await add("Rectangle");
      await add("Hexagon");
    } else {
      // Two choices delivered before React has drawn the first. A person's clicks are further apart than this: it shows that
      // the second is built from the profile as last DRAWN, not that people meet it.
      const rectangle = addButton("Rectangle");
      const hexagon = addButton("Hexagon");
      app.hold();
      rectangle.click();
      hexagon.click();
      await app.settle(800);
    }
    return entities();
  }
  it("two shapes added before a render are both there (L1-V15)", async () => {
    expectViolation("L1-V15", await addBoth(false), 12, 6);
  });
  it("control: with a render between them", async () => {
    expect(await addBoth(true)).toBe(12);
  });
});

describe("Save and reopen", () => {
  /** Everything a save holds except what a new save is allowed to change. */
  const content = (saved: Saved) => {
    const d = structuredClone(saved.document);
    delete d.metadata.modifiedAt;
    const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
    return JSON.parse(JSON.stringify({ metadata: d.metadata, nodes: state.nodes.map((node: any) => node.definition), notes: state.notes, visualGroups: d.visualGroups, editor: d.editor, assets: d.assets.length }));
  };
  it("a saved document opens to the same content and saves the same again", async () => {
    await openApp();
    app.send("visualGroups.invoke", { op: "assign", args: { objectIds: ["A"], newName: "V" } });
    await app.settle(300);
    await group("B", "C");
    app.setLocked("A", true);
    await app.settle(300);
    const first = await app.save();
    app.close();
    app = await App.openBytes(first.bytes);
    const second = await app.save();
    expect(content(second)).toEqual(content(first));
    expect(app.revisions()).toEqual([0]);
  });
});

describe("persistent information kept outside the scene (camera, saved views, rulers, tape)", () => {
  const id = () => transientProjectId(DOCUMENT_ID);
  const ruler = { corner: { x: 1, y: 0, z: 2 }, workplane: horizontalPlacementWorkplane(), frame: { xAxis: { x: 1, y: 0, z: 0 }, zAxis: { x: 0, y: 0, z: 1 }, normal: { x: 0, y: 1, z: 0 } }, armLengthX: 50, armLengthZ: 60 };
  const view = { orthographic: false, position: [10, 20, 30] as [number, number, number], target: [0, 0, 0] as [number, number, number], up: [0, 1, 0] as [number, number, number], zoom: 1 };
  const stores = {
    "corner rulers": { write: () => writeCornerRulers(id(), [ruler as never]), saved: (d: any) => d.editor.cornerRulers?.length ?? 0 },
    "tape measurements": { write: () => writeTape(id(), { points: [{ id: "tape-1", x: 0, y: 0, z: 0 }, { id: "tape-2", x: 10, y: 0, z: 0 }], segments: [{ id: "tape-3", startId: "tape-1", endId: "tape-2" }] }), saved: (d: any) => d.editor.tapeMeasurements?.segments.length ?? 0 },
    "saved views": { write: () => writeSavedViews(id(), [view, null, null, null]), saved: (d: any) => (d.editor.savedViews ? 1 : 0) },
  };
  for (const [name, store] of Object.entries(stores)) {
    it(`${name}: a change marks the document modified, raises its revision, is saved, and is not undone by Undo`, async () => {
      app = await App.open(three());
      app.rename("A", "A1");
      await app.settle(300);
      const before = app.revisions().at(-1)!;
      store.write();
      await app.settle(400);
      expect(app.revisions().at(-1)).toBe(before + 1);
      const saved = await app.save();
      expect(store.saved(saved.document)).toBe(1);
      expect(saved.revision).toBe(before + 1);
      await app.undo();
      expect(store.saved((await app.save()).document)).toBe(1);
    });
    it(`${name}: a package taken at once carries the change with the revision it announces`, async () => {
      app = await App.open(three());
      store.write();
      const saved = await app.save();
      await app.settle(300);
      expect({ in: store.saved(saved.document), revision: saved.revision, announced: app.revisions().at(-1), signature: saved.signature === (await app.save()).signature }).toEqual({ in: 1, revision: 1, announced: 1, signature: true });
    });
  }
  it("the camera is saved with the document but changing it does not modify the document", async () => {
    app = await App.open(three());
    writeDesignView(id(), view);
    await app.settle(400);
    const saved = await app.save();
    expect(saved.document.editor.view?.position).toEqual([10, 20, 30]);
    expect(app.revisions()).toEqual([0]);
    expect(app.posts.filter((post) => post.type === "document.changed").every((post) => post.payload.dirty === false)).toBe(true);
  });
});
