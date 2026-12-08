// @vitest-environment jsdom
/*
 * L1-5 part 2 (P19): the asynchronous commands that guarded their wait with a WHOLE-PROJECT fingerprint, through the editor's production paths (the ribbon,
 * the Objects Sidebar's own operations). The worker is gated so that the edit lands DURING the wait.
 *
 * Written BEFORE the migration, on the accepted 0162 baseline (web cec21ea8f). What the baseline did:
 *  - ANY accepted edit anywhere during the wait discarded the result ("over-broad": safe, but an unrelated rename threw a correct group away);
 *  - an edit to an operand discarded it too (correct, and it must stay so).
 * P19 asks for precise dependencies: an unrelated edit is kept AND the command applies; an edit to what the computation READ refuses (never overwritten,
 * never retargeted); a rebuilt group keeps compatible edits to itself (its name) made during the wait. These are INVARIANT checks of the policy; the
 * randomized corpus `l15part2random.l1.ts` adds an independent model.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box, type Saved } from "./harness";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/geometryWorker", async (original) => {
  const actual = await original<typeof import("@/lib/geometryWorker")>();
  const held = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    if (gate.wait) await gate.wait;
    return run(...args);
  };
  return { ...actual, buildGroupedShapeOffThread: held(actual.buildGroupedShapeOffThread), };
});

let app: App;
afterEach(() => { gate.open?.(); gate.wait = null; app?.close(); });

const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const GEOMETRY = 2500;

function stateOf(saved: Saved) {
  const d = saved.document;
  return d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
}
/** The saved tree as "root(part,part) root", names only, [L] for Lock Object; a group shows its parts. */
function tree(saved: Saved): string {
  const state = stateOf(saved);
  const byId = new Map<string, any>(state.nodes.map((n: any) => [n.nodeId, n]));
  const show = (node: any): string => {
    const kids = (node.groupedShapeNodeIds ?? []).map((id: string) => show(byId.get(id)));
    return `${String(node.definition.name).split(" ")[0]}${node.definition.locked ? "[L]" : ""}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return state.rootNodeIds.map((id: string) => show(byId.get(id))).join(" ");
}
const scene = async () => tree(await app.save());
const xOf = async (name: string) => {
  const state = stateOf(await app.save());
  return state.nodes.map((n: any) => n.definition).find((d: any) => String(d.name).split(" ")[0] === name)?.x;
};
async function opened(selected: string[], shapes = [box("A", { x: -40 }), box("B"), box("C", { x: 40 })]) {
  app = await App.open(shapes);
  app.send("ribbon.native", { enabled: true });
  app.inspectorShown();
  await app.settle(400);
  if (selected.length) app.select(...selected);
  await app.settle(400);
}
function arm() { gate.wait = new Promise<void>((resolve) => { gate.open = resolve; }); }
async function release(ms = GEOMETRY) {
  gate.open!();
  gate.wait = null;
  await app.settle(ms);
}
async function grouped() {
  await opened(["A", "B"]);
  ribbon("group");
  await app.settle(GEOMETRY);
  return (await app.ids()).Group;
}

describe("Group (ribbon): structure with operands consumed", () => {
  it("an unrelated rename during the wait is kept AND the group is made", async () => {
    await opened(["A", "B"]);
    arm();
    ribbon("group");
    await app.settle(300);
    app.rename("C", "C2");
    await app.settle(300);
    await release();
    expect(await scene()).toBe("C2 Group(A,B)");
  });
  it("an unrelated move during the wait is kept AND the group is made", async () => {
    await opened(["A", "B"]);
    arm();
    ribbon("group");
    await app.settle(300);
    app.inspector("C", "positionX", "setValue", { text: "77" });
    await app.settle(400);
    await release();
    expect(await scene()).toBe("C Group(A,B)");
    expect(await xOf("C")).toBe(77);
  });
  it("an operand renamed during the wait: refused; the rename stands; no group (control: unchanged policy)", async () => {
    await opened(["A", "B"]);
    arm();
    ribbon("group");
    await app.settle(300);
    app.rename("A", "A2");
    await app.settle(300);
    await release();
    expect(await scene()).toBe("A2 B C");
  });
  it("an operand moved during the wait: refused; the move stands", async () => {
    await opened(["A", "B"]);
    arm();
    ribbon("group");
    await app.settle(300);
    app.inspector("A", "positionX", "setValue", { text: "-60" });
    await app.settle(400);
    await release();
    expect(await scene()).toBe("A B C");
    expect(await xOf("A")).toBe(-60);
  });
  it("an operand deleted during the wait: refused, never retargeted", async () => {
    await opened(["A", "B"]);
    arm();
    ribbon("group");
    await app.settle(300);
    app.select("A");
    app.command("edit.delete");
    await app.settle(400);
    await release();
    expect(await scene()).toBe("B C");
  });
  it("Undo after a group made across an unrelated edit walks back cleanly (two steps)", async () => {
    await opened(["A", "B"]);
    arm();
    ribbon("group");
    await app.settle(300);
    app.rename("C", "C2");
    await app.settle(300);
    await release();
    await app.undo();
    expect(await scene()).toBe("A B C2");
    await app.undo();
    expect(await scene()).toBe("A B C");
  });
});

describe("Add to group and Take out (Objects Sidebar): the group is REBUILT under its own id", () => {
  it("the group renamed during the wait: the rename is kept AND the part goes in", async () => {
    const group = await grouped();
    arm();
    objects("addToGroup", { ids: ["C"], groupId: group });
    await app.settle(300);
    app.rename(group, "Box");
    await app.settle(300);
    await release(3000);
    expect(await scene()).toBe("Box(A,B,C)");
  });
  it("the part being added moved during the wait: refused; the move stands", async () => {
    const group = await grouped();
    arm();
    objects("addToGroup", { ids: ["C"], groupId: group });
    await app.settle(300);
    app.inspector("C", "positionX", "setValue", { text: "70" });
    await app.settle(400);
    await release(3000);
    expect(await scene()).toBe("C Group(A,B)");
    expect(await xOf("C")).toBe(70);
  });
  it("an unrelated rename during Take out is kept AND the part comes out", async () => {
    await opened(["A", "B", "C"], [box("A", { x: -40 }), box("B"), box("C", { x: 40 }), box("D", { x: 80 })]);
    ribbon("group");
    await app.settle(3000);
    const ids = await app.ids();
    arm();
    objects("takeOutOfGroup", { groupId: ids.Group, partId: ids.B, beforeId: null });
    await app.settle(300);
    app.rename("D", "D2");
    await app.settle(300);
    await release(3000);
    expect(await scene()).toBe("D2 Group(A,C) B");
  });
});

// Flexi, Lid, Cookie cutter and Cable channel run their geometry in workers the jsdom harness cannot start (the stand-ins hang): they are migrated by
// the same mechanism and covered by the unit tests and the ratchet, not here (BUILD-0163 §verification, outstanding).
