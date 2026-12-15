/* Package Project, the engine's part: a chain of linked documents, packaged, refers to nothing outside the package. */
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject, readLinkedFile } from "@/lib/lylProject";
import { compilePublication } from "@/lib/lso/compile";
import { handlePackageEvent, PACKAGE_MAX_BYTES, type PackageEvent } from "@/lib/lso/packageHost";
import { packageReferences, packagedCopy, type PackagePlan } from "@/lib/lso/repackage";
import type { PublishedVersion } from "@/lib/lso/types";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { instance } from "./fixtures";

const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const [LEAF, MID, TOP, NEW_LEAF, NEW_MID, NEW_TOP] = ["1", "2", "3", "a", "b", "c"].map(id);
const REVISION = id("7");
const box = (patch: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id: "box", name: "Box", kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, width: 10, depth: 8, height: 6, size: 10, rotation: 0, ...patch }) as WorkplaneShape;
const HINT = { relativePath: "../Library/x.hly", absolutePath: "/Users/example/Library/x.hly", bookmark: "Ym9va21hcms=", folder: "/Users/example/Library" };

async function saved(documentId: string, shapes: WorkplaneShape[]) {
  const publication = await compilePublication({ shapes, documentId, revisionId: REVISION, designContentHash: "0".repeat(64), algorithm: "test" }, publicationBuilder);
  const links = Object.fromEntries(shapes.flatMap((shape) => (shape.linked ? [[shape.linked.link, HINT]] : [])));
  const bytes = await exportLylProject({
    identity: "hundchen", fileIdentity: { documentId, revisionId: REVISION, ancestors: [id("9")] }, writerVersion: "Hundchen Layers 0.5.0", projectId: "p", projectName: "P", createdAt: 1, modifiedAt: 1,
    shapes, history: [editorHistoryEntry(shapes, [], [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, publication, linkHints: links,
  });
  const read = await readLinkedFile(bytes);
  if (read.status !== "ok") throw new Error("unavailable");
  return { bytes, version: read.version as PublishedVersion };
}

async function chain() {
  const leaf = await saved(LEAF, [box()]);
  const mid = await saved(MID, [box({ id: "own", x: 30 }), instance(leaf.version, { id: "l", link: "to-leaf" })]);
  const top = await saved(TOP, [instance(mid.version, { id: "one", link: "to-mid" }), instance(mid.version, { id: "two", link: "to-mid", origin: [0, 0, 50] })]);
  return { leaf, mid, top };
}

const text = (bytes: Uint8Array) => Object.entries(unzipSync(bytes)).filter(([path]) => path.endsWith(".json")).map(([, data]) => strFromU8(data)).join("\n");

describe("a packaged copy", () => {
  it("says what it refers to, with what is needed to tell accepted versions apart", async () => {
    const { mid, top } = await chain();
    const found = await packageReferences(top.bytes);
    expect([found.documentId, found.references.length]).toEqual([TOP, 1]);
    expect(found.references[0]).toMatchObject({ documentId: MID, designContentHash: mid.version.designContentHash, publishedContentHash: mid.version.publishedContentHash, completeness: "gaga", algorithm: "test" });
    expect(found.references[0].dependencies.map((entry) => entry.documentId)).toEqual([LEAF]);
    expect(found.references[0].links).toEqual([{ link: "to-mid", hint: HINT }]);
  });

  it("has new identities, package-local links, no outside location, and the same content and hashes", async () => {
    const { leaf, mid, top } = await chain();
    const [reference] = (await packageReferences(top.bytes)).references;
    const [leafReference] = (await packageReferences(mid.bytes)).references;
    const revision = (digit: string) => id(digit);
    const copies = {
      leaf: await packagedCopy(leaf.bytes, { documentId: NEW_LEAF, revisionId: revision("d"), references: {} }),
      mid: await packagedCopy(mid.bytes, { documentId: NEW_MID, revisionId: revision("e"), references: { [leafReference.key]: { documentId: NEW_LEAF, revisionId: revision("d"), relativePath: "Links/leaf.hly" } } }),
      top: await packagedCopy(top.bytes, { documentId: NEW_TOP, revisionId: revision("f"), references: { [reference.key]: { documentId: NEW_MID, revisionId: revision("e"), relativePath: "Links/mid.hly" } }, dependencies: [{ documentId: LEAF, designContentHash: leaf.version.designContentHash, publishedContentHash: leaf.version.publishedContentHash, becomes: NEW_LEAF }] }),
    };
    for (const [name, original] of Object.entries({ leaf, mid, top })) {
      const copy = copies[name as keyof typeof copies];
      for (const forbidden of [LEAF, MID, TOP, "/Users/example", "Ym9va21hcms", "Library", id("9")]) expect(text(copy), `${name}: ${forbidden}`).not.toContain(forbidden);
      // It opens, its publication still matches its design, and neither hash moved.
      const read = await readLinkedFile(copy);
      if (read.status !== "ok") throw new Error(`${name} unavailable`);
      expect([read.version.designContentHash, read.version.publishedContentHash]).toEqual([original.version.designContentHash, original.version.publishedContentHash]);
      const [before, after] = [unzipSync(original.bytes), unzipSync(copy)];
      expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
      for (const path of Object.keys(before)) if (path !== "project.json" && path !== "published/manifest.json") expect(after[path], `${name} ${path}`).toEqual(before[path]);
    }
    const restored = await importLylProject(copies.top, { accept: "native" });
    expect(restored.linkUpdateMode).toBe("manual");
    expect(restored.linkHints).toEqual({ "to-mid": { relativePath: "Links/mid.hly" } });
    expect(restored.shapes.map((shape) => [shape.linked!.version.documentId, shape.linked!.version.dependencies[0].documentId])).toEqual([[NEW_MID, NEW_LEAF], [NEW_MID, NEW_LEAF]]);
  });

  it("is refused rather than left pointing outside", async () => {
    const { mid, top } = await chain();
    const [reference] = (await packageReferences(top.bytes)).references;
    const target = { documentId: NEW_MID, revisionId: REVISION, relativePath: "Links/mid.hly" };
    const plan = (patch: Partial<PackagePlan>): PackagePlan => ({ documentId: NEW_TOP, revisionId: REVISION, references: { [reference.key]: target }, ...patch });
    await expect(packagedCopy(top.bytes, plan({ references: {} }))).rejects.toThrow("No packaged document");
    await expect(packagedCopy(top.bytes, plan({}))).rejects.toThrow("further down");
    for (const relativePath of ["/Users/example/mid.hly", "../mid.hly", ""]) {
      await expect(packagedCopy(top.bytes, plan({ references: { [reference.key]: { ...target, relativePath } } }))).rejects.toThrow("not a path inside");
    }
    await expect(packagedCopy(mid.bytes.slice(0, 100), plan({}))).rejects.toThrow();
  });
});

describe("the host's package messages", () => {
  function host(bytes: Uint8Array) {
    const uploaded: Uint8Array[] = [];
    const answers: [string, any][] = [];
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const upload = String(url).match(/\/__host__\/save\/([^?]+)\?offset=(\d+)/);
      if (!upload) return new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } });
      const chunk = new Uint8Array(init!.body as Uint8Array).slice();
      uploaded.push(chunk);
      return new Response(JSON.stringify({ next: Number(upload[2]) + chunk.byteLength }), { status: 200 });
    }) as typeof fetch;
    const file = { kind: "file", documentId: TOP, fileName: "Top.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: "layerling://app/__host__/doc/x" } as const;
    const send = async (event: PackageEvent) => handlePackageEvent(event, (type, payload) => answers.push([type, payload]), { fetchImpl });
    return { file, send, answers, uploaded: () => Uint8Array.from(uploaded.flatMap((chunk) => [...chunk])) };
  }

  it("answers what a file refers to, then uploads its packaged copy and says what it sent", async () => {
    const { leaf, top } = await chain();
    const { file, send, answers, uploaded } = host(top.bytes);
    await send({ type: "linked.packageRead", payload: { documentId: "window", requestId: "p1", file } });
    const [, found] = answers[0];
    expect([found.status, found.sourceDocumentId, found.references[0].sourceDocumentId, found.references[0].dependencies[0].sourceDocumentId]).toEqual(["ok", TOP, MID, LEAF]);
    expect(JSON.stringify(found)).not.toContain('"documentId"');
    const plan = { newDocumentId: NEW_TOP, newRevisionId: REVISION, references: { [found.references[0].key]: { newDocumentId: NEW_MID, newRevisionId: REVISION, relativePath: "Links/mid.hly" } }, dependencies: [{ sourceDocumentId: LEAF, designContentHash: leaf.version.designContentHash, publishedContentHash: leaf.version.publishedContentHash, newDocumentId: NEW_LEAF }] };
    await send({ type: "linked.packageCopy", payload: { documentId: "window", requestId: "p2", file, plan, saveId: "s", uploadToken: "t" } });
    const [type, copied] = answers[1];
    expect([type, copied.status, copied.saveId, copied.byteLength]).toEqual(["linked.packageCopied", "ok", "s", uploaded().byteLength]);
    expect((await importLylProject(uploaded(), { accept: "native" })).fileIdentity!.documentId).toBe(NEW_TOP);
  });

  it("says why a file was refused and uploads nothing", async () => {
    const { top } = await chain();
    const { file, send, answers, uploaded } = host(top.bytes);
    const plan = { newDocumentId: NEW_TOP, newRevisionId: REVISION, references: {} };
    await send({ type: "linked.packageCopy", payload: { documentId: "window", requestId: "p2", file, plan, saveId: "s", uploadToken: "t" } });
    await send({ type: "linked.packageRead", payload: { documentId: "window", requestId: "p3", file: { ...file, byteLength: PACKAGE_MAX_BYTES + 1 } } });
    await send({ type: "linked.packageRead", payload: { documentId: "window", requestId: "p4", file: { ...file, byteLength: 3 } } });
    expect(answers.map(([, payload]) => payload.status)).toEqual(["refused", "refused", "refused"]);
    expect([answers[0][1].reason, answers[1][1].reason]).toEqual([expect.stringContaining("No packaged document"), expect.stringContaining("too large")]);
    expect(uploaded().byteLength).toBe(0);
  });

  it("does nothing more once called off, and says nothing", async () => {
    const { top } = await chain();
    const { file, answers, uploaded } = host(top.bytes);
    const plan = { newDocumentId: NEW_TOP, newRevisionId: REVISION, references: {} };
    // Called off before it starts.
    const early = new AbortController();
    early.abort();
    await handlePackageEvent({ type: "linked.packageRead", payload: { documentId: "window", requestId: "c1", file } }, (type, payload) => answers.push([type, payload]), { signal: early.signal, fetchImpl: (async () => new Response(top.bytes.slice(), { status: 200, headers: { "content-length": String(top.bytes.byteLength) } })) as typeof fetch });
    // Called off while the read is under way: no packing, no upload.
    const during = new AbortController();
    let uploads = 0;
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes("/__host__/save/")) { uploads += 1; return new Response("{}", { status: 200 }); }
      during.abort();
      return new Response(top.bytes.slice(), { status: 200, headers: { "content-length": String(top.bytes.byteLength) } });
    }) as typeof fetch;
    await handlePackageEvent({ type: "linked.packageCopy", payload: { documentId: "window", requestId: "c2", file, plan, saveId: "s", uploadToken: "t" } }, (type, payload) => answers.push([type, payload]), { signal: during.signal, fetchImpl });
    expect([answers, uploads, uploaded().byteLength]).toEqual([[], 0, 0]);
  });
});
