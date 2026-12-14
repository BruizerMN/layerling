// @vitest-environment jsdom
/*
 * U3, the writes that have no ticket: a result that arrives after a wait does not override what was selected meanwhile.
 * The design import (files read while the person works) and taking a part out of a group (the group is rebuilt first).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box, DOCUMENT_ID } from "./harness";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import manifoldModule from "manifold-3d";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportForLayerling } from "@/lib/layerlingExport";
import { exportLylProject } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/groupReconstruction", async (original) => {
  const actual = await original<typeof import("@/lib/groupReconstruction")>();
  return { ...actual, rebuildGroupFromParts: async (...args: Parameters<typeof actual.rebuildGroupFromParts>) => { await gate.wait; return actual.rebuildGroupFromParts(...args); } };
});

let app: App;
afterEach(() => { gate.open?.(); gate.wait = null; app?.close(); });
const selection = () => ([...app.posts].reverse().find((post) => post.type === "objects.selection")?.payload as { ids: string[] }).ids;
const hand = (id: string) => (window as unknown as { __layerlingViewportHandlers: { current: { select(id: string): void } } }).__layerlingViewportHandlers.current.select(id);
async function open(shapes: Parameters<typeof App.open>[0]) {
  const bytes = await exportLylProject({ identity: "hundchen", writerVersion: "Hundchen Layers 0.3.0", projectId: "l1-project", projectName: "L1", createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_000_000, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 } as never);
  app = await App.openBytes(bytes);
  app.send("objects.watch", { watching: true });
  await app.settle(600);
}

describe.each([["left alone", false], ["not left alone: another object is selected meanwhile", true]])("a late write, the selection %s", (_name, moves) => {
  it("after a design import", async () => {
    await open([box("A"), box("B", { x: 90 })]);
    // The import takes Layerling files only: one is served at its own address.
    const file = await exportForLayerling({ projectId: "more", projectName: "more", createdAt: 1, modifiedAt: 2, shapes: [box("m1", { x: -80 }), box("m2", { x: -120 })], history: [editorHistoryEntry([box("m1"), box("m2")], [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 } as never);
    const served = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).includes("InsertToken") ? new Response(file.slice(), { status: 200, headers: { "content-length": String(file.byteLength) } }) : served(input, init))) as typeof fetch;
    app.select("A");
    await app.settle(300);
    app.send("designInsert.insert", { requestId: "r1", files: [{ kind: "file", documentId: DOCUMENT_ID, fileName: "more.lyl", byteLength: file.byteLength, modifiedAt: 1, url: "layerling://app/__host__/doc/InsertTokenAbCdEfGhIjKlMnOpQrStUvWxYz0123456" }] });
    if (moves) hand("B");
    await app.settle(2500);
    expect(Object.keys(await app.scene()).length).toBe(4);
    if (moves) expect(selection()).toEqual(["B"]);
    else expect(selection().filter((id) => id !== "A" && id !== "B")).toHaveLength(2);
  });

  it("after a part is taken out of a group", async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
    const built = await buildGroupedShapeFromSelection([box("p1"), box("p2", { x: 15 }), box("p3", { x: 30 })], 100_000);
    await open([{ ...built.group!, id: "G", name: "G" }, box("B", { x: 120 })]);
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    app.select("G");
    await app.settle(300);
    const part = (await app.ids()).p3;
    app.send("objects.invoke", { op: "takeOutOfGroup", args: { groupId: "G", partId: part, beforeId: null, intoGroupId: null } });
    await app.settle(300);
    if (moves) { hand("B"); await app.settle(300); }
    gate.open!();
    await app.settle(2500);
    expect(await app.outline()).toContain("G(p1,p2)");
    if (moves) expect(selection()).toEqual(["B"]);
    else expect(selection()).not.toContain("B");
  });
});
