/*
 * Builds the page with vite, serves it, drives it in a headless Chrome and prints what it reports.
 *   node tests/browser/partColor/run.mjs [--design=path.lyl] [--chunk=path-of-an-exported-worker-chunk-dir]
 * Needs an installed Chrome (CHROME=path to override). No window is opened.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, existsSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const options = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, "").split("=")));
const out = mkdtempSync(path.join(tmpdir(), "part-colour-page-"));

await build({
  configFile: false, root: here, base: "/", logLevel: "error",
  publicDir: path.join(root, "apps/web/public"),
  oxc: { jsx: { runtime: "automatic" } },
  resolve: { alias: { "@": path.join(root, "apps/web/src") } },
  define: { "process.env.NEXT_PUBLIC_BUILD_ID": '""', "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  worker: { format: "es" },
  build: { outDir: out, emptyOutDir: true, target: "es2022" },
});

const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" };
const server = createServer((request, response) => {
  const url = decodeURIComponent(request.url.split("?")[0]);
  let file = null;
  if (url === "/design.lyl") file = options.design ?? null;
  else if (url.startsWith("/_next/") && options.export) file = path.join(options.export, url);
  else file = path.join(out, url === "/" ? "index.html" : url);
  if (!file || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const profile = mkdtempSync(path.join(tmpdir(), "part-colour-chrome-"));
const chrome = spawn(process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
  "--disable-background-networking", "--disable-component-update", "--disable-sync", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "about:blank",
]);
/** Chrome's crash handler detaches and can hold these pipes open after Chrome is gone, which would keep this process alive for ever. */
async function shutDown() {
  chrome.kill();
  chrome.stdout.destroy();
  chrome.stderr.destroy();
  server.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  rmSync(profile, { recursive: true, force: true });
  rmSync(out, { recursive: true, force: true });
}

let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let text = "";
    // A first launch on a busy machine has taken more than half a minute.
    const late = setTimeout(() => reject(new Error(`no DevTools address: ${text.slice(0, 500)}`)), 120_000);
    chrome.stderr.on("data", (data) => {
      text += data;
      const found = text.match(/DevTools listening on (ws:\/\/\S+)/);
      if (found) {
        clearTimeout(late);
        resolve(found[1]);
      }
    });
  });
  socket = new WebSocket(endpoint);
  await new Promise((resolve) => (socket.onopen = resolve));
} catch (error) {
  await shutDown();
  throw error;
}

let sequence = 0;
const waiting = new Map();
const log = [];
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(message.params.type)) log.push(message.params.args.map((a) => a.value ?? a.description).join(" "));
  if (message.method === "Runtime.exceptionThrown") log.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
  waiting.get(message.id)?.(message);
  waiting.delete(message.id);
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++sequence;
    waiting.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);

const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, timeout: 900_000 }, sessionId);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};

/** A newly loaded page: nothing cached from the measurement before. */
async function fresh() {
  await send("Page.navigate", { url: "about:blank" }, sessionId);
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  for (let n = 0; ; n += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const title = await evaluate("document.title").catch(() => "");
    if (title === "ready") return;
    if (title.startsWith("failed") || n > 600) throw new Error(`${title}\n${log.join("\n")}`);
  }
}

try {
  await fresh();
  console.log(JSON.stringify({ chrome: await evaluate("navigator.userAgent.match(/Chrome\\/[\\d.]+/)[0]") }));
  if (options.chunk) console.log(JSON.stringify({ exportedWorker: await evaluate(`tests.foreignWorker(${JSON.stringify(options.chunk)})`) }));
  else {
    for (const mode of ["no colours", "synchronous", "worker", "sliced fallback"]) {
      await fresh();
      const result = await evaluate(`tests.measure(${JSON.stringify(mode)})`);
      console.log(JSON.stringify({ ...result, runnersMade: await evaluate("tests.runnerKinds()") }));
    }
    await fresh();
    console.log(JSON.stringify({ cancellation: await evaluate("tests.cancellation()") }));
    await fresh();
    console.log(JSON.stringify({ renderer: await evaluate("tests.rendererResources()") }));
    await fresh();
    console.log(JSON.stringify({ eviction: await evaluate("tests.eviction()") }));
  }
  console.log(JSON.stringify({ consoleErrorsAndWarnings: log.slice(0, 8) }));
} finally {
  socket.close();
  await shutDown();
}
