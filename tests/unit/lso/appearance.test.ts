/* How a linked copy looks: see-through bodies stay see-through, and one solid colour stays one colour when redrawn. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createShapeObject, publicationBuilder, syncShapeObjectAppearance } from "@/components/workplane/viewportShapeObjects";
import { compilePublication } from "@/lib/lso/compile";
import { linkedExportFaceColors } from "@/lib/lso/exportColors";
import { meshForShape } from "@/lib/editorMeshCore";
import { forgetLinkStatuses, linkWarningUniforms, setLinkStatus, withoutLinkWarnings } from "@/lib/lso/warnings";
import { readVersion, writeVersion } from "@/lib/lso/publication";
import type { WorkplaneShape } from "@/types/layerling";
import { linkedMissingGeometry, linkedUnchecked } from "@/lib/lso/exportGate";
import { DOC_B, instance, linkOf, version } from "./fixtures";

const box = (patch: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id: "box", name: "Box", kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, width: 10, depth: 8, height: 6, size: 10, rotation: 0, ...patch }) as WorkplaneShape;
const compile = (shapes: WorkplaneShape[]) => compilePublication({ shapes, documentId: DOC_B, revisionId: "00000000-0000-4000-8000-000000000001", designContentHash: "a".repeat(64), algorithm: "test" }, publicationBuilder);

/** For every drawn triangle: whether it is see-through, and whether it takes its colour from the source. */
function drawn(object: THREE.Object3D) {
  const found: { seeThrough: boolean; own: boolean }[] = [];
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
    const materials = (Array.isArray(node.material) ? node.material : [node.material]) as THREE.MeshStandardMaterial[];
    const total = node.geometry.getAttribute("position").count;
    const groups = Array.isArray(node.material) ? node.geometry.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const group of groups) {
      const material = materials[group.materialIndex ?? 0];
      for (let at = group.start; at < group.start + group.count; at += 3) found.push({ seeThrough: material.transparent && material.opacity < 1, own: material.vertexColors });
    }
  });
  return found;
}
const draw = (shape: WorkplaneShape) => createShapeObject(shape, false, undefined, false);

describe("a linked copy's appearance", () => {
  it("keeps a see-through body see-through and the others solid, also after writing, reading and linking again", async () => {
    const published = await compile([box(), box({ id: "glass", x: 30, color: "#0098c7", transparent: true })]);
    expect(published.bodies.map((body) => Boolean(body.transparent))).toEqual([false, true]);
    const stored = await writeVersion(published);
    const read = await readVersion(JSON.parse(JSON.stringify(stored.manifest)), stored.geometry, stored.appearance);
    const looks = drawn(draw(instance(read)));
    expect(looks.map((entry) => entry.seeThrough)).toEqual([...Array(12).fill(false), ...Array(12).fill(true)]);
    // A link of this link says the same.
    const again = await compile([instance(read)]);
    expect(again.bodies.map((body) => Boolean(body.transparent))).toEqual([false, true]);
  });

  it("is different content when only the see-through-ness differs, and unchanged content for solid bodies", async () => {
    const solid = await compile([box()]);
    expect((await compile([box({ transparent: true })])).publishedContentHash).not.toBe(solid.publishedContentHash);
    expect((await compile([box({ transparent: false })])).publishedContentHash).toBe(solid.publishedContentHash);
  });

  it.each([["the source's colours", true], ["one solid colour", false]])("keeps %s when the view redraws its material", async (_name, multicolor) => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2] }, { at: [4, 0, 0], size: [2, 2, 2], color: "#0098c7" }]);
    const shape = instance(accepted, { multicolor, color: "#123456" });
    const object = draw(shape);
    expect(drawn(object).every((entry) => entry.own === multicolor)).toBe(true);
    syncShapeObjectAppearance(object, shape, true, true);
    expect(drawn(object).every((entry) => entry.own === multicolor)).toBe(true);
  });
});

describe("the warning look", () => {
  const hatched = (object: THREE.Object3D) => {
    const found = new Set<boolean>();
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.userData.shapeSurface) return;
      const materials = (Array.isArray(node.material) ? node.material : [node.material]) as THREE.Material[];
      const groups = Array.isArray(node.material) ? node.geometry.groups : [{ materialIndex: 0 }];
      for (const group of groups) found.add(Boolean(materials[group.materialIndex ?? 0].userData.linkWarning));
    });
    return [...found].sort();
  };

  it.each([["the source's colours", true], ["one solid colour", false]])("is worn by a link that cannot be found, in %s, and taken off when it is back", async (_name, multicolor) => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2] }]);
    const shape = instance(accepted, { multicolor });
    try {
      for (const [status, expected] of [["missing", true], ["available", false], ["ambiguous", true], ["divergent", false], ["unreadable", true], ["unavailable", false]] as const) {
        setLinkStatus(linkOf(accepted), status);
        expect(hatched(draw(shape)), status).toEqual([expected]);
      }
    } finally {
      forgetLinkStatuses();
    }
    expect(hatched(draw(shape))).toEqual([false]);
  });

  it("is worn only by the body whose colours were never published", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2] }, { at: [4, 0, 0], size: [2, 2, 2], appearance: "unavailable" }]);
    expect(hatched(draw(instance(accepted)))).toEqual([false, true]);
  });

  it("reaches neither a publication nor an export, and pictures are taken without it", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2] }]);
    const shape = instance(accepted);
    const plain = await compile([shape]);
    const colours = linkedExportFaceColors(meshForShape(shape), shape);
    setLinkStatus(linkOf(accepted), "missing");
    try {
      expect((await compile([shape])).publishedContentHash).toBe(plain.publishedContentHash);
      expect(linkedExportFaceColors(meshForShape(shape), shape)).toEqual(colours);
    } finally {
      forgetLinkStatuses();
    }
    expect(withoutLinkWarnings(() => linkWarningUniforms.uLinkWarning.value)).toBe(0);
    expect(linkWarningUniforms.uLinkWarning.value).toBe(1);
  });
});

describe("a linked object whose shape was never all published", () => {
  const meshes = (object: THREE.Object3D) => {
    const found: THREE.Mesh[] = [];
    object.traverse((node) => { if (node instanceof THREE.Mesh && node.userData.shapeSurface) found.push(node); });
    return found;
  };
  const hatched = (mesh: THREE.Mesh) => {
    const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.Material[];
    const groups = Array.isArray(mesh.material) ? mesh.geometry.groups : [{ materialIndex: 0, count: 1 }];
    return groups.filter((group) => group.count > 0).map((group) => Boolean(materials[group.materialIndex ?? 0].userData.linkWarning));
  };

  it.each([["the source's colours", true], ["one solid colour", false]])("is hatched as a whole, in %s, when one body's shape is missing", async (_name, multicolor) => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2] }, { at: [4, 0, 0], size: [2, 2, 2], geometry: "unavailable" }]);
    const [mesh] = meshes(draw(instance(accepted, { multicolor })));
    expect(hatched(mesh).every(Boolean)).toBe(true);
  });

  it("shows a marker on its origin when none of its shape is there, which no publication takes", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2], geometry: "unavailable" }]);
    const nothing = new (accepted.constructor as typeof import("@/lib/lso/types").PublishedVersion)(
      { ...accepted.record(), bodies: [{ ...accepted.bodies[0], vertexCount: 0 }] }, { positions: new Float32Array(), normals: new Float32Array() }, new Float32Array(),
    );
    const shape = instance(nothing, { origin: [7, 0, 3] });
    const object = draw(shape);
    const [marker] = meshes(object);
    expect([marker.geometry.type, marker.userData.notContent, (marker.material as THREE.Material).userData.linkWarning]).toEqual(["OctahedronGeometry", true, true]);
    // Still a marker after the view redraws its material.
    syncShapeObjectAppearance(object, shape, true, true);
    expect((meshes(object)[0].material as THREE.Material).userData.linkWarning).toBe(true);
    const published = await compile([shape, box({ x: 40 })]);
    expect(published.bodies.map((body) => [body.vertexCount, body.geometry])).toEqual([[0, "unavailable"], [36, "ok"]]);
    expect(linkedMissingGeometry([shape])).toEqual([shape.name]);
  });

  it("an empty document's placeholder is no body of the document that links it", async () => {
    const empty = await version([]);
    const published = await compile([instance(empty), box({ x: 40 })]);
    expect(published.vertexCount).toBe(36);
  });

  it("is named to an export by its source's file name", async () => {
    const accepted = await version([{ at: [0, 0, 0], size: [2, 2, 2] }]);
    const shape = instance(accepted, { name: "Instance 3" });
    setLinkStatus(linkOf(accepted), "missing");
    try {
      expect(linkedUnchecked([shape], { [linkOf(accepted)]: { relativePath: "Links/Window.hly" } })).toEqual(["Window"]);
      expect(linkedUnchecked([shape])).toEqual(["Instance 3"]);
    } finally {
      forgetLinkStatuses();
    }
  });
});
