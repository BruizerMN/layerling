import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ManifoldToplevel } from "manifold-3d";
import type { WorkplaneShape } from "@/types/layerling";
import { buildGroupedShapeFromSelection, exportBodiesWithLooseHoles, manifoldFromMeshData, unionOverlappingExportMeshes, visibleExportShapes } from "@/lib/editorBooleans";
import { meshForShape, type MeshData } from "@/lib/editorMeshCore";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { exportMeshesToStl } from "@/lib/stlExport";

/*
 * The geometry kernel is pinned to manifold-3d 3.3.2 on purpose (Build 0137, docs/MANIFOLD-KERNEL.md): from 3.4.1 on, `Manifold.ofMesh` changes meshes that
 * carry long colinear sliver triangles (a wall's ledge lost 240 mm3 and gained 2,150 mm2 when its computed body was grouped with a cube), and 3.4.0 refuses
 * the trim of the same wall. These tests pin the version AND the behaviour that matters, so that a kernel upgrade has to be a deliberate, verified step.
 * The fixtures are small excerpts, not projects: tests/fixtures/kernel/README.md.
 *
 * IMPORTANT: the application does not load the kernel from node_modules. It serves apps/web/public/manifold.js and manifold.wasm, vendored copies (from 1.0.0 these were
 * manifold-3d 3.5.0 although package.json said 3.5.x). So these tests run on the SERVED files, loaded the way the app loads them, and one test holds the served files
 * identical to the pinned package.
 */
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()),
  getManifoldRuntime: () => kernel.runtime,
}));

let runtime: ManifoldToplevel;
beforeAll(async () => {
  const core = await vi.importActual<typeof import("@/lib/editorMeshCore")>("@/lib/editorMeshCore");
  core.setManifoldAssetBase(pathToFileURL(path.resolve("apps/web/public") + path.sep).href);
  kernel.runtime = core.getManifoldRuntime().then((loaded) => {
    rememberManifoldRuntime(loaded as ManifoldToplevel);
    return loaded;
  });
  runtime = (await kernel.runtime) as ManifoldToplevel;
});

const fixture = <T>(name: string): T => JSON.parse(gunzipSync(readFileSync(`tests/fixtures/kernel/${name}`)).toString()) as T;
type Soup = { positions: number[] };

/** Signed volume and area of a triangle mesh. */
function measure(mesh: MeshData) {
  let volume = 0;
  let area = 0;
  for (const [i, j, k] of mesh.faces) {
    const a = mesh.vertices[i], b = mesh.vertices[j], c = mesh.vertices[k];
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    area += Math.hypot((b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
  }
  return { volume, area };
}

const meshOfSoup = (positions: ArrayLike<number>): MeshData => {
  const vertices: [number, number, number][] = [];
  const faces: [number, number, number][] = [];
  for (let i = 0; i + 8 < positions.length; i += 9) {
    const base = vertices.length;
    for (let c = 0; c < 3; c++) vertices.push([positions[i + c * 3], positions[i + c * 3 + 1], positions[i + c * 3 + 2]]);
    faces.push([base, base + 1, base + 2]);
  }
  return { name: "soup", vertices, faces };
};

/** A mesh body placed exactly where its world triangles are (the importer's own convention: local frame centred on x and z, standing on y = 0). */
function bodyFromWorldSoup(id: string, positions: ArrayLike<number>): WorkplaneShape {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], positions[i + c]); hi[c] = Math.max(hi[c], positions[i + c]); }
  const [cx, cz] = [(lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2];
  const local = Array.from(positions, (value, index) => (index % 3 === 0 ? value - cx : index % 3 === 1 ? value - lo[1] : value - cz));
  const [w, h, d] = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  return {
    id, name: id, kind: "mesh", color: "#2f9bd8", x: cx, z: cz, elevation: lo[1], size: Math.max(w, d), width: w, depth: d, height: h, rotation: 0,
    importedMesh: { positions: local, baseWidth: w, baseDepth: d, baseHeight: h, triangleCount: local.length / 9, sourceFormat: "stl" },
  } as unknown as WorkplaneShape;
}

const box = (id: string, x: number, z: number, width: number, depth: number, height: number, elevation: number, hole = false): WorkplaneShape => ({
  id, name: id, kind: "box", color: "#d41721", x, z, elevation, size: Math.max(width, depth), width, depth, height, rotation: 0, hole,
} as unknown as WorkplaneShape);

/** What the editor writes for an STL export of these shapes, read back (Y-up again). */
async function stlMeshOf(shapes: WorkplaneShape[]): Promise<MeshData> {
  const { visible } = visibleExportShapes(shapes);
  const { solids, meshes, cut } = await exportBodiesWithLooseHoles(visible);
  const joined = await unionOverlappingExportMeshes(solids, meshes, cut);
  const bytes = new Uint8Array(exportMeshesToStl(joined.meshes));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const positions: number[] = [];
  for (let t = 0; t < view.getUint32(80, true); t++) {
    for (let c = 0; c < 3; c++) {
      const o = 84 + t * 50 + 12 + c * 12;
      positions.push(view.getFloat32(o, true), view.getFloat32(o + 8, true), -view.getFloat32(o + 4, true));
    }
  }
  return meshOfSoup(positions);
}

/** Volume of a closed triangle soup between two z planes, from its cross-sections (a kernel-free oracle). */
function volumeBetweenPlanes(mesh: MeshData, z0: number, z1: number, slices = 3000) {
  const section = (z: number) => {
    let twice = 0;
    for (const [i, j, k] of mesh.faces) {
      const t = [mesh.vertices[i], mesh.vertices[j], mesh.vertices[k]];
      const below = t.filter((p) => p[2] < z).length;
      if (below === 0 || below === 3) continue;
      const hits: [number, number][] = [];
      for (let e = 0; e < 3; e++) {
        const p = t[e], q = t[(e + 1) % 3];
        if ((p[2] < z) !== (q[2] < z)) { const s = (z - p[2]) / (q[2] - p[2]); hits.push([p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1])]); }
      }
      const ux = t[1][0] - t[0][0], uy = t[1][1] - t[0][1], uz = t[1][2] - t[0][2], vx = t[2][0] - t[0][0], vy = t[2][1] - t[0][1], vz = t[2][2] - t[0][2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz;
      let [p, q] = hits;
      if ((q[0] - p[0]) * -ny + (q[1] - p[1]) * nx < 0) [p, q] = [q, p];
      twice += p[0] * q[1] - q[0] * p[1];
    }
    return twice / 2;
  };
  let sum = 0;
  for (let n = 0; n < slices; n++) sum += section(z0 + ((n + 0.5) * (z1 - z0)) / slices);
  return (sum * (z1 - z0)) / slices;
}

describe("the geometry kernel is pinned (docs/MANIFOLD-KERNEL.md)", () => {
  it("manifold-3d is 3.3.2 exactly, in package.json, the lock file and node_modules", () => {
    const manifest = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
    expect(manifest.dependencies["manifold-3d"]).toBe("3.3.2");
    const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as { packages: Record<string, { version: string }> };
    expect(lock.packages["node_modules/manifold-3d"].version).toBe("3.3.2");
    const installed = JSON.parse(readFileSync("node_modules/manifold-3d/package.json", "utf8")) as { version: string };
    expect(installed.version).toBe("3.3.2");
  });

  it("the files the app serves (apps/web/public/manifold.js and .wasm) are the pinned package's own, byte for byte", () => {
    const digest = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
    for (const file of ["manifold.js", "manifold.wasm"]) {
      expect(digest(`apps/web/public/${file}`), file).toBe(digest(`node_modules/manifold-3d/${file}`));
    }
  });
});

describe("a ledge strip with long colinear sliver triangles (an excerpt of the East Exterior wall)", () => {
  const strip = fixture<Soup & { triangles: number }>("ledge-strip.json.gz");
  const source = meshOfSoup(strip.positions);
  const placed = () => bodyFromWorldSoup("strip", strip.positions);

  it("is placed exactly where its triangles are", () => {
    const mesh = meshForShape(placed());
    const a = measure(mesh), b = measure(source);
    expect(mesh.faces.length).toBe(strip.triangles);
    expect(Math.abs(a.volume - b.volume) / b.volume).toBeLessThan(1e-5);
  });

  it("goes through the kernel unchanged: volume and area (ingestion fidelity)", () => {
    const solid = manifoldFromMeshData(runtime, source);
    const reference = measure(source);
    expect(solid.status()).toBe("NoError");
    // Manifold 3.4.1 and later lose 252 mm3 (4.8 %) of this 5,273 mm3 strip and add 2,153 mm2.
    expect(Math.abs(solid.volume() - reference.volume) / reference.volume).toBeLessThan(1e-6);
    expect(Math.abs(solid.surfaceArea() - reference.area) / reference.area).toBeLessThan(1e-6);
    solid.delete();
  });

  it("grouped with a solid that is nowhere near it, keeps its volume and area, and its parts by name", async () => {
    const body = placed();
    const cube = box("cube", -308, -200, 20, 20, 20, 0);
    const result = await buildGroupedShapeFromSelection([body, cube], 250_000);
    expect(result.group).toBeTruthy();
    expect(result.quality?.path).toBe("kernel-union");
    const reference = measure(source);
    const grouped = measure(meshForShape(result.group!));
    expect(Math.abs(grouped.volume - (reference.volume + 8000)) / (reference.volume + 8000)).toBeLessThan(1e-5);
    expect(Math.abs(grouped.area - (reference.area + 2400)) / (reference.area + 2400)).toBeLessThan(1e-5);
    expect(result.group!.groupedShapes?.map((part) => part.name)).toEqual(["strip", "cube"]);
    expect(result.group!.groupedShapes?.every((part) => !part.hole)).toBe(true);
  });

  it("trimmed by two Boolean holes that cut across it, keeps exactly what lies between them", async () => {
    const lo = Math.min(...source.vertices.map((v) => v[2])), hi = Math.max(...source.vertices.map((v) => v[2]));
    const [cut0, cut1] = [lo + 60, hi - 90];
    const cx = (Math.min(...source.vertices.map((v) => v[0])) + Math.max(...source.vertices.map((v) => v[0]))) / 2;
    const holeA = box("hole-a", cx, (lo - 20 + cut0) / 2, 40, cut0 - lo + 20, 60, 90, true);
    const holeB = box("hole-b", cx, (cut1 + hi + 20) / 2, 40, hi + 20 - cut1, 60, 90, true);
    const result = await buildGroupedShapeFromSelection([placed(), holeA, holeB], 250_000);
    expect(result.group).toBeTruthy();
    expect(result.quality?.path).toBe("kernel-cut");
    const kept = measure(meshForShape(result.group!)).volume;
    const expected = volumeBetweenPlanes(source, cut0, cut1);
    // Manifold 3.5.x: 3 to 5 % too little, over the whole kept stretch.
    expect(Math.abs(kept - expected) / expected).toBeLessThan(2e-4);
  });

  it("exports the same fabrication geometry grouped as ungrouped, through the production STL path", async () => {
    const body = placed();
    const cube = box("cube", -308, -200, 20, 20, 20, 0);
    const group = (await buildGroupedShapeFromSelection([body, cube], 250_000)).group!;
    const ungrouped = measure(await stlMeshOf([body, cube]));
    const grouped = measure(await stlMeshOf([group]));
    // The STL holds float32 numbers: parts in a million, not exactness.
    expect(Math.abs(grouped.volume - ungrouped.volume) / ungrouped.volume).toBeLessThan(2e-5);
    expect(Math.abs(grouped.area - ungrouped.area) / ungrouped.area).toBeLessThan(2e-5);
    const reference = measure(source);
    expect(Math.abs(ungrouped.volume - (reference.volume + 8000)) / ungrouped.volume).toBeLessThan(2e-5);
  });
});

describe("a Foshay assembly body with non-manifold edges (three edges each shared by four triangles)", () => {
  const data = fixture<{ importedMesh: { positions: number[]; baseWidth: number; baseDepth: number; baseHeight: number; triangleCount: number; sourceFormat: string }; shape: Record<string, number> }>("foshay-pinched-body.json.gz");
  const body = () => ({
    id: "pinched", name: "Pinched", kind: "mesh", color: "#2f9bd8", size: 125, rotation: 0, ...data.shape, importedMesh: data.importedMesh,
  }) as unknown as WorkplaneShape;

  it("is not made much worse by the kernel, and not by grouping it with a solid beside it (KNOWN LIMITATION: 1.4 % under 3.3.2, was +116 % under 3.5.5)", async () => {
    const source = measure(meshForShape(body()));
    const solid = manifoldFromMeshData(runtime, meshForShape(body()));
    // Non-manifold input has no single right answer, and 3.3.2 still moves its volume by 1.4 %: a fidelity guard is a deferred initiative (docs/DEFERRED-WORK.md).
    expect(Math.abs(solid.volume() - source.volume) / source.volume).toBeLessThan(0.02);
    solid.delete();
    const cube = box("cube", -30, 142.5, 20, 20, 20, 35.33);
    const result = await buildGroupedShapeFromSelection([body(), cube], 250_000);
    expect(result.group).toBeTruthy();
    const grouped = measure(meshForShape(result.group!)).volume;
    expect(Math.abs(grouped - (source.volume + 8000)) / (source.volume + 8000)).toBeLessThan(0.02);
  });
});
