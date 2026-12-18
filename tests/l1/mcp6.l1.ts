// @vitest-environment jsdom
/*
 * L1-4 family 6a, the AI (MCP) bridge: its writes go through the command boundary and are judged by the app's own rules, while MCP keeps its invocation and
 * its answers (an error result for a refusal). The bridge exists only in the development web server (the native product never starts it: census §1); the
 * harness answers its poll (App.mcp). Written on the 0159 baseline (+P16) BEFORE the change: what differs is said per case.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { App, box, type Saved } from "./harness";
import { expectViolation } from "./ledger";
import type { WorkplaneShape } from "@/types/layerling";

let app: App;
beforeAll(() => { App.mcp = true; });
afterEach(() => app?.close());

function defs(saved: Saved): any[] {
  const d = saved.document;
  const state = d.states.find((entry: any) => entry.id === d.sceneStateId) ?? d.states.at(-1);
  const nodes = new Map<string, any>(state.nodes.map((node: any) => [node.nodeId, node]));
  const show = (node: any): string => {
    const o = node.definition;
    const kids = (node.groupedShapeNodeIds ?? []).map((id: string) => show(nodes.get(id)));
    return `${String(o.name).split(" ")[0]}${o.locked ? "[L]" : ""}${o.shapeLocked ? "[P]" : ""}${kids.length ? `(${kids.join(",")})` : ""}`;
  };
  return state.rootNodeIds.map((id: string) => nodes.get(id)).map((node: any) => Object.assign(node.definition, { brief: show(node) }));
}
const scene = async () => defs(await app.save()).map((o) => o.brief).join(" ");
const widthOf = async (name: string) => defs(await app.save()).find((o) => o.name === name)?.width;
async function opened(shapes: WorkplaneShape[]) {
  app = await App.open(shapes);
  await app.settle(600);
}
const three = () => [box("A", { x: -40 }), box("B"), box("C", { x: 40 })];

describe("update_object", () => {
  it("changes an object, composed from the document as it is (a rename just before is kept)", async () => {
    await opened(three());
    app.rename("C", "C2");
    const answer = await app.mcp("update_object", { id: "A", width: 30 });
    await app.settle(400);
    expect(answer.ok).toBe(true);
    expect(await scene()).toBe("A B C2");
    expect(await widthOf("A")).toBe(30);
  });
  it("Lock Object refuses a change of size, in MCP's own words", async () => {
    await opened([box("A", { x: -40, locked: true }), box("B")]);
    const answer = await app.mcp("update_object", { id: "A", width: 30 });
    expect(answer.ok).toBe(false);
    expect(answer.error).toMatch(/Unlock the object/);
    expect(await widthOf("A")).toBe(20);
  });
  it("Lock Object takes a new name, as it does in the app (L1-V74: MCP's own stricter table)", async () => {
    await opened([box("A", { x: -40, locked: true }), box("B")]);
    const answer = await app.mcp("update_object", { id: "A", name: "A9" });
    await app.settle(400);
    expectViolation("L1-V74", { ok: answer.ok, scene: await scene() }, { ok: true, scene: "A9[L] B" }, { ok: false, scene: "A[L] B" });
  });
  it("Lock Properties: a move is taken, a change of size refused", async () => {
    await opened([box("A", { x: -40, shapeLocked: true }), box("B")]);
    expect((await app.mcp("update_object", { id: "A", x: -50 })).ok).toBe(true);
    await app.settle(300);
    expect(defs(await app.save())[0].x).toBe(-50);
    const answer = await app.mcp("update_object", { id: "A", width: 30 });
    expect(answer.ok).toBe(false);
    expect(await widthOf("A")).toBe(20);
  });
  it("a bundle holding a part with Lock Properties: a change of size is refused", async () => {
    await opened([box("A", { x: -40, shapeLocked: true }), box("B")]);
    expect((await app.mcp("bundle_objects", { ids: ["A", "B"] })).ok).toBe(true);
    await app.settle(400);
    const bundle = defs(await app.save()).find((o) => o.name === "Bundle")!;
    const answer = await app.mcp("update_object", { id: bundle.id, width: 99 });
    expect(answer.ok).toBe(false);
    expect(defs(await app.save()).find((o) => o.name === "Bundle")!.width).toBe(bundle.width);
  });
});

describe("the structural commands: the app's own rules (family 5, declared replacements)", () => {
  it("group_objects with a locked object is refused; nothing changes", async () => {
    await opened([box("A", { x: -40, locked: true }), box("B")]);
    const answer = await app.mcp("group_objects", { ids: ["A", "B"] });
    expect(answer.ok).toBe(false);
    expect(await scene()).toBe("A[L] B");
  });
  it("group_objects takes a part with Lock Properties with its lock", async () => {
    await opened([box("A", { x: -40, shapeLocked: true }), box("B")]);
    const answer = await app.mcp("group_objects", { ids: ["A", "B"] });
    await app.settle(600);
    expect(answer.ok).toBe(true);
    expect(await scene()).toMatch(/^Group\(A\[P\],B\)$/);
  });
  it("bundle_objects and ungroup_objects", async () => {
    await opened(three());
    expect((await app.mcp("bundle_objects", { ids: ["A", "B"] })).ok).toBe(true);
    await app.settle(400);
    expect(await scene()).toBe("C Bundle(A,B)");    // the MCP structural commands still append (a decision is recorded for Bill)
    const bundle = defs(await app.save()).find((o) => o.name === "Bundle")!;
    expect((await app.mcp("ungroup_objects", { ids: [bundle.id] })).ok).toBe(true);
    await app.settle(400);
    expect(await scene()).toBe("C A B");
  });
  it("ungroup_objects of a locked bundle is refused", async () => {
    await opened(three());
    await app.mcp("bundle_objects", { ids: ["A", "B"] });
    await app.settle(400);
    const bundle = defs(await app.save()).find((o) => o.name === "Bundle")!;
    app.setLocked(bundle.id, true);
    await app.settle(300);
    const answer = await app.mcp("ungroup_objects", { ids: [bundle.id] });
    expect(answer.ok).toBe(false);
    expect(await scene()).toBe("C Bundle[L](A,B)");
  });
  it("a refusal is MCP's error result", async () => {
    await opened([box("A", { x: -40, locked: true }), box("B")]);
    const answer = await app.mcp("bundle_objects", { ids: ["A", "B"] });
    expect(answer.ok).toBe(false);
    expect(String(answer.error)).toMatch(/lock/i);
    expect(await scene()).toBe("A[L] B");
  });
});
