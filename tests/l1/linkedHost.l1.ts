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

  it.each([
    ["Sketch mode", "sketch", "mode.sketch", "mode.geometry"],
    ["Presentation Mode", "presentation", "presentation.enter", "presentation.exit"],
  ])("refuses every change in %s, and changes nothing", async (_name, reason, enter, leave) => {
    const [first, second] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30)];
    const { link, showing, result } = await inserted(first);
    const opened = (await hand(second)).requestId;
    const before = await saved();
    app.command(enter);
    await app.settle(900);
    const operations: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ kind: "insert", name: "Another" }, { opened }],
      [{ kind: "relink", link, ids: result.ids }, { opened }],
      [update(link, showing, 2), { opened }],
      [{ kind: "locate", link, hint: { absolutePath: "/elsewhere/Window.hly" } }, {}],
    ];
    for (const [operation, extra] of operations) expect(await apply(operation, extra), String(operation.kind)).toMatchObject({ outcome: "refused", reason });
    if (reason === "presentation") {
      app.send("linked.setUpdateMode", { requestId: "mode", mode: "manual" });
      expect(await answer("linked.result", "mode")).toMatchObject({ outcome: "refused", reason });
    }
    app.command(leave);
    await app.settle(900);
    const after = await saved();
    expect([after.states, after.links, after.linkUpdateMode, after.linkedVersions]).toEqual([before.states, before.links, before.linkUpdateMode, before.linkedVersions]);
    // And the same operation goes through once the mode is left.
    expect((await apply(update(link, showing, 2), { opened })).outcome).toBe("applied");
  });

  it("relinks a whole relationship, and Undo, Redo, Save and reopening keep each side's source", async () => {
    const [first, other] = [await sourceFile(SOURCE, 1, 20), await sourceFile(OTHER, 1, 40)];
    const { link } = await inserted(first);
    await apply({ kind: "insert", name: "Window 2", existingLink: link }, { opened: (await hand(first)).requestId });
    const result = await apply({ kind: "relink", link, hint: { absolutePath: "/designs/Other.hly" } }, { opened: (await hand(other)).requestId });
    const now = async () => (await linked()).map((definition) => [definition.width, definition.linkKey]);
    expect(await now()).toEqual([[40, result.link], [40, result.link]]);
    expect(Object.keys((await saved()).links)).toEqual([result.link]);
    await app.undo();
    expect(await now()).toEqual([[20, link], [20, link]]);
    // The old relationship comes back with where it was, not only with what it showed.
    expect((await saved()).links).toMatchObject({ [link]: { absolutePath: "/designs/Window.hly", documentId: SOURCE } });
    await app.redo();
    const { bytes } = await app.save("save");
    app.close();
    app = await App.openBytes(bytes);
    expect(await now()).toEqual([[40, result.link], [40, result.link]]);
    expect((await saved()).links).toMatchObject({ [result.link]: { absolutePath: "/designs/Other.hly", documentId: OTHER } });
  });

  it("keeps the instances left behind on their source after an instance Relink to a copy of the same identity, saved and reopened", async () => {
    const [first, copy, later] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 1, 40), await sourceFile(SOURCE, 2, 30)];
    const { link, showing } = await inserted(first);
    const second = await apply({ kind: "insert", name: "Window 2", existingLink: link }, { opened: (await hand(first)).requestId });
    const moved = await apply({ kind: "relink", link, ids: second.ids }, { opened: (await hand(copy)).requestId });
    await app.undo();
    await app.redo();
    const { bytes } = await app.save("save");
    app.close();
    app = await App.openBytes(bytes);
    expect((await linked()).map((definition) => [definition.width, definition.linkKey])).toEqual([[20, link], [40, moved.link]]);
    expect((await apply(update(link, showing, 2), { opened: (await hand(later)).requestId })).outcome).toBe("applied");
    expect((await linked()).map((definition) => definition.width)).toEqual([30, 40]);
  });

  it("asks which version the others take when a link's file shows another, and refuses a circle", async () => {
    // Every file is made before the editor under test is opened: one editor at a time.
    const [first, second, own] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30), await sourceFile(OTHER, 1, 50)];
    const { link } = await inserted(first);
    const opened = (await hand(second)).requestId;
    const insert = { kind: "insert", name: "Window 2", existingLink: link };
    expect(await apply(insert, { opened })).toMatchObject({ outcome: "refused", reason: "version-conflict" });
    expect(await widths()).toEqual([20]);
    expect((await apply(insert, { opened, onConflict: "use-new-for-all" })).outcome).toBe("applied");
    expect(await widths()).toEqual([30, 30]);
    // This document's own identity, as the host names it at a save, linked into itself.
    await app.save("save", { documentId: OTHER, revisionId: REVISION(9) } as never);
    expect(await apply({ kind: "insert", name: "Self" }, { opened: (await hand(own)).requestId })).toMatchObject({ reason: "self" });
    expect(await widths()).toEqual([30, 30]);
  });

  it("writes the link hints the save request carries, and reports them for resolution", async () => {
    const { link } = await inserted(await sourceFile(SOURCE, 1, 20));
    const hint = { relativePath: "Links/Window.hly", bookmark: "Ym9va21hcms=" };
    const written = await app.save("save", undefined, { linkHints: { [link]: hint } });
    expect(written.document.links[link]).toEqual({ ...hint, documentId: SOURCE });
    // The host's word holds for the saves after it, too.
    expect((await saved()).links[link]).toEqual({ ...hint, documentId: SOURCE });
  });

  it("never lets another physical file take over a link, even one with identical content", async () => {
    const [first, second] = [await sourceFile(SOURCE, 1, 20), await sourceFile(SOURCE, 2, 30)];
    const { link, showing } = await inserted(first);
    const source = async () => (await saved()).links[link].absolutePath;
    const elsewhere = { absolutePath: "/copies/Window.hly" };
    // The same content from somewhere else: inserted onto the link, then offered as an update.
    await apply({ kind: "insert", name: "Window 2", existingLink: link, hint: elsewhere }, { opened: (await hand(first)).requestId });
    expect(await apply(update(link, showing, 1, { establishedSource: false, hint: elsewhere }), { opened: (await hand(first)).requestId })).toMatchObject({ outcome: "unchanged" });
    expect(await source()).toBe("/designs/Window.hly");
    // Newer content the person takes from another file changes what is shown, not what the link follows.
    expect((await apply(update(link, showing, 2, { establishedSource: false, hint: elsewhere }), { opened: (await hand(second)).requestId })).outcome).toBe("applied");
    expect([await widths(), await source()]).toEqual([[30, 30], "/designs/Window.hly"]);
    // The established file may say that it has moved.
    const now = (await hand(second)).requestId;
    await apply(update(link, posted("linked.needed").at(-1).links[0].publishedContentHash, 2, { hint: { absolutePath: "/moved/Window.hly" } }), { opened: now });
    expect(await source()).toBe("/moved/Window.hly");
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
