// @vitest-environment jsdom
/*
 * Command intent (P16): a question or confirmation that a command waits for never retargets it. The command keeps the objects it was given; their current
 * state is read when the answer comes (a compatible edit, a rename, is kept); the command is refused, with a reason, when those objects are gone, protected or
 * no longer fit, when the editing context changed, or when the answer no longer means what it meant (the Visual Groups it chose between changed).
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { expectViolation } from "./ledger";

let app: App;
afterEach(() => app?.close());

const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });
const vg = (op: string, args: Record<string, unknown> = {}) => app.send("visualGroups.invoke", { op, args });
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
function tree(saved: Saved): string {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const byId = new Map<string, any>(state.nodes.map((n: any) => [n.nodeId, n]));
  const show = (node: any): string => {
    const kids = (node.groupedShapeNodeIds ?? []).map((id: string) => show(byId.get(id)));
    return `${String(node.definition.name).split(" ")[0]}${node.definition.locked ? "[L]" : ""}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return state.rootNodeIds.map((id: string) => show(byId.get(id))).join(" ");
}
const scene = async () => tree(await app.save());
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
const members = async () => JSON.stringify(((await app.save()).document.visualGroups?.items ?? []).map((g: any) => [g.name, (g.items ?? []).length]));
async function groupsByName(): Promise<Record<string, string>> {
  app.send("visualGroups.watch", { watching: true });
  await app.settle(500);
  const payload = [...app.posts].reverse().find((post) => post.type === "visualGroups.state")!.payload as any;
  app.send("visualGroups.watch", { watching: false });
  return Object.fromEntries(payload.state.groups.map((g: any) => [g.name, g.id]));
}
const lastPick = () => [...app.posts].reverse().find((post) => post.type === "visualGroups.pick")?.payload as any;
const notices = () => app.posts.filter((post) => post.type === "ui.error" || post.type === "error.show" || post.type === "notice").map((post) => JSON.stringify(post.payload)).join(" ");
async function conflict(selected = ["A", "B"]) {
  app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 })]);
  app.send("ribbon.native", { enabled: true });
  await app.settle(400);
  app.select(...selected);
  await app.settle(400);
  vg("assign", { objectIds: ["A"], newName: "V1" });
  await app.settle(400);
  vg("assign", { objectIds: ["B"], newName: "V2" });
  await app.settle(400);
  return groupsByName();
}

describe("the answer must still mean what it meant (L1-V69)", () => {
  it("the Visual Group chosen was deleted while the question was open: Group is refused, not put nowhere", async () => {
    const groups = await conflict();
    const before = await members();
    ribbon("group");
    await app.settle(800);
    vg("delete", { groupId: groups.V2 });
    await app.settle(300);
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V2 });
    await app.settle(2500);
    expectViolation("L1-V69", (await chain())[0], "A B C", "C Group(A,B)");
    expect(before).toContain("V2");
  });
  it("an operand moved to another Visual Group while the question was open: refused", async () => {
    const groups = await conflict();
    ribbon("group");
    await app.settle(800);
    vg("assign", { objectIds: ["A"], newName: "V3" });
    await app.settle(300);
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V1 });
    await app.settle(2500);
    expectViolation("L1-V69", (await chain())[0], "A B C", "C Group(A,B)");
  });
});

describe("compatible edits are kept, the intended objects are not replaced (L1-V70)", () => {
  it("Bundle: a rename of an intended object while the question is open is in the bundle", async () => {
    const groups = await conflict();
    ribbon("bundle");
    await app.settle(800);
    app.rename("B", "B2");
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V1 });
    await app.settle(1500);
    expectViolation("L1-V70", (await chain())[0], "C Bundle(A,B2)", "A B2 C");
  });
  it("a selection made while the question is open does not retarget the command", async () => {
    const groups = await conflict();
    ribbon("group");
    await app.settle(800);
    app.select("C");
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V1 });
    await app.settle(2500);
    expect((await chain())[0]).toBe("C Group(A,B)");
  });
  it("an intended object deleted while the question is open: refused, nothing else changes", async () => {
    const groups = await conflict();
    ribbon("group");
    await app.settle(800);
    app.select("B");
    app.command("edit.delete");
    await app.settle(400);
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V1 });
    await app.settle(2500);
    expect((await chain())[0]).toBe("A C");
  });
});

describe("the editing context changed while the question was open", () => {
  it("a group opened for editing meanwhile: the command is refused", async () => {
    app = await App.open([box("A", { x: -40 }), box("B"), box("C", { x: 40 }), box("D", { x: 80 })]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(400);
    app.select("C", "D");
    await app.settle(300);
    ribbon("group");
    await app.settle(2500);
    app.select("A", "B");
    await app.settle(300);
    vg("assign", { objectIds: ["A"], newName: "V1" });
    await app.settle(300);
    vg("assign", { objectIds: ["B"], newName: "V2" });
    await app.settle(300);
    const groups = await groupsByName();
    ribbon("group");
    await app.settle(800);
    objects("openGroup", { rootId: (await app.ids()).Group, indices: [] });
    await app.settle(1500);
    const outline = await app.outline();
    vg("pickResult", { requestId: lastPick().requestId, cancelled: false, groupId: groups.V1 });
    await app.settle(2500);
    expect(await app.outline()).toBe(outline);
  });
});
