import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildDesignInsertBatch, LAYERLING_INSERT_OPTIONS } from "@/lib/designInsertBatch";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject, type LylProjectDocumentV1, type LylShapeNodeV1 } from "@/lib/lylProject";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * P5 D-3: strict import of a newer Layerling file judges the current state and what it depends on. What only the Undo history holds
 * refuses nothing, because that history is not imported - neither by "open as a new design" nor by "insert into this design".
 */

const box = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id, name: id, kind: "box", color: "#123456", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra });

const EARLIER = [box("old")];
const CURRENT = [
  box("plain"),
  box("g", { kind: "mesh", groupedShapes: [box("part")] }),
  box("treated", { edgeTreatmentHistory: [{ before: box("before", { width: 21 }), feature: { kind: "fillet", amount: 1 } }] as unknown as WorkplaneShape["edgeTreatmentHistory"] }),
];

type Stored = LylProjectDocumentV1 & Record<string, any>;

/** A two-state file as a newer Layerling would stamp it, changed by `change`: `earlier` is the state only Undo reaches. */
async function newer(change: (states: { earlier: LylShapeNodeV1[]; current: LylShapeNodeV1[] }, document: Stored) => void) {
  const bytes = await exportLylProject({
    projectId: "design-1", projectName: "History", createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_100_000,
    shapes: CURRENT, history: [editorHistoryEntry(EARLIER, []), editorHistoryEntry(CURRENT, [])], historyIndex: 1, assets: [],
  });
  const files = unzipSync(bytes);
  const document = JSON.parse(strFromU8(files["project.json"])) as Stored;
  document.createdWithVersion = "1.192.0";
  const current = document.states.find((state) => state.id === document.sceneStateId)!;
  const earlier = document.states.find((state) => state.id !== document.sceneStateId)!;
  change({ earlier: earlier.nodes, current: current.nodes }, document);
  files["project.json"] = strToU8(JSON.stringify(document));
  return zipSync(files);
}

const node = (nodes: LylShapeNodeV1[], id: string) => {
  const found = nodes.find((item) => item.objectId === id);
  if (!found) throw new Error(`no node ${id}: ${nodes.map((item) => item.objectId).join(", ")}`);
  return found.definition as unknown as Record<string, unknown>;
};

/** The two ways a Layerling file comes in: opened as a new design, and inserted into the open one. Both read with these options. */
const read = (bytes: Uint8Array) => importLylProject(bytes, LAYERLING_INSERT_OPTIONS);
/** The same check with every stored state read: the control that the fixtures really hold what would refuse them. */
const readWhole = (bytes: Uint8Array) => importLylProject(bytes, { accept: "layerling" });
const REFUSED = /Nothing was imported/;

describe("unsupported content only in the Undo history", () => {
  it.each<[string, (earlier: LylShapeNodeV1[]) => void]>([
    ["an unknown parameter", (nodes) => { node(nodes, "old").cylinderAngle = 180; }],
    ["an unknown kind of body", (nodes) => { node(nodes, "old").kind = "latch"; }],
  ])("does not refuse the file: %s", async (_label, spoil) => {
    const bytes = await newer(({ earlier }) => spoil(earlier));
    const restored = await read(bytes);
    expect(restored.shapes.map((shape) => shape.id)).toEqual(["plain", "g", "treated"]);
    expect(restored.history).toHaveLength(1);
    expect(restored.historyIndex).toBe(0);
    expect(restored.omitted).toBeUndefined();
    await expect(readWhole(bytes)).rejects.toThrow();
  });

  it("does not refuse an insert of several files", async () => {
    const bytes = await newer(({ earlier }) => { node(earlier, "old").somethingNew = 1; });
    const batch = await buildDesignInsertBatch([{ fileName: "a.lyl", load: async () => bytes }], [], read);
    expect(batch.failures).toEqual([]);
    expect(batch.imported).toEqual([{ fileName: "a.lyl", objectCount: 3 }]);
  });

  it("is what both insert commands read with", () => {
    const source = readFileSync(path.resolve(__dirname, "../../apps/web/src/lib/useCustomShapes.ts"), "utf8");
    expect(source.match(/layerlingFilesOnly \? LAYERLING_INSERT_OPTIONS/g)).toHaveLength(2);
    expect(LAYERLING_INSERT_OPTIONS).toEqual({ accept: "layerling", currentStateOnly: true });
  });
});

describe("unsupported content in the current state", () => {
  it.each<[string, (current: LylShapeNodeV1[]) => void]>([
    ["on an object", (nodes) => { node(nodes, "plain").cylinderAngle = 180; }],
    ["on a part of a group", (nodes) => { node(nodes, "part").somethingNew = 1; }],
    ["on the body an edge treatment can return to", (nodes) => { node(nodes, "before").somethingNew = 1; }],
  ])("is still refused: %s", async (_label, spoil) => {
    const bytes = await newer(({ current }) => spoil(current));
    await expect(read(bytes)).rejects.toThrow(REFUSED);
  });

  it("still discloses what is left out of the current design", async () => {
    const bytes = await newer(({ earlier, current }, document) => {
      node(current, "plain").finish = "metal";
      node(earlier, "old").somethingNew = 1;
      document.selectionSets = [{ name: "x", ids: [] }];
    });
    const restored = await read(bytes);
    expect(restored.omitted).toEqual(["named selections", "material looks (the objects keep their colors)"]);
  });
});
