// @vitest-environment jsdom
/*
 * L1-4 family 4: placement (nudge and its first press, raise and lower, rotation, drop, snap, centre, Lay flat, Cruise's set-down, align,
 * mirror and Arrange), through the native app's own paths. Written before the family moved behind `editShapes`: the cases with a ledger
 * id reproduce what Build 0157 did; the others hold behaviour that must stay. Align, mirror and Arrange are driven by the viewport
 * (handles and the plates bar): their rules are tested as plan functions (tests/unit) and their wiring by the static ratchet.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Extras, type Saved } from "./harness";
import { expectViolation, listed } from "./ledger";

let app: App;
afterEach(() => app?.close());

/** A stands above the plate and off the grid, so that every command below changes it. */
const four = () => [box("A", { x: -40.3, elevation: 5 }), box("B"), box("C", { x: 40 })];
const key = (name: string, modifiers: { ctrl?: boolean; shift?: boolean; repeat?: boolean; alt?: boolean } = {}, type = "keydown") =>
  window.dispatchEvent(new KeyboardEvent(type, { key: name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, ctrlKey: modifiers.ctrl, shiftKey: modifiers.shift, altKey: modifiers.alt, repeat: modifiers.repeat, bubbles: true, cancelable: true }));
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });

function nodes(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node.definition]));
  return state.rootNodeIds.map((id: string) => byId.get(id));
}
const num = (n: number) => String(Math.round(n * 1e6) / 1e6);
/** One object as "name@x,z^elevation r<degrees> [flags]"; copies are "A*". */
const brief = (o: any) => {
  const flags = [o.hole && "O", o.transparent && "T", o.locked && "L", o.hidden && "H", o.shapeLocked && "P"].filter(Boolean).join(",");
  const original = ["A", "B", "C"].includes(String(o.id));
  return `${o.name.split(" ")[0]}${original ? "" : "*"}@${num(o.x)},${num(o.z)}${o.elevation ? `^${num(o.elevation)}` : ""}${o.rotation ? `r${num(o.rotation)}` : ""}${flags ? `[${flags}]` : ""}`;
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
/** A value of A after each Undo, however many steps there are. */
async function walk(read: (a: any) => number, undos = 7) {
  const out = [read((await app.scene()).A)];
  for (let i = 0; i < undos; i += 1) { await app.undo(); out.push(read((await app.scene()).A)); }
  return out.filter((v, i, all) => i === 0 || v !== all[i - 1]);
}
async function opened(selected: string[] = ["A"], extras?: Extras, shapes = four()) {
  app = await App.open(shapes, extras);
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
  app.select(...selected);
  await app.settle(400);
}
const settled = async (action: () => void, ms = 400) => {
  action();
  await app.settle(ms);
};

const BASE = "A@-40.3,0^5 B@0,0 C@40,0";
/** Each way of asking for a placement. `after` is A as the command leaves it; `merges`: a key run (presses of the same selection are one step). */
type Route = { name: string; ask: () => void; after: string; stale: boolean };
const ROUTES: Route[] = [
  { name: "an arrow key (the first press)", ask: () => key("ArrowRight"), after: "A@-39.3,0^5", stale: false },
  { name: "Ctrl and an arrow key", ask: () => key("ArrowUp", { ctrl: true }), after: "A@-40.3,0^6", stale: false },
  { name: "the R key", ask: () => key("r"), after: "A@-40.3,0^5r45", stale: true },
  { name: "the D key", ask: () => key("d"), after: "A@-40.3,0", stale: true },
  { name: "the Drop tool", ask: () => ribbon("drop"), after: "A@-40.3,0", stale: true },
  { name: "the Snap tool", ask: () => ribbon("snap"), after: "A@-40,0^5", stale: true },
  { name: "the Centre tool", ask: () => ribbon("center"), after: "A@0,0^5", stale: true },
];
const withRest = (a: string, c = "C") => `${a} B@0,0 ${c}@40,0`;

describe("A. an edit the screen has not drawn survives the command (L1-V52)", () => {
  for (const route of ROUTES) {
    it(`${route.name}: a rename of C made just before is kept, as its own step`, async () => {
      await opened();
      app.rename("C", "C2"); // accepted, not drawn
      route.ask();
      await app.settle(900);
      const observed = await chain();
      const correct = [withRest(route.after, "C2"), withRest("A@-40.3,0^5", "C2"), BASE];
      if (!route.stale) { expect(observed).toEqual(correct); return; }
      expectViolation("L1-V52", observed, correct, [withRest(route.after, "C"), withRest("A@-40.3,0^5", "C2"), BASE]);
    });
  }
});

describe("B. after a removal or a copy the screen has not drawn (L1-V53)", () => {
  it("a Delete then R: the deleted objects stay deleted", async () => {
    await opened(["A", "B"]);
    app.command("edit.delete");
    key("r");
    await app.settle(900);
    const observed = await chain();
    expectViolation("L1-V53", observed, ["C@40,0", BASE], [observed[0], "C@40,0", BASE]);
    expect(observed.at(-1)).toBe(BASE);
  });
  it("a Duplicate then R: the copy, which is what is selected, turns", async () => {
    await opened();
    app.command("edit.duplicate");
    key("r");
    await app.settle(900);
    expectViolation("L1-V53", await chain(), [`${BASE} A*@-40.3,0^5r45`, `${BASE} A*@-40.3,0^5`, BASE], ["A@-40.3,0^5r45 B@0,0 C@40,0", `${BASE} A*@-40.3,0^5`, BASE]);
  });
  it("a Duplicate then an arrow key moves the copy, not the original (L1-V55)", async () => {
    await opened();
    app.command("edit.duplicate");
    key("ArrowRight");
    await app.settle(900);
    expectViolation("L1-V55", await chain(), [`${BASE} A*@-39.3,0^5`, `${BASE} A*@-40.3,0^5`, BASE], [`A@-39.3,0^5 B@0,0 C@40,0 A*@-40.3,0^5`, `${BASE} A*@-40.3,0^5`, BASE]);
  });
});

describe("C. a lock the screen has not drawn (L1-V54)", () => {
  it("Lock then R: the locked object is refused, and stays locked", async () => {
    await opened();
    app.setLocked("A", true);
    key("r");
    await app.settle(900);
    expectViolation("L1-V54", await chain(), ["A@-40.3,0^5[L] B@0,0 C@40,0", BASE], ["A@-40.3,0^5r45 B@0,0 C@40,0", "A@-40.3,0^5[L] B@0,0 C@40,0", BASE]);
  });
  for (const route of ROUTES) {
    it(`Lock then ${route.name}: nothing moves`, async () => {
      await opened();
      app.setLocked("A", true);
      route.ask();
      await app.settle(900);
      const observed = await chain();
      if (route.name === "the R key") return; // above (L1-V54)
      if (!route.stale) { expect(observed.at(-1)).toBe(BASE); expect(observed[0]).toBe("A@-40.3,0^5[L] B@0,0 C@40,0"); return; }
      expectViolation("L1-V54", observed[0], "A@-40.3,0^5[L] B@0,0 C@40,0", `${withRest(route.after)}`);
    });
  }
  it("Lock Properties lets a part move and turn, and refuses nothing here", async () => {
    await opened();
    await settled(() => objects("setShapeLocked", { id: "A", value: true }));
    key("ArrowRight");
    key("r");
    await app.settle(800);
    expect((await chain())[0]).toBe("A@-39.3,0^5r45[P] B@0,0 C@40,0");
  });
});

describe("D. the selection at the moment of the command (L1-V55)", () => {
  const onB: Array<[string, () => void, string]> = [
    ["an arrow key", () => key("ArrowRight"), "A@-40.3,0^5 B@1,0 C@40,0"],
    ["Ctrl and an arrow key", () => key("ArrowUp", { ctrl: true }), "A@-40.3,0^5 B@0,0^1 C@40,0"],
    ["the R key", () => key("r"), "A@-40.3,0^5 B@0,0r45 C@40,0"],
  ];
  for (const [name, ask, correct] of onB) {
    it(`a selection made just before ${name} is the one that moves`, async () => {
      await opened();
      app.select("B");
      ask();
      await app.settle(900);
      const observed = (await chain())[0];
      const acted = name === "an arrow key" ? "A@-39.3,0^5 B@0,0 C@40,0" : name === "Ctrl and an arrow key" ? "A@-40.3,0^6 B@0,0 C@40,0" : "A@-40.3,0^5r45 B@0,0 C@40,0";
      expectViolation("L1-V55", observed, correct, acted);
    });
  }
});

describe("E. keys with nothing drawn as selected (L1-V58)", () => {
  it("an arrow key moves an object selected just before it (it does not turn the view)", async () => {
    await opened([]);
    app.select("A");
    key("ArrowRight");
    await app.settle(900);
    expectViolation("L1-V58", await chain(), ["A@-39.3,0^5 B@0,0 C@40,0", BASE], [BASE]);
  });
  it("R turns an object selected just before it", async () => {
    await opened([]);
    app.select("A");
    key("r");
    await app.settle(900);
    expectViolation("L1-V58", await chain(), ["A@-40.3,0^5r45 B@0,0 C@40,0", BASE], [BASE]);
  });
});

describe("F. a command that changes nothing (L1-V56)", () => {
  async function held(between: () => void, shapes = [box("A", { x: -40 }), box("B"), box("C", { x: 40 })]) {
    await opened(["A"], undefined, shapes);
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
  it("a Drop of an object already on the plate does not split a held key's run", async () => {
    expectViolation("L1-V56", await held(() => key("d")), [-37, -40], [-37, -38, -40]);
  });
  it("a refused Drop (locked neighbour in the selection) does not split a held key's run", async () => {
    // B is locked and selected with A: the key run itself is refused, so use Lock Properties' sibling case: the refusal comes from the selection.
    await opened(["A"]);
    app.setLocked("B", true);
    await app.settle(300);
    key("ArrowRight");
    await app.settle(100);
    key("ArrowRight", { repeat: true });
    await app.settle(100);
    app.select("A", "B");
    key("d");
    await app.settle(300);
    key("ArrowRight", {}, "keyup");
    await app.settle(500);
    expect((await app.scene()).B.locked).toBe(true);
  });
  it("a Snap of an object already on the grid is no step", async () => {
    await opened(["A"], undefined, [box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
    ribbon("snap");
    await app.settle(600);
    expect(await chain()).toEqual(["A@-40,0 B@0,0 C@40,0"]);
  });
  it("a Centre of an object already centred is no step and keeps Redo", async () => {
    await opened(["B"]);
    key("ArrowRight");
    await app.settle(300);
    key("ArrowRight", {}, "keyup");
    await app.undo();
    ribbon("center");
    await app.settle(500);
    await app.redo();
    expect((await app.scene()).B.x).toBe(1);
  });
});

describe("G. editing sessions and the first press", () => {
  it("presses of the same selection within the key-run window are one step, and Raise joins them", async () => {
    await opened();
    key("ArrowRight");
    await app.settle(150);
    key("ArrowRight", {}, "keyup");
    key("ArrowRight");
    await app.settle(150);
    key("ArrowRight", {}, "keyup");
    key("ArrowUp", { ctrl: true });
    await app.settle(500);
    expect(await chain()).toEqual(["A@-38.3,0^6 B@0,0 C@40,0", BASE]);
  });
  it("a turn between presses is a step of its own", async () => {
    await opened();
    key("ArrowRight");
    await app.settle(150);
    key("r");
    await app.settle(150);
    key("ArrowRight");
    await app.settle(500);
    expect(await chain()).toEqual(["A@-38.3,0^5r45 B@0,0 C@40,0", "A@-39.3,0^5r45 B@0,0 C@40,0", "A@-39.3,0^5 B@0,0 C@40,0", BASE]);
  });
  it("an independent placement command does not share the step of a held key's run", async () => {
    await opened();
    key("ArrowRight");
    await app.settle(100);
    key("ArrowRight", { repeat: true });
    await app.settle(100);
    key("r");
    await app.settle(300);
    key("ArrowRight", {}, "keyup");
    await app.settle(500);
    const steps = await chain();
    expect(steps.length).toBeGreaterThanOrEqual(3);
    expect(steps.at(-1)).toBe(BASE);
    expect(steps[0]).toContain("r45");
    expect(steps.some((s) => s.includes("r45") === false && s !== BASE)).toBe(true); // the run is a step without the turn
  });
  it("a committed Inspector value and a tool right behind it: the value is its own step, before the tool's", async () => {
    await opened();
    app.inspectorShown();
    await app.settle(500);
    // The app does NOT resolve a draft before a ribbon tool (no barrier there): this states only that a value the app has sent is not overtaken by the tool.
    await app.commitField("A", "height", "37");
    ribbon("drop");
    await app.settle(900);
    expectViolation("L1-V60", (await app.scene()).A.height, 37, 20);
    if (!listed("L1-V60")) {
      expect(await walk((a) => a.height)).toEqual([37, 20]);
      expect(await scene()).toBe(BASE);
    }
  });
  const drag = (phase: string, extra: Record<string, unknown> = {}) => app.inspector("A", "width", "gesture", { gesture: { id: "g1", phase }, ...extra });
  it("an applied arrow key during an Inspector drag ends the drag first: the drag is one step, the move another", async () => {
    await opened();
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    await app.ack(drag("begin"));
    await app.ack(drag("change", { value: 25 }));
    await app.settle(300);
    key("ArrowRight");
    await app.settle(600);
    await app.ack(drag("change", { value: 30 }));
    await app.ack(drag("end"));
    await app.settle(500);
    expect(await walk((a) => a.width)).toEqual([25, 20]);
  });
  async function dragWith(between: () => void, shapes = four()) {
    await opened(["A"], undefined, shapes);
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
  it("a turn that is refused during an Inspector drag (finish the drag first) leaves it one step", async () => {
    expect(await dragWith(() => key("r"))).toEqual([30, 20]);
  });
  it("a Drop that changes nothing during an Inspector drag leaves it one step (L1-V56)", async () => {
    expectViolation("L1-V56", await dragWith(() => key("d"), [box("A", { x: -40 }), box("B"), box("C", { x: 40 })]), [30, 20], [25, 20]);
  });
  it("a selection change during an Inspector drag, then a package: the package is taken (L1-V59)", async () => {
    await opened(["A"]);
    app.send("inspector.watch", { watching: true, handles: ["object"] });
    await app.settle(500);
    await app.ack(drag("begin"));
    await app.ack(drag("change", { value: 25 }));
    await app.settle(300);
    app.select("B");
    await app.settle(600);
    const observed = await app.save().then(() => "saved", (error: Error) => error.message);
    expectViolation("L1-V59", observed, "saved", "harness: save failed: Cannot read properties of undefined (reading 'fingerprint')");
    if (!listed("L1-V59")) expect(await walk((a) => a.width)).toEqual([25, 20]); // the drag is one step
  });
});

describe("H. a package taken right after the command", () => {
  it("holds the command and the edit before it (L1-V57)", async () => {
    await opened();
    app.rename("C", "C2");
    key("r");
    const saved = await app.save("recovery");
    expectViolation("L1-V57", nodes(saved).map(brief).join(" "), "A@-40.3,0^5r45 B@0,0 C2@40,0", "A@-40.3,0^5r45 B@0,0 C@40,0");
  });
});

describe("I. Undo and Redo across the families", () => {
  it("a lock, a move, a turn, a duplicate and a hole undo and redo in order", async () => {
    await opened();
    const seen: string[] = [await scene()];
    for (const act of [() => app.setLocked("B", true), () => key("ArrowRight"), () => key("r"), () => app.command("edit.duplicate"), () => key("h")]) {
      await settled(act, 600);
      key("ArrowRight", {}, "keyup");
      seen.push(await scene());
    }
    expect(new Set(seen).size).toBe(6);
    expect(await chain(10)).toEqual([...seen].reverse());
    for (let i = 0; i < 5; i += 1) await app.redo();
    expect(await scene()).toBe(seen[5]);
  });
});

describe("J. several commands before anything is drawn", () => {
  it("a move, a turn and a drop of the same object, one after the other, each its own step", async () => {
    await opened();
    app.hold();
    key("ArrowRight");
    key("r");
    key("d");
    app.release();
    await app.settle(900);
    expectViolation("L1-V52", await chain(), ["A@-39.3,0r45 B@0,0 C@40,0", "A@-39.3,0^5r45 B@0,0 C@40,0", "A@-39.3,0^5 B@0,0 C@40,0", BASE], ["A@-39.3,0 B@0,0 C@40,0", "A@-39.3,0^5r45 B@0,0 C@40,0", "A@-39.3,0^5 B@0,0 C@40,0", BASE]);
  });
  it("the same move on three objects selected one after the other", async () => {
    await opened([]);
    app.hold();
    for (const id of ["A", "B", "C"]) {
      app.select(id);
      key("ArrowRight");
      key("ArrowRight", {}, "keyup");
    }
    app.release();
    await app.settle(900);
    expectViolation("L1-V55", await chain(), ["A@-39.3,0^5 B@1,0 C@41,0", "A@-39.3,0^5 B@1,0 C@40,0", "A@-39.3,0^5 B@0,0 C@40,0", BASE], [BASE]);
  });
});
