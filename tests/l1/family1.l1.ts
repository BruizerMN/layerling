// @vitest-environment jsdom
/*
 * L1-4 family 1: sidebar, padlock, eye and name. Every way of asking for one of these, through the native app's own paths.
 * Written before the commands moved to `editShapes`: the cases with a ledger id reproduce what Build 0154 did.
 *
 * The native toolbar has no lock or visibility button: the View menu, the context menu and the keys are its equivalents.
 *
 *  A. A change the screen has not drawn yet survives the command ("stale").
 *  B. A command aimed at an object that is gone does not bring it back.
 *  C. What may and may not be done to a locked object is what it was.
 *  D. A command that changes nothing, or is refused, leaves a session in progress whole.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { expectViolation } from "./ledger";

let app: App;
afterEach(() => app?.close());

const three = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 })];
const key = (name: string, modifiers: { ctrl?: boolean; shift?: boolean; repeat?: boolean } = {}, type = "keydown") =>
  window.dispatchEvent(new KeyboardEvent(type, { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: modifiers.ctrl, shiftKey: modifiers.shift, repeat: modifiers.repeat, bubbles: true, cancelable: true }));

type Flags = Partial<Record<"name" | "locked" | "hidden" | "shapeLocked", unknown>>;
/** The saved scene as `{ id: {name, locked, hidden, shapeLocked, x} }`, parts of groups not included. */
function flags(saved: Saved): Record<string, Record<string, unknown>> {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return Object.fromEntries(state.rootNodeIds.map((nodeId: string) => {
    const o = byId.get(nodeId);
    return [String(o.id), { name: o.name, locked: Boolean(o.locked), hidden: Boolean(o.hidden), shapeLocked: Boolean(o.shapeLocked), x: o.x }];
  }));
}
const now = async () => flags(await app.save());
/** One line per object, only what differs from a fresh box: "A[locked] B=B2 C". */
const line = (scene: Record<string, Record<string, unknown>>) =>
  Object.entries(scene).map(([id, o]) => {
    const on = (["locked", "hidden", "shapeLocked"] as const).filter((flag) => o[flag]);
    return `${id}${o.name !== id ? `=${o.name}` : ""}${on.length ? `[${on.join(",")}]` : ""}`;
  }).join(" ");
async function chain(limit = 6) {
  const out = [line(await now())];
  for (let i = 0; i < limit; i += 1) {
    await app.undo();
    const next = line(await now());
    if (next === out.at(-1)) break;
    out.push(next);
  }
  return out;
}

const vg = (op: string, args: Record<string, unknown> = {}) => app.send("visualGroups.invoke", { op, args });
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });

async function opened(extra: { hiddenC?: boolean; group?: string[] } = {}) {
  app = await App.open(three());
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
  if (extra.group) {
    vg("assign", { objectIds: extra.group, newName: "V" });
    await app.settle(400);
  }
  if (extra.hiddenC) {
    app.setHidden("C", true);
    await app.settle(400);
  }
  app.select("A");
  await app.settle(400);
}
async function groupId(): Promise<string> {
  app.send("visualGroups.watch", { watching: true });
  await app.settle(500);
  const payload = [...app.posts].reverse().find((post) => post.type === "visualGroups.state")!.payload as any;
  app.send("visualGroups.watch", { watching: false });
  return payload.state.groups[0].id;
}

/** Every route to a family-1 change of A, and what it should leave of A. `needs` sets the stage, all of it drawn. */
const ROUTES: Array<{ route: string; id?: string; a: Flags; needs?: Parameters<typeof opened>[0]; act: (group: string) => void; others?: (scene: string) => string }> = [
  { route: "sidebar padlock", id: "L1-V04", a: { locked: true }, act: () => app.setLocked("A", true) },
  { route: "sidebar eye", id: "L1-V05", a: { hidden: true }, act: () => app.setHidden("A", true) },
  { route: "sidebar shield", id: "L1-V22", a: { shapeLocked: true }, act: () => objects("setShapeLocked", { id: "A", value: true }) },
  { route: "sidebar rename", a: { name: "A9" }, act: () => app.rename("A", "A9") },
  { route: "Visual Groups eye", id: "L1-V23", a: { hidden: true }, act: () => vg("toggleObject", { id: "A" }) },
  { route: "Visual Groups padlock", a: { locked: true }, act: () => vg("toggleObjectLock", { id: "A" }) },
  { route: "Visual Groups rename", a: { name: "A9" }, act: () => vg("renameObject", { id: "A", name: "A9" }) },
  { route: "Visual Groups group eye", a: { hidden: true }, needs: { group: ["A"] }, act: (group) => vg("toggleGroup", { groupId: group }) },
  { route: "Visual Groups Lock All", a: { locked: true }, needs: { group: ["A"] }, act: (group) => vg("lockGroup", { groupId: group, locked: true }) },
  { route: "keyboard Lock", id: "L1-V24", a: { locked: true }, act: () => key("l", { ctrl: true }) },
  { route: "keyboard Lock Properties", id: "L1-V25", a: { shapeLocked: true }, act: () => key("l", { ctrl: true, shift: true }) },
  { route: "keyboard Hide", id: "L1-V26", a: { hidden: true }, act: () => key("h", { ctrl: true }) },
  { route: "menu Hide selected", id: "L1-V28", a: { hidden: true }, act: () => app.command("view.hideSelected") },
  { route: "native Inspector Lock Object", a: { locked: true }, act: () => app.inspector("A", "locked", "toggle", { value: true }) },
  { route: "native Inspector Name", a: { name: "A9" }, act: () => app.inspector("A", "name", "setValue", { value: "A9" }) },
];

const describeA = (a: Flags) => {
  const on = (["locked", "hidden", "shapeLocked"] as const).filter((flag) => a[flag]);
  return `A${a.name ? `=${a.name}` : ""}${on.length ? `[${on.join(",")}]` : ""}`;
};

describe("A. an edit the screen has not drawn survives the command", () => {
  for (const route of ROUTES) {
    it(`${route.route}${route.id ? ` (${route.id})` : ""}`, async () => {
      await opened(route.needs);
      const group = route.needs?.group ? await groupId() : "";
      if (route.route.startsWith("native Inspector")) {
        app.send("inspector.watch", { watching: true, handles: ["object"] });
        await app.settle(500);
      }
      app.rename("B", "B2"); // accepted, not drawn
      route.act(group);
      await app.settle(800);
      const seen = await chain();
      // the command's own step, then the rename's, then the start
      const correct = [`${describeA(route.a)} B=B2 C`, "A B=B2 C", "A B C"];
      const observed = seen.slice(0, 3);
      const result = observed[0] === correct[0] && observed[1] === correct[1] ? "kept" : "lost";
      if (route.id) expectViolation(route.id, result, "kept", "lost");
      else expect(observed).toEqual(correct); // already composed from the current document before family 1
    });
  }

  it("keyboard Show hidden (L1-V29)", async () => {
    await opened({ hiddenC: true });
    app.rename("B", "B2");
    key("h", { ctrl: true, shift: true });
    await app.settle(800);
    expectViolation("L1-V29", line(await now()), "A B=B2 C", "A B C");
  });

  it("menu Hide others", async () => {
    await opened();
    app.rename("B", "B2");
    app.command("view.hideOthers");
    await app.settle(800);
    expect(line(await now())).toBe("A B=B2[hidden] C[hidden]");
  });

  it("a selection made just before the command is the one it acts on (L1-V30)", async () => {
    await opened();
    app.select("B"); // accepted, not drawn
    key("l", { ctrl: true });
    await app.settle(800);
    expectViolation("L1-V30", line(await now()), "A B[locked] C", "A[locked] B C");
  });
});

describe("B. a command does not bring back what is gone", () => {
  const gone: Array<[string, string, (group: string) => void]> = [
    ["sidebar padlock", "L1-V14", () => app.setLocked("C", true)],
    ["Visual Groups padlock", "", () => vg("toggleObjectLock", { id: "C" })],
  ];
  for (const [route, id, act] of gone) {
    it(`${route} on another object, right after a Delete is drawn but not settled${id ? ` (${id})` : ""}`, async () => {
      await opened();
      app.select("B");
      await app.settle(300);
      app.hold();
      app.command("edit.delete");
      await app.render();
      act("");
      await app.settle(600);
      if (id) expectViolation(id, line(await now()), "A C[locked]", "A B C[locked]");
      else expect(line(await now())).toBe("A C[locked]");
    });
  }

  for (const [route, act] of [
    ["sidebar padlock", () => app.setLocked("B", true)],
    ["sidebar eye", () => app.setHidden("B", true)],
    ["sidebar rename", () => app.rename("B", "B9")],
    ["Visual Groups eye", () => vg("toggleObject", { id: "B" })],
  ] as const) {
    it(`${route} aimed at the deleted object itself does nothing`, async () => {
      await opened();
      app.select("B");
      await app.settle(300);
      app.command("edit.delete");
      act();
      await app.settle(600);
      expect(await chain()).toEqual(["A C", "A B C"]);
    });
  }
});

describe("C. lock management and what a lock protects", () => {
  const settled = async (action: () => void) => {
    action();
    await app.settle(400);
  };
  it("a locked object can be unlocked, hidden, shown and renamed, from the sidebar and the keyboard", async () => {
    await opened();
    await settled(() => app.setLocked("A", true));
    await settled(() => app.setHidden("A", true));
    await settled(() => app.setHidden("A", false));
    await settled(() => app.rename("A", "A9"));
    expect(line(await now())).toBe("A=A9[locked] B C");
    await settled(() => app.setLocked("A", false));
    expect(line(await now())).toBe("A=A9 B C");
    app.select("A");
    await app.settle(300);
    await settled(() => key("l", { ctrl: true }));
    await settled(() => key("l", { ctrl: true }));
    expect(line(await now())).toBe("A=A9 B C");
  });
  it("Lock Properties cannot be put on a locked object, but can be taken off it by name", async () => {
    await opened();
    await settled(() => objects("setShapeLocked", { id: "A", value: true }));
    await settled(() => app.setLocked("A", true));
    await settled(() => objects("setShapeLocked", { id: "A", value: false }));
    expect(line(await now())).toBe("A[locked] B C");
    await settled(() => objects("setShapeLocked", { id: "A", value: true }));
    expect(line(await now())).toBe("A[locked] B C");
  });
  it("the selection command for Lock Properties is refused while a selected object is locked", async () => {
    await opened();
    await settled(() => app.setLocked("A", true));
    app.select("A");
    await app.settle(300);
    await settled(() => key("l", { ctrl: true, shift: true }));
    expect(line(await now())).toBe("A[locked] B C");
  });
  it("an object with locked properties keeps its name, and can still be hidden and locked", async () => {
    await opened();
    await settled(() => objects("setShapeLocked", { id: "A", value: true }));
    await settled(() => app.rename("A", "A9"));
    await settled(() => vg("renameObject", { id: "A", name: "A8" }));
    await settled(() => app.setHidden("A", true));
    await settled(() => app.setLocked("A", true));
    expect(line(await now())).toBe("A[locked,hidden,shapeLocked] B C");
  });
  it("a locked object still refuses to be moved", async () => {
    await opened();
    await settled(() => app.setLocked("A", true));
    app.select("A");
    await app.settle(300);
    await settled(() => key("ArrowRight"));
    expect((await now()).A.x).toBe(-40);
  });
  it("while a group is open, nothing outside it can be locked, hidden or renamed", async () => {
    await opened();
    app.select("A", "B");
    await app.settle(300);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(2500);
    const group = (await app.ids()).Group;
    objects("openGroup", { rootId: group, indices: [] });
    await app.settle(1500);
    const before = await app.outline();
    for (const action of [() => app.setLocked("C", true), () => app.setHidden("C", true), () => app.rename("C", "C9"), () => vg("toggleObjectLock", { id: "C" }), () => vg("toggleObject", { id: "C" }), () => objects("setShapeLocked", { id: "C", value: true })]) await settled(action);
    objects("finishGroup");
    await app.settle(2000);
    expect(before).toContain("C");
    expect(line(await now())).toMatch(/(^| )C( |$)/);
  });
});

describe("D. no change, no split", () => {
  const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("A", "width", "gesture", { gesture: { id: "g1", phase }, ...extra });
  async function dragWith(between: () => void, before?: () => void) {
    await opened();
    before?.();
    await app.settle(300);
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    await app.ack(drag("begin"));
    await app.ack(drag("change", { value: 25 }));
    await app.settle(300);
    between();
    await app.settle(500);
    await app.ack(drag("change", { value: 30 }));
    await app.ack(drag("end"));
    await app.settle(500);
    const widths = (await app.undoChain()).map((scene) => scene.A.width);
    return widths.slice(0, widths.indexOf(20) + 1);
  }
  const nothing: Array<[string, string | null, () => void, (() => void)?]> = [
    ["unlocking what is not locked", null, () => app.setLocked("B", false)],
    ["showing what is not hidden", null, () => app.setHidden("B", false)],
    ["renaming to the name it has", null, () => app.rename("B", "B")],
    ["a refused Lock Properties", null, () => objects("setShapeLocked", { id: "B", value: true }), () => app.setLocked("B", true)],
    ["a refused rename", null, () => app.rename("B", "B9"), () => objects("setShapeLocked", { id: "B", value: true })],
    ["Show hidden with nothing hidden", null, () => app.command("view.unhideAll")],
    ["Lock All on a group that does not exist", null, () => vg("lockGroup", { groupId: "none", locked: true })],
  ];
  for (const [what, id, between, before] of nothing) {
    it(`${what} during a drag leaves the drag one step${id ? ` (${id})` : ""}`, async () => {
      const widths = await dragWith(between, before);
      if (id) expectViolation(id, widths, [30, 20], [30, 25, 20]);
      else expect(widths).toEqual([30, 20]);
    });
  }
});

describe("Save and recovery after a command", () => {
  it("a recovery package taken before React draws holds the command's result and the edit before it (L1-V31)", async () => {
    await opened();
    app.rename("B", "B2");
    app.setLocked("A", true);
    const saved = await app.save("recovery");
    expectViolation("L1-V31", line(flags(saved)), "A[locked] B=B2 C", "A[locked] B C");
  });
});

/* D1 and D2 in full: the value, the lock, and every step Undo and Redo walk through. */
describe("the lock after a typed value or a drag (L1-V01, L1-V02)", () => {
  const read = async (of: "height" | "width") => {
    const a = (await app.scene()).A;
    return `${a[of]}${a.locked ? " locked" : ""}`;
  };
  async function walk(of: "height" | "width") {
    const seen = [await read(of)];
    for (let i = 0; i < 2; i += 1) { await app.undo(); seen.push(await read(of)); }
    for (let i = 0; i < 2; i += 1) { await app.redo(); seen.push(await read(of)); }
    return seen;
  }

  it("D1: typed, then the sidebar padlock", async () => {
    await opened();
    app.inspectorShown();
    await app.settle(500);
    await app.commitField("A", "height", "37");
    app.setLocked("A", true);
    await app.settle(700);
    expect(await walk("height")).toEqual(["37 locked", "37", "20", "37", "37 locked"]);
  });

  it("D2: a drag value not yet drawn, then the sidebar padlock", async () => {
    await opened();
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("A", "width", "gesture", { gesture: { id: "g1", phase }, ...extra });
    await app.ack(drag("begin"));
    await app.ack(drag("change", { value: 25 }));
    await app.settle(300);
    app.hold();
    await app.ack(drag("change", { value: 30 }));
    app.setLocked("A", true);
    await app.settle(700);
    expect(await walk("width")).toEqual(["30 locked", "30", "20", "30", "30 locked"]);
  });
});

describe("no change, no split: a held key", () => {
  async function held(between: () => void, before?: () => void) {
    await opened();
    before?.();
    await app.settle(300);
    key("ArrowRight");
    await app.settle(100);
    key("ArrowRight", { repeat: true });
    await app.settle(100);
    between();
    await app.settle(300);
    key("ArrowRight", { repeat: true });
    await app.settle(100);
    key("ArrowRight", {}, "keyup");
    await app.settle(500);
    return (await app.undoChain()).map((scene) => scene.A.x).filter((x, i, all) => i === 0 || x !== all[i - 1]);
  }
  it.each([
    ["unlocking what is not locked", () => app.setLocked("B", false), undefined],
    ["renaming to the name it has", () => app.rename("B", "B"), undefined],
    ["a refused rename", () => app.rename("B", "B9"), () => objects("setShapeLocked", { id: "B", value: true })],
    ["a refused Lock Properties", () => objects("setShapeLocked", { id: "B", value: true }), () => app.setLocked("B", true)],
  ] as const)("%s leaves the run one step", async (_what, between, before) => {
    expect(await held(between, before)).toEqual([-37, -40]);
  });
  it("a change does end it: the moves, the change, the moves after are separate steps", async () => {
    expect(await held(() => app.setLocked("B", true))).toEqual([-37, -38, -40]);
  });
});

