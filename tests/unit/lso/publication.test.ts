/**
 * RESEARCH (LSO): compiling a published representation from real assemblies. LSO_FILES names disposable designs; each big
 * top-level assembly is treated as a source document of its own. Skipped without files (the small cases always run).
 */
import { appendFileSync, readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { createShapeObject } from "@/components/workplane/viewportShapeObjects";
import { disposeObject } from "@/components/workplane/ViewportOverlays";
import { linkedInstance, publicationMesh, publishedColours } from "@/lib/lso/linked";
import { compilePublication, decodePublication, encodePublication, type ShapeBuilder } from "@/lib/lso/publication";
import { importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { loadTextFonts } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, startKernel } from "../groupIntegrity/support";

const builder: ShapeBuilder = { create: (shape) => createShapeObject(shape, false, undefined, false), dispose: disposeObject };
const surfaces = (shape: WorkplaneShape) => {
  const object = builder.create(shape);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3();
  let meshes = 0;
  object.traverse((node) => {
    if (node instanceof THREE.Mesh && node.userData.shapeSurface) { box.expandByObject(node, true); meshes += 1; }
  });
  return { box, meshes, object };
};

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
  await loadTextFonts();
}, 300_000);

describe("a compiled representation", () => {
  it("keeps what the source shows: hidden objects and holes left out, mirrors wound outward, instances in the same place", () => {
    const shapes = [
      primitive("a", "box", { color: "#ff0000", width: 20, depth: 10, height: 8, x: 30 }),
      primitive("b", "cylinder", { color: "#00ff00", x: -20, rotation: 30, mirrorX: true }),
      primitive("hidden", "box", { hidden: true, x: 500 }),
      primitive("hole", "box", { hole: true, x: 500 }),
    ] as WorkplaneShape[];
    const publication = compilePublication(shapes, builder);
    expect(publication.bodies.map((body) => body.name)).toEqual(["a", "b"]);
    const expected = new THREE.Box3();
    for (const shape of shapes.slice(0, 2)) expected.union(surfaces(shape).box);
    const size = expected.getSize(new THREE.Vector3());
    for (const [got, want] of [[publication.width, size.x], [publication.height, size.y], [publication.depth, size.z]]) expect(got).toBeCloseTo(want, 4);
    // Outward winding everywhere: the signed volume of a closed soup is positive.
    let volume = 0;
    const p = publication.positions;
    for (let at = 0; at < p.length; at += 9) volume += new THREE.Vector3(p[at], p[at + 1], p[at + 2]).dot(new THREE.Vector3(p[at + 3], p[at + 4], p[at + 5]).cross(new THREE.Vector3(p[at + 6], p[at + 7], p[at + 8]))) / 6;
    const mirroredOnly = compilePublication([shapes[1]], builder);
    let mirrored = 0;
    const q = mirroredOnly.positions;
    for (let at = 0; at < q.length; at += 9) mirrored += new THREE.Vector3(q[at], q[at + 1], q[at + 2]).dot(new THREE.Vector3(q[at + 3], q[at + 4], q[at + 5]).cross(new THREE.Vector3(q[at + 6], q[at + 7], q[at + 8]))) / 6;
    expect(mirrored).toBeGreaterThan(0);
    expect(volume).toBeGreaterThan(0);
    const back = decodePublication(encodePublication(publication));
    expect(back).toEqual(publication);
    const instance = linkedInstance(back, { id: "i", name: "i", x: publication.origin.x, z: publication.origin.z });
    const shown = surfaces(instance).box;
    for (const axis of ["x", "y", "z"] as const) {
      expect(shown.min[axis]).toBeCloseTo(expected.min[axis], 3);
      expect(shown.max[axis]).toBeCloseTo(expected.max[axis], 3);
    }
  });

  it("is shared by its instances: one mesh, one geometry; scale and solid colour change no data", () => {
    const publication = compilePublication([primitive("a", "box", { color: "#ff0000" }) as WorkplaneShape], builder);
    const one = linkedInstance(publication, { id: "1", name: "1", x: 0, z: 0 });
    const two = linkedInstance(publication, { id: "2", name: "2", x: 100, z: 0, scale: 0.5 });
    expect(two.importedMesh).toBe(one.importedMesh);
    expect(publishedColours(publicationMesh(publication))).toBe(publication.colors);
    const geometryOf = (shape: WorkplaneShape) => {
      let found: THREE.BufferGeometry | null = null;
      surfaces(shape).object.traverse((node) => { if (node instanceof THREE.Mesh && node.userData.shapeSurface) found = node.geometry; });
      return found as unknown as THREE.BufferGeometry;
    };
    expect(geometryOf(two)).toBe(geometryOf(one));
    expect(geometryOf(one).getAttribute("color")).toBeDefined();
    const plain = geometryOf({ ...one, id: "3", multicolor: false });
    expect(plain.getAttribute("color")).toBeUndefined();
    expect(plain.getAttribute("position")).toBe(geometryOf(one).getAttribute("position"));
    expect(surfaces(two).box.getSize(new THREE.Vector3()).x).toBeCloseTo(publication.width / 2, 4);
  });

  it.skipIf(!process.env.LSO_FILES)("compiles each big assembly of real designs", async () => {
    for (const file of process.env.LSO_FILES!.split(",")) {
      const read = readFileSync(file);
      const project = await importLylProject(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
      const count = (shape: WorkplaneShape): number => 1 + (shape.groupedShapes ?? []).reduce((n, child) => n + count(child), 0);
      for (const root of project.shapes.filter((shape) => shape.importedMesh && count(shape) >= 100)) {
        const start = performance.now();
        const publication = compilePublication([root], builder);
        const compileMs = performance.now() - start;
        const bytes = encodePublication(publication);
        const t = performance.now();
        const back = decodePublication(bytes);
        const decodeMs = performance.now() - t;
        const t2 = performance.now();
        publicationMesh(back);
        const meshMs = performance.now() - t2;
        const colours = new Set<string>();
        for (let at = 0; at < publication.colors.length; at += 3) colours.add(publication.colors.slice(at, at + 3).join(","));
        const want = surfaces(root).box.getSize(new THREE.Vector3());
        expect(publication.width).toBeCloseTo(want.x, 2);
        expect(publication.height).toBeCloseTo(want.y, 2);
        const row = { file: file.split("/").pop(), assembly: root.name, sourceObjects: count(root), multicolor: Boolean(root.multicolor), triangles: publication.positions.length / 9,
          colours: colours.size, compileMs: Math.round(compileMs), fileMB: +(bytes.byteLength / 1048576).toFixed(1), deflatedMB: +(deflateSync(bytes).byteLength / 1048576).toFixed(2),
          gpuMB: +((publication.positions.length * 4 + publication.normals.length * 4 + publication.colors.length) / 1048576).toFixed(1), decodeMs: Math.round(decodeMs), meshMs: Math.round(meshMs) };
        console.log("LSOPUB", JSON.stringify(row));
        if (process.env.LSO_OUT) appendFileSync(process.env.LSO_OUT, JSON.stringify(row) + "\n");
      }
    }
  }, 1_800_000);
});
