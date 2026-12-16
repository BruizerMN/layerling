// @vitest-environment jsdom
/*
 * Relink to a file that is already another relationship's established source: the host names that link (`existingLink`) and the chosen
 * instances join it, keeping their own name, place and properties. A differing held version is asked about, a locked instance needs its
 * confirmation, and the joined link's recorded location is not replaced.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const A = "33333333-3333-4333-8333-333333333333";
const B = "44444444-4444-4444-8444-444444444444";
const REVISION = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function sourceFile(documentId: string, revision: number, width: number, ancestors: number[] = []) {
  const source = await App.open([box("Pane", { width } as never)]);
  const { bytes } = await source.save("save", { documentId, revisionId: REVISION(revision), ancestors: ancestors.map(REVISION) } as never);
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
  const token = `JoinToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWxYz`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`) ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } }) : before(input, init))) as typeof fetch;
  app.send("linked.open", { requestId, file: { kind: "file", documentId: A, fileName: "x.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` } });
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
  const byId = new Map(state.nodes.map((node) => [node.nodeId, node]));
  return state.rootNodeIds.map((id) => byId.get(id)!).filter((node) => node.objectType === "linked-instance").map((node) => ({ id: node.objectId, ...node.definition }) as Record<string, any>);
};
const links = () => posted("linked.needed").at(-1).links.map((entry: any) => ({ link: entry.link, revisionId: entry.revisionId, instances: entry.instances, hint: entry.hint }));
const hintA = { absolutePath: "/designs/A.hly", relativePath: "A.hly" };
const hintB = { absolutePath: "/designs/B.hly", relativePath: "B.hly" };
/** What an instance keeps as its own through a Relink. */
const own = (entry: Record<string, any>) => [entry.id, entry.name, entry.rotation ?? 0, Boolean(entry.hidden), Boolean(entry.locked)];

/** A document with one relationship to `first` (instance "First") and `others` instances of one relationship to `second`. */
async function twoLinks(first: Uint8Array, second: Uint8Array, others = 1) {
  app = await App.open([box("Wall", { x: -200 })]);
  const kept = await apply({ kind: "insert", name: "First", hint: hintA }, (await hand(first)).requestId);
  const moving = await apply({ kind: "insert", name: "Second 1", hint: hintB }, (await hand(second)).requestId);
  for (let n = 2; n <= others; n += 1) await apply({ kind: "insert", name: `Second ${n}`, existingLink: moving.link }, (await hand(second)).requestId);
  expect(kept.link).not.toBe(moving.link);
  return { kept: kept.link as string, moving: moving.link as string };
}

describe("Relink to a file that another relationship already tracks", () => {
  it("joins that relationship when it holds the same version: name, place and properties kept, the emptied link gone, one Undo step and Redo", async () => {
    const file = await sourceFile(A, 1, 20);
    const { kept, moving } = await twoLinks(file, file);
    const before = await instances();
    expect(links()).toHaveLength(2);
    const result = await apply({ kind: "relink", link: moving, existingLink: kept }, (await hand(file)).requestId);
    expect(result).toMatchObject({ outcome: "applied", link: kept });
    expect(links()).toEqual([{ link: kept, revisionId: REVISION(1), instances: 2, hint: hintA }]);
    const after = await instances();
    expect(after.map(own)).toEqual(before.map(own));
    expect(after.map((entry) => [entry.x, entry.z, entry.elevation ?? 0])).toEqual(before.map((entry) => [entry.x, entry.z, entry.elevation ?? 0]));
    await app.undo();
    expect(links().map((entry: any) => [entry.link, entry.instances]).sort()).toEqual([[kept, 1], [moving, 1]].sort());
    expect(await instances()).toEqual(before);
    await app.redo();
    expect(links()).toEqual([{ link: kept, revisionId: REVISION(1), instances: 2, hint: hintA }]);
  });

  it("with ids, moves only the named instance and leaves the rest of its old relationship where it was", async () => {
    const file = await sourceFile(A, 1, 20);
    const { kept, moving } = await twoLinks(file, file, 2);
    const chosen = (await instances()).find((entry) => entry.name === "Second 2")!.id;
    const result = await apply({ kind: "relink", link: moving, ids: [chosen], existingLink: kept }, (await hand(file)).requestId);
    expect(result).toMatchObject({ outcome: "applied", link: kept, ids: [chosen] });
    expect(links().map((entry: any) => [entry.link, entry.instances, entry.hint]).sort()).toEqual([[kept, 2, hintA], [moving, 1, hintB]].sort());
    await app.undo();
    expect(links().map((entry: any) => [entry.link, entry.instances]).sort()).toEqual([[kept, 1], [moving, 2]].sort());
  });

  it("asks when that relationship holds another version; keep-current gives the joining instance the held version", async () => {
    const [v1, v2] = [await sourceFile(A, 1, 20), await sourceFile(A, 2, 30, [1])];
    const { kept, moving } = await twoLinks(v1, await sourceFile(B, 5, 45));
    const opened = (await hand(v2)).requestId;
    const asked = await apply({ kind: "relink", link: moving, existingLink: kept }, opened);
    expect(asked).toMatchObject({ outcome: "refused", reason: "version-conflict", current: { revisionId: REVISION(1) } });
    expect(links()).toHaveLength(2);
    const result = await apply({ kind: "relink", link: moving, existingLink: kept }, opened, { onConflict: "keep-current" });
    expect(result).toMatchObject({ outcome: "applied", link: kept });
    expect((await instances()).map((entry) => [entry.name, entry.width])).toEqual([["First", 20], ["Second 1", 20]]);
    expect(links()).toEqual([{ link: kept, revisionId: REVISION(1), instances: 2, hint: hintA }]);
  });

  it("use-new-for-all moves the relationship's own instances and the joining one to the file's version, in one Undo step", async () => {
    const [v1, v2] = [await sourceFile(A, 1, 20), await sourceFile(A, 2, 30, [1])];
    const { kept, moving } = await twoLinks(v1, await sourceFile(B, 5, 45));
    const before = await instances();
    const result = await apply({ kind: "relink", link: moving, existingLink: kept }, (await hand(v2)).requestId, { onConflict: "use-new-for-all" });
    expect(result).toMatchObject({ outcome: "applied", link: kept });
    expect((await instances()).map((entry) => [entry.name, entry.width])).toEqual([["First", 30], ["Second 1", 30]]);
    expect(links()).toEqual([{ link: kept, revisionId: REVISION(2), instances: 2, hint: hintA }]);
    await app.undo();
    expect(await instances()).toEqual(before);
    await app.redo();
    expect(links()).toEqual([{ link: kept, revisionId: REVISION(2), instances: 2, hint: hintA }]);
  });

  it("asks before moving a locked instance, and moves it, still locked, once confirmed", async () => {
    const file = await sourceFile(A, 1, 20);
    const { kept, moving } = await twoLinks(file, file);
    const locked = (await instances()).find((entry) => entry.name === "Second 1")!.id as string;
    app.setLocked(locked, true);
    await app.settle(600);
    const opened = (await hand(file)).requestId;
    const asked = await apply({ kind: "relink", link: moving, existingLink: kept }, opened);
    expect(asked).toMatchObject({ outcome: "refused", reason: "confirm" });
    expect(asked.protected.map((entry: { id: string }) => entry.id)).toEqual([locked]);
    expect(links()).toHaveLength(2);
    const result = await apply({ kind: "relink", link: moving, existingLink: kept }, opened, { confirmed: asked.protected });
    expect(result).toMatchObject({ outcome: "applied", link: kept });
    expect((await instances()).find((entry) => entry.id === locked)!.locked).toBe(true);
    expect(links()).toMatchObject([{ link: kept, instances: 2 }]);
  });

  it("asks before use-new-for-all changes a locked instance that is already in the relationship", async () => {
    const [v1, v2] = [await sourceFile(A, 1, 20), await sourceFile(A, 2, 30, [1])];
    const { kept, moving } = await twoLinks(v1, await sourceFile(B, 5, 45));
    const locked = (await instances()).find((entry) => entry.name === "First")!.id as string;
    app.setLocked(locked, true);
    await app.settle(600);
    const opened = (await hand(v2)).requestId;
    const asked = await apply({ kind: "relink", link: moving, existingLink: kept }, opened, { onConflict: "use-new-for-all" });
    expect(asked).toMatchObject({ outcome: "refused", reason: "confirm" });
    expect((await instances()).map((entry) => entry.width)).toEqual([20, 45]);
  });

  it("does not replace the joined relationship's recorded location with a hint that came with the Relink", async () => {
    const file = await sourceFile(A, 1, 20);
    const { kept, moving } = await twoLinks(file, file);
    const result = await apply({ kind: "relink", link: moving, existingLink: kept, hint: { absolutePath: "/elsewhere/Alias.hly", relativePath: "Alias.hly" } }, (await hand(file)).requestId);
    expect(result.outcome).toBe("applied");
    expect(links()).toEqual([{ link: kept, revisionId: REVISION(1), instances: 2, hint: hintA }]);
  });
});
