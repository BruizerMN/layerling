import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportForLayerling } from "@/lib/layerlingExport";
import { layerlingSchemaProblems } from "@/lib/layerlingCompat";
import { exportLylProject, importLylProject, HLY_SCHEMA_ID, type LylProjectExportInput } from "@/lib/lylProject";
import { projectAttachmentFromBytes } from "@/lib/projectAttachments";
import { createVisualGroup, EMPTY_VISUAL_GROUPS, moveObjectsToGroup } from "@/lib/visualGroups";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Build 0152: Hundchen Layers' own document identity (`.hly`), the strict import of Layerling files, and the Layerling export.
 */

const box = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id, name: id, kind: "box", color: "#123456", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 10, rotation: 0, ...extra });
const SHAPES: WorkplaneShape[] = [
  box("a", { x: -30, rotation: 15 }),
  box("b", { kind: "cylinder", x: 30, height: 25 }),
  box("g", { kind: "mesh", groupedShapes: [box("g1"), box("g2", { hole: true, width: 5, depth: 5, size: 5 })] }),
];

function groups() {
  let registry = createVisualGroup(EMPTY_VISUAL_GROUPS, { id: "ped", name: "Pedestal" }).registry;
  registry = moveObjectsToGroup(registry, ["a", "b"], "ped");
  return registry;
}

function input(extra: Partial<LylProjectExportInput> = {}): LylProjectExportInput {
  return {
    projectId: "design-1",
    projectName: "Identity",
    createdAt: 1_700_000_000_000,
    modifiedAt: 1_700_000_100_000,
    shapes: SHAPES,
    history: [editorHistoryEntry([box("old")], []), editorHistoryEntry(SHAPES, [])],
    historyIndex: 1,
    assets: [],
    workspace: DEFAULT_WORKPLANE_WORKSPACE,
    snapGrid: DEFAULT_SNAP_GRID,
    placementElevation: 0,
    ...extra,
  };
}

const native = (extra: Partial<LylProjectExportInput> = {}) => exportLylProject(input({ identity: "hundchen", writerVersion: "Hundchen Layers 0.3.0", ...extra }));
const projectJson = (bytes: Uint8Array) => JSON.parse(strFromU8(unzipSync(bytes)["project.json"]));

function mutate(bytes: Uint8Array, change: (document: any) => void) {
  const files = unzipSync(bytes);
  const document = JSON.parse(strFromU8(files["project.json"]));
  change(document);
  files["project.json"] = strToU8(JSON.stringify(document));
  return zipSync(files);
}

/** A Layerling file as a newer Layerling would stamp it, with something added to its first object. */
async function newer(change: (definition: any, document: any) => void = () => {}) {
  return mutate(await exportLylProject(input({ history: [editorHistoryEntry(SHAPES, [])], historyIndex: 0 })), (document) => {
    document.createdWithVersion = "1.192.0";
    change(document.states[0].nodes[0].definition, document);
  });
}

const attachment = () => projectAttachmentFromBytes("manual.pdf", new TextEncoder().encode("%PDF-1.7\n%%EOF\n"));

describe("the Hundchen identity", () => {
  it("writes its own schema and version sequence, in the same package layout", async () => {
    const document = projectJson(await native());
    expect(document.schema).toBe(HLY_SCHEMA_ID);
    expect(HLY_SCHEMA_ID).toBe("com.ironpaw.hundchenlayers.document");
    expect(document.formatVersion).toBe(1);
    expect(document.minimumReaderVersion).toBe(1);
    expect(document.createdWithVersion).toBe("Hundchen Layers 0.3.0");
    const layerling = projectJson(await exportLylProject(input()));
    expect(Object.keys(document).sort()).toEqual(Object.keys(layerling).sort());
  });

  it("round-trips everything, with format version 1 read as the full feature level", async () => {
    const extra = { visualGroups: groups(), attachments: [await attachment()] };
    const first = await importLylProject(await native(extra), { accept: "native" });
    expect(first.visualGroups).toEqual(groups());
    expect(first.attachments?.map((item) => item.name)).toEqual(["manual.pdf"]);
    expect(first.sourceProjectId).toBe("design-1");
    expect(first.savedWithNewerVersion).toBeUndefined();
    const second = await importLylProject(await native({ shapes: first.shapes, history: first.history, historyIndex: first.historyIndex, visualGroups: first.visualGroups, attachments: first.attachments }), { accept: "native" });
    expect(second.shapes).toEqual(first.shapes);
    expect(second.visualGroups).toEqual(first.visualGroups);
  });

  it("refuses a newer Hundchen format whole", async () => {
    for (const change of [(d: any) => { d.formatVersion = 2; }, (d: any) => { d.minimumReaderVersion = 2; }]) {
      const bytes = mutate(await native(), change);
      await expect(importLylProject(bytes, { accept: "native" })).rejects.toThrow(/requires a newer Hundchen Layers/);
      await expect(importLylProject(bytes)).rejects.toThrow(/requires a newer Hundchen Layers/);
    }
  });

  it("opens only Hundchen documents as native, and imports only Layerling files", async () => {
    await expect(importLylProject(await exportLylProject(input()), { accept: "native" })).rejects.toThrow(/This is a Layerling file/);
    await expect(importLylProject(await native(), { accept: "layerling" })).rejects.toThrow(/This is a Hundchen Layers document/);
    await expect(importLylProject(await exportLylProject(input()), { accept: "layerling" })).resolves.toMatchObject({ projectName: "Identity" });
  });
});

describe("strict import of a newer Layerling file", () => {
  it("does not refuse for the version number alone", async () => {
    const restored = await importLylProject(await newer(), { accept: "layerling" });
    expect(restored.shapes).toHaveLength(3);
    expect(restored.omitted).toBeUndefined();
  });

  it.each([
    ["a cylinder slice", { cylinderAngle: 180 }],
    ["a box frame", { boxFrame: true, boxFrameX: 2 }],
    ["a torus slice", { torusAngle: 180 }],
    ["an unknown parameter", { somethingNew: 1 }],
  ])("refuses %s instead of opening it whole", async (_label, added) => {
    const bytes = await newer((definition) => Object.assign(definition, added));
    await expect(importLylProject(bytes, { accept: "layerling" })).rejects.toThrow(/does not know.*Nothing was imported/);
  });

  it("refuses an unknown value, an unknown top-level section and newer picture storage", async () => {
    await expect(importLylProject(await newer((definition) => { definition.kind = "latch"; }), { accept: "layerling" })).rejects.toThrow();
    await expect(importLylProject(await newer((_d, document) => { document.newSection = {}; }), { accept: "layerling" })).rejects.toThrow(/Nothing was imported/);
    await expect(importLylProject(await newer((_d, document) => { document.formatVersion = 5; document.minimumReaderVersion = 5; }), { accept: "layerling" })).rejects.toThrow(/picture of your own/);
  });

  it("leaves out the listed non-geometric information and says so", async () => {
    const bytes = await newer((definition, document) => {
      definition.finish = "metal";
      document.metadata.description = "words";
      document.selectionSets = [{ name: "x", ids: [] }];
      document.drawingInfo = { title: "t" };
    });
    const restored = await importLylProject(bytes, { accept: "layerling" });
    expect(restored.omitted?.length).toBe(4);
    expect(restored.omitted?.join(" ")).toMatch(/description/);
    expect(restored.omitted?.join(" ")).toMatch(/selections/);
    expect(restored.shapes).toHaveLength(3);
  });

  it("takes a file of our base version as before", async () => {
    const bytes = mutate(await exportLylProject(input()), (document) => { document.states[0].nodes[0].definition.somethingNew = 1; });
    await expect(importLylProject(bytes, { accept: "layerling" })).resolves.toBeTruthy();
  });
});

describe("the Layerling export", () => {
  it("is a Layerling package of the current state with nothing of Hundchen's, and the same geometry", async () => {
    const source = input({ visualGroups: groups(), attachments: [await attachment()], writerVersion: "Hundchen Layers 0.3.0", identity: "hundchen" });
    const before = JSON.stringify([source.shapes, source.history, source.visualGroups]);
    const bytes = await exportForLayerling(source);
    expect(JSON.stringify([source.shapes, source.history, source.visualGroups])).toBe(before);
    const text = strFromU8(unzipSync(bytes)["project.json"]);
    expect(text).not.toMatch(/hundchen|visualGroups|Pedestal|ironpaw/i);
    const document = JSON.parse(text);
    expect(document.schema).toBe("com.layerling.project");
    expect(document.formatVersion).toBeLessThan(5);
    expect(document.createdWithVersion).toBe("1.165.2");
    expect(document.states).toHaveLength(1);
    expect(layerlingSchemaProblems(document)).toEqual([]);
    const exported = await importLylProject(bytes, { accept: "layerling" });
    const original = await importLylProject(await native({ visualGroups: groups() }), { accept: "native" });
    expect(exported.shapes).toEqual(original.shapes);
    expect(exported.visualGroups).toBeUndefined();
    expect(exported.attachments?.map((item) => item.name)).toEqual(["manual.pdf"]);
  });

  it("refuses, rather than drops, anything Layerling does not have", async () => {
    const shapes = [box("a", { hundchenOnly: 3 } as unknown as Partial<WorkplaneShape>)];
    const written = await exportLylProject(input({ shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0 }));
    expect(strFromU8(unzipSync(written)["project.json"])).toContain("hundchenOnly");
    await expect(exportForLayerling(input({ shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0 }))).rejects.toThrow(/nothing was exported/);
  });
});

describe("the frozen Layerling schema", () => {
  it("has the same shape and note fields as our types", () => {
    const root = path.resolve(__dirname, "../..");
    const generated = JSON.parse(execFileSync(process.execPath, ["scripts/gen-layerling-schema.mjs", "--stdout"], { cwd: root, maxBuffer: 16 * 1024 * 1024 }).toString());
    const frozen = require("../../apps/web/src/lib/layerlingBaseSchema.json");
    const fields = (schema: any, key: string) => Object.keys(schema.defs[schema.roots[key].id].props);
    // A field added to a shape or note here is not a Layerling field: decide how export treats it, then update this test.
    expect(fields(generated, "shape")).toEqual(fields(frozen, "shape"));
    expect(fields(generated, "note")).toEqual(fields(frozen, "note"));
  }, 120_000);
});
