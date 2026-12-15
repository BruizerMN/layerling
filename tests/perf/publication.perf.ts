import { appendFileSync, readFileSync } from "node:fs";
import { serialize } from "node:v8";
import manifoldModule from "manifold-3d";
import { describe, it, vi } from "vitest";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { packValue } from "@/lib/geometryTransfer";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { compilePublication, publishedRoots } from "@/lib/lso/compile";
import { encodeAppearance, encodeGeometry, publishedContentHash } from "@/lib/lso/publication";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { loadTextFonts } from "@/lib/textFonts";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Where the time of a publication goes, in the test runner (no worker, no page): per phase, and per kind of body.
 *   PUB_FILE=/path/to/disposable.lyl npm run perf -- publication
 * Never run on an original: it only reads the file.
 */
const file = process.env.PUB_FILE;
const ms = (start: number) => Math.round(performance.now() - start);

describe.skipIf(!file)("publication compilation cost", () => {
  it("reports each phase", async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
    await loadTextFonts();
    const bytes = readFileSync(file!);
    let t = performance.now();
    const project = await importLylProject(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const importMs = ms(t);
    const shapes = project.shapes as WorkplaneShape[];
    const roots = publishedRoots(shapes);

    const kinds = new Map<string, { n: number; create: number; bake: number }>();
    let createMs = 0;
    const create = publicationBuilder.create;
    const timed = {
      ...publicationBuilder,
      create(shape: WorkplaneShape) {
        const start = performance.now();
        const object = create(shape);
        const took = performance.now() - start;
        createMs += took;
        const entry = kinds.get(shape.kind) ?? { n: 0, create: 0, bake: 0 };
        entry.n += 1;
        entry.create += took;
        kinds.set(shape.kind, entry);
        return object;
      },
    };
    const runs: number[] = [];
    // The first compile in a process is the one a fresh worker always does: nothing worked out before is remembered.
    const profile = process.env.PUB_PROFILE ? await import("node:inspector/promises").then(async ({ Session }) => { const session = new Session(); session.connect(); await session.post("Profiler.enable"); await session.post("Profiler.setSamplingInterval", { interval: 500 }); await session.post("Profiler.start"); return session; }) : null;
    t = performance.now();
    let published = await compilePublication({ shapes, documentId: "d", revisionId: "r", designContentHash: "0".repeat(64), algorithm: "perf" }, timed);
    const coldMs = ms(t);
    const coldCreate = Math.round(createMs);
    if (profile) {
      const { profile: result } = await profile.post("Profiler.stop");
      const self = new Map<number, number>();
      result.samples!.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (result.timeDeltas![i] ?? 0)));
      const byName = new Map<string, number>();
      let total = 0;
      for (const node of result.nodes) {
        const us = self.get(node.id) ?? 0;
        const { functionName, url, lineNumber } = node.callFrame;
        if (functionName === "(idle)" || functionName === "(program)") continue;
        total += us;
        const key = `${functionName || "(anonymous)"} ${url.replace(/^.*\/(apps\/web\/src|node_modules)\//, "$1/")}:${lineNumber + 1}`;
        byName.set(key, (byName.get(key) ?? 0) + us);
      }
      const lines = [...byName].sort((x, y) => y[1] - x[1]).slice(0, 14).map(([key, us]) => `    ${(100 * us / total).toFixed(1)}% ${key}`);
      process.stdout.write(`[profile of the cold compile, ${Math.round(total / 1000)} ms]\n${lines.join("\n")}\n`);
      if (process.env.PUB_OUT) appendFileSync(process.env.PUB_OUT, `[profile of the cold compile, ${Math.round(total / 1000)} ms]\n${lines.join("\n")}\n`);
    }
    for (let run = 0; run < 3; run += 1) {
      createMs = 0;
      t = performance.now();
      published = await compilePublication({ shapes, documentId: "d", revisionId: "r", designContentHash: "0".repeat(64), algorithm: "perf" }, timed);
      runs.push(ms(t));
    }
    const warmCreate = Math.round(createMs);
    // A fresh worker given what the page already had: new module state (no caches), the shapes and seeds as a clone.
    const seeds = publicationBuilder.seeds!(shapes);
    const seedMb = seeds.reduce((sum, { output }) => sum + [output.positions, output.normals, output.colors].reduce((n, array) => n + (array?.byteLength ?? 0), 0), 0) / 1048576;
    const seededShapes = structuredClone(shapes) as WorkplaneShape[];
    const seededCopies = structuredClone(seeds);
    vi.resetModules();
    const fresh = await import("@/components/workplane/viewportShapeObjects");
    const freshCompile = await import("@/lib/lso/compile");
    const freshManifold = await import("@/lib/manifoldHandle");
    freshManifold.rememberManifoldRuntime(runtime);
    const freshFonts = await import("@/lib/textFonts");
    await freshFonts.loadTextFonts();
    t = performance.now();
    fresh.publicationBuilder.plant!(seededShapes, seededCopies);
    const plantMs = ms(t);
    t = performance.now();
    const seededPublication = await freshCompile.compilePublication({ shapes: seededShapes, documentId: "d", revisionId: "r", designContentHash: "0".repeat(64), algorithm: "perf" }, fresh.publicationBuilder);
    const seededMs = ms(t);
    const sameContent = seededPublication.publishedContentHash === published.publishedContentHash;
    t = performance.now();
    await publishedContentHash(published.geometry, published.appearance, published.bodies, published.origin);
    const hashMs = ms(t);
    t = performance.now();
    const geometry = encodeGeometry(published.geometry);
    const appearance = encodeAppearance(published.appearance);
    const encodeMs = ms(t);
    t = performance.now();
    const packed = packValue(shapes);
    const packMs = ms(t);
    t = performance.now();
    const cloned = serialize(packed.value).byteLength;
    const cloneMs = ms(t);

    const input = { identity: "hundchen" as const, writerVersion: "perf", projectId: "perf", projectName: "perf", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: project.assets ?? [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, compressionLevel: 1 as const, retainStates: "latest" as const };
    const fileIdentity = { documentId: "11111111-1111-4111-8111-111111111111", revisionId: "00000000-0000-4000-8000-000000000001", ancestors: [] };
    t = performance.now();
    const without = await exportLylProject({ ...input, fileIdentity } as never);
    const writeWithoutMs = ms(t);
    t = performance.now();
    const withIt = await exportLylProject({ ...input, fileIdentity, publication: published } as never);
    const writeWithMs = ms(t);

    const rows = [...kinds].sort((a, b) => b[1].create - a[1].create).slice(0, 8).map(([kind, v]) => `${kind} x${v.n / 4} create ${Math.round(v.create / 4)} ms`);
    const report = ([
      `[publication] ${file!.split("/").pop()}`,
      `  published content hash ${published.publishedContentHash}`,
      `  objects ${shapes.length}, published roots ${roots.length}, bodies ${published.bodies.length}, vertices ${published.geometry.positions.length / 3}`,
      `  import (not part of Save) ${importMs} ms`,
      `  compile COLD (first in process, as a fresh worker) ${coldMs} ms (builder.create ${coldCreate} ms)`,
      `  SEEDED compile in a fresh module state: ${seededMs} ms after planting ${seeds.length} seeds (${seedMb.toFixed(1)} MB, ${plantMs} ms); same published content as the cold compile: ${sameContent}`,
      `  compile warm runs ${runs.join(", ")} ms (of which builder.create ${warmCreate} ms, bake+collect ${Math.round(Math.min(...runs) - warmCreate)} ms)`,
      `  content hash ${hashMs} ms; encode ${encodeMs} ms (${((geometry.length + appearance.length) / 1048576).toFixed(1)} MB raw)`,
      `  worker input: pack ${packMs} ms, structured clone ${cloneMs} ms (${(cloned / 1048576).toFixed(1)} MB)`,
      `  write without publication ${writeWithoutMs} ms (${(without.length / 1048576).toFixed(1)} MB); with ${writeWithMs} ms (${(withIt.length / 1048576).toFixed(1)} MB)`,
      ...rows.map((row) => `  ${row}`),
    ].join("\n"));
    process.stdout.write(`${report}\n`);
    if (process.env.PUB_OUT) appendFileSync(process.env.PUB_OUT, `${report}\n`);
  }, 900_000);
});
