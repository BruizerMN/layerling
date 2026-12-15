// @vitest-environment jsdom
/*
 * LSO: a source file saved without a publication of its current design (an older Hundchen, or an edit made elsewhere) is
 * compiled read only when the host asks, with progress, and the host can call it off. The file is never written.
 */
import { unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const SOURCE = "66666666-6666-4666-8666-666666666666";
const REVISION = "00000000-0000-4000-8000-000000000007";

/** A saved document, and the same file as an older Hundchen would have left it: without its publication. */
async function sourceFiles() {
  const source = await App.open([box("Pane", { width: 30 } as never), box("Frame", { x: 60 } as never)]);
  const { bytes } = await source.save("save", { documentId: SOURCE, revisionId: REVISION, ancestors: [] } as never);
  source.close();
  const entries = unzipSync(bytes);
  const without = Object.fromEntries(Object.entries(entries).filter(([name]) => !name.startsWith("published/")));
  expect(Object.keys(without).length).toBeLessThan(Object.keys(entries).length);
  return { published: bytes, unpublished: zipSync(without) };
}

let counter = 0;
const posted = (type: string) => app.posts.filter((post) => post.type === type).map((post) => post.payload as any);
async function waitFor<T>(find: () => T | undefined, what: string): Promise<T> {
  for (let i = 0; i < 400; i += 1) {
    const found = find();
    if (found) return found;
    await app.settle(50);
  }
  throw new Error(`no ${what}`);
}

async function open(bytes: Uint8Array, extra: Record<string, unknown> = {}) {
  const requestId = `c${(counter += 1)}`;
  const token = `OlderToken${String(counter).padStart(4, "0")}AbCdEfGhIjKlMnOpQrStUvWxYz`;
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (String(input).endsWith(`/__host__/doc/${token}`)
    ? new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } })
    : before(input, init))) as typeof fetch;
  app.send("linked.open", { requestId, file: { kind: "file", documentId: SOURCE, fileName: "Window.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${token}` }, ...extra });
  return { requestId, restore: () => { globalThis.fetch = before; } };
}
const answer = (requestId: string) => waitFor(() => posted("linked.opened").find((payload) => payload.requestId === requestId), "linked.opened");

describe("a source file without a publication of its current design", () => {
  it("is unavailable unless the host asks for it to be compiled", async () => {
    const { unpublished } = await sourceFiles();
    app = await App.open([box("Wall", { x: -200 })]);
    const request = await open(unpublished);
    const opened = await answer(request.requestId);
    request.restore();
    expect(opened.status).toBe("unavailable");
    expect(opened.source).toEqual({ sourceDocumentId: SOURCE, revisionId: REVISION });
  });

  it("is compiled read only on request, to the very content its own save publishes, with progress", async () => {
    const { published, unpublished } = await sourceFiles();
    app = await App.open([box("Wall", { x: -200 })]);
    const known = await open(published);
    const real = await answer(known.requestId);
    known.restore();
    expect(real.status).toBe("ok");

    const request = await open(unpublished, { compile: {} });
    const opened = await answer(request.requestId);
    request.restore();
    expect(opened.status).toBe("ok");
    expect(opened.compiled).toBe(true);
    expect(opened.source.sourceDocumentId).toBe(SOURCE);
    expect(opened.source.revisionId).toBe(REVISION);
    // What the file's own save would have published, so that nothing looks updated when it is saved next.
    expect(opened.source.publishedContentHash).toBe(real.source.publishedContentHash);
    expect(opened.source.designContentHash).toBe(real.source.designContentHash);
    const progress = posted("linked.progress").filter((payload) => payload.requestId === request.requestId);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.at(-1)).toMatchObject({ total: 2 });

    // And it can be inserted like any opened file.
    app.send("linked.apply", { requestId: "ins1", operation: { kind: "insert", name: "Window" }, opened: request.requestId });
    const result = await waitFor(() => posted("linked.result").find((payload) => payload.requestId === "ins1"), "linked.result");
    expect(result.outcome).toBe("applied");
  });

  it("answers nothing for a compile the host has released", async () => {
    const { unpublished } = await sourceFiles();
    app = await App.open([box("Wall", { x: -200 })]);
    const request = await open(unpublished, { compile: {} });
    app.send("linked.release", { requestId: request.requestId });
    await app.settle(1500);
    request.restore();
    expect(posted("linked.opened").some((payload) => payload.requestId === request.requestId)).toBe(false);
  });

  it("compiles within a bound the host gives", async () => {
    const { unpublished } = await sourceFiles();
    app = await App.open([box("Wall", { x: -200 })]);
    const request = await open(unpublished, { compile: { budgetMs: 1000 } });
    const opened = await answer(request.requestId);
    request.restore();
    // A two-body file is compiled well within a second here: the bound is honoured, not tripped.
    expect(opened.status).toBe("ok");
  });
});
