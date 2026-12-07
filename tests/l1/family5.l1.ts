// @vitest-environment jsdom
/*
 * L1-4 family 5: structure (Group, Bundle, Ungroup, Boolean and hull, Separate, Cut out, Punch, Add to group, Take out of a group), through the native
 * app's own paths. Written before the family moved behind `editShapes`: the cases with a ledger id reproduce what Build 0158 did; the others hold behaviour
 * that must stay. The tree is read from the SAVED document (the groups and their parts), not from what is drawn.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Extras, type Saved } from "./harness";
import { expectViolation, listed } from "./ledger";

let app: App;
afterEach(() => app?.close());

const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });
const key = (name: string, m: { ctrl?: boolean; shift?: boolean } = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: m.ctrl, shiftKey: m.shift, bubbles: true, cancelable: true }));
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const vg = (op: string, args: Record<string, unknown> = {}) => app.send("visualGroups.invoke", { op, args });

function stateOf(saved: Saved) {
  const d = saved.document;
  return d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
}
/** The tree as "root(part,part) root ...", with [L] Lock Object, [P] Lock Properties. */
function tree(saved: Saved): string {
  const state = stateOf(saved);
  const byId = new Map<string, any>(state.nodes.map((n: any) => [n.nodeId, n]));
  const flags = (def: any) => `${def.locked ? "[L]" : ""}${def.shapeLocked ? "[P]" : ""}${def.hidden ? "[H]" : ""}`;
  const show = (node: any): string => {
    const kids = (node.groupedShapeNodeIds ?? []).map((id: string) => show(byId.get(id)));
    return `${String(node.definition.name).split(" ")[0]}${flags(node.definition)}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return state.rootNodeIds.map((id: string) => show(byId.get(id))).join(" ");
}
const scene = async () => tree(await app.save());
async function chain(limit = 7) {
  const out = [await scene()];
  for (let i = 0; i < limit; i += 1) {
    await app.undo();
    const next = await scene();
    if (next === out.at(-1)) break;
    out.push(next);
  }
  return out;
}
const members = async () => {
  const d = (await app.save()).document;
  return JSON.stringify((d.visualGroups?.items ?? []).map((group: any) => [group.name, (group.items ?? []).length]));
};
async function opened(selected: string[] = ["A", "B"], extras?: Extras, shapes = [box("A", { x: -40 }), box("B"), box("C", { x: 40 })]) {
  app = await App.open(shapes, extras);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
  app.select(...selected);
  await app.settle(400);
}
const settled = async (act: () => void, ms = 2500) => { act(); await app.settle(ms); };
const GEOMETRY = 2500;

describe("A. a command works on the document as it is (L1-V08 and its kin)", () => {
  it("Group after a rename of a part not yet drawn: the group holds the renamed part (L1-V08)", async () => {
    await opened();
    app.rename("B", "B2");
    ribbon("group");
    await app.settle(GEOMETRY);
    expectViolation("L1-V08", await chain(), ["C Group(A,B2)", "A B2 C", "A B C"], ["C Group(A,B)", "A B2 C", "A B C"]);
  });
  it("Bundle after a rename of a part not yet drawn: the bundle holds the renamed part (L1-V62)", async () => {
    await opened();
    app.rename("B", "B2");
    ribbon("bundle");
    await app.settle(1500);
    expectViolation("L1-V62", await chain(), ["C Bundle(A,B2)", "A B2 C", "A B C"], ["C Bundle(A,B)", "A B2 C", "A B C"]);
  });
  it("Group after a rename of another object: it is kept", async () => {
    await opened();
    app.rename("C", "C2");
    ribbon("group");
    await app.settle(GEOMETRY);
    expect(await chain()).toEqual(["C2 Group(A,B)", "A B C2", "A B C"]);
  });
  it("Group after a Delete of another object: it stays deleted", async () => {
    await opened(["C"]);
    app.command("edit.delete");
    app.select("A", "B");
    ribbon("group");
    await app.settle(GEOMETRY);
    expectViolation("L1-V63", await chain(), ["Group(A,B)", "A B", "A B C"], ["A B", "A B C"]);
  });
  it("Ungroup after a rename of another object not yet drawn: it is kept (L1-V65)", async () => {
    await opened();
    await settled(() => ribbon("group"));
    app.rename("C", "C2");
    ribbon("ungroup");
    await app.settle(1500);
    expectViolation("L1-V65", await chain(), ["C2 A B", "C2 Group(A,B)", "C Group(A,B)", "A B C"], ["C A B", "C2 Group(A,B)", "C Group(A,B)", "A B C"]);
  });
});

describe("B. the selection at the moment of the command (L1-V63)", () => {
  it("a selection made just before Group is the one grouped", async () => {
    await opened(["A"]);
    app.select("B", "C");
    ribbon("group");
    await app.settle(GEOMETRY);
    expectViolation("L1-V63", await chain(), ["A Group(B,C)", "A B C"], ["A B C"]);
  });
  it("a selection made just before Ungroup is the one ungrouped", async () => {
    await opened();
    await settled(() => ribbon("group"));
    app.select("C");
    app.select("C", "A");
    app.select("A");
    app.select();
    app.select("C");
    ribbon("ungroup"); // C is not a group: nothing is ungrouped
    await app.settle(1000);
    expectViolation("L1-V63", await chain(), ["C Group(A,B)", "A B C"], ["C A B", "C Group(A,B)", "A B C"]);
  });
});

describe("C. a lock the screen has not drawn (L1-V64)", () => {
  it("Lock Object, then Group: the locked object is refused, and stays locked", async () => {
    await opened();
    app.setLocked("B", true);
    ribbon("group");
    await app.settle(GEOMETRY);
    expectViolation("L1-V64", await chain(), ["A B[L] C", "A B C"], ["C Group(A,B)", "A B[L] C", "A B C"]);
  });
  it("Lock Object, then Bundle: refused, and stays locked", async () => {
    await opened();
    app.setLocked("B", true);
    ribbon("bundle");
    await app.settle(1500);
    expectViolation("L1-V64", await chain(), ["A B[L] C", "A B C"], ["C Bundle(A,B)", "A B[L] C", "A B C"]);
  });
  it("a group with Lock Object is not taken apart", async () => {
    await opened();
    await settled(() => ribbon("group"));
    const ids = await app.ids();
    app.setLocked(ids.Group, true);
    await app.settle(400);
    app.select(ids.Group);
    await app.settle(300);
    ribbon("ungroup");
    await app.settle(1000);
    expect((await chain())[0]).toBe("C Group[L](A,B)");
  });
});

describe("D. Lock Properties and replacement", () => {
  it("a part with Lock Properties may be grouped: the group holds it, with its lock", async () => {
    await opened();
    await settled(() => objects("setShapeLocked", { id: "A", value: true }), 500);
    await settled(() => ribbon("group"));
    expect(await scene()).toBe("C Group(A[P],B)");
  });
  it("a group merely holding a part with Lock Properties is taken apart, and the part keeps its lock", async () => {
    await opened();
    await settled(() => objects("setShapeLocked", { id: "A", value: true }), 500);
    await settled(() => ribbon("group"));
    app.select((await app.ids()).Group);
    await app.settle(300);
    await settled(() => ribbon("ungroup"), 1500);
    expect(await scene()).toBe("C A[P] B");
  });
  it("a group with Lock Properties of its own is not taken apart", async () => {
    await opened();
    await settled(() => ribbon("group"));
    const ids = await app.ids();
    await settled(() => objects("setShapeLocked", { id: ids.Group, value: true }), 500);
    app.select(ids.Group);
    await app.settle(300);
    ribbon("ungroup");
    await app.settle(1000);
    expect((await chain())[0]).toBe("C Group[P](A,B)");
  });
});

describe("E. Visual Groups membership comes with the command, in the same step", () => {
  it("a group takes the place of its parts in their Visual Group, and Undo and Redo bring both", async () => {
    await opened(["A", "B"]);
    await settled(() => vg("assign", { objectIds: ["A", "B"], newName: "V" }), 500);
    const before = await members();
    await settled(() => ribbon("group"));
    const grouped = await members();
    expect(grouped).not.toBe(before);
    await app.undo();
    expect(await scene()).toBe("A B C");
    expect(await members()).toBe(before);
    await app.redo();
    expect(await members()).toBe(grouped);
  });
  it("a refused Group leaves the Visual Groups as they were", async () => {
    await opened(["A", "B"]);
    await settled(() => vg("assign", { objectIds: ["A", "B"], newName: "V" }), 500);
    const before = await members();
    app.setLocked("B", true);
    await app.settle(400);
    ribbon("group");
    await app.settle(GEOMETRY);
    expect(await members()).toBe(before);
  });
});

async function groupsByName(): Promise<Record<string, string>> {
  app.send("visualGroups.watch", { watching: true });
  await app.settle(500);
  const payload = [...app.posts].reverse().find((post) => post.type === "visualGroups.state")!.payload as any;
  app.send("visualGroups.watch", { watching: false });
  return Object.fromEntries(payload.state.groups.map((g: any) => [g.name, g.id]));
}
const lastPick = () => [...app.posts].reverse().find((post) => post.type === "visualGroups.pick")?.payload as any;

describe("I. Visual Groups conflict: the question, and what is true after it", () => {
  async function conflict() {
    await opened(["A", "B"]);
    await settled(() => vg("assign", { objectIds: ["A"], newName: "V1" }), 400);
    await settled(() => vg("assign", { objectIds: ["B"], newName: "V2" }), 400);
    return groupsByName();
  }
  it("objects of different groups are asked about: the answer decides where the group goes", async () => {
    const groups = await conflict();
    ribbon("group");
    await app.settle(800);
    const pick = lastPick();
    expect(pick?.operation).toBe("Group");
    vg("pickResult", { requestId: pick.requestId, cancelled: false, groupId: groups.V2 });
    await app.settle(GEOMETRY);
    expect(await scene()).toBe("C Group(A,B)");
    expect(await members()).toBe(JSON.stringify([["V1", 0], ["V2", 1]]));
  });
  it("Cancel stops the merge: nothing changes, no step", async () => {
    await conflict();
    ribbon("group");
    await app.settle(800);
    vg("pickResult", { requestId: lastPick().requestId, cancelled: true });
    await app.settle(1200);
    expect(await chain()).toEqual(["A B C"]);
  });
  it("an edit accepted while the question is open is in the group (the operands are read after the answer) (L1-V68)", async () => {
    const groups = await conflict();
    ribbon("group");
    await app.settle(800);
    app.rename("B", "B2");
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V1 });
    await app.settle(GEOMETRY);
    expectViolation("L1-V68", (await chain())[0], "C Group(A,B2)", "C Group(A,B)");
  });
  it("a lock accepted while the question is open refuses the group, and the Visual Groups stay as they were (L1-V68)", async () => {
    const groups = await conflict();
    const before = await members();
    ribbon("group");
    await app.settle(800);
    app.setLocked("B", true);
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V1 });
    await app.settle(GEOMETRY);
    expectViolation("L1-V68", (await chain())[0], "A B[L] C", "C Group(A,B)");
    if (!listed("L1-V68")) expect(await members()).toBe(before);
  });
});

describe("J. Add to a group, Take out of a group (the Objects Sidebar's drops)", () => {
  async function grouped() {
    await opened(["A", "B"]);
    await settled(() => ribbon("group"));
    return (await app.ids()).Group;
  }
  it("a loose object dropped on the group joins it, one step, and an edit accepted a moment before is in it", async () => {
    const group = await grouped();
    app.rename("C", "C2");
    objects("addToGroup", { ids: ["C"], groupId: group });
    await app.settle(3000);
    expect(await chain()).toEqual(["Group(A,B,C2)", "C2 Group(A,B)", "C Group(A,B)", "A B C"]);
  });
  it("a group with Lock Object takes nothing in", async () => {
    const group = await grouped();
    app.setLocked(group, true);
    objects("addToGroup", { ids: ["C"], groupId: group });
    await app.settle(2500);
    expect((await chain())[0]).toBe("C Group[L](A,B)");
  });
  it("a locked object does not join a group", async () => {
    const group = await grouped();
    app.setLocked("C", true);
    objects("addToGroup", { ids: ["C"], groupId: group });
    await app.settle(2500);
    expect((await chain())[0]).toBe("C[L] Group(A,B)");
  });
  it("a part taken out lies loose, one step, and Undo and Redo bring it back", async () => {
    await opened(["A", "B", "C"]);
    await settled(() => ribbon("group"), 3000);
    const ids = await app.ids();
    objects("takeOutOfGroup", { groupId: ids.Group, partId: ids.B, beforeId: null });
    await app.settle(3000);
    expect(await scene()).toBe("Group(A,C) B");
    await app.undo();
    expect(await scene()).toBe("Group(A,B,C)");
    await app.redo();
    expect(await scene()).toBe("Group(A,C) B");
  });
});

describe("K. Group Editing and isolation", () => {
  const four = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 }), box("D", { x: 80 })];
  it("inside an open group, Group makes a group inside it, and Done keeps the hierarchy", async () => {
    await opened(["A", "B", "C"], undefined, four());
    await settled(() => ribbon("group"), 3000);
    objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    await app.settle(2000);
    const ids = await app.ids();
    app.select(ids.A, ids.B);
    await app.settle(500);
    await settled(() => ribbon("group"), 3000);
    expect(await app.outline()).toBe("D Group*(C,Group(A,B))");
    objects("finishGroup");
    await app.settle(3500);
    expect(await scene()).toBe("D Group(Group(A,B),C)");
  });
  it("outside the open group nothing is grouped: the outer level is protected, and says so", async () => {
    await opened(["A", "B"], undefined, four());
    await settled(() => ribbon("group"), 3000);
    objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    await app.settle(2000);
    const before = await app.outline();
    app.select("C", "D");
    await app.settle(500);
    ribbon("group");
    await app.settle(2500);
    expect(await app.outline()).toBe(before);
  });
});

describe("L. notes, anchored references and a pending typed value", () => {
  const notesOf = async () => JSON.stringify((stateOf(await app.save()).notes ?? []).map((n: any) => [n.id, n.text, n.anchor?.shapeId ?? null]));
  it("a note pinned to a grouped object is kept, and Undo and Redo restore it exactly", async () => {
    const note = { id: "n1", text: "check", x: 1, y: 20, z: 2, anchor: { shapeId: "B", normalized: [0.5, 1, 0.5] } };
    await opened(["A", "B"], { notes: [note as never] });
    const before = await notesOf();
    await settled(() => ribbon("group"));
    const grouped = await notesOf();
    expect(grouped).toContain("check");
    await app.undo();
    expect(await notesOf()).toBe(before);
    await app.redo();
    expect(await notesOf()).toBe(grouped);
  });
});

describe("F. an asynchronous result waits for a scene it still fits", () => {
  it("an edit accepted right after the command is never lost: the group has it, or the group is dropped (the protection until L1-5)", async () => {
    await opened();
    ribbon("group");
    app.rename("C", "C2"); // before the worker answers
    await app.settle(GEOMETRY);
    const steps = await chain();
    expect(steps.at(-1)).toBe("A B C");
    expect(steps.some((entry) => entry.includes("C2"))).toBe(true);
  });
});

describe("G. refused and unchanged commands", () => {
  it("one object is not enough: nothing changes, no step, and Redo is kept", async () => {
    await opened(["A"]);
    await settled(() => key("h"), 400);
    await app.undo();
    ribbon("group"); // refused: select two
    await app.settle(500);
    await app.redo();
    expect(await scene()).toBe("A B C");
    expect((await chain())).toEqual(["A B C"]);
  });
});
