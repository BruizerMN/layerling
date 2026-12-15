import { appendFileSync, readFileSync } from "node:fs";
import { serialize } from "node:v8";
import manifoldModule from "manifold-3d";
import { describe, it, vi } from "vitest";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { packValue } from "@/lib/geometryTransfer";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { compilePublication, publishedRoots } from "@/lib/lso/compile";
import { linkedInstanceShape } from "@/lib/lso/commands";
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
    // What a fresh worker does: new module state (nothing remembered), its own copy of the shapes, and the seeds if there are any.
    if (process.env.PUB_SEED_PROFILE) {
      const { Session } = await import("node:inspector/promises");
      const session = new Session();
      session.connect();
      await session.post("Profiler.enable");
      await session.post("Profiler.setSamplingInterval", { interval: 100 });
      await session.post("Profiler.start");
      publicationBuilder.seeds!(shapes);
      const { profile: result } = await session.post("Profiler.stop");
      const self = new Map<number, number>();
      result.samples!.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (result.timeDeltas![i] ?? 0)));
      const byName = new Map<string, number>();
      let total = 0;
      for (const node of result.nodes) {
        const us = self.get(node.id) ?? 0;
        const { functionName, url, lineNumber } = node.callFrame;
        if (functionName === "(idle)" || functionName === "(program)") continue;
        total += us;
        byName.set(`${functionName || "(anonymous)"} ${url.replace(/^.*\/(apps\/web\/src|node_modules)\//, "$1/")}:${lineNumber + 1}`, (byName.get(`${functionName || "(anonymous)"} ${url.replace(/^.*\/(apps\/web\/src|node_modules)\//, "$1/")}:${lineNumber + 1}`) ?? 0) + us);
      }
      process.stdout.write(`[profile of making the seeds, ${Math.round(total / 1000)} ms]\n${[...byName].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([key, us]) => `    ${(100 * us / total).toFixed(1)}% ${key}`).join("\n")}\n`);
    }
    t = performance.now();
    const seeds = publicationBuilder.seeds!(shapes);
    const seedMakeMs = ms(t);
    const seedMb = seeds.reduce((sum, { output }) => sum + [output.positions, output.normals, output.colors].reduce((n, array) => n + (array?.byteLength ?? 0), 0), 0) / 1048576;
    const inFreshWorker = async (list: WorkplaneShape[], withSeeds: boolean) => {
      const carried = structuredClone(withSeeds ? seeds : []);
      const cloned = structuredClone(list) as WorkplaneShape[];
      vi.resetModules();
      const fresh = await import("@/components/workplane/viewportShapeObjects");
      const freshCompile = await import("@/lib/lso/compile");
      (await import("@/lib/manifoldHandle")).rememberManifoldRuntime(runtime);
      await (await import("@/lib/textFonts")).loadTextFonts();
      const copy = (await import("@/lib/lso/publicationMessages")).reviveVersions(cloned);
      const planted = performance.now();
      fresh.publicationBuilder.plant!(copy, carried);
      const plantMs = ms(planted);
      const start = performance.now();
      const made = await freshCompile.compilePublication({ shapes: copy, documentId: "d", revisionId: "r", designContentHash: "0".repeat(64), algorithm: "perf" }, fresh.publicationBuilder);
      return { ms: ms(start), plantMs, hash: made.publishedContentHash };
    };
    const seeded = await inFreshWorker(shapes, true);
    const seededMs = seeded.ms;
    const plantMs = seeded.plantMs;
    const sameContent = seeded.hash === published.publishedContentHash;
    // Changes, each compiled as the fresh worker of a Save would: seeds from before the change, and none.
    // The cut body that is costliest to colour (the most triangles).
    const meshRoot = seeds.length ? seeds.map((seed) => seed.path[0]).sort((a, b) => (shapes[b].importedMesh?.triangleCount ?? 0) - (shapes[a].importedMesh?.triangleCount ?? 0))[0] : -1;
    const scenarios: string[] = [];
    const scenario = async (name: string, changed: WorkplaneShape[]) => {
      const withSeeds = await inFreshWorker(changed, true);
      const without = await inFreshWorker(changed, false);
      scenarios.push(`  scenario "${name}": cold ${without.ms} ms, with the page's seeds ${withSeeds.ms} ms, same content ${withSeeds.hash === without.hash}, differs from before ${withSeeds.hash !== published.publishedContentHash}`);
    };
    const first = shapes.findIndex((shape) => !shape.hidden && !shape.hole);
    await scenario("move one body", shapes.map((shape, index) => (index === first ? { ...shape, x: shape.x + 1 } : shape)));
    await scenario("recolour one body (appearance only)", shapes.map((shape, index) => (index === first ? { ...shape, color: "#336699" } : shape)));
    if (meshRoot >= 0) {
      const edit = (patch: (part: WorkplaneShape) => WorkplaneShape) => shapes.map((shape, index) => (index === meshRoot ? { ...shape, groupedShapes: shape.groupedShapes!.map((part, at) => (at === 0 ? patch(part) : part)) } : shape));
      await scenario("recolour a part of a cut body (its colours have to be worked out; the page not done yet)", edit((part) => ({ ...part, color: "#00aa66" })));
      await scenario("move a part of a cut body (as above)", edit((part) => ({ ...part, x: part.x + 1 })));
    }
    const input = { identity: "hundchen" as const, writerVersion: "perf", projectId: "perf", projectName: "perf", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: project.assets ?? [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, compressionLevel: 1 as const, retainStates: "latest" as const };
    const fileIdentity = { documentId: "11111111-1111-4111-8111-111111111111", revisionId: "00000000-0000-4000-8000-000000000001", ancestors: [] };
    // A document that links the whole design: the nested bodies come from the accepted version and need no colour work.
    const linkedHost = [{ id: "own", name: "Own", kind: "box", color: "#d41721", x: 900, z: 0, elevation: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0 } as unknown as WorkplaneShape, linkedInstanceShape("l", published, "Linked design", { x: 0, y: 0, z: 0 })];
    const nested = await inFreshWorker(linkedHost, false);
    scenarios.push(`  scenario "document that links this design (nested bodies)": ${nested.ms} ms`);
    // What the nested document weighs: with the link alone, and with its own publication (which bakes the inner bodies again).
    const hostInput = { ...input, shapes: linkedHost, history: [editorHistoryEntry(linkedHost, [])], assets: [] };
    const hostOwn = await compilePublication({ shapes: linkedHost, documentId: "d", revisionId: "r", designContentHash: "0".repeat(64), algorithm: "perf" }, publicationBuilder);
    const hostLinkOnly = await exportLylProject({ ...hostInput, fileIdentity } as never);
    const hostWithOwn = await exportLylProject({ ...hostInput, fileIdentity, publication: hostOwn } as never);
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

    t = performance.now();
    const without = await exportLylProject({ ...input, fileIdentity } as never);
    const writeWithoutMs = ms(t);
    t = performance.now();
    const withIt = await exportLylProject({ ...input, fileIdentity, publication: published } as never);
    const writeWithMs = ms(t);

    scenarios.push(`  storage: the design ${(without.length / 1048576).toFixed(1)} MB without a publication, ${(withIt.length / 1048576).toFixed(1)} MB with it; a document that only links it ${(hostLinkOnly.length / 1048576).toFixed(1)} MB, and ${(hostWithOwn.length / 1048576).toFixed(1)} MB when it publishes itself too`);
    const rows = [...kinds].sort((a, b) => b[1].create - a[1].create).slice(0, 8).map(([kind, v]) => `${kind} x${v.n / 4} create ${Math.round(v.create / 4)} ms`);
    const report = ([
      `[publication] ${file!.split("/").pop()}`,
      `  published content hash ${published.publishedContentHash}`,
      `  objects ${shapes.length}, published roots ${roots.length}, bodies ${published.bodies.length}, vertices ${published.geometry.positions.length / 3}`,
      `  import (not part of Save) ${importMs} ms`,
      `  compile COLD (first in process, as a fresh worker) ${coldMs} ms (builder.create ${coldCreate} ms)`,
      `  SEEDED compile in a fresh worker state: ${seededMs} ms after planting ${seeds.length} seeds (${seedMb.toFixed(1)} MB; made on the page in ${seedMakeMs} ms, planted in ${plantMs} ms); same published content as the cold compile: ${sameContent}`,
      `  compile warm runs ${runs.join(", ")} ms (of which builder.create ${warmCreate} ms, bake+collect ${Math.round(Math.min(...runs) - warmCreate)} ms)`,
      `  content hash ${hashMs} ms; encode ${encodeMs} ms (${((geometry.length + appearance.length) / 1048576).toFixed(1)} MB raw)`,
      `  worker input: pack ${packMs} ms, structured clone ${cloneMs} ms (${(cloned / 1048576).toFixed(1)} MB)`,
      `  write without publication ${writeWithoutMs} ms (${(without.length / 1048576).toFixed(1)} MB); with ${writeWithMs} ms (${(withIt.length / 1048576).toFixed(1)} MB)`,
      ...scenarios,
      ...rows.map((row) => `  ${row}`),
    ].join("\n"));
    process.stdout.write(`${report}\n`);
    if (process.env.PUB_OUT) appendFileSync(process.env.PUB_OUT, `${report}\n`);
  }, 900_000);
});
