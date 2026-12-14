/** Until linked objects have a stored form, nothing writes a document that holds one: a refusal, never a hollow object. */
import { describe, expect, it } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportForLayerling } from "@/lib/layerlingExport";
import { exportLylProject, type LylProjectExportInput } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { instance, version } from "./fixtures";

const input = (shapes: WorkplaneShape[], earlier: WorkplaneShape[] = shapes): LylProjectExportInput => ({
  projectName: "Linked", createdAt: 1, modifiedAt: 2, shapes, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
  history: [editorHistoryEntry(earlier, []), editorHistoryEntry(shapes, [])], historyIndex: 1,
});

describe("saving", () => {
  async function linked() {
    return instance(await version([{ at: [0, 0, 0], size: [5, 5, 5] }]));
  }

  it("refuses a document holding a linked object, also one only in a bundle or in an earlier state", async () => {
    const shape = await linked();
    const bundle = { ...shape, id: "bundle", linked: undefined, kind: "box", groupOperation: "bundle", groupedShapes: [shape] } as WorkplaneShape;
    for (const given of [input([shape]), input([bundle]), input([], [shape])]) {
      await expect(exportLylProject(given)).rejects.toThrow(/linked objects/);
      // Layerling export writes the current state only, so it matters there only when that holds one.
      if (given.shapes.length) await expect(exportForLayerling(given)).rejects.toThrow();
    }
  });

  it("writes every other document as before", async () => {
    await expect(exportLylProject(input([]))).resolves.toBeDefined();
  });
});
