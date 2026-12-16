// @vitest-environment jsdom
/*
 * A conversion whose document is replaced between the extraction and the replacement (open, revert, recovery: the editor is handed another
 * project over its open session), through the real editor: the extraction and the opened file belong to the old document and refuse.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { sampleDesign } from "./convertSample";
import { App, box } from "./harness";

vi.mock("@/components/LayerlingEditor", async (original) => {
  const actual = (await original()) as Record<string, any>;
  const React = await import("react");
  const Wrapped = (props: Record<string, unknown>) => {
    const [other, setOther] = React.useState<Record<string, unknown> | null>(null);
    (globalThis as any).replaceProject = setOther;
    return React.createElement(actual.LayerlingEditor, { ...props, ...other });
  };
  return { ...actual, LayerlingEditor: Wrapped };
});

let app: App;
afterEach(() => app?.close());
const NEW = "55555555-5555-4555-8555-555555555555";
const REV = "66666666-6666-4666-8666-666666666666";
let counter = 0;
const posted = (type: string) => app.posts.filter((post) => post.type === type).map((post) => post.payload as any);
async function answer(type: string, requestId: string) {
  for (let i = 0; i < 400 && !posted(type).some((payload) => payload.requestId === requestId); i += 1) await app.settle(50);
  return posted(type).find((payload) => payload.requestId === requestId)!;
}

describe("converting a group when the document is replaced meanwhile", () => {
  it("refuses as stale, and the replacement document is untouched", async () => {
    const project = await sampleDesign();
    const shapes = project.shapes as WorkplaneShape[];
    const written = await exportLylProject({ identity: "hundchen", writerVersion: "convert", projectId: "parent", projectName: "Parent", createdAt: 1, modifiedAt: 1, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: project.assets, workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, fileIdentity: { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "88888888-8888-4888-8888-888888888888", ancestors: [] } } as never);
    app = await App.openBytes(written);
    const group = shapes.find((shape) => shape.name === "Alpha Group")!;
    const token = `ReplacedToken${String(counter += 1).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWx`;
    app.send("linked.extract", { requestId: "x1", groupId: group.id, uploadToken: token, fileIdentity: { documentId: NEW, revisionId: REV } });
    expect((await answer("linked.extracted", "x1")).status).toBe("ok");
    const file = app.uploaded(token);
    const before = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith("/__host__/doc/OpenReplaced0001AbCdEfGhIjKlMnOpQrStUvWxYz") ? new Response(file.slice(), { status: 200, headers: { "content-length": String(file.byteLength) } }) : before(input, init))) as typeof fetch;
    app.send("linked.open", { requestId: "o1", file: { kind: "file", documentId: NEW, fileName: "Group.hly", byteLength: file.byteLength, modifiedAt: 1, url: "layerling://app/__host__/doc/OpenReplaced0001AbCdEfGhIjKlMnOpQrStUvWxYz" } });
    expect((await answer("linked.opened", "o1")).status).toBe("ok");
    globalThis.fetch = before;
    // The editor is handed another project.
    const other = [box("Other")];
    (globalThis as any).replaceProject({ initialShapes: other, initialHistory: [editorHistoryEntry(other, [], [])], initialHistoryIndex: 0, projectId: "other-project" });
    await app.settle(800);
    app.send("linked.apply", { requestId: "a1", operation: { kind: "convert", groupId: group.id, extract: "x1" }, opened: "o1" });
    expect(await answer("linked.result", "a1")).toMatchObject({ outcome: "refused", reason: "stale" });
    const names = (((await app.save()).document as any).states[0].nodes as { definition: { name?: string } }[]).map((node) => node.definition.name);
    expect(names).toEqual(["Other"]);
  }, 240_000);
});
