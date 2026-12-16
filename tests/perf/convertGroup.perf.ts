import { appendFileSync, readFileSync } from "node:fs";
import manifoldModule from "manifold-3d";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { describe, it } from "vitest";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { compilePublication } from "@/lib/lso/compile";
import { convertGroup, conversionFingerprint, extractedGroup } from "@/lib/lso/convert";
import { compileOlderFile } from "@/lib/lso/olderFile";
import type { PublishedVersion } from "@/lib/lso/types";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { loadTextFonts } from "@/lib/textFonts";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Convert to Linked Smart Object, the production steps on real designs: is the extraction of a group into a source document and its replacement
 * by a linked instance exact? Per group and pose: the published surfaces of the original group against those of the instance, in the parent's frame.
 *   CONV_FILE=/path/disposable.lyl CONV_GROUPS="Name 1,Name 2" CONV_OUT=/path/results.txt npx vitest run -c tests/vitest.perf.config.ts convertGroup
 * Only reads the file.
 */
const file = process.env.CONV_FILE;
const names = (process.env.CONV_GROUPS ?? "").split(",").filter(Boolean);
/** CONV_BUNDLES="Name": convert each group directly inside these top-level bundles, posed as the bundle is. */
const bundles = (process.env.CONV_BUNDLES ?? "").split(",").filter(Boolean);

type Soup = { positions: Float64Array; colors: Float32Array };
const soupOf = (version: PublishedVersion): Soup => {
  const p = version.geometry.positions;
  const out = new Float64Array(p.length);
  for (let i = 0; i < p.length; i += 1) out[i] = p[i] + version.origin[i % 3];
  return { positions: out, colors: version.appearance as Float32Array };
};

function measure(soup: Soup) {
  const { positions: p, colors } = soup;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const byColour = new Map<string, { area: number; volume: number; n: number }>();
  for (let i = 0; i < p.length; i += 9) {
    const a = [p[i], p[i + 1], p[i + 2]], b = [p[i + 3], p[i + 4], p[i + 5]], c = [p[i + 6], p[i + 7], p[i + 8]];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k += 1) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); }
    const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
    const area = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    const vol = (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    const key = [0, 1, 2].map((k) => Math.round(colors[(i / 3) * 3 + k] * 255)).join(",");
    const e = byColour.get(key) ?? { area: 0, volume: 0, n: 0 };
    e.area += area; e.volume += vol; e.n += 1;
    byColour.set(key, e);
  }
  return { min, max, byColour, triangles: p.length / 9 };
}

/** Largest distance from a vertex of `a` to the nearest vertex of `b` (a spatial hash of 0.05 mm cells), and how many are farther than 1e-3 mm. */
function vertexGap(a: Soup, b: Soup) {
  const cell = 0.05;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < b.positions.length; i += 3) {
    const k = key(b.positions[i], b.positions[i + 1], b.positions[i + 2]);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  }
  let worst = 0, over = 0, missing = 0;
  for (let i = 0; i < a.positions.length; i += 3) {
    const [x, y, z] = [a.positions[i], a.positions[i + 1], a.positions[i + 2]];
    let best = Infinity;
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) {
      const list = grid.get(key(x + dx * cell, y + dy * cell, z + dz * cell));
      if (list) for (const j of list) best = Math.min(best, Math.hypot(x - b.positions[j], y - b.positions[j + 1], z - b.positions[j + 2]));
    }
    if (best === Infinity) { missing += 1; continue; }
    worst = Math.max(worst, best);
    if (best > 1e-3) over += 1;
  }
  return { worst, over, missing, count: a.positions.length / 3 };
}

/** Largest distance from sample points of `a` (vertices, triangle centres; at most ~40,000 of them) to the SURFACE of `b`: independent of how the surfaces are cut into triangles. */
function surfaceGap(a: Soup, b: Soup) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(b.positions), 3));
  // Float32 is what the editor itself holds; positions are re-based to the centre of b so single precision costs nothing here.
  const bvh = new MeshBVH(geometry);
  const target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const triangles = a.positions.length / 9;
  const step = Math.max(1, Math.floor(triangles / 13000));
  let worst = 0, sum = 0, n = 0;
  const probe = new THREE.Vector3();
  for (let t = 0; t < triangles; t += step) {
    const i = t * 9;
    const samples = [[a.positions[i], a.positions[i + 1], a.positions[i + 2]], [a.positions[i + 3], a.positions[i + 4], a.positions[i + 5]], [a.positions[i + 6], a.positions[i + 7], a.positions[i + 8]],
      [0, 1, 2].map((k) => (a.positions[i + k] + a.positions[i + 3 + k] + a.positions[i + 6 + k]) / 3)];
    for (const s of samples) {
      probe.set(s[0], s[1], s[2]);
      bvh.closestPointToPoint(probe, target as never);
      worst = Math.max(worst, target.distance);
      sum += target.distance; n += 1;
    }
  }
  geometry.dispose();
  return { worst, mean: sum / Math.max(1, n), samples: n };
}

describe.skipIf(!file)("convert group to linked: fidelity of the production steps", () => {
  it("measures", async () => {
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
    await loadTextFonts();
    const bytes = readFileSync(file!);
    const project = await importLylProject(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const parentShapes = project.shapes as WorkplaneShape[];
    const lines: string[] = [];
    const log = (line: string) => { lines.push(line); process.stdout.write(`${line}\n`); };
    const base = { identity: "hundchen" as const, writerVersion: "convert sweep", createdAt: 1, modifiedAt: 1, historyIndex: 0, workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 };
    const compile = (shapes: WorkplaneShape[]) => compilePublication({ shapes, documentId: "d", revisionId: "r", designContentHash: "0".repeat(64), algorithm: "research" }, publicationBuilder);
    const poses: [string, (g: WorkplaneShape) => Partial<WorkplaneShape>][] = [
      ["as it stands", () => ({})],
      ["turned 30", () => ({ rotation: 30 })],
      ["tipped (X 15, Z -20) and turned 37", () => ({ rotation: 37, rotationX: 15, rotationZ: -20 })],
      ["mirrored X and turned 90", () => ({ mirrorX: true, rotation: 90 })],
      ["stretched 1.3 x 0.8 x 1.1 (uneven), turned 25, mirrored Y", (g) => ({ width: g.width * 1.3, height: g.height * 0.8, depth: g.depth * 1.1, rotation: 25, mirrorY: true })],
      ["moved far (x 5000, z -3000, elevation 120), turned 17, tipped X 9", () => ({ x: 5000, z: -3000, elevation: 120, rotation: 17, rotationX: 9 })],
    ];
    // A bundle takes no uneven stretch, so its own stretch is a uniform one.
    const bundlePoses: [string, (g: WorkplaneShape) => Partial<WorkplaneShape>][] = [
      poses[0], poses[1], poses[2], poses[3],
      ["stretched evenly 1.5, turned 25, mirrored Y", (g) => ({ width: g.width * 1.5, height: g.height * 1.5, depth: g.depth * 1.5, rotation: 25, mirrorY: true })],
      poses[5],
    ];
    const done = new Set<string>();
    const one = async (label: string, shapesBefore: WorkplaneShape[], target: WorkplaneShape, container: string) => {
      const extracted = extractedGroup(target);
      const identity = { documentId: "50000000-0000-4000-8000-000000000001", revisionId: "60000000-0000-4000-8000-000000000001", ancestors: [] as string[] };
      const sourceInput = { ...base, projectId: "src", projectName: label, shapes: [extracted], history: [editorHistoryEntry([extracted], [])], assets: project.assets, fileIdentity: identity };
      const t0 = performance.now();
      const plain = await exportLylProject(sourceInput as never);
      const made = await compileOlderFile(plain, { builder: publicationBuilder, budgetMs: 600_000 });
      if (made.status !== "ok") { log(`[convert] ${label}: source did not compile (${(made as { reason?: string }).reason})`); return; }
      const withPub = await exportLylProject({ ...sourceInput, publication: made.version } as never);
      const sourceMs = Math.round(performance.now() - t0);
      const fingerprint = conversionFingerprint(shapesBefore, [], target.id)!;
      const converted = convertGroup(shapesBefore, [], { expected: { id: target.id, fingerprint }, version: made.version, masterId: "99999999-9999-4999-8999-999999999999" });
      if ("refused" in converted) { log(`[convert] ${label}: refused (${converted.refused})`); return; }
      const t1 = performance.now();
      const before = await compile(shapesBefore.map((shape) => ({ ...shape, hidden: false }) as WorkplaneShape));
      const beforeMs = Math.round(performance.now() - t1);
      const t2 = performance.now();
      const after = await compile(converted.shapes.map((shape) => ({ ...shape, hidden: false }) as WorkplaneShape));
      const afterMs = Math.round(performance.now() - t2);
      const [a, b] = [soupOf(before), soupOf(after)];
      const [ma, mb] = [measure(a), measure(b)];
      const ext = ma.min.concat(ma.max).map((v, k) => Math.abs(v - mb.min.concat(mb.max)[k]));
      const colours = new Set([...ma.byColour.keys(), ...mb.byColour.keys()]);
      const total = [...ma.byColour.values()].reduce((sum, e) => sum + Math.abs(e.volume), 0);
      const totalArea = [...ma.byColour.values()].reduce((sum, e) => sum + e.area, 0);
      let worstArea = 0, worstVol = 0, colourSets = 0;
      for (const c of colours) {
        const ea = ma.byColour.get(c), eb = mb.byColour.get(c);
        if (!ea || !eb) { colourSets += 1; continue; }
        worstArea = Math.max(worstArea, Math.abs(ea.area - eb.area) / Math.max(1e-9, totalArea));
        worstVol = Math.max(worstVol, Math.abs(ea.volume - eb.volume) / Math.max(1e-9, total));
      }
      const o = [0, 1, 2].map((k) => (ma.min[k] + ma.max[k]) / 2);
      for (const soup of [a, b]) for (let q = 0; q < soup.positions.length; q += 1) soup.positions[q] -= o[q % 3];
      const sAB = surfaceGap(a, b), sBA = surfaceGap(b, a);
      const instance = (shapes: WorkplaneShape[]) => shapes.flatMap((shape) => [shape, ...(shape.groupedShapes ?? [])]).find((shape) => shape.id === target.id)!;
      log(`[convert] "${label}" in ${container}: triangles ${ma.triangles} -> ${mb.triangles}; bodies ${before.bodies.length} -> ${after.bodies.length}; extent deviation ${Math.max(...ext).toExponential(2)} mm; colours ${colours.size}${colourSets ? ` (${colourSets} only on one side)` : ""}; worst per-colour area ${worstArea.toExponential(2)}, volume ${worstVol.toExponential(2)} (relative to the whole); surface distance A->B max ${sAB.worst.toExponential(2)} mean ${sAB.mean.toExponential(1)}, B->A max ${sBA.worst.toExponential(2)} mean ${sBA.mean.toExponential(1)} (${sAB.samples + sBA.samples} samples); source file ${(withPub.length / 1048576).toFixed(2)} MB, made in ${sourceMs} ms; compile ${beforeMs} ms vs ${afterMs} ms; incomplete bodies ${after.bodies.filter((x) => x.geometry !== "ok" || x.appearance !== "ok").length}; instance id kept ${Boolean(instance(converted.shapes)?.linked)}`);
      done.add(label);
    };
    for (const name of names) {
      const original = parentShapes.find((s) => s.name === name && s.groupedShapes?.length);
      if (!original) { log(`[convert] ${name}: not found`); continue; }
      for (const [poseName, change] of poses) {
        // A locked group is refused (that policy is tested elsewhere); here the lock is taken off so that the geometry can be measured.
        const group: WorkplaneShape = { ...original, ...change(original), id: original.id, locked: false };
        await one(`${name} / ${poseName}`, [group], group, "the document");
      }
    }
    for (const name of bundles) {
      const original = parentShapes.find((s) => s.name === name && s.groupOperation === "bundle");
      if (!original) { log(`[convert] bundle ${name}: not found`); continue; }
      for (const child of original.groupedShapes!.filter((part) => part.groupedShapes?.length && !part.hole && part.groupOperation !== "bundle")) {
        for (const [poseName, change] of bundlePoses) {
          const bundle: WorkplaneShape = { ...original, ...change(original), id: original.id, locked: false, groupedShapes: original.groupedShapes!.map((part) => ({ ...part, locked: false })) };
          await one(`${name} / ${child.name} / ${poseName}`, [bundle], bundle.groupedShapes!.find((part) => part.id === child.id)!, `the bundle "${name}"`);
        }
      }
    }
    if (process.env.CONV_OUT) appendFileSync(process.env.CONV_OUT, lines.join("\n") + "\n");
  }, 3_600_000);
});
