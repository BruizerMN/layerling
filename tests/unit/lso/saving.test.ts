/** What linked objects put into a `.hly` package: written, pruned, read back, published, and refused when it cannot be right. */
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportForLayerling } from "@/lib/layerlingExport";
import { compilePublication } from "@/lib/lso/compile";
import { LINKED_FEATURE } from "@/lib/lso/stored";
import { withLinkedVersion } from "@/lib/lso/replace";
import { exportLylProject, importLylProject, readLinkedFile, type LylProjectExportInput } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { DOC_A, instance, linkOf, MASTER, version } from "./fixtures";

const box = (patch: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id: "box", name: "Box", kind: "box", color: "#d41721", x: 30, z: 0, elevation: 0, width: 10, depth: 10, height: 10, size: 10, rotation: 0, ...patch }) as WorkplaneShape;
const identity = { documentId: MASTER, revisionId: "00000000-0000-4000-8000-0000000000a1" };
const input = (shapes: WorkplaneShape[], patch: Partial<LylProjectExportInput> = {}): LylProjectExportInput => ({
  identity: "hundchen", fileIdentity: identity, projectName: "Linked", createdAt: 1, modifiedAt: 2, shapes, assets: [],
  workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, ...patch,
});
const open = (bytes: Uint8Array) => {
  const files = unzipSync(bytes);
  return { files, project: JSON.parse(strFromU8(files["project.json"])) };
};
const assets = (bytes: Uint8Array) => open(bytes).project.assets.map((asset: { kind: string }) => asset.kind).filter((kind: string) => kind.startsWith("compiled")).sort();
const rewrite = (bytes: Uint8Array, change: (files: Record<string, Uint8Array>, project: any) => void) => {
  const { files, project } = open(bytes);
  change(files, project);
  files["project.json"] = strToU8(JSON.stringify(project));
  return zipSync(files);
};
const v1 = () => version([{ at: [0, 0, 0], size: [10, 20, 4] }, { at: [20, 0, 0], size: [5, 5, 5], color: "#0098c7" }]);
const v2 = () => version([{ at: [0, 0, 0], size: [12, 20, 4] }], { revision: 2 });

describe("saving linked objects", () => {
  it("leaves a document without any exactly as it was", async () => {
    const { project, files } = open(await exportLylProject(input([box()])));
    expect(project.requiredFeatures).toEqual([]);
    expect(Object.keys(project)).not.toContain("linkedVersions");
    expect(Object.keys(project)).not.toContain("links");
    expect(Object.keys(files).filter((path) => path.startsWith("published/"))).toEqual([]);
  });

  it("comes back the same, with one version shared by its instances", async () => {
    const accepted = await v1();
    const shapes = [instance(accepted, { id: "a", origin: [1, 2, 3], rotation: 30, scale: 2 }), instance(accepted, { id: "b", multicolor: false, color: "#123456", mirrorX: true, locked: true }), box()];
    const link = linkOf(accepted);
    const hints = { [link]: { relativePath: "../Window.hly" }, unused: { relativePath: "gone.hly" } };
    const saved = await exportLylProject(input(shapes, { linkHints: hints, linkUpdateMode: "manual" }));
    const { project } = open(saved);
    expect(project.requiredFeatures).toEqual([LINKED_FEATURE]);
    expect(project.links).toEqual({ [link]: { ...hints[link], documentId: DOC_A } });
    expect(assets(saved)).toEqual(["compiled-appearance", "compiled-geometry"]);

    const restored = await importLylProject(saved, { accept: "native" });
    const [a, b] = restored.shapes;
    expect(a.linked!.version).toBe(b.linked!.version);
    expect(a.linked!.version.record()).toEqual(accepted.record());
    expect(a.linked!.version.geometry).toEqual(accepted.geometry);
    expect(a.linked!.version.appearance).toEqual(accepted.appearance);
    for (const [now, was] of [[a, shapes[0]], [b, shapes[1]]]) {
      for (const key of ["id", "kind", "x", "z", "elevation", "width", "depth", "height", "rotation", "mirrorX", "multicolor", "color", "locked"] as const) expect(now[key], key).toEqual(was[key]);
      expect(now.linked!.scale).toBe(was.linked!.scale);
    }
    expect(restored.linkHints).toEqual({ [link]: hints[link] });
    expect([a.linked!.link, b.linked!.link]).toEqual([link, link]);
    expect(restored.linkUpdateMode).toBe("manual");
  });

  it("keeps two links to copies of one document apart, sharing identical geometry", async () => {
    const red = await version([{ at: [0, 0, 0], size: [8, 8, 8], color: "#ff0000" }]);
    const recoloured = await version([{ at: [0, 0, 0], size: [8, 8, 8], color: "#0000ff" }], { revision: 2 });
    const shapes = [instance(red, { id: "a", link: "first" }), instance(recoloured, { id: "b", link: "second" })];
    const saved = await exportLylProject(input(shapes, { linkHints: { first: { relativePath: "A.hly" }, second: { relativePath: "B.hly" } } }));
    expect(open(saved).project.links).toEqual({ first: { relativePath: "A.hly", documentId: DOC_A }, second: { relativePath: "B.hly", documentId: DOC_A } });
    expect(assets(saved)).toEqual(["compiled-appearance", "compiled-appearance", "compiled-geometry"]);
    const restored = await importLylProject(saved);
    expect(restored.shapes.map((shape) => [shape.linked!.link, shape.linked!.version.revisionId])).toEqual([["first", red.revisionId], ["second", recoloured.revisionId]]);
  });

  it("writes only the versions the saved states use, and writes an older one again after Undo", async () => {
    const [old, next] = [await v1(), await v2()];
    const before = [instance(old, { id: "a" })];
    const after = withLinkedVersion(before, linkOf(old), next);
    const table = async (shapes: WorkplaneShape[]) => Object.values(open(await exportLylProject(input(shapes))).project.linkedVersions as Record<string, { revisionId: string }>).map((entry) => entry.revisionId);
    expect(await table(after)).toEqual([next.revisionId]);
    expect(await table(before)).toEqual([old.revisionId]);
    expect((await importLylProject(await exportLylProject(input(before)))).shapes[0].linked!.version.revisionId).toBe(old.revisionId);
  });

  it("stores one geometry for two versions that differ only in colour", async () => {
    const red = await version([{ at: [0, 0, 0], size: [2, 2, 2], color: "#ff0000" }]);
    const blue = await version([{ at: [0, 0, 0], size: [2, 2, 2], color: "#0000ff" }], { documentId: "33333333-3333-4333-8333-333333333333" });
    expect(assets(await exportLylProject(input([instance(red), instance(blue)])))).toEqual(["compiled-appearance", "compiled-appearance", "compiled-geometry"]);
  });

  it("is refused outside Hundchen's own format", async () => {
    const shape = instance(await v1());
    await expect(exportForLayerling(input([shape]))).rejects.toThrow();
    await expect(exportLylProject(input([shape], { identity: "layerling" }))).rejects.toThrow(/Hundchen/);
  });

  it.each([
    ["does not say it holds linked objects", (_f: Record<string, Uint8Array>, p: any) => { p.requiredFeatures = []; }],
    ["does not say which linked file an object belongs to", (_f: Record<string, Uint8Array>, p: any) => { p.links = {}; }],
    ["names a version it does not describe", (_f: Record<string, Uint8Array>, p: any) => { p.linkedVersions = {}; }],
    ["has lost its colour asset", (f: Record<string, Uint8Array>, p: any) => { delete f[p.assets.find((a: any) => a.kind === "compiled-appearance").path]; }],
    ["has altered geometry", (f: Record<string, Uint8Array>, p: any) => { const path = p.assets.find((a: any) => a.kind === "compiled-geometry").path; f[path] = f[path].map((byte, i) => (i === 40 ? byte ^ 1 : byte)); }],
    ["asks for a feature nobody has", (_f: Record<string, Uint8Array>, p: any) => { p.requiredFeatures = [LINKED_FEATURE, "linked-objects-9"]; }],
  ])("is not opened when the file %s", async (_name, change) => {
    const saved = await exportLylProject(input([instance(await v1())]));
    await expect(importLylProject(rewrite(saved, change as never))).rejects.toThrow();
  });

  it("keeps the ancestry the host gave", async () => {
    const ancestors = ["00000000-0000-4000-8000-0000000000a0"];
    const saved = await exportLylProject(input([box()], { fileIdentity: { ...identity, ancestors } }));
    expect((await importLylProject(saved)).fileIdentity).toEqual({ ...identity, ancestors });
  });
});

describe("a document's own publication", () => {
  const compile = (shapes: WorkplaneShape[]) => compilePublication({ shapes, documentId: MASTER, revisionId: identity.revisionId, designContentHash: "0".repeat(64), algorithm: "test" }, publicationBuilder);
  const published = async (shapes: WorkplaneShape[], patch: Partial<LylProjectExportInput> = {}) => exportLylProject(input(shapes, { publication: await compile(shapes), ...patch }));

  it("is read from the file, under the file's identity and ancestry", async () => {
    const ancestors = ["00000000-0000-4000-8000-0000000000a0"];
    const content = await readLinkedFile(await published([box(), instance(await v1())], { fileIdentity: { ...identity, ancestors } }));
    if (content.status !== "ok") throw new Error("unavailable");
    expect([content.version.documentId, content.version.revisionId, content.version.ancestors]).toEqual([MASTER, identity.revisionId, ancestors]);
    // The box, and the two bodies of the linked object inside, each on its own.
    expect(content.version.bodies).toHaveLength(3);
    expect(content.version.dependencies.map((entry) => entry.documentId)).toEqual([DOC_A]);
  });

  it("has the same design hash after the document is opened and saved again, under any identity", async () => {
    const shapes = [box(), box({ id: "g", kind: "cylinder", x: -30 }), instance(await v1())];
    const first = await published(shapes);
    const reopened = await importLylProject(first);
    const again = await published(reopened.shapes, { fileIdentity: { documentId: DOC_A, revisionId: "00000000-0000-4000-8000-0000000000b1" } });
    const hash = (bytes: Uint8Array) => JSON.parse(strFromU8(unzipSync(bytes)["published/manifest.json"])).designContentHash;
    expect(hash(again)).toBe(hash(first));
    expect(hash(await published([box({ name: "Renamed" }), ...shapes.slice(1)]))).not.toBe(hash(first));
  });

  it("counts a linked object by what it shows, not by which file it came from", async () => {
    const content = [{ at: [0, 0, 0] as [number, number, number], size: [2, 2, 2] as [number, number, number] }];
    const hash = async (documentId: string, revision: number) => JSON.parse(strFromU8(unzipSync(await published([instance(await version(content, { documentId, revision }), { id: "l" })]))["published/manifest.json"])).designContentHash;
    expect(await hash("33333333-3333-4333-8333-333333333333", 7)).toBe(await hash(DOC_A, 1));
  });

  it("is read again when only the current state is opened", async () => {
    const restored = await importLylProject(await published([instance(await v1())]), { currentStateOnly: true });
    expect(restored.shapes[0].linked).toBeDefined();
  });

  it("counts as none when it is missing, or belongs to another save or design", async () => {
    const saved = await published([box()]);
    expect((await readLinkedFile(await exportLylProject(input([box()])))).status).toBe("unavailable");
    const edited = rewrite(saved, (_files, project) => { project.states[0].nodes[0].definition.color = "#000000"; });
    expect((await readLinkedFile(edited)).status).toBe("unavailable");
    const resaved = rewrite(saved, (_files, project) => { project.revisionId = "00000000-0000-4000-8000-0000000000c1"; });
    expect((await readLinkedFile(resaved)).status).toBe("unavailable");
  });

  it("does not stop the document itself from opening", async () => {
    const restored = await importLylProject(await published([box()]), { accept: "native" });
    expect(restored.shapes.map((shape) => shape.id)).toEqual(["box"]);
  });
});
