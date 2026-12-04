// Build 0152: a design written for Layerling. A new package of the CURRENT state only, with Layerling's schema and version
// rules and nothing of Hundchen's own (no Visual Groups, no Hundchen identity). The source design is not touched: the input is
// read, never changed. The result is checked against the base Layerling schema before it is handed out.
import { strFromU8, unzipSync } from "fflate";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { layerlingSchemaProblems } from "@/lib/layerlingCompat";
import { exportLylProject, type LylProjectExportInput } from "@/lib/lylProject";

export async function exportForLayerling(input: LylProjectExportInput): Promise<Uint8Array> {
  const { visualGroups: _hundchenOnly, writerVersion: _writer, ...rest } = input;
  const current = editorHistoryEntry(input.shapes, [], input.notes ?? [], input.placementWorkplane);
  const bytes = await exportLylProject({ ...rest, identity: "layerling", history: [current], historyIndex: 0 });
  const files = unzipSync(bytes, { filter: (file) => file.name === "project.json" });
  const problems = layerlingSchemaProblems(JSON.parse(strFromU8(files["project.json"])));
  if (problems.length) {
    throw new Error(`This design holds something Layerling cannot represent, so nothing was exported (${problems.slice(0, 3).map((problem) => `${problem.path} ${problem.detail}`).join("; ")}).`);
  }
  return bytes;
}
