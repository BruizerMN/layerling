// @vitest-environment jsdom
/*
 * Native format 2: the real editor writes exactly the identity the host sends with a save, reports the one it opened, and
 * reports none for a format 1 document.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

const IDENTITY = { documentId: "0f8fad5b-d9cb-469f-a165-70867728950e", revisionId: "7c9e6679-7425-40de-944b-e07fc1f90ae7" };
const opened = (app: App) => app.posts.find((post) => post.type === "document.opened")!.payload;

let app: App;
afterEach(() => app?.close());

describe("file identity through the app", () => {
  it("a format 1 document reports null; its save writes the host's identity, which a reopen reports", async () => {
    app = await App.open([box("A")]);
    const files = unzipSync((await app.save()).bytes);
    app.close();
    const document = JSON.parse(strFromU8(files["project.json"]));
    Object.assign(document, { formatVersion: 1, minimumReaderVersion: 1 });
    delete document.documentId;
    delete document.revisionId;
    delete document.requiredFeatures;
    files["project.json"] = strToU8(JSON.stringify(document));
    files["published/mesh.bin"] = new Uint8Array([1, 2, 3]);

    app = await App.openBytes(zipSync(files));
    expect(opened(app).fileIdentity).toBeNull();
    const saved = await app.save("save", IDENTITY);
    const written = unzipSync(saved.bytes);
    expect(JSON.parse(strFromU8(written["project.json"]))).toMatchObject({ formatVersion: 2, minimumReaderVersion: 2, ...IDENTITY, requiredFeatures: [] });
    // The save writes its own publication (LSO); the foreign published/mesh.bin is not carried.
    expect(Object.keys(written).filter((name) => name.startsWith("published/")).sort())
      .toEqual(["published/appearance.bin", "published/geometry.bin", "published/manifest.json"]);
    app.close();

    app = await App.openBytes(saved.bytes);
    expect(opened(app).fileIdentity).toEqual(IDENTITY);
  });
});
