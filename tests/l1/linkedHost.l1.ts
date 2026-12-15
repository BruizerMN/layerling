// @vitest-environment jsdom
/*
 * LSO: the host's messages in the running editor. The host hands over a linked file; the page reads it, inserts it, relinks
 * instances to another one, takes its newer versions, and refuses what a lock, a circle or a stale request forbids.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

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

describe("linked files handed over by the host", () => {
  it("inserts one as one Undo step and tells the host about the link", async () => {
    const { opened, result, link } = await inserted(await sourceFile(SOURCE, 1, 20));
    expect([opened.status, opened.source.sourceDocumentId, result.outcome]).toEqual(["ok", SOURCE, "applied"]);
    expect((await linked()).map((definition) => definition.name)).toEqual(["Window"]);
    expect((await saved()).links[link].absolutePath).toBe("/designs/Window.hly");
    const needed = posted("linked.needed").at(-1);
    expect(needed.links).toMatchObject([{ link, sourceDocumentId: SOURCE, revisionId: REVISION(1), instances: 1, protected: 0 }]);
    await app.undo();
    expect(await linked()).toEqual([]);
    expect(posted("linked.needed").at(-1).links).toEqual([]);
  });

  it("takes the established file's newer version unattended, once: after Undo it asks", async () => {
    const [first, second] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30)];
    const { link, showing } = await inserted(first);
    const opened = await hand(second);
    const unattended = update(link, showing, 2, { byPerson: false });
    expect((await apply(unattended, { opened: opened.requestId })).outcome).toBe("applied");
    expect(await widths()).toEqual([30]);
    await app.undo();
    expect(await widths()).toEqual([20]);
    expect(await apply(unattended, { opened: opened.requestId })).toMatchObject({ outcome: "refused", reason: "ask" });
    expect((await apply(update(link, showing, 2), { opened: opened.requestId })).outcome).toBe("applied");
    expect(await widths()).toEqual([30]);
  });

  it("asks instead of updating unattended from another file, in manual mode, or past a changed revision", async () => {
    const [first, second] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30)];
    const { link, showing } = await inserted(first);
    const opened = (await hand(second)).requestId;
    const why = async (operation: Record<string, unknown>) => (await apply(operation, { opened })).reason;
    expect(await why(update(link, showing, 2, { byPerson: false, establishedSource: false }))).toBe("ask");
    expect(await why(update(link, showing, 2, { byPerson: false, descends: false }))).toBe("ask");
    expect(await why(update(link, showing, 3))).toBe("changed");
    app.send("linked.setUpdateMode", { requestId: "mode", mode: "manual" });
    await app.settle(300);
    expect(await why(update(link, showing, 2, { byPerson: false }))).toBe("ask");
    expect(await widths()).toEqual([20]);
  });

  it("changes a locked instance only after one confirmation, and leaves it locked", async () => {
    const [first, second] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30)];
    const { link, showing, result } = await inserted(first);
    app.setLocked(result.ids[0], true);
    await app.settle(600);
    expect((await linked())[0].locked).toBe(true);
    const opened = (await hand(second)).requestId;
    expect(await apply(update(link, showing, 2, { byPerson: false }), { opened })).toMatchObject({ reason: "ask" });
    const asked = await apply(update(link, showing, 2), { opened });
    expect([asked.reason, asked.protected.map((entry: { id: string }) => entry.id)]).toEqual(["confirm", result.ids]);
    expect(await widths()).toEqual([20]);
    expect((await apply(update(link, showing, 2), { opened, confirmed: asked.protected })).outcome).toBe("applied");
    expect((await linked()).map((definition) => [definition.width, definition.locked])).toEqual([[30, true]]);
  });

  it("relinks one instance to another file and leaves the other where it was", async () => {
    const [first, other] = [await sourceFile(SOURCE, 1, 20), await sourceFile(OTHER, 1, 40)];
    const { link } = await inserted(first);
    const again = (await hand(first)).requestId;
    const second = await apply({ kind: "insert", name: "Window 2", existingLink: link }, { opened: again });
    const opened = (await hand(other)).requestId;
    const result = await apply({ kind: "relink", link, ids: second.ids }, { opened });
    expect(result.outcome).toBe("applied");
    expect((await linked()).map((definition) => [definition.name, definition.width, definition.linkKey === link])).toEqual([["Window", 20, true], ["Window 2", 40, false]]);
    await app.undo();
    expect((await linked()).map((definition) => [definition.width, definition.linkKey])).toEqual([[20, link], [20, link]]);
  });

  it("refuses a released or unreadable file, and changes nothing", async () => {
    const first = await sourceFile(SOURCE, 1, 20);
    app = await App.open([box("Wall", { x: -200 })]);
    const opened = (await hand(first)).requestId;
    app.send("linked.release", { requestId: opened });
    await app.settle(300);
    expect(await apply({ kind: "insert", name: "Window" }, { opened })).toMatchObject({ outcome: "refused", reason: "stale" });
    expect((await hand(new Uint8Array([1, 2, 3]))).status).toBe("unreadable");
    expect(await linked()).toEqual([]);
  });
});
