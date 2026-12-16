// @vitest-environment jsdom
/*
 * Package Project and Finder duplicates. A file and an unedited duplicate of it hold the very same saved version, so a document that links
 * both shows one version through two relationships. Each relationship must still be packaged as a file of its own, at the top and further down.
 */
import { afterEach, describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { readLinkedFile } from "@/lib/lylProject";
import { App, box } from "./harness";

let app: App | null = null;
afterEach(() => { app?.close(); app = null; });

const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const [WINDOW, HOUSE, STREET] = ["1", "2", "3"].map(id);
const [NEW_WINDOW, NEW_TALL, NEW_HOUSE, NEW_STREET] = ["a", "b", "c", "d"].map(id);
const REV = id("7");
const NEW_REV = id("8");
let n = 0;
const posted = (type: string) => app!.posts.filter((post) => post.type === type).map((post) => post.payload as any);
async function answer(type: string, requestId: string) {
  for (let i = 0; i < 300 && !posted(type).some((payload) => payload.requestId === requestId); i += 1) await app!.settle(50);
  const found = posted(type).find((payload) => payload.requestId === requestId);
  if (!found) throw new Error(`no ${type} for ${requestId}`);
  return found;
}
async function withFile<T>(bytes: Uint8Array, work: (file: Record<string, unknown>) => Promise<T>): Promise<T> {
  const token = `DupToken${String((n += 1)).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWxYz01`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`) ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } }) : before(input, init))) as typeof fetch;
  try {
    return await work({ kind: "file", documentId: WINDOW, fileName: "x.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` });
  } finally {
    globalThis.fetch = before;
  }
}
async function insert(bytes: Uint8Array, name: string, relativePath: string) {
  const opened = await withFile(bytes, async (file) => {
    const requestId = `o${(n += 1)}`;
    app!.send("linked.open", { requestId, file });
    await answer("linked.opened", requestId);
    return requestId;
  });
  const requestId = `a${(n += 1)}`;
  app!.send("linked.apply", { requestId, opened, operation: { kind: "insert", name, hint: { relativePath, absolutePath: `/designs/${relativePath}` } } });
  const result = await answer("linked.result", requestId);
  expect(result.outcome).toBe("applied");
  await app!.settle(600);
  return result.link as string;
}
async function save(documentId: string) {
  return (await app!.save("save", { documentId, revisionId: REV, ancestors: [] } as never)).bytes;
}
const references = (bytes: Uint8Array) => withFile(bytes, async (file) => {
  const requestId = `r${(n += 1)}`;
  app!.send("linked.packageRead", { requestId, file });
  return (await answer("linked.packageReferences", requestId)).references as any[];
});
const copy = (bytes: Uint8Array, plan: Record<string, unknown>) => withFile(bytes, async (file) => {
  const requestId = `c${(n += 1)}`;
  const uploadToken = `UploadToken${String(n).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUv`;
  app!.send("linked.packageCopy", { requestId, file, saveId: "5a5a5a5a-0000-4000-8000-000000000001", uploadToken, plan });
  const result = await answer("linked.packageCopied", requestId);
  expect([result.status, result.reason]).toEqual(["ok", undefined]);
  const chunks = (app as any).uploads.get(uploadToken) as Uint8Array[];
  const out = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
  chunks.reduce((offset, chunk) => (out.set(chunk, offset), offset + chunk.byteLength), 0);
  return out;
});
const projectOf = (bytes: Uint8Array) => JSON.parse(strFromU8(unzipSync(bytes)["project.json"]));
const target = (newDocumentId: string, relativePath: string) => ({ newDocumentId, newRevisionId: NEW_REV, relativePath });

describe("packaging a design that links a file and an unedited duplicate of it", () => {
  it("gives each relationship its own packaged file, and a design further up names both", async () => {
    app = await App.open([box("Pane", { width: 20 } as never)]);
    const windowFile = await save(WINDOW);
    app.close();
    // House links Window.hly and Tall Window.hly, which is a byte-for-byte Finder duplicate of it.
    app = await App.open([box("Wall", { x: -200 })]);
    const toWindow = await insert(windowFile, "Window", "Window.hly");
    const toTall = await insert(windowFile, "Tall Window", "Tall Window.hly");
    expect(toTall).not.toBe(toWindow);
    const house = await save(HOUSE);

    const found = await references(house);
    expect(found).toHaveLength(1);
    expect(found[0].links.map((entry: any) => entry.hint.relativePath).sort()).toEqual(["Tall Window.hly", "Window.hly"]);
    const version = found[0];
    const packedHouse = await copy(house, {
      newDocumentId: NEW_HOUSE, newRevisionId: NEW_REV,
      references: { [version.key]: target(NEW_WINDOW, "Links/Window.hly") },
      links: { [toTall]: target(NEW_TALL, "Links/Tall Window.hly") },
    });

    const project = projectOf(packedHouse);
    expect(project.links).toEqual({ [toWindow]: { documentId: NEW_WINDOW, relativePath: "Links/Window.hly" }, [toTall]: { documentId: NEW_TALL, relativePath: "Links/Tall Window.hly" } });
    expect(Object.values(project.linkedVersions).map((entry: any) => entry.documentId).sort()).toEqual([NEW_WINDOW, NEW_TALL].sort());
    const read = await readLinkedFile(packedHouse);
    expect(read.status).toBe("ok");
    expect((read as any).version.dependencies.map((entry: any) => entry.documentId).sort()).toEqual([NEW_WINDOW, NEW_TALL].sort());
    expect(strFromU8(unzipSync(packedHouse)["project.json"])).not.toContain(WINDOW);

    // Opened from the package, the two are still two relationships, to two documents.
    app.close();
    app = await App.openBytes(packedHouse);
    await app.settle(800);
    const needed = posted("linked.needed").at(-1).links.map((entry: any) => [entry.link, entry.sourceDocumentId, entry.hint.relativePath, entry.instances]).sort();
    expect(needed).toEqual([[toWindow, NEW_WINDOW, "Links/Window.hly", 1], [toTall, NEW_TALL, "Links/Tall Window.hly", 1]].sort());

    // One level further up: Street links House.
    app.close();
    app = await App.open([box("Road", { x: 500 })]);
    await insert(house, "House", "House.hly");
    const street = await save(STREET);
    const [houseVersion] = await references(street);
    expect(houseVersion.dependencies.map((entry: any) => entry.sourceDocumentId)).toEqual([WINDOW]);
    const below = houseVersion.dependencies[0];
    const becomes = (newDocumentId: string) => ({ sourceDocumentId: WINDOW, designContentHash: below.designContentHash, publishedContentHash: below.publishedContentHash, newDocumentId });
    const packedStreet = await copy(street, {
      newDocumentId: NEW_STREET, newRevisionId: NEW_REV,
      references: { [houseVersion.key]: target(NEW_HOUSE, "Links/House.hly") },
      dependencies: [becomes(NEW_WINDOW), becomes(NEW_TALL)],
    });
    const streetRead = await readLinkedFile(packedStreet);
    expect(streetRead.status).toBe("ok");
    expect((streetRead as any).version.dependencies.map((entry: any) => entry.documentId).sort()).toEqual([NEW_HOUSE, NEW_WINDOW, NEW_TALL].sort());
    expect((Object.values(projectOf(packedStreet).linkedVersions)[0] as any).dependencies.map((entry: any) => entry.documentId).sort()).toEqual([NEW_WINDOW, NEW_TALL].sort());
  }, 240_000);

  it("two houses that are duplicates of each other, each with its own window below, keep their own", async () => {
    app = await App.open([box("Pane", { width: 20 } as never)]);
    const windowFile = await save(WINDOW);
    app.close();
    app = await App.open([box("Wall", { x: -200 })]);
    await insert(windowFile, "Window", "Window.hly");
    const house = await save(HOUSE);
    app.close();
    app = await App.open([box("Road", { x: 500 })]);
    const north = await insert(house, "North", "North/House.hly");
    const south = await insert(house, "South", "South/House.hly");
    const street = await save(STREET);
    const [houseVersion] = await references(street);
    const below = houseVersion.dependencies[0];
    const own = (newDocumentId: string) => [{ sourceDocumentId: WINDOW, designContentHash: below.designContentHash, publishedContentHash: below.publishedContentHash, newDocumentId }];
    const [NORTH_HOUSE, SOUTH_HOUSE] = [id("e"), id("f")];
    const packed = await copy(street, {
      newDocumentId: NEW_STREET, newRevisionId: NEW_REV, references: {},
      links: { [north]: { ...target(NORTH_HOUSE, "Links/North/House.hly"), dependencies: own(NEW_WINDOW) }, [south]: { ...target(SOUTH_HOUSE, "Links/South/House.hly"), dependencies: own(NEW_TALL) } },
      dependencies: [...own(NEW_WINDOW), ...own(NEW_TALL)],
    });
    const byId = new Map(Object.values(projectOf(packed).linkedVersions).map((entry: any) => [entry.documentId, entry.dependencies.map((dependency: any) => dependency.documentId)]));
    expect(byId).toEqual(new Map([[NORTH_HOUSE, [NEW_WINDOW]], [SOUTH_HOUSE, [NEW_TALL]]]));
    expect((await readLinkedFile(packed)).status).toBe("ok");
  }, 240_000);
});
