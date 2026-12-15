// @vitest-environment jsdom
/*
 * The same established file inserted again (P49: instances share one relationship). The host names the link the file already is
 * (`existingLink`); the page adds an instance to it with its own name and place, takes the held version when the file shows another one
 * only if asked to, and Undo, Redo, Save and reopening keep the instances together under the one key.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const SOURCE = "33333333-3333-4333-8333-333333333333";
const REVISION = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function sourceFile(revision: number, width: number) {
  const source = await App.open([box("Pane", { width } as never)]);
  const ancestors = Array.from({ length: revision - 1 }, (_, index) => REVISION(revision - 1 - index));
  const { bytes } = await source.save("save", { documentId: SOURCE, revisionId: REVISION(revision), ancestors } as never);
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
  const token = `SameFileToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUv`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`) ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } }) : before(input, init))) as typeof fetch;
  app.send("linked.open", { requestId, file: { kind: "file", documentId: SOURCE, fileName: "Window.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
  const opened = await answer("linked.opened", requestId);
  globalThis.fetch = before;
  return { requestId, opened };
}
async function apply(operation: Record<string, unknown>, opened: string, extra: Record<string, unknown> = {}) {
  const requestId = `a${(counter += 1)}`;
  app.send("linked.apply", { requestId, operation, opened, ...extra });
  const result = await answer("linked.result", requestId);
  await app.settle(600);
  return result;
}
const instances = async () => {
  const document = (await app.save()).document;
  const state = document.states[0] as { rootNodeIds: string[]; nodes: { nodeId: string; objectId: string; objectType: string; definition: Record<string, any> }[] };
  // In the document's object order, which is the roots' order and not the node table's.
  const byId = new Map(state.nodes.map((node) => [node.nodeId, node]));
  return state.rootNodeIds.map((id) => byId.get(id)!).filter((node) => node.objectType === "linked-instance").map((node) => ({ id: node.objectId, ...node.definition }));
};
const needed = () => posted("linked.needed").at(-1);

describe("the same established file inserted again", () => {
  it("adds an instance to the link it already is, with its own name and place, and says nothing moved when the version is the same", async () => {
    const file = await sourceFile(1, 20);
    app = await App.open([box("Wall", { x: -200 })]);
    const first = await hand(file);
    const one = await apply({ kind: "insert", name: "Window" }, first.requestId);
    expect(one.outcome).toBe("applied");
    const before = (await instances())[0];
    const second = await hand(file);
    const two = await apply({ kind: "insert", name: "Window 2", existingLink: one.link }, second.requestId);
    expect([two.outcome, two.link]).toEqual(["applied", one.link]);
    const after = await instances();
    expect(after.map((entry) => entry.name)).toEqual(["Window", "Window 2"]);
    expect(new Set(after.map((entry) => entry.linkedVersion ?? entry.link)).size).toBe(1);
    // The first one is exactly as it was: nothing moved.
    expect(after[0]).toEqual(before);
    expect(after[1].id).not.toBe(after[0].id);
    // One link, listed once for the one version it shows, with both instances.
    expect(needed().links).toMatchObject([{ link: one.link, instances: 2 }]);
    expect(needed().links).toHaveLength(1);
  });

  it("asks when the file shows another version, takes the HELD one for the new instance when told to keep it, and moves all of them when told to use the new one", async () => {
    const [v1, v2] = [await sourceFile(1, 20), await sourceFile(2, 30)];
    app = await App.open([box("Wall", { x: -200 })]);
    const held = await hand(v1);
    const one = await apply({ kind: "insert", name: "Window" }, held.requestId);
    const newer = await hand(v2);
    // Asking: nothing is inserted.
    const asked = await apply({ kind: "insert", name: "Window 2", existingLink: one.link }, newer.requestId);
    expect(asked).toMatchObject({ outcome: "refused", reason: "version-conflict", current: { revisionId: REVISION(1) } });
    expect((await instances()).map((entry) => entry.name)).toEqual(["Window"]);
    // Keep the current one: the new instance takes the version the link holds.
    const kept = await apply({ kind: "insert", name: "Window 2", existingLink: one.link }, newer.requestId, { onConflict: "keep-current" });
    expect(kept.outcome).toBe("applied");
    expect((await instances()).map((entry) => [entry.name, entry.width])).toEqual([["Window", 20], ["Window 2", 20]]);
    expect(needed().links).toMatchObject([{ link: one.link, revisionId: REVISION(1), instances: 2 }]);
    // Use the new one for all: every instance moves, and the link still has one key.
    const all = await apply({ kind: "insert", name: "Window 3", existingLink: one.link }, newer.requestId, { onConflict: "use-new-for-all" });
    expect(all.outcome).toBe("applied");
    expect((await instances()).map((entry) => [entry.name, entry.width])).toEqual([["Window", 30], ["Window 2", 30], ["Window 3", 30]]);
    expect(needed().links).toMatchObject([{ link: one.link, revisionId: REVISION(2), instances: 3 }]);
    expect(needed().links).toHaveLength(1);
  });

  it("keeps several instances under one link key through Undo, Redo, Save and reopening", async () => {
    const file = await sourceFile(1, 20);
    app = await App.open([box("Wall", { x: -200 })]);
    const first = await hand(file);
    const one = await apply({ kind: "insert", name: "Window" }, first.requestId);
    const second = await hand(file);
    await apply({ kind: "insert", name: "Window 2", existingLink: one.link }, second.requestId);
    expect(needed().links).toMatchObject([{ link: one.link, instances: 2 }]);
    await app.undo();
    expect(needed().links).toMatchObject([{ link: one.link, instances: 1 }]);
    await app.redo();
    expect(needed().links).toMatchObject([{ link: one.link, instances: 2 }]);
    const saved = await app.save("save", { documentId: "77777777-7777-4777-8777-777777777777", revisionId: "88888888-8888-4888-8888-888888888888", ancestors: [] } as never);
    app.close();
    app = await App.openBytes(saved.bytes);
    expect((await instances()).map((entry) => entry.name)).toEqual(["Window", "Window 2"]);
    app.inspectorShown();
    await app.settle(500);
    const links = needed().links;
    expect(links).toHaveLength(1);
    expect(links[0].instances).toBe(2);
    expect(Object.keys(JSON.parse(JSON.stringify((saved.document as any).links ?? {})))).toHaveLength(1);
  });
});
