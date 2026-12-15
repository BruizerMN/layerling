import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import manifoldModule from "manifold-3d";
import { describe, expect, it } from "vitest";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject, readLinkedFile } from "@/lib/lylProject";
import { compileOlderFile } from "@/lib/lso/olderFile";
import { linkedInstanceShape } from "@/lib/lso/commands";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { loadTextFonts } from "@/lib/textFonts";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Disposable linked sources for qualifying Package Project (and anything else that wants several sources of size):
 *   PKG_FILES=/path/a.lyl,/path/b.lyl,... PKG_OUT=/empty/folder npx vitest run -c tests/vitest.perf.config.ts packageFixtures
 * Every input is only read. Each becomes `Sources/Source-N.hly` (own identity, with a publication; the later ones are moved or recoloured
 * copies so that they are distinct designs), and `Top.hly` links all of them at once with relative hints `Sources/Source-N.hly`.
 */
const files = (process.env.PKG_FILES ?? "").split(",").filter(Boolean);
const out = process.env.PKG_OUT;
const uuid = (n: number, tail: string) => `${tail}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe.skipIf(!files.length || !out)("package fixtures", () => {
  it("writes the sources and a document linking all of them", async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
    await loadTextFonts();
    mkdirSync(path.join(out!, "Sources"), { recursive: true });
    const base = { identity: "hundchen" as const, writerVersion: "package fixtures", createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_000_000, history: [], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 };
    const sources: { name: string; documentId: string; version: Awaited<ReturnType<typeof compileOlderFile>> }[] = [];
    // Five or more distinct sources: each input once, then moved copies of the inputs until there are five.
    const wanted = Math.max(5, files.length);
    for (let n = 1; n <= wanted; n += 1) {
      const input = files[(n - 1) % files.length];
      const bytes = readFileSync(input);
      const project = await importLylProject(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      const round = Math.floor((n - 1) / files.length);
      const first = (project.shapes as WorkplaneShape[]).findIndex((shape) => !shape.hidden && !shape.hole);
      const shapes = (project.shapes as WorkplaneShape[]).map((shape, index) => (round && index === first ? { ...shape, x: shape.x + 7 * round } : shape));
      const documentId = uuid(n, "5");
      const identity = { documentId, revisionId: uuid(n, "6"), ancestors: [] as string[] };
      const common = { ...base, projectId: `source-${n}`, projectName: `Source ${n}`, shapes, history: [editorHistoryEntry(shapes, [])], assets: project.assets, fileIdentity: identity };
      // Written without a publication first: its design is what the publication is made from.
      const plain = await exportLylProject(common as never);
      const made = await compileOlderFile(plain, { builder: publicationBuilder, budgetMs: 600_000 });
      expect(made.status, `source ${n}`).toBe("ok");
      const bytesOut = await exportLylProject({ ...common, publication: (made as { version: never }).version } as never);
      writeFileSync(path.join(out!, "Sources", `Source-${n}.hly`), bytesOut);
      const check = await readLinkedFile(bytesOut);
      expect(check.status, `source ${n} reads back with its publication`).toBe("ok");
      sources.push({ name: `Source ${n}`, documentId, version: made });
    }
    const instances = sources.map(({ name, version }, index) => {
      const shape = linkedInstanceShape(`link-${index + 1}`, (version as { version: never }).version, name, { x: index * 400, y: 0, z: 0 });
      return shape;
    });
    const linkHints = Object.fromEntries(sources.map((source, index) => [`link-${index + 1}`, { relativePath: `Sources/Source-${index + 1}.hly` }]));
    const top = await exportLylProject({ ...base, projectId: "top", projectName: "Top", shapes: instances, history: [editorHistoryEntry(instances, [])], fileIdentity: { documentId: uuid(99, "7"), revisionId: uuid(99, "8"), ancestors: [] }, linkHints } as never);
    writeFileSync(path.join(out!, "Top.hly"), top);
    process.stdout.write(`wrote ${sources.length} sources and Top.hly (${(top.length / 1048576).toFixed(1)} MB) to ${out}\n`);
  }, 900_000);
});
