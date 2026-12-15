/** What a document publishes is what it displays, in its own frame. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createShapeObject, publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { compilePublication } from "@/lib/lso/compile";
import { publishedContentHash, readVersion, writeVersion } from "@/lib/lso/publication";
import manifoldModule from "manifold-3d";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";
import { DOC_A, DOC_B, instance, version } from "./fixtures";

const box = (patch: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id: "box", name: "Box", kind: "box", color: "#d41721", x: 10, z: 5, elevation: 0, width: 10, depth: 8, height: 6, size: 10, rotation: 0, ...patch }) as WorkplaneShape;
const compile = (shapes: WorkplaneShape[], patch: Partial<{ documentId: string; revisionId: string; designContentHash: string }> = {}) =>
  compilePublication({ shapes, documentId: DOC_B, revisionId: "00000000-0000-4000-8000-000000000001", designContentHash: "a".repeat(64), algorithm: "test", ...patch }, publicationBuilder);

const corner = new THREE.Vector3();
/** Every drawn corner with the colour it is drawn in. */
function seen(shapes: WorkplaneShape[]) {
  const out = new Set<string>();
  const round = (value: number) => (Math.round(value * 1e3) / 1e3 || 0).toFixed(3);
  for (const shape of shapes.filter((entry) => !entry.hidden)) {
    const object = createShapeObject(shape, false, undefined, false);
    object.updateMatrixWorld(true);
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
      const position = node.geometry.getAttribute("position") as THREE.BufferAttribute;
      const colors = node.geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
      const materials = (Array.isArray(node.material) ? node.material : [node.material]) as THREE.MeshStandardMaterial[];
      const indexed = node.geometry.index;
      for (let at = 0; at < (indexed ? indexed.count : position.count); at += 1) {
        const vertex = indexed ? indexed.getX(at) : at;
        const group = materials.length > 1 ? node.geometry.groups.find((entry) => at >= entry.start && at < entry.start + entry.count) : undefined;
        const material = materials[group?.materialIndex ?? 0];
        corner.fromBufferAttribute(position, vertex).applyMatrix4(node.matrixWorld);
        const color = material.vertexColors && colors ? new THREE.Color(colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex)) : material.color;
        out.add([...corner.toArray().map(round), color.getHexString()].join(" "));
      }
    });
  }
  return [...out].sort();
}

const shapes = () => [
  box(),
  box({ id: "turned", name: "Turned", kind: "cylinder", color: "#0098c7", x: -20, z: -3, elevation: 4, rotation: 30, rotationX: 20 }),
  box({ id: "mirrored", name: "Mirrored", kind: "wedge", color: "#6e2786", x: 0, z: 30, mirrorX: true, rotation: 15 }),
];

describe("a publication", () => {
  it("shows, through an instance standing at the origin, what the document itself shows", async () => {
    const published = await compile(shapes());
    expect(seen([instance(published)])).toEqual(seen(shapes()));
    expect(published.bodies.map((body) => [body.name, body.geometry, body.appearance])).toEqual([["Box", "ok", "ok"], ["Turned", "ok", "ok"], ["Mirrored", "ok", "ok"]]);
  });

  it("leaves out hidden objects, holes, reference images and rulers", async () => {
    const published = await compile([box(), box({ id: "h", hidden: true }), box({ id: "o", hole: true }), box({ id: "r", kind: "ruler" })]);
    expect(published.bodies.map((body) => body.name)).toEqual(["Box"]);
  });

  it("bakes a linked object inside it, lists what it depends on, hidden ones included, and is publishable again", async () => {
    const inner = await version([{ at: [0, 0, 0], size: [2, 2, 2] }], { documentId: DOC_A });
    const hidden = await version([{ at: [0, 0, 0], size: [1, 1, 1] }], { documentId: "33333333-3333-4333-8333-333333333333" });
    const design = [box(), instance(inner, { origin: [40, 0, 0], scale: 3 }), instance(hidden, { hidden: true })];
    const published = await compile(design);
    expect(published.bodies).toHaveLength(2);
    expect(published.dependencies.map((entry) => entry.documentId)).toEqual([DOC_A, "33333333-3333-4333-8333-333333333333"]);
    expect(seen([instance(published)])).toEqual(seen(design));
  });

  it("is the same content after a save that changes nothing visible, and different after one that does", async () => {
    const first = await compile(shapes());
    const renamed = await compile(shapes().map((shape) => ({ ...shape, id: `${shape.id}-2`, name: `${shape.name} 2`, locked: true })), { documentId: DOC_A, revisionId: "00000000-0000-4000-8000-000000000002" });
    // Names are not content either: a body's name is shown nowhere in a linked copy.
    expect(renamed.publishedContentHash).toBe(first.publishedContentHash);
    for (const change of [{ color: "#000000" }, { x: 10.001 }, { height: 6.5 }, { hole: true }]) {
      expect((await compile([box(change), ...shapes().slice(1)])).publishedContentHash, JSON.stringify(change)).not.toBe(first.publishedContentHash);
    }
  });

  it("is written and read back exactly, and refused when its bytes and its description disagree", async () => {
    const published = await compile(shapes());
    const stored = await writeVersion(published);
    const read = await readVersion(JSON.parse(JSON.stringify(stored.manifest)), stored.geometry, stored.appearance);
    expect(read.record()).toEqual(published.record());
    expect(read.geometry.positions).toEqual(published.geometry.positions);
    expect(read.appearance).toEqual(published.appearance);
    expect(await publishedContentHash(read.geometry, read.appearance, read.bodies, read.origin)).toBe(published.publishedContentHash);
    const flipped = (bytes: Uint8Array) => bytes.map((byte, index) => (index === 40 ? byte ^ 1 : byte));
    await expect(readVersion(stored.manifest, flipped(stored.geometry), stored.appearance)).rejects.toThrow(/geometry/);
    await expect(readVersion(stored.manifest, stored.geometry, flipped(stored.appearance))).rejects.toThrow(/colours/);
    await expect(readVersion({ ...stored.manifest, bodies: stored.manifest.bodies.slice(1) }, stored.geometry, stored.appearance)).rejects.toThrow(/ranges/);
  });

  it("turns into a short note, never its triangles, where shapes are compared as text", async () => {
    const published = await compile(shapes());
    expect(JSON.stringify(instance(published)).length).toBeLessThan(700);
  });
});

describe("the content hash", () => {
  it("changes when only surface colours change, as when one part of a Multicolour body is recoloured", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2] }]);
    const appearance = accepted.appearance.slice();
    appearance[0] = appearance[1] = appearance[2] = 0.5;
    expect(await publishedContentHash(accepted.geometry, accepted.appearance, accepted.bodies, accepted.origin)).toBe(accepted.publishedContentHash);
    expect(await publishedContentHash(accepted.geometry, appearance, accepted.bodies, accepted.origin)).not.toBe(accepted.publishedContentHash);
  });
});

describe("paint in a publication", () => {
  const painted = () => box({ id: "p", width: 20, depth: 20, height: 20, size: 20, x: 0, z: 0, paint: [{ mode: "circle", color: "#00ff00", size: [20, 20, 20], point: [0, 20, 0], normal: [0, 1, 0], diameter: 8 }] });

  it("is marked unavailable when the kernel that cuts it in is not there, and is exact when it is", async () => {
    // Before anything loads the kernel, the circle cannot be cut into the face.
    const without = await compile([painted()]);
    expect(without.bodies[0].appearance).toBe("unavailable");
    const runtime = await manifoldModule();
    runtime.setup();
    rememberManifoldRuntime(runtime);
    const cut = await compile([painted()]);
    expect(cut.bodies[0].appearance).toBe("ok");
    expect(seen([instance(cut)])).toEqual(seen([painted()]));
    expect(seen([instance(cut)]).some((corner) => corner.endsWith("00ff00"))).toBe(true);
  });
});
