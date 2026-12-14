// @vitest-environment jsdom
/*
 * Import Hundchen Layers (format milestone F2, D-1) in the real editor: one Hundchen design into another with its Visual Groups, grouped bodies, properties,
 * fresh ids, references moved to them, one Undo step, and refusals that change nothing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const packageOf = (shapes: WorkplaneShape[], identity: "hundchen" | undefined, extra: Record<string, unknown> = {}) => exportLylProject({
  ...(identity ? { identity, writerVersion: "Hundchen Layers 0.4.1" } : {}), projectId: "source", projectName: "Source", createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_000_000,
  shapes, history: [editorHistoryEntry(shapes, [], [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, ...extra,
} as Parameters<typeof exportLylProject>[0]);

/** A token of the shape the page accepts. */
const token = (name: string) => `Import${name.replace(/[^A-Za-z0-9]/g, "")}TokenAbCdEfGhIjKlMnOpQrStUvWxYz01`.slice(0, 42);

/** Hands the page files the way the host does and returns its report. */
async function insert(files: Record<string, Uint8Array>, source: "hundchen" | "layerling" = "hundchen") {
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const name = Object.keys(files).find((file) => String(input).endsWith(`/__host__/doc/${token(file)}`));
    return name ? new Response(files[name].slice(), { status: 200, headers: { "content-length": String(files[name].byteLength) } }) : before(input, init);
  }) as typeof fetch;
  const count = app.posts.filter((post) => post.type === "designInsert.result").length;
  app.send("designInsert.insert", { requestId: "r", source, files: Object.entries(files).map(([name, bytes]) => ({ kind: "file", documentId: "l1-document-0001", fileName: name, byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token(name)}` })) });
  for (let i = 0; i < 200 && app.posts.filter((post) => post.type === "designInsert.result").length === count; i += 1) await app.settle(50);
  await app.settle(600);
  globalThis.fetch = before;
  return [...app.posts].reverse().find((post) => post.type === "designInsert.result")!.payload as { imported: Array<{ fileName: string; objectCount: number; omitted?: string[] }>; failures: Array<{ fileName: string; reason: string }> };
}

type Saved = { id: string; name: string; color: string; locked?: boolean; hidden?: boolean; groupedShapes?: Saved[]; gridfinityKeyOf?: string };
async function saved() {
  const { document } = await app.save();
  const state = document.states.find((entry: { id: string }) => entry.id === document.sceneStateId) ?? document.states.at(-1);
  const byId = new Map(state.nodes.map((node: { nodeId: string }) => [node.nodeId, node]));
  return { document, shapes: state.rootNodeIds.map((id: string) => (byId.get(id) as { definition: Saved }).definition) as Saved[] };
}

const sourceShapes = () => [
  box("Plate", { color: "#112233", locked: true }),
  box("Key", { x: 40, gridfinityKeyOf: "Plate" } as never),
  box("Orphan", { x: 80, gridfinityKeyOf: "gone-from-the-source" } as never),
];
const groups = { items: [{ id: "vg-a", name: "Parts", items: [{ object: "Plate" }, { id: "vg-b", name: "Keys", items: [{ object: "Key" }] }, { id: "vg-c", name: "Empty", items: [] }] }] };
const names = (items: Array<Record<string, unknown>>, byId: Map<string, string>): unknown[] => items.map((item) => "object" in item ? byId.get(item.object as string) : [item.name, names(item.items as Array<Record<string, unknown>>, byId)]);

describe("Import Hundchen Layers", () => {
  it("adds bodies, properties, Visual Groups and references under fresh ids, as one Undo step", async () => {
    app = await App.open([box("Plate", { x: -90 })], { visualGroups: { items: [{ id: "vg-a", name: "Parts", items: [{ object: "Plate" }] }] } });
    const report = await insert({ "Source.hly": await packageOf(sourceShapes(), "hundchen", { visualGroups: groups, placementElevation: 0 }) });
    expect(report.failures).toEqual([]);
    expect(report.imported).toEqual([{ fileName: "Source.hly", objectCount: 3 }]);
    const after = await saved();
    expect(after.shapes.map((shape) => shape.name)).toEqual(["Plate", "Plate", "Key", "Orphan"]);
    expect(new Set(after.shapes.map((shape) => shape.id)).size).toBe(4);
    const [, plate, key, orphan] = after.shapes;
    expect([plate.color, plate.locked]).toEqual(["#112233", true]);
    expect(key.gridfinityKeyOf).toBe(plate.id);
    expect(orphan.gridfinityKeyOf).toBeUndefined();
    const registry = after.document.visualGroups.items;
    const byId = new Map(after.shapes.map((shape, index) => [shape.id, `${index}:${shape.name}`]));
    expect(names(registry, byId)).toEqual([["Parts", ["0:Plate"]], ["Parts", ["1:Plate", ["Keys", ["2:Key"]], ["Empty", []]]]]);
    expect(new Set(registry.map((group: { id: string }) => group.id)).size).toBe(2);

    await app.undo();
    expect((await saved()).shapes.map((shape) => shape.name)).toEqual(["Plate"]);
    await app.redo();
    const again = await saved();
    expect(names(again.document.visualGroups.items, new Map(again.shapes.map((shape, index) => [shape.id, `${index}:${shape.name}`])))).toEqual([["Parts", ["0:Plate"]], ["Parts", ["1:Plate", ["Keys", ["2:Key"]], ["Empty", []]]]]);
  });

  it("keeps a grouped body's hierarchy", async () => {
    app = await App.open([box("Here")]);
    const group = { ...box("Group"), groupOperation: "group", groupedShapes: [box("in-1"), box("in-2", { x: 5 })] } as WorkplaneShape;
    expect((await insert({ "Source.hly": await packageOf([group], "hundchen") })).failures).toEqual([]);
    const { document, shapes } = await saved();
    const state = document.states.find((entry: { id: string }) => entry.id === document.sceneStateId) ?? document.states.at(-1);
    type Node = { nodeId: string; groupedShapeNodeIds?: string[]; definition: { id: string; name: string } };
    const byId = new Map<string, Node>(state.nodes.map((node: Node) => [node.nodeId, node]));
    const added = byId.get(state.rootNodeIds[1])!;
    expect(added.definition.id).toBe(shapes[1].id);
    const children = (added.groupedShapeNodeIds ?? []).map((id) => byId.get(id)!.definition);
    expect(children.map((child) => child.name)).toEqual(["in-1", "in-2"]);
    expect(children.every((child) => !/^in-\d$/.test(child.id))).toBe(true);
  });

  it("refuses a Layerling file and a file from a newer format, and changes nothing", async () => {
    app = await App.open([box("Here")]);
    const before = JSON.stringify((await saved()).shapes);
    const report = await insert({ "old.lyl": await packageOf([box("L")], undefined), "junk.hly": new Uint8Array([1, 2, 3, 4]) });
    expect(report.imported).toEqual([]);
    expect(report.failures.map((failure) => failure.fileName)).toEqual(["old.lyl", "junk.hly"]);
    expect(JSON.stringify((await saved()).shapes)).toBe(before);
  });

  it("says what stays behind", async () => {
    app = await App.open([box("Here")]);
    const report = await insert({ "Source.hly": await packageOf([box("A")], "hundchen", { workspace: { ...DEFAULT_WORKPLANE_WORKSPACE, plates: ["one", "two"] } }) });
    expect(report.imported[0].omitted).toEqual(["the build plate setup"]);
  });
});
