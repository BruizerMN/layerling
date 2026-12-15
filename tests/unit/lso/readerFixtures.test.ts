/**
 * The files both readers are tested with (tests/fixtures/lso; the native reader's copy must say the same).
 * `LSO_WRITE_FIXTURES=1` writes them again, from the web writer.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { boundsForShapes } from "@/lib/editorMeshCore";
import { compilePublication } from "@/lib/lso/compile";
import { exportLylProject, importLylProject, readLinkedFile, type LylProjectExportInput } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { instance, version } from "./fixtures";

const folder = path.resolve(__dirname, "../../fixtures/lso");
const writing = process.env.LSO_WRITE_FIXTURES === "1";
const DOC = "44444444-4444-4444-8444-444444444444";

const file = (shapes: WorkplaneShape[], patch: Partial<LylProjectExportInput> = {}) =>
  exportLylProject({
    identity: "hundchen", writerVersion: "Hundchen Layers fixtures", fileIdentity: { documentId: DOC, revisionId: "00000000-0000-4000-8000-0000000000f1" },
    projectName: "Fixture", createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_000_000, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0,
    assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, view: null, savedViews: null, cornerRulers: null, tapeMeasurements: null, ...patch,
  });
const box = { id: "box", name: "Box", kind: "box", color: "#d97813", x: -30, z: 0, elevation: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0 } as WorkplaneShape;
const windowVersion = () => version([{ at: [0, 0, 0], size: [10, 20, 4], color: "#d41721" }, { at: [20, 0, 0], size: [5, 5, 5], color: "#0098c7" }]);
const compile = (shapes: WorkplaneShape[]) => compilePublication({ shapes, documentId: DOC, revisionId: "x", designContentHash: "0".repeat(64), algorithm: "hundchen.display/1" }, publicationBuilder);

const cases: Record<string, () => Promise<Uint8Array>> = {
  "instances.hly": async () => {
    const accepted = await windowVersion();
    return file([instance(accepted, { id: "plain", origin: [0, 0, 0] }), instance(accepted, { id: "turned", origin: [50, 5, 20], rotation: 30, scale: 2, mirrorX: true, multicolor: false, color: "#123456", locked: true }), box]);
  },
  "recoloured-pair.hly": async () => {
    const red = await version([{ at: [0, 0, 0], size: [8, 8, 8], color: "#ff0000" }]);
    const blue = await version([{ at: [0, 0, 0], size: [8, 8, 8], color: "#0000ff" }], { documentId: "55555555-5555-4555-8555-555555555555" });
    return file([instance(red, { id: "red" }), instance(blue, { id: "blue", origin: [20, 0, 0] })]);
  },
  "nested-and-published.hly": async () => {
    const shapes = [box, instance(await windowVersion(), { id: "inner", origin: [10, 0, 0] })];
    return file(shapes, { publication: await compile(shapes) });
  },
  "see-through-and-uncoloured.hly": async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [8, 8, 8] }, { at: [10, 0, 0], size: [8, 8, 8], color: "#0098c7", transparent: true }, { at: [20, 0, 0], size: [8, 8, 8], appearance: "unavailable" }]);
    const shapes = [instance(accepted, { id: "a" })];
    return file(shapes, { publication: await compile(shapes) });
  },
  "no-publication.hly": async () => file([box]),
  "unknown-feature.hly": async () => {
    const files = unzipSync(await file([instance(await windowVersion(), { id: "a" })]));
    const project = JSON.parse(strFromU8(files["project.json"]));
    project.requiredFeatures = ["linked-objects-1", "linked-objects-9"];
    return zipSync({ ...files, "project.json": strToU8(JSON.stringify(project)) });
  },
};

const round = (value: number) => Math.round(value * 1000) / 1000 || 0;

/** What a reader should make of a file: whether it opens, what stands where, and what it publishes. */
async function description(bytes: Uint8Array) {
  const files = unzipSync(bytes);
  const project = JSON.parse(strFromU8(files["project.json"]));
  const base = {
    requiredFeatures: project.requiredFeatures,
    compiledAssets: project.assets.map((asset: { kind: string }) => asset.kind).filter((kind: string) => kind.startsWith("compiled")).sort(),
    publishedEntries: Object.keys(files).filter((entry) => entry.startsWith("published/")).sort(),
  };
  try {
    const restored = await importLylProject(bytes, { accept: "native" });
    const linked = await readLinkedFile(bytes);
    return {
      ...base,
      opens: true,
      objects: restored.shapes.map((shape) => {
        const bounds = boundsForShapes([shape]);
        return {
          id: shape.id, kind: shape.kind,
          worldBounds: [bounds.minX, bounds.minY, bounds.minZ, bounds.maxX, bounds.maxY, bounds.maxZ].map(round),
          ...(shape.linked ? { linkScale: shape.linked.scale, multicolor: shape.multicolor !== false, color: shape.color, vertexCount: shape.linked.version.vertexCount, documentId: shape.linked.version.documentId } : {}),
        };
      }),
      publication: linked.status === "ok" ? { status: "ok", vertexCount: linked.version.vertexCount, bodies: linked.version.bodies.length, dependencies: linked.version.dependencies.length,
        ...(linked.version.bodies.some((body) => body.transparent) ? { seeThroughBodies: linked.version.bodies.flatMap((body, index) => (body.transparent ? [index] : [])) } : {}),
        ...(linked.version.bodies.some((body) => body.appearance !== "ok") ? { uncolouredBodies: linked.version.bodies.flatMap((body, index) => (body.appearance !== "ok" ? [index] : [])) } : {}) } : { status: "unavailable" },
    };
  } catch {
    return { ...base, opens: false };
  }
}

describe("reader fixtures", () => {
  it.runIf(writing)("writes them", async () => {
    mkdirSync(folder, { recursive: true });
    const expected: Record<string, unknown> = {};
    for (const [name, make] of Object.entries(cases)) {
      const bytes = await make();
      writeFileSync(path.join(folder, name), bytes);
      expected[name] = await description(bytes);
    }
    writeFileSync(path.join(folder, "expected.json"), `${JSON.stringify(expected, null, 2)}\n`);
  });

  it.each(Object.keys(cases))("reads %s as expected.json says", async (name) => {
    if (writing && !existsSync(path.join(folder, name))) return;
    const expected = JSON.parse(readFileSync(path.join(folder, "expected.json"), "utf8"));
    expect(await description(new Uint8Array(readFileSync(path.join(folder, name))))).toEqual(expected[name]);
  });
});
