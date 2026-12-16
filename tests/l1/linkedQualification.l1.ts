// @vitest-environment jsdom
/*
 * LSO qualification: an update through the editor, followed by Undo, Redo, Save and reopening, with locks, and a second update that
 * runs on a stale view of the link.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { readLinkedFile } from "@/lib/lylProject";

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

describe("an update through the editor, followed over time", () => {
  it("is one Undo step that Redo brings back, locked instance included, and Save and reopening keep the new version", async () => {
    const [first, second] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30)];
    const { link, showing, result } = await inserted(first);
    app.setLocked(result.ids[0], true);
    await app.settle(600);
    const opened = (await hand(second)).requestId;
    const asked = await apply(update(link, showing, 2), { opened });
    expect((await apply(update(link, showing, 2), { opened, confirmed: asked.protected })).outcome).toBe("applied");
    expect((await linked()).map((d) => [d.width, d.locked])).toEqual([[30, true]]);
    await app.undo();
    expect((await linked()).map((d) => [d.width, d.locked])).toEqual([[20, true]]);
    await app.redo();
    expect((await linked()).map((d) => [d.width, d.locked])).toEqual([[30, true]]);
    expect(posted("linked.needed").at(-1).links).toMatchObject([{ link, revisionId: REVISION(2), instances: 1, protected: 1 }]);
    const { bytes } = await app.save("save", { documentId: OTHER, revisionId: REVISION(9), ancestors: [] } as never);
    app.close();
    app = await App.openBytes(bytes);
    expect((await linked()).map((d) => [d.width, d.locked])).toEqual([[30, true]]);
  });

  it("does nothing twice, and is refused as already changed when the host's picture of the link is out of date", async () => {
    const [first, second, third] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30), await sourceFile(SOURCE, 3, 40)];
    const { link, showing } = await inserted(first);
    const opened = (await hand(second)).requestId;
    expect((await apply(update(link, showing, 2), { opened })).outcome).toBe("applied");
    // The same request again changes nothing.
    expect((await apply(update(link, showing, 2), { opened })).outcome).toBe("unchanged");
    // A later version, asked for with the host's old picture of the link (`showing` is still the first version).
    const later = (await hand(third)).requestId;
    expect(await apply(update(link, showing, 3), { opened: later })).toMatchObject({ outcome: "refused", reason: "changed" });
    expect(await widths()).toEqual([30]);
  });

  it("an empty showing never updates anything", async () => {
    const [first, second] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30)];
    const { link } = await inserted(first);
    const opened = (await hand(second)).requestId;
    const refused = await apply({ ...update(link, "x", 2), showing: [] }, { opened });
    expect(refused.outcome).toBe("refused");
    expect(await widths()).toEqual([20]);
  });
});

describe("a document made independent", () => {
  it("publishes under the identity it is saved with, also when nothing else changed since the last Save", async () => {
    app = await App.open([box("Wall")]);
    const first = await app.save("save", { documentId: SOURCE, revisionId: REVISION(1), ancestors: [] } as never);
    // The next Save is the independent copy: a new identity, a remembered origin, the same design.
    const second = await app.save("save", { documentId: OTHER, revisionId: REVISION(2), ancestors: [], identityOrigin: { documentId: SOURCE, name: "Wall" } } as never);
    const [a, b] = [await readLinkedFile(first.bytes), await readLinkedFile(second.bytes)];
    expect([a.status, b.status]).toEqual(["ok", "ok"]);
    expect([(a as any).version.documentId, (b as any).version.documentId]).toEqual([SOURCE, OTHER]);
    expect((b as any).version.revisionId).toBe(REVISION(2));
    expect(((await app.save("save", { documentId: OTHER, revisionId: REVISION(3), ancestors: [REVISION(2)] } as never)).document as any).identityOrigin).toBeUndefined();
    const document = second.document as any;
    expect(document.identityOrigin).toEqual({ documentId: SOURCE, name: "Wall" });
    expect(document.documentId).toBe(OTHER);
  });
});

describe("the Smart Object section", () => {
  it("reaches the app as its own section, naming the linked file with its extension", async () => {
    const file = await sourceFile(SOURCE, 1, 20);
    app = await App.open([box("Wall", { x: -200 })]);
    const opened = await hand(file);
    const result = await apply({ kind: "insert", name: "Window", hint: { absolutePath: "/designs/Parts/Alt.hly", relativePath: "Parts/Alt.hly" } }, { opened: opened.requestId });
    const id = result.ids[0] as string;
    app.inspectorShown();
    app.select(id);
    await app.settle(800);
    const row = app.row(id, "linked.sourceName");
    expect([row.section, row.sectionTitle, row.value]).toEqual(["smartObject", "Smart Object", "Linked from Alt.hly."]);
  });
});

describe("the Inspector's facts about a link", () => {
  it("follow a change of the update mode at once, without another operation", async () => {
    const { result } = await inserted(await sourceFile(SOURCE, 1, 20));
    const id = result.ids[0] as string;
    app.inspectorShown();
    app.select(id);
    await app.settle(800);
    expect(String(app.row(id, "linked.updateMode").value)).toBe("Updates: automatic.");
    app.send("linked.setUpdateMode", { requestId: "mode", mode: "manual" });
    await app.settle(800);
    expect(String(app.row(id, "linked.updateMode").value)).toBe("Updates: only when you choose to.");
  });
});
