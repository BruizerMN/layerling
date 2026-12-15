// @vitest-environment jsdom
/*
 * LSO qualification: a linked file opened for a document that is then replaced, through the real editor. What was opened for the old
 * document is stale; nothing of it reaches the new one.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import { editorHistoryEntry } from "@/lib/editorHistory";

// The real editor, wrapped so that a test can hand it another project over its open session: the one way its document store is replaced.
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

const SOURCE = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
const REVISION = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A saved document as a linked file: its own save, publication included. */
async function sourceFile(documentId: string, revision: number, width: number) {
  const source = await App.open([box("Pane", { width } as never)]);
  const ancestors = Array.from({ length: revision - 1 }, (_, index) => REVISION(revision - 1 - index));
  const { bytes } = await source.save("save", { documentId, revisionId: REVISION(revision), ancestors } as never);
  source.close();
  return bytes;
}

let counter = 0;
const posted = (type: string) => app.posts.filter((post) => post.type === type).map((post) => post.payload as any);
async function answer(type: string, requestId: string) {
  for (let i = 0; i < 300 && !posted(type).some((payload) => payload.requestId === requestId); i += 1) await app.settle(50);
  const found = posted(type).find((payload) => payload.requestId === requestId);
  if (!found) throw new Error(`no ${type} for ${requestId}`);
  return found;
}

async function hand(bytes: Uint8Array) {
  const requestId = `o${(counter += 1)}`;
  const token = `LinkedToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUv`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`)
    ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } })
    : before(input, init))) as typeof fetch;
  app.send("linked.open", { requestId, file: { kind: "file", documentId: SOURCE, fileName: "Window.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
  const opened = await answer("linked.opened", requestId);
  globalThis.fetch = before;
  return opened;
}

async function apply(operation: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const requestId = `a${(counter += 1)}`;
  app.send("linked.apply", { requestId, operation, ...extra });
  const result = await answer("linked.result", requestId);
  await app.settle(600);
  return result;
}

const saved = async () => (await app.save()).document;
const linked = async () => {
  const document = await saved();
  const state = document.states[0] as { rootNodeIds: string[]; nodes: { nodeId: string; objectType: string; definition: Record<string, any> }[] };
  // In the document's object order, which is the roots' order and not the node table's.
  const byId = new Map(state.nodes.map((node) => [node.nodeId, node]));
  return state.rootNodeIds.map((id) => byId.get(id)!).filter((node) => node.objectType === "linked-instance").map((node) => node.definition);
};
const widths = async () => (await linked()).map((definition) => definition.width);

const update = (link: string, showing: string, revision: number, patch: Record<string, unknown> = {}) =>
  ({ kind: "update", link, showing: [showing], sourceRevisionId: REVISION(revision), byPerson: true, establishedSource: true, descends: true, ...patch });

async function inserted(bytes: Uint8Array) {
  app = await App.open([box("Wall", { x: -200 })]);
  const opened = await hand(bytes);
  const result = await apply({ kind: "insert", name: "Window", hint: { absolutePath: "/designs/Window.hly" } }, { opened: opened.requestId });
  return { opened, result, link: result.link as string, showing: opened.source.publishedContentHash as string };
}

const replaceWith = async (name: string) => {
  const shapes = [box(name)];
  (globalThis as any).replaceProject({ initialShapes: shapes, initialHistory: [editorHistoryEntry(shapes, [], [])], initialHistoryIndex: 0, projectId: `other-${name}` });
  await app.settle(800);
};

describe("a linked file opened for a document that is then replaced", () => {
  it("is stale for every operation, and nothing of it reaches the new document", async () => {
    const first = await sourceFile(SOURCE, 1, 20);
    app = await App.open([box("Wall", { x: -200 })]);
    const opened = (await hand(first)).requestId;
    await replaceWith("Other");
    expect(await apply({ kind: "insert", name: "Window" }, { opened })).toMatchObject({ outcome: "refused", reason: "stale" });
    expect(await linked()).toEqual([]);
    // The replacement did happen: the document is the other one.
    const nodes = (await saved()).states[0].nodes as { definition: { name?: string } }[];
    expect(nodes.map((node) => node.definition.name)).toEqual(["Other"]);
  });

  it("does not revive when opened again for the new document, and applies there", async () => {
    const first = await sourceFile(SOURCE, 1, 20);
    app = await App.open([box("Wall", { x: -200 })]);
    const before = (await hand(first)).requestId;
    await replaceWith("Other");
    const after = (await hand(first)).requestId;
    expect(await apply({ kind: "insert", name: "Window" }, { opened: before })).toMatchObject({ reason: "stale" });
    expect((await apply({ kind: "insert", name: "Window" }, { opened: after })).outcome).toBe("applied");
    expect(await widths()).toEqual([20]);
  });

  it("an older-document compile still going when the document is replaced is not offered to the new one", async () => {
    const first = await sourceFile(SOURCE, 1, 20);
    app = await App.open([box("Wall")]);
    const requestId = `c${(counter += 1)}`;
    const token = `LinkedToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUv`;
    const before = globalThis.fetch;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).endsWith(`/__host__/doc/${token}`)) return before(input, init);
      await gate;
      return new Response(first.slice(), { status: 200, headers: { "content-length": String(first.byteLength) } });
    }) as typeof fetch;
    app.send("linked.open", { requestId, compile: {}, file: { kind: "file", documentId: SOURCE, fileName: "Window.hly", byteLength: first.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
    await app.settle(200);
    await replaceWith("Other");
    release();
    const opened = await answer("linked.opened", requestId);
    globalThis.fetch = before;
    expect(opened.status).toBe("ok");
    expect(await apply({ kind: "insert", name: "Window" }, { opened: requestId })).toMatchObject({ outcome: "refused", reason: "stale" });
    expect(await linked()).toEqual([]);
  });
});
