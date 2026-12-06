// @vitest-environment jsdom
/*
 * L1-4 family 2: the properties of a selection (Solid/Hole, transparency, colour, multicolour, `updateShapesTogether`) and the
 * Inspector's single-object edits, through the native app's own paths. Written before the family moved behind `editShapes`: the
 * cases with a ledger id reproduce what Build 0156 did; the others hold behaviour that must stay.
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

function nodes(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((id: string) => byId.get(id));
}
/** One object as "name colour [flags]", copies named by what they are copies of: "A*" is a copy. */
const brief = (o: any) => {
  const flags = [o.hole && "hole", o.transparent && "T", o.locked && "L", o.hidden && "H", o.shapeLocked && "P", o.multicolor && "M"].filter(Boolean).join(",");
  const original = ["A", "B", "C"].includes(String(o.id));
  return `${o.name.split(" ")[0]}${original ? "" : "*"}${o.color && o.color !== "#cc4433" ? o.color : ""}${flags ? `[${flags}]` : ""}`;
};
const scene = async () => nodes(await app.save()).map(brief).join(" ");
/** The scene now and after each Undo, newest first. */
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
/** A value of A after each Undo, however many steps there are (a step that changes nothing visible does not end the walk). */
async function walk(read: (a: any) => number, undos = 7) {
  const out = [read((await app.scene()).A)];
  for (let i = 0; i < undos; i += 1) { await app.undo(); out.push(read((await app.scene()).A)); }
  return out.filter((v, i, all) => i === 0 || v !== all[i - 1]);
}
async function opened(selected: string[] = ["A"], extras?: Extras) {
  app = await App.open(three(), extras);
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
  app.select(...selected);
  await app.settle(400);
}
const settled = async (action: () => void, ms = 400) => {
  action();
  await app.settle(ms);
};
const multi = (action: string, args: Record<string, unknown>, ids: string[]) => {
  app.send("inspector.act", { opId: `m${Math.random()}`, seq: 1, action, args, objectIds: ids });
};
async function openedMulti(selected = ["A", "B"]) {
  await opened(selected);
  app.send("inspector.watch", { watching: true, handles: ["multi"] });
  await app.settle(500);
}

/** Each way of asking, through the native app, for a change of the selection's properties (the page publishes no menu item for them). */
type Route = { name: string; selected: string[]; ask: () => void; setup?: () => Promise<void>; done: string; plain: string };
const ROUTES: Route[] = [
  { name: "the H key", selected: ["A"], ask: () => key("h"), done: "A[hole]", plain: "A" },
  { name: "the T key", selected: ["A"], ask: () => key("t"), done: "A[T]", plain: "A" },
  { name: "the colour of a selection (multi)", selected: ["A", "B"], ask: () => multi("multi.setColor", { color: "#112233" }, ["A", "B"]), done: "A#112233 B#112233", plain: "A B" },
  { name: "Solid/Hole of a selection (multi)", selected: ["A", "B"], ask: () => multi("multi.setHole", { hole: true }, ["A", "B"]), done: "A[hole] B[hole]", plain: "A B" },
  { name: "transparency of a selection (multi, updateShapesTogether)", selected: ["A", "B"], ask: () => multi("multi.setTransparent", { value: true }, ["A", "B"]), done: "A[T] B[T]", plain: "A B" },
];

describe("A. an edit the screen has not drawn survives the command (L1-V42)", () => {
  for (const route of ROUTES) {
    it(`${route.name}: a rename of C made just before is kept, as its own step`, async () => {
      await openedMulti(route.selected);
      app.rename("C", "C2"); // accepted, not drawn
      route.ask();
      await app.settle(900);
      const observed = await chain();
      const rest = route.plain.split(" ").length === 1 ? " B" : "";
      expectViolation(
        "L1-V42",
        observed.slice(0, 3),
        [`${route.done}${rest} C2`, `${route.plain}${rest} C2`, `${route.plain}${rest} C`],
        [`${route.done}${rest} C`, `${route.plain}${rest} C2`, `${route.plain}${rest} C`],
      );
    });
  }
});

describe("B. after a removal or a copy the screen has not drawn", () => {
  it("a Delete then T: nothing is selected, the deleted objects stay deleted (L1-V43)", async () => {
    await openedMulti(["A", "B"]);
    app.command("edit.delete");
    key("t");
    await app.settle(900);
    expectViolation("L1-V43", await chain(), ["C", "A B C"], ["A[T] B[T] C", "C", "A B C"]);
  });
  it("a Duplicate then H: the copy, which is what is selected, becomes the hole (L1-V43)", async () => {
    await opened();
    app.command("edit.duplicate");
    key("h");
    await app.settle(900);
    expectViolation("L1-V43", await chain(), ["A B C A*[hole]", "A B C A*", "A B C"], ["A[hole] B C", "A B C A*", "A B C"]);
  });
});

describe("C. a lock, a hide or a rename the screen has not drawn", () => {
  it("Lock then H: the locked object is refused, and stays locked (L1-V44)", async () => {
    await opened();
    app.setLocked("A", true);
    key("h");
    await app.settle(900);
    expectViolation("L1-V44", await chain(), ["A[L] B C", "A B C"], ["A[hole] B C", "A[L] B C", "A B C"]);
  });
  it("Lock then colour of a selection: refused, still locked (L1-V44)", async () => {
    await openedMulti();
    app.setLocked("A", true);
    multi("multi.setColor", { color: "#112233" }, ["A", "B"]);
    await app.settle(900);
    expect(await chain()).toEqual(["A[L] B C", "A B C"]);
  });
  it("Hide then T: hiding leaves the selection, so T finds nothing to change (L1-V44)", async () => {
    await opened();
    app.setHidden("A", true);
    key("t");
    await app.settle(900);
    expectViolation("L1-V44", await chain(), ["A[H] B C", "A B C"], ["A[T] B C", "A[H] B C", "A B C"]);
  });
});

describe("A2. Multicolor of a group", () => {
  it("Shift+M after a rename of C: the rename is kept, the group takes the flag, one step each", async () => {
    await opened(["A", "B"]);
    app.send("ribbon.invoke", { toolId: "group" });
    await app.settle(2500);
    app.select((await app.ids()).Group);
    await app.settle(400);
    app.rename("C", "C2");
    key("m", { shift: true });
    await app.settle(900);
    expect(await chain()).toEqual(["C2 Group*[M]", "C2 Group*", "C Group*", "A B C"]);
  });
});

describe("D. the selection at the moment of the command (L1-V45)", () => {
  it("a selection made just before H is the one that changes", async () => {
    await opened();
    app.select("B");
    key("h");
    await app.settle(900);
    expectViolation("L1-V45", await chain(), ["A B[hole] C", "A B C"], ["A[hole] B C", "A B C"]);
  });
  it("a selection made just before T is the one that changes", async () => {
    await opened();
    app.select("B", "C");
    key("t");
    await app.settle(900);
    expectViolation("L1-V45", await chain(), ["A B[T] C[T]", "A B C"], ["A[T] B C", "A B C"]);
  });
});

describe("D2. a selection made while nothing was drawn as selected (L1-V50)", () => {
  it("T acts on an object selected just before it, though the screen still shows no selection", async () => {
    await opened([]);
    app.select("B");
    key("t");
    await app.settle(900);
    expectViolation("L1-V50", await chain(), ["A B[T] C", "A B C"], ["A B C"]);
  });
});

describe("E. what each command refuses or leaves alone (behaviour that stays)", () => {
  it("a selection holding a locked object takes none of Solid/Hole, colour or transparency", async () => {
    await openedMulti();
    await settled(() => app.setLocked("B", true));
    key("h");
    key("t");
    multi("multi.setColor", { color: "#112233" }, ["A", "B"]);
    await app.settle(900);
    expect(await chain()).toEqual(["A B[L] C", "A B C"]);
  });
  it("a selection holding a part with Lock Properties refuses Solid/Hole and colour, and takes transparency", async () => {
    await openedMulti();
    await settled(() => objects("setShapeLocked", { id: "B", value: true }));
    key("h");
    multi("multi.setColor", { color: "#112233" }, ["A", "B"]);
    await app.settle(500);
    expect(await chain(3)).toEqual(["A B[P] C", "A B C"]);
  });
  it("transparency reaches a part with Lock Properties", async () => {
    await openedMulti();
    await settled(() => objects("setShapeLocked", { id: "B", value: true }));
    key("t");
    await app.settle(600);
    expect((await chain(3))[0]).toBe("A[T] B[T,P] C");
  });
  it("a colour turns a hole into a solid of that colour", async () => {
    await openedMulti();
    await settled(() => key("h"));
    multi("multi.setColor", { color: "#112233" }, ["A", "B"]);
    await app.settle(700);
    expect((await chain(3))[0]).toBe("A#112233 B#112233 C");
  });
  it("with nothing selected the commands change nothing and add no step", async () => {
    await opened([]);
    key("h");
    key("t");
    await app.settle(600);
    expect(await chain()).toEqual(["A B C"]);
  });
  it("making a solid solid, or a hole a hole, is no change and no step", async () => {
    await opened();
    key("s");
    await app.settle(500);
    expect(await chain()).toEqual(["A B C"]);
  });
});

describe("F. an Inspector edit of one object (behaviour that stays)", () => {
  async function single(selected = ["A"]) {
    await opened(selected);
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
  }
  it("a colour typed after a rename and a duplicate keeps both", async () => {
    await single();
    app.rename("B", "B2");
    app.command("edit.duplicate");
    const ack = await app.ack(app.inspector("A", "shapeColor", "setValue", { text: "#112233" }));
    expect(ack.status).toBe("applied");
    await app.settle(900);
    expect((await chain())[0]).toBe("A#112233 B2 C A*");
  });
  it("a colour on an object that was locked a moment ago is refused", async () => {
    await single();
    app.setLocked("A", true);
    const ack = await app.ack(app.inspector("A", "shapeColor", "setValue", { text: "#112233" }));
    expect(ack.status).toBe("refused");
    await app.settle(700);
    expect(await chain()).toEqual(["A[L] B C", "A B C"]);
  });
  it("a colour on an object with Lock Properties is refused, and its transparency is not", async () => {
    await single();
    await settled(() => objects("setShapeLocked", { id: "A", value: true }));
    expect((await app.ack(app.inspector("A", "shapeColor", "setValue", { text: "#112233" }))).status).toBe("refused");
    expect((await app.ack(app.inspector("A", "transparent", "toggle", { value: true }))).status).toBe("applied");
    await app.settle(600);
    expect((await chain(3))[0]).toBe("A[T,P] B C");
  });
  it("an edit that changes nothing adds no step", async () => {
    await single();
    await app.ack(app.inspector("A", "solidHole", "setValue", { text: "solid" }));
    await app.settle(500);
    expect(await chain()).toEqual(["A B C"]);
  });
  it("two rows edited one after the other keep both values (not the second over the first)", async () => {
    await single();
    const first = app.inspector("A", "shapeColor", "setValue", { text: "#112233" });
    const second = app.inspector("A", "transparent", "toggle", { value: true });
    expect((await app.ack(first)).status).toBe("applied");
    expect((await app.ack(second)).status).toBe("applied");
    await app.settle(900);
    expect((await chain())[0]).toBe("A#112233[T] B C");
  });
});

describe("G. editing sessions", () => {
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
    return walk((a) => a.width);
  }
  async function heldKey(between: () => void, before?: () => Promise<void>) {
    await opened();
    await before?.();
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
    return walk((a) => a.x);
  }
  it("an applied T during an Inspector drag ends the drag first: the drag is one step, the T another", async () => {
    const widths = await dragWith(() => key("t"));
    expect(widths).toEqual([25, 20]);
    expect((await app.scene()).A).toBeDefined();
  });
  it("a Solid on a solid during an Inspector drag leaves it one step", async () => {
    expect(await dragWith(() => key("s"))).toEqual([30, 20]);
  });
  it("a Solid on a solid does not split a held key's run", async () => {
    expect(await heldKey(() => key("s"))).toEqual([-37, -40]);
  });
  it("a refused H (Lock Properties) does not split a held key's run", async () => {
    expect(await heldKey(() => key("h"), async () => { await settled(() => objects("setShapeLocked", { id: "A", value: true })); })).toEqual([-37, -40]);
  });
  it("an applied T during a held key ends the run first, as every change does: the run, the T, then the rest", async () => {
    expect(await heldKey(() => key("t"))).toEqual([-37, -38, -40]);
  });
});

describe("H. a package taken right after the command", () => {
  it("holds the command and the edit before it (L1-V47)", async () => {
    await opened();
    app.rename("B", "B2");
    key("h");
    const saved = await app.save("recovery");
    expectViolation("L1-V47", nodes(saved).map(brief).join(" "), "A[hole] B2 C", "A[hole] B C");
  });
});

/** How many Undos it takes to get back to the opening scene "A B C". */
async function undosToStart(max = 8) {
  for (let i = 0; i <= max; i += 1) {
    if ((await scene()) === "A B C") return i;
    await app.undo();
  }
  return -1;
}
describe("J. a command that changes nothing adds no Undo step", () => {
  it("a Solid on a solid keeps what Redo holds (L1-V51)", async () => {
    await opened();
    await settled(() => key("t"));
    await app.undo();
    await settled(() => key("s"));
    await app.redo();
    expectViolation("L1-V51", await scene(), "A[T] B C", "A B C");
  });
  it("Solid on a solid that is transparent (L1-V49)", async () => {
    await opened();
    await settled(() => key("t"));
    await settled(() => key("s"));
    expectViolation("L1-V49", await undosToStart(), 1, 2);
  });
});

describe("K. several commands before anything is drawn", () => {
  it("different properties of the same objects, one after the other, each its own step", async () => {
    await openedMulti();
    app.hold();
    key("h");
    multi("multi.setColor", { color: "#112233" }, ["A", "B"]);
    await new Promise((resolve) => setTimeout(resolve, 80)); // an act of the multi-selection panel is answered through the host's queue
    key("t");
    app.release();
    await app.settle(900);
    // the colour makes a solid of the hole, and T then makes the solids see-through
    expect(await chain()).toEqual(["A#112233[T] B#112233[T] C", "A#112233 B#112233 C", "A[hole] B[hole] C", "A B C"]);
  });
  it("the same property on three objects selected one after the other", async () => {
    await opened([]);
    app.hold();
    for (const id of ["A", "B", "C"]) {
      app.select(id);
      key("h");
    }
    app.release();
    await app.settle(900);
    expect(await chain()).toEqual(["A[hole] B[hole] C[hole]", "A[hole] B[hole] C", "A[hole] B C", "A B C"]);
  });
  it("a Cut, a Paste and then H: the pasted copy, which is selected, is the hole", async () => {
    await opened();
    app.hold();
    key("x", { ctrl: true });
    key("v", { ctrl: true });
    await new Promise((resolve) => setTimeout(resolve, 50));
    key("h");
    app.release();
    await app.settle(900);
    expect(await chain()).toEqual(["B C A*[hole]", "B C A*", "B C", "A B C"]);
  });
  it("a colour, a Delete and an Undo of the Delete: the colour is still there", async () => {
    await openedMulti();
    app.hold();
    multi("multi.setColor", { color: "#112233" }, ["A", "B"]);
    await new Promise((resolve) => setTimeout(resolve, 80));
    app.select("C");
    app.command("edit.delete");
    app.release();
    await app.settle(700);
    await app.undo();
    expect(await scene()).toBe("A#112233 B#112233 C");
  });
});

describe("I. Undo and Redo across the families", () => {
  it("a lock, a transparency, a duplicate and a hole undo and redo in order", async () => {
    await opened();
    const seen: string[] = [await scene()];
    for (const act of [() => app.setLocked("B", true), () => key("t"), () => app.command("edit.duplicate"), () => key("h")]) {
      await settled(act, 600);
      seen.push(await scene());
    }
    expect(new Set(seen).size).toBe(5);
    expect(await chain(10)).toEqual([...seen].reverse());
    for (let i = 0; i < 4; i += 1) await app.redo();
    expect(await scene()).toBe(seen[4]);
  });
});
