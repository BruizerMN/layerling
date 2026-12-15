/**
 * Loads every built worker as a browser loads one, with no window and no document, and has the publication worker compile
 * a small design. Unit and editor tests run with a DOM and cannot see this: Next replaces `typeof window` with "object"
 * in client bundles, so such a guard passes in a worker too, and a worker that fails while loading says nothing at all.
 */
import { readdir, readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const exportRoot = join(repositoryRoot, "apps", "web", ".next-export");
const chunksRoot = join(exportRoot, "_next", "static", "chunks");
const origin = "http://app.invalid/";

const fileFor = (url) => join(exportRoot, decodeURIComponent(new URL(url, `${origin}_next/static/chunks/worker.js`).pathname));

async function listJavaScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listJavaScriptFiles(path) : [path];
  }));
  return files.flat().filter((path) => path.endsWith(".js"));
}

const errors = [];
process.on("unhandledRejection", (error) => errors.push(error));
const describe = () => errors.map((error) => String(error?.stack ?? error).split("\n").slice(0, 6).join("\n")).join("\n");

async function until(condition, milliseconds) {
  for (const end = Date.now() + milliseconds; Date.now() < end && !condition() && errors.length === 0;) await new Promise((resolve) => setTimeout(resolve, 20));
  return condition();
}

/** A worker's global scope: what a module worker has, and nothing that only a page has. */
function workerScope() {
  const posted = [];
  const loaded = [];
  const context = vm.createContext({
    console: { ...console, log() {}, info() {}, debug() {}, warn() {} },
    URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    performance, crypto, structuredClone, atob, btoa, Blob, MessageChannel, AbortController, Event, EventTarget, Response,
    navigator: { language: "en", languages: ["en"], hardwareConcurrency: 4, userAgent: "vm" },
    location: new URL(`${origin}_next/static/chunks/worker.js`),
    fetch: async (url) => {
      const path = fileFor(String(url));
      const body = await readFile(path);
      return new Response(body, { headers: { "content-type": path.endsWith(".wasm") ? "application/wasm" : "application/octet-stream" } });
    },
    postMessage: (message) => posted.push(message),
    addEventListener() {},
    removeEventListener() {},
  });
  context.self = vm.runInContext("globalThis", context);
  context.importScripts = (...urls) => {
    for (const url of urls) {
      const source = readFileSync(fileFor(url), "utf8");
      loaded.push(source);
      vm.runInContext(source, context, { filename: fileFor(url) });
    }
  };
  return { context, posted, loaded };
}

// One of each thing whose drawing has asked for a canvas, a picture or a typeface.
const solid = (id, patch) => ({ id, name: id, kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, width: 10, depth: 8, height: 6, size: 10, rotation: 0, ...patch });
const request = {
  language: "en",
  assetBase: origin,
  fonts: [],
  buffers: [],
  shapes: [
    solid("box"),
    solid("turned", { kind: "cylinder", x: 30, rotation: 30 }),
    solid("group", { kind: "group", x: -30, groupedShapes: [solid("body"), solid("cut", { kind: "cylinder", hole: true, width: 4, depth: 4, color: "#0098c7" })] }),
    solid("text", { kind: "text", text: "Ab", z: 30, size: 20, width: 30, depth: 20 }),
    solid("ruler", { kind: "ruler", z: -30, width: 60, depth: 8, height: 1 }),
    solid("picture", { kind: "imagePlate", z: 60, height: 1, imagePlate: { dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" } }),
  ],
  input: { documentId: "11111111-1111-4111-8111-111111111111", revisionId: "00000000-0000-4000-8000-000000000001", designContentHash: "a".repeat(64), algorithm: "verify" },
};

let workers = 0;
let compiled = 0;
const refusals = [];
for (const path of await listJavaScriptFiles(chunksRoot)) {
  const source = await readFile(path, "utf8");
  if (!(source.includes("importScripts(") && source.includes("static/chunks/"))) continue;
  workers += 1;
  const { context, posted, loaded } = workerScope();
  vm.runInContext(source, context, { filename: path });
  if (!(await until(() => posted.length > 0, 10_000))) throw new Error(`Worker ${path} did not come up without a window.\n${describe()}`);
  if (![source, ...loaded].some((chunk) => chunk.includes("publishedContentHash"))) continue;
  // Made inside the worker's own realm, as a message that had crossed to it would be.
  vm.runInContext(`self.onmessage({ data: ${JSON.stringify(request)} })`, context);
  await until(() => posted.length > 1, 30_000);
  const answer = posted[1];
  // Other workers carry the linked types too; they refuse the request. Only the publication worker says "done".
  if (answer?.type !== "done") {
    refusals.push(`${path}: ${answer?.message ?? answer?.error ?? "no answer"}`);
    continue;
  }
  const bodies = answer.record.bodies;
  const incomplete = bodies.filter((body) => body.geometry !== "ok" || body.appearance !== "ok");
  if (bodies.length < 4 || incomplete.length > 0) throw new Error(`The publication worker compiled ${bodies.length} bodies, incomplete: ${JSON.stringify(incomplete)}`);
  compiled += 1;
}
if (workers === 0 || compiled !== 1) throw new Error(`Expected one publication worker among the built workers; found ${compiled} in ${workers}.\n${refusals.join("\n")}\n${describe()}`);
console.log(`Verified ${workers} worker(s) load without a window, and the publication worker compiles.`);
process.exit(0);
