// @vitest-environment jsdom
/*
 * L1-4 family 3: Delete, Cut, Copy, Paste and Duplicate, through the native app's own paths. Written before the family moved
 * behind `editShapes`: the cases with a ledger id reproduce what Build 0155 did; the others hold behaviour that must stay.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Extras, type Saved } from "./harness";
import { expectViolation } from "./ledger";

let app: App;
afterEach(() => app?.close());

const three = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 })];
const key = (name: string, modifiers: { ctrl?: boolean; shift?: boolean; repeat?: boolean } = {}, type = "keydown") =>
  window.dispatchEvent(new KeyboardEvent(type, { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: modifiers.ctrl, shiftKey: modifiers.shift, repeat: modifiers.repeat, bubbles: true, cancelable: true }));
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const vg = (op: string, args: Record<string, unknown> = {}) => app.send("visualGroups.invoke", { op, args });

function nodes(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((id: string) => byId.get(id));
}
/** One object as "name[flags]", copies named by what they are copies of: "A", "A*" (a copy). */
const brief = (o: any) => {
  const on = (["locked", "hidden", "shapeLocked"] as const).filter((flag) => o[flag]);
  const original = ["A", "B", "C"].includes(String(o.id));
  return `${o.name.split(" ")[0]}${original ? "" : "*"}${on.length ? `[${on.join(",")}]` : ""}`;
};
const scene = async () => nodes(await app.save()).map(brief).join(" ");
async function chain(limit = 8) {
  const out = [await scene()];
  for (let i = 0; i < limit; i += 1) {
    await app.undo();
    const next = await scene();
    if (next === out.at(-1)) break;
    out.push(next);
  }
  return out;
}

async function opened(extras?: Extras) {
  app = await App.open(three(), extras);
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
  app.select("A");
  await app.settle(400);
}
const settled = async (action: () => void, ms = 400) => {
  action();
  await app.settle(ms);
};

/** Each way of asking for a delete or a duplicate of what is selected. (The native toolbar publishes no such button.) */
const REMOVE: Array<[string, () => void]> = [
  ["Delete key", () => key("Delete")],
  ["menu Delete", () => app.command("edit.delete")],
  ["Cut key", () => key("x", { ctrl: true })],
  ["menu Cut", () => app.command("edit.cut")],
];
const COPY: Array<[string, () => void]> = [
  ["Duplicate key", () => key("d", { ctrl: true })],
  ["menu Duplicate", () => app.command("edit.duplicate")],
];

describe("A. an edit the screen has not drawn survives the command", () => {
  async function run(act: () => void) {
    await opened();
    app.rename("B", "B2"); // accepted, not drawn
    act();
    await app.settle(900);
    return (await chain()).slice(0, 3);
  }
  it("Duplicate keeps it (L1-V06)", async () => {
    expectViolation("L1-V06", (await run(() => app.command("edit.duplicate")))[0], "A B2 C A*", "A B C A*");
  });
  it("Delete keeps it (L1-V07)", async () => {
    expectViolation("L1-V07", (await run(() => app.command("edit.delete")))[0], "B2 C", "B C");
  });
  for (const [route, act] of REMOVE) {
    it(`${route}: the rename and the removal are separate steps (L1-V33)`, async () => {
      expectViolation("L1-V33", await run(act), ["B2 C", "A B2 C", "A B C"], ["B C", "A B2 C", "A B C"]);
    });
  }
  for (const [route, act] of COPY) {
    it(`${route}: the rename and the copy are separate steps (L1-V34)`, async () => {
      expectViolation("L1-V34", await run(act), ["A B2 C A*", "A B2 C", "A B C"], ["A B C A*", "A B2 C", "A B C"]);
    });
  }
});

describe("B. commands take the objects and the selection as they are", () => {
  it("Duplicate copies an object renamed an instant before (L1-V35)", async () => {
    await opened();
    app.rename("A", "A2");
    key("d", { ctrl: true });
    await app.settle(700);
    expectViolation("L1-V35", nodes(await app.save()).map((o) => o.name.split(" ")[0]).join(" "), "A2 B C A2", "A B C A");
  });
  it("Delete takes what was selected an instant before (L1-V36)", async () => {
    await opened();
    app.select("B");
    key("Delete");
    await app.settle(700);
    expectViolation("L1-V36", await scene(), "A C", "B C");
  });
  it("Duplicate takes what was selected an instant before (L1-V37)", async () => {
    await opened();
    app.select("B");
    key("d", { ctrl: true });
    await app.settle(700);
    expectViolation("L1-V37", await scene(), "A B C B*", "A B C A*");
  });
  it("Copy then Paste at once pastes what was just copied, as it is now (L1-V38)", async () => {
    await opened();
    await settled(() => key("c", { ctrl: true })); // an earlier copy of A
    app.select("B");
    await app.settle(300);
    app.rename("B", "B2");
    key("c", { ctrl: true });
    key("v", { ctrl: true });
    await app.settle(900);
    expectViolation("L1-V38", await scene(), "A B2 C B2*", "A B2 C A*");
  });
  async function afterDelete(act: () => void) {
    await opened();
    app.select("B");
    await app.settle(300);
    app.command("edit.delete");
    act();
    await app.settle(900);
    return scene();
  }
  it("a Duplicate right after a Delete does not bring the object back (L1-V41)", async () => {
    expectViolation("L1-V41", await afterDelete(() => key("d", { ctrl: true })), "A C", "A B C B*");
  });
  it("a second Delete right after the first changes nothing more", async () => {
    expect(await afterDelete(() => key("Delete"))).toBe("A C");
  });
});

describe("C. what a lock protects, and the clipboard when a removal is refused", () => {
  const LOCKS: Array<[string, () => void]> = [
    ["Lock Object", () => app.setLocked("A", true)],
    ["Lock Properties", () => objects("setShapeLocked", { id: "A", value: true })],
  ];
  for (const [lock, apply] of LOCKS) {
    for (const [route, act] of REMOVE) {
      it(`${lock}: ${route} is refused and nothing changes, history and clipboard included`, async () => {
        await opened();
        app.select("B");
        await app.settle(300);
        await settled(() => key("c", { ctrl: true })); // the clipboard holds B
        await settled(apply);
        app.select("A", "C");
        await app.settle(400);
        await settled(act);
        const before = await scene();
        expect(before).toContain("A[");
        expect(before).toContain("C");
        await settled(() => key("v", { ctrl: true }), 900);
        expect(await scene()).toBe(`${before} B*`); // still what was copied before, not the refused cut
        await app.undo();
        await app.undo(); // the lock
        expect(await scene()).toBe("A B C");
      });
    }
    it(`${lock}: Duplicate and Copy are allowed, and the copy keeps the lock`, async () => {
      await opened();
      await settled(apply);
      app.select("A");
      await app.settle(300);
      await settled(() => key("d", { ctrl: true }), 700);
      await settled(() => key("c", { ctrl: true }));
      await settled(() => key("v", { ctrl: true }), 900);
      const flag = lock === "Lock Object" ? "locked" : "shapeLocked";
      expect(await scene()).toBe(`A[${flag}] B C A*[${flag}] A*[${flag}]`);
    });
  }
  it("Copy changes nothing: no step, not modified", async () => {
    await opened();
    await settled(() => key("c", { ctrl: true }));
    await settled(() => app.command("edit.copy"));
    expect(app.revisions()).toEqual([0]);
    expect(await chain()).toEqual(["A B C"]);
  });
  it("Cut then Paste brings the object back as a new one; Undo walks back both", async () => {
    await opened();
    await settled(() => key("x", { ctrl: true }));
    await settled(() => key("v", { ctrl: true }), 900);
    const saved = nodes(await app.save());
    expect(saved.map(brief).join(" ")).toBe("B C A*");
    expect(new Set(saved.map((o) => o.id)).size).toBe(3);
    expect(await chain()).toEqual(["B C A*", "B C", "A B C"]);
  });
  it("every copy has its own identity, parts of a group included", async () => {
    await opened();
    app.select("A", "B");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(2500);
    await settled(() => key("d", { ctrl: true }), 900);
    await settled(() => key("c", { ctrl: true }));
    await settled(() => key("v", { ctrl: true }), 900);
    const d = (await app.save()).document;
    const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
    const ids = state.nodes.map((node: any) => node.definition.id);
    expect(ids.length).toBe(1 + 3 * 3); // C, and three groups of two
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("D. Visual Groups, notes and Group Editing", () => {
  const members = async () => {
    const d = (await app.save()).document;
    return JSON.stringify((d.visualGroups?.items ?? []).map((group: any) => [group.name, (group.items ?? []).length]));
  };
  it("a duplicate joins its original's Visual Group, in the same step; a pasted copy does not", async () => {
    await opened();
    await settled(() => vg("assign", { objectIds: ["A"], newName: "V" }));
    app.select("A");
    await app.settle(300);
    const one = await members();
    await settled(() => key("d", { ctrl: true }), 700);
    const two = await members();
    expect(two).not.toBe(one);
    await settled(() => key("c", { ctrl: true }));
    await settled(() => key("v", { ctrl: true }), 900);
    expect(await members()).toBe(two);
    await app.undo();
    await app.undo();
    expect(await scene()).toBe("A B C");
    expect(await members()).toBe(one);
    await app.redo();
    expect(await members()).toBe(two);
  });
  it("deleting an object with a pinned note releases the note, and Undo restores both exactly", async () => {
    const note = { id: "n1", text: "check", x: 1, y: 20, z: 2, anchor: { shapeId: "A", normalized: [0.5, 1, 0.5] } };
    await opened({ notes: [note as never] });
    const notes = async () => {
      const d = (await app.save()).document;
      const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
      return JSON.stringify(state.notes ?? []);
    };
    const before = await notes();
    app.select("A");
    await app.settle(300);
    await settled(() => key("Delete"));
    expect(await notes()).not.toBe(before);
    expect(await notes()).toContain("check");
    await app.undo();
    expect(await notes()).toBe(before);
  });
  it("inside an open group a duplicate and a paste join the group, and Done keeps them", async () => {
    await opened();
    app.select("A", "B");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(2500);
    const group = (await app.ids()).Group;
    objects("openGroup", { rootId: group, indices: [] });
    await app.settle(1500);
    const ids = await app.ids();
    app.select(ids.A);
    await app.settle(500);
    await settled(() => key("d", { ctrl: true }), 900);
    await settled(() => key("c", { ctrl: true }));
    await settled(() => key("v", { ctrl: true }), 900);
    objects("finishGroup");
    await app.settle(2500);
    const d = (await app.save()).document;
    const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
    const grouped = state.nodes.find((node: any) => node.definition.name === "Group");
    expect(grouped.groupedShapeNodeIds).toHaveLength(4); // A, B, the duplicate and the pasted copy
  });
});

describe("E. editing sessions", () => {
  const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("A", "width", "gesture", { gesture: { id: "g1", phase }, ...extra });
  async function dragWith(between: () => void) {
    await opened();
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    await app.ack(drag("begin"));
    await app.ack(drag("change", { value: 25 }));
    await app.settle(300);
    between();
    await app.settle(600);
    await app.ack(drag("change", { value: 30 }));
    await app.ack(drag("end"));
    await app.settle(500);
    const widths = (await app.undoChain()).map((s) => s.A.width);
    return widths.slice(0, widths.indexOf(20) + 1);
  }
  it("Copy during a drag leaves it one step", async () => {
    expect(await dragWith(() => app.command("edit.copy"))).toEqual([30, 20]);
  });
  it("a refused Delete does not split a held key's run", async () => {
    await opened();
    await settled(() => objects("setShapeLocked", { id: "A", value: true }));
    key("ArrowRight");
    await app.settle(100);
    key("ArrowRight", { repeat: true });
    await app.settle(100);
    key("Delete"); // refused: Lock Properties keeps the object
    await app.settle(300);
    key("ArrowRight", { repeat: true });
    await app.settle(100);
    key("ArrowRight", {}, "keyup");
    await app.settle(500);
    const xs = (await app.undoChain()).map((s) => s.A.x).filter((x, i, all) => i === 0 || x !== all[i - 1]);
    expect(xs).toEqual([-37, -40]);
  });
  it("a typed value is its own step before a menu Delete of another object", async () => {
    await opened();
    app.inspectorShown();
    await app.settle(500);
    await app.commitField("A", "height", "37");
    await app.flush(); // the app's barrier before every menu command
    app.command("edit.delete");
    await app.settle(900);
    await app.undo();
    expect((await app.scene()).A.height).toBe(37);
    await app.undo();
    expect((await app.scene()).A.height).toBe(20);
  });
  it("a package right after a removal or a copy holds it and the edit before it (L1-V39)", async () => {
    await opened();
    app.rename("B", "B2");
    key("d", { ctrl: true });
    const saved = await app.save("recovery");
    expectViolation("L1-V39", nodes(saved).map(brief).join(" "), "A B2 C A*", "A B C A*");
  });
});
