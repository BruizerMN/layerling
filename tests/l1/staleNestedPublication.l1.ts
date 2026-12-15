// @vitest-environment jsdom
/*
 * A publication written by the engine before the linked-body height correction (a body that floats above the others lowered to the base) is
 * never reused: opening such a file and saving it with no change publishes the correct surfaces again.
 */
import { afterEach, describe, expect, it } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject, readLinkedFile } from "@/lib/lylProject";
import { boundsOf, publishedContentHash } from "@/lib/lso/publication";
import { PublishedVersion } from "@/lib/lso/types";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const SOURCE = "33333333-3333-4333-8333-333333333333";
const MIDDLE = "44444444-4444-4444-8444-444444444444";
const REV = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let counter = 0;
const posted = (type: string) => app.posts.filter((post) => post.type === type).map((post) => post.payload as any);
async function answer(type: string, requestId: string) {
  for (let i = 0; i < 300 && !posted(type).some((payload) => payload.requestId === requestId); i += 1) await app.settle(50);
  return posted(type).find((payload) => payload.requestId === requestId)!;
}

describe("a publication made before the correction", () => {
  it("is not reused: the next Save, unchanged, publishes the body where it is", async () => {
    // A source whose second body floats 40 mm above the first.
    const source = await App.open([box("Base", { width: 30, depth: 30, height: 10, size: 30 } as never), box("Float", { width: 8, depth: 8, height: 8, size: 8, elevation: 40, color: "#0098c7" } as never)]);
    const sourceBytes = (await source.save("save", { documentId: SOURCE, revisionId: REV(1), ancestors: [] } as never)).bytes;
    source.close();
    // A document that links it, saved by the engine as it is now.
    app = await App.open([box("Wall", { x: -100 })]);
    const requestId = `o${(counter += 1)}`;
    const token = `StaleToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWxYzAbC`;
    const before = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`) ? new Response(sourceBytes.slice(), { status: 200, headers: { "content-length": String(sourceBytes.byteLength) } }) : before(input, init))) as typeof fetch;
    app.send("linked.open", { requestId, file: { kind: "file", documentId: SOURCE, fileName: "S.hly", byteLength: sourceBytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
    await answer("linked.opened", requestId);
    globalThis.fetch = before;
    app.send("linked.apply", { requestId: "a1", operation: { kind: "insert", name: "Source" }, opened: requestId });
    await answer("linked.result", "a1");
    await app.settle(600);
    const good = await app.save("save", { documentId: MIDDLE, revisionId: REV(2), ancestors: [] } as never);
    const right = await readLinkedFile(good.bytes);
    expect(right.status).toBe("ok");
    const top = (version: any) => version.bounds.max[1];
    expect(top((right as any).version)).toBeCloseTo(48, 2);
    app.close();

    // The same document as the engine wrote it before the correction: the floating body on the base.
    const project = await importLylProject(good.bytes);
    const published = (right as any).version as PublishedVersion;
    const lowered = new Float32Array(published.geometry.positions);
    const body = published.bodies.at(-1)!;
    for (let at = body.firstVertex; at < body.firstVertex + body.vertexCount; at += 1) lowered[at * 3 + 1] -= 40;
    const geometry = { positions: lowered, normals: published.geometry.normals };
    const bounds = boundsOf(lowered, published.origin);
    const wrong = new PublishedVersion({ ...published.record(), bounds, publishedContentHash: await publishedContentHash(geometry, published.appearance, published.bodies, published.origin) }, geometry, published.appearance);
    expect(top(wrong)).toBeLessThan(30);
    const shapes = project.shapes as WorkplaneShape[];
    const stale = await exportLylProject({
      identity: "hundchen", writerVersion: "before the correction", projectId: "middle", projectName: "Middle", createdAt: 1, modifiedAt: 1, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0,
      assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0,
      fileIdentity: { documentId: MIDDLE, revisionId: REV(2), ancestors: [] }, linkHints: { }, publication: wrong,
    } as never);
    expect(top(((await readLinkedFile(stale)) as any).version)).toBeLessThan(30);

    // Opened and saved again with nothing changed: the stored publication is not taken over.
    app = await App.openBytes(stale);
    const again = await app.save("save", { documentId: MIDDLE, revisionId: REV(3), ancestors: [REV(2)] } as never);
    const fixed = await readLinkedFile(again.bytes);
    expect(fixed.status).toBe("ok");
    expect(top((fixed as any).version)).toBeCloseTo(48, 2);
    expect((fixed as any).version.publishedContentHash).toBe(published.publishedContentHash);
  }, 240_000);
});
