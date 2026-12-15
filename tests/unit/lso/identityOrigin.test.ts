/* A document made independent of another may say where it came from: written as the host gives it, read back, and no part of any content hash. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseHostEvent } from "@/lib/host/hostProtocol";
import { parseFileIdentity } from "@/lib/fileIdentity";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

const ID = { documentId: "11111111-1111-4111-8111-111111111111", revisionId: "00000000-0000-4000-8000-000000000001" };
const ORIGIN = { documentId: "3b241101-e2bb-4255-8caf-4136c566a962", name: "Window" };
const shapes = [{ id: "a", name: "A", kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, width: 10, depth: 8, height: 6, size: 10, rotation: 0 }] as unknown as WorkplaneShape[];
const write = (fileIdentity: unknown) => exportLylProject({ identity: "hundchen", writerVersion: "t", projectId: "p", projectName: "p", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, fileIdentity } as never);

describe("identityOrigin", () => {
  it("is kept by the parser when it is well formed, and dropped when it is not", () => {
    expect(parseFileIdentity({ ...ID, identityOrigin: ORIGIN })?.identityOrigin).toEqual(ORIGIN);
    expect(parseFileIdentity({ ...ID, identityOrigin: { documentId: ORIGIN.documentId } })?.identityOrigin).toEqual({ documentId: ORIGIN.documentId });
    expect(parseFileIdentity({ ...ID, identityOrigin: { documentId: "nope", name: "x" } })).toEqual(ID);
    expect(parseFileIdentity({ ...ID, identityOrigin: "Window" })).toEqual(ID);
    expect(parseFileIdentity({ ...ID, identityOrigin: { ...ORIGIN, name: "x".repeat(500) } })?.identityOrigin?.name).toHaveLength(200);
  });

  it("is written into the file and comes back with it", async () => {
    const bytes = await write({ ...ID, identityOrigin: ORIGIN });
    expect((await importLylProject(bytes)).fileIdentity).toEqual({ ...ID, identityOrigin: ORIGIN });
  });

  it("changes nothing else: the design comes back the same with or without it", async () => {
    const plain = await importLylProject(await write(ID));
    const origin = await importLylProject(await write({ ...ID, identityOrigin: ORIGIN }));
    expect(plain.shapes).toEqual(origin.shapes);
  });

  it("arrives with a save from the host", () => {
    const event = JSON.parse(readFileSync(path.resolve(__dirname, "../../../apps/web/src/lib/host/fixtures/v3/save.independent.event.json"), "utf8"));
    expect(parseHostEvent(event)).toEqual(event);
  });
});
