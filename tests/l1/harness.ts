/*
 * The editor mounted AS THE NATIVE APP RUNS IT, over a stand-in host (tests/l1/README.md): the real NativeDocumentShell, the real
 * LayerlingEditor, the real host bridge and protocol. Only the 3D viewport is replaced (no WebGL here), and the host is this file.
 * The document is observed the way the app saves it: a `document.save` request, and the package that comes back.
 */
import { webcrypto } from "node:crypto";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { strFromU8, unzipSync } from "fflate";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { startHostBridge } from "@/lib/host/hostBridge";
import { exportLylProject } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { NativeDocumentShell } from "@/components/NativeDocumentShell";
import type { WorkplaneShape } from "@/types/layerling";

const scheduler = (globalThis as unknown as { l1Scheduler: typeof import("./setup").scheduler }).l1Scheduler;
export const DOCUMENT_ID = "l1-document-0001";
const SESSION = "l1-session-0001";
const TOKEN = "L1documentTokenAbCdEfGhIjKlMnOpQrStUvWxYz01";

export function box(name: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return { id: name, name, kind: "box", color: "#cc4433", x: 0, z: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0, ...extra };
}

/** One object as a test compares it. */
export type Seen = { name: string; x: number; width: number; height: number; locked: boolean; hidden: boolean };
export type Scene = Record<string, Seen>;

export function sceneOf(shapes: ReadonlyArray<Record<string, unknown>>): Scene {
  const out: Scene = {};
  for (const shape of shapes) {
    out[String(shape.id)] = { name: String(shape.name), x: Number(shape.x), width: Number(shape.width), height: Number(shape.height), locked: Boolean(shape.locked), hidden: Boolean(shape.hidden) };
  }
  return out;
}

/** What else the opened file holds. */
export type Extras = Partial<Pick<Parameters<typeof exportLylProject>[0], "notes" | "visualGroups">>;

export interface Saved {
  /** The package itself. */
  bytes: Uint8Array;
  /** The root objects of the saved current state. */
  scene: Scene;
  ids: string[];
  revision: number;
  signature: string;
  document: Record<string, any>;
}

type Post = { type: string; payload: Record<string, any> };

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function prepareDom() {
  const g = globalThis as any;
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as never;
  g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  if (!g.crypto?.subtle) Object.defineProperty(g, "crypto", { value: webcrypto, configurable: true });
}

export class App {
  readonly posts: Post[] = [];
  private seq = 0;
  private uploads = new Map<string, Uint8Array[]>();
  private root: Root | null = null;
  private container!: HTMLDivElement;
  private stopBridge: () => void = () => {};
  private window_: any;
  /**
   * The AI (MCP) bridge, for the tests that drive it (family 6). Off unless a test file sets `App.mcp = true` before opening: the editor then finds a bridge
   * that says it is remote (`?status=1`) and polls it; `mcp()` queues one command and waits for its result. The poll waits for a command (no busy loop).
   * The native product never starts this bridge (static export); this reaches the development path only.
   */
  static mcp = false;
  private mcpQueue: Array<{ id: string; action: string; params: Record<string, unknown>; createdAt: number }> = [];
  private mcpWake: (() => void) | null = null;
  private mcpResults = new Map<string, { ok: boolean; data?: any; error?: string }>();
  private mcpClosed = false;
  async mcp(action: string, params: Record<string, unknown> = {}): Promise<{ ok: boolean; data?: any; error?: string }> {
    const id = `mcp${++this.seq}`;
    this.mcpQueue.push({ id, action, params, createdAt: Date.now() });
    this.mcpWake?.();
    await this.until(() => this.mcpResults.has(id), `the MCP result of ${action}`);
    return this.mcpResults.get(id)!;
  }

  static async open(shapes: WorkplaneShape[], extras: Extras = {}): Promise<App> {
    return App.openBytes(await exportLylProject({
      identity: "hundchen", writerVersion: "Hundchen Layers 0.3.0", projectId: "l1-project", projectName: "L1", createdAt: 1_700_000_000_000, modifiedAt: 1_700_000_000_000,
      shapes, history: [editorHistoryEntry(shapes, [], extras.notes ?? [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0, ...extras,
    }));
  }

  /** Opens a package as a file document (a save's own bytes, to reopen what was written). */
  static async openBytes(bytes: Uint8Array): Promise<App> {
    const app = new App();
    await app.start(bytes);
    return app;
  }

  private async start(bytes: Uint8Array) {
    prepareDom();
    window.localStorage.clear();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/__host__/doc/")) return new Response(bytes.slice(), { status: 200, headers: { "content-length": String(bytes.byteLength) } });
      const upload = url.match(/\/__host__\/save\/([^?]+)\?offset=(\d+)/);
      if (upload) {
        const chunk = new Uint8Array(init!.body as Uint8Array).slice();
        const list = this.uploads.get(upload[1]) ?? [];
        list.push(chunk);
        this.uploads.set(upload[1], list);
        return new Response(JSON.stringify({ next: Number(upload[2]) + chunk.byteLength }), { status: 200 });
      }
      if (App.mcp && url.includes("/api/layerling-mcp")) {
        if (url.includes("status=1")) return new Response(JSON.stringify({ remote: true }), { status: 200 });
        const body = JSON.parse(String(init?.body ?? "{}"));
        if (body.type === "result") this.mcpResults.set(body.result.commandId, body.result);
        if (body.type !== "poll") return new Response("{}", { status: 200 });
        while (!this.mcpQueue.length && !this.mcpClosed && !init?.signal?.aborted) await new Promise<void>((resolve) => { this.mcpWake = resolve; setTimeout(resolve, 200); });
        if (this.mcpClosed || init?.signal?.aborted) throw new DOMException("closed", "AbortError");
        return new Response(JSON.stringify({ command: this.mcpQueue.shift() }), { status: 200 });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    this.window_ = {
      location: { protocol: "layerling:" },
      __layerlingHostBootstrap: { host: { name: "HundchenLayerling", version: "0.3.0" }, protocol: { min: 1, max: 3 }, session: SESSION },
      webkit: { messageHandlers: { layerlingHost: { postMessage: async (message: any) => {
        this.posts.push({ type: message.type, payload: message.payload });
        const ok = (payload: unknown) => ({ id: message.id, ok: true, type: `${message.type}.ok`, payload });
        if (message.type === "hello") return ok({ protocol: 3, host: { name: "HundchenLayerling", version: "0.3.0" }, capabilities: message.payload.capabilities });
        if (message.type === "document.request") return ok({ document: { kind: "file", documentId: DOCUMENT_ID, fileName: "L1.hly", byteLength: bytes.byteLength, modifiedAt: 1, url: `layerling://app/__host__/doc/${TOKEN}` } });
        return ok({});
      } } } },
    };
    this.stopBridge = startHostBridge(this.window_);
    this.container = document.createElement("div");
    document.body.appendChild(this.container);
    this.root = createRoot(this.container);
    this.root.render(createElement(NativeDocumentShell));
    await this.until(() => this.posts.some((post) => post.type === "document.opened" || post.type === "document.failed"), "the document to open", 60_000);
    const failed = this.posts.find((post) => post.type === "document.failed");
    if (failed) throw new Error(`harness: the document did not open: ${failed.payload.message}`);
    await this.settle(600);
  }

  close() {
    this.mcpClosed = true;
    this.mcpWake?.();
    scheduler.release();
    this.root?.unmount();
    this.container?.remove();
    this.stopBridge();
  }

  private async until(done: () => boolean, what: string, ms = 20_000) {
    const end = Date.now() + ms;
    while (!done()) {
      if (Date.now() > end) throw new Error(`harness: timed out waiting for ${what}`);
      await pause(10);
    }
  }

  /** Delivers one host event, synchronously: two calls in a row are two messages with no render between them. */
  send(type: string, payload: Record<string, unknown> = {}) {
    const result = this.window_.layerlingHostBridge.receive({ session: SESSION, protocol: 3, id: `h${++this.seq}`, type, payload: { documentId: DOCUMENT_ID, ...payload } });
    if (!result.ok) throw new Error(`harness: the page refused ${type}: ${result.message}`);
  }

  // ---- what the person (through the host) does ----
  /** What the app sends while its Inspector is shown: the native Inspector presents every context, one object's rows included (the page draws no Inspector). */
  inspectorShown() { this.send("inspector.watch", { watching: true, handles: ["tabs", "project", "empty", "tool", "nested", "multi", "object"] }); }
  select(...ids: string[]) { this.send("objects.invoke", { op: "select", args: { ids, mode: "replace" } }); }
  /** Reads the CURRENT objects (it looks the object up where the editor keeps them) and writes one name: an ordinary, unrelated edit. */
  rename(id: string, name: string) { this.send("objects.invoke", { op: "rename", args: { id, name } }); }
  setLocked(id: string, value: boolean) { this.send("objects.invoke", { op: "setLocked", args: { id, value } }); }
  setHidden(id: string, value: boolean) { this.send("objects.invoke", { op: "setHidden", args: { id, value } }); }
  command(command: string) { this.send("ui.command", { command }); }
  inspector(objectId: string, rowId: string, op: string, extra: Record<string, unknown> = {}) {
    const n = ++this.seq;
    this.send("inspector.invoke", { opId: `op${n}`, seq: n, objectIds: [objectId], rowId, op, ...extra });
    return `op${n}`;
  }
  async ack(opId: string): Promise<Record<string, any>> {
    await this.until(() => this.posts.some((post) => post.type === "inspector.ack" && post.payload.opId === opId), `the answer to ${opId}`);
    return this.posts.find((post) => post.type === "inspector.ack" && post.payload.opId === opId)!.payload;
  }

  // ---- rendering (setup.ts) ----
  /** From here on React does nothing by itself: renders and effect flushes wait until the test runs them, or releases. */
  hold() { scheduler.hold(); }
  /** One render with its commit. False when React has none waiting. */
  render() { return scheduler.run("render"); }
  /** The effects of the last commit. False when none are waiting. */
  effects() { return scheduler.run("effects"); }
  waiting() { return scheduler.waiting(); }
  release() { scheduler.release(); }
  /** Runs held renders and effect flushes, oldest first, until React has nothing waiting. Stays held. */
  async drain() {
    for (let i = 0; i < 200; i += 1) {
      const [next] = await this.waiting();
      if (!next) return;
      await (next === "render" ? this.render() : this.effects());
    }
    throw new Error("harness: React never ran out of work");
  }
  async settle(quiet = 150) {
    scheduler.release();
    await pause(quiet);
  }

  // ---- the native Inspector's fields (they live in the Swift app; here is what it sends) ----
  /*
   * What is typed in a native field and not yet committed exists only in the app (InspectorFieldSession), so no test here can hold a draft. What these tests
   * can state is what the page does with the messages the app sends when it ends one. WHEN the app ends one (focus leaving, the object changing, Save and menu
   * commands through InspectorFlushGate) is the app's own and is covered, if at all, by the native tests.
   */
  /** The row of the object the native Inspector was last given: its context, with every later values message applied. */
  row(objectId: string, rowId: string): Record<string, any> {
    let found: Record<string, any> | undefined;
    let ctxId = -1;
    for (const post of this.posts) {
      if (post.type === "inspector.context") {
        ctxId = post.payload.objectIds?.join() === objectId ? post.payload.ctxId : -1;
        if (ctxId >= 0) found = post.payload.rows.find((row: any) => row.id === rowId);
      } else if (post.type === "inspector.values" && post.payload.ctxId === ctxId && found) {
        found = { ...found, ...post.payload.rows.find((row: any) => row.id === rowId) };
      }
    }
    if (!found) throw new Error(`harness: the native Inspector was given no row "${rowId}" for ${objectId}`);
    return found;
  }
  /**
   * The app commits what was typed in a field (InspectorCoordinator.commit). Resolves at the end of that host message: the next message is a task of its own, so
   * the page's promises have run by then and React (a task too) has not necessarily. No render is waited for and no answer: the next call follows at once.
   */
  async commitField(objectId: string, rowId: string, text: string): Promise<string> {
    const opId = this.inspector(objectId, rowId, "setValue", { text });
    for (let i = 0; i < 20; i += 1) await null;
    return opId;
  }
  /** The barrier the app puts before a menu command, Save and close (InspectorFlushGate): the page confirms every edit sent so far. */
  async flush() {
    const token = `flush${++this.seq}`;
    this.send("inspector.flush", { token });
    await this.until(() => this.posts.some((post) => post.type === "inspector.flushed" && post.payload.token === token), `the flush ${token}`);
  }
  /** True once the page has answered this edit. */
  answered(opId: string): boolean { return this.posts.some((post) => post.type === "inspector.ack" && post.payload.opId === opId); }

  // ---- observing the document ----
  private watchingObjects = false;
  /** The Objects Sidebar's own tree as the page describes it NOW (it works while a group is open, when saving is refused). */
  async outline(): Promise<string> {
    if (this.watchingObjects) this.send("objects.watch", { watching: false });
    const before = this.posts.length;
    this.watchingObjects = true;
    this.send("objects.watch", { watching: true });
    await this.until(() => this.posts.slice(before).some((post) => post.type === "objects.tree"), "the object tree");
    const tree = this.posts.slice(before).find((post) => post.type === "objects.tree")!.payload;
    const walk = (row: any): string => `${row.name}${row.editing ? "*" : ""}${row.items?.length ? `(${row.items.map(walk).join(",")})` : ""}`;
    return tree.rows.map(walk).join(" ");
  }
  /** The ids by name, from the same tree. */
  async ids(): Promise<Record<string, string>> {
    await this.outline();
    const out: Record<string, string> = {};
    // The first row of a name, outermost first (a part of a group may share its group's name).
    const walk = (row: any) => { out[row.name] ??= row.id; row.items?.forEach(walk); };
    [...this.posts].reverse().find((post) => post.type === "objects.tree")!.payload.rows.forEach(walk);
    return out;
  }
  /** What a save taken now would write. Recovery reason: nothing is marked saved. */
  /** What was uploaded under an upload token, in one piece. */
  uploaded(token: string): Uint8Array {
    const chunks = this.uploads.get(token) ?? [];
    const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.byteLength, 0));
    chunks.reduce((offset, chunk) => (bytes.set(chunk, offset), offset + chunk.byteLength), 0);
    return bytes;
  }

  async save(reason = "recovery", fileIdentity = { documentId: crypto.randomUUID() as string, revisionId: crypto.randomUUID() as string }, extra: Record<string, unknown> = {}): Promise<Saved> {
    const saveId = `save-${++this.seq}`;
    this.send("document.save", { saveId, uploadToken: saveId, fileName: null, reason, fileIdentity, ...extra });
    await this.until(() => this.posts.some((post) => (post.type === "document.save.commit" || post.type === "document.save.failed") && post.payload.saveId === saveId), "the save");
    const answer = this.posts.find((post) => (post.type === "document.save.commit" || post.type === "document.save.failed") && post.payload.saveId === saveId)!;
    if (answer.type === "document.save.failed") throw new Error(`harness: save failed: ${answer.payload.message}`);
    const chunks = this.uploads.get(saveId)!;
    const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.byteLength, 0));
    chunks.reduce((offset, chunk) => (bytes.set(chunk, offset), offset + chunk.byteLength), 0);
    const document = JSON.parse(strFromU8(unzipSync(bytes)["project.json"]));
    const state = document.states.find((entry: any) => entry.id === document.sceneStateId) ?? document.states.at(-1);
    const byId = new Map(state.nodes.map((node: any) => [node.nodeId, node]));
    const roots = state.rootNodeIds.map((id: string) => (byId.get(id) as any).definition);
    return { bytes, scene: sceneOf(roots), ids: roots.map((shape: any) => String(shape.id)), revision: answer.payload.revision, signature: answer.payload.signature, document };
  }
  async scene(): Promise<Scene> { return (await this.save()).scene; }

  async undo() { this.command("edit.undo"); await this.settle(); }
  async redo() { this.command("edit.redo"); await this.settle(); }
  /** Every distinct scene the person can get back to by undoing from here, newest first. Leaves the document at the oldest. */
  async undoChain(limit = 12): Promise<Scene[]> {
    const chain = [await this.scene()];
    for (let i = 0; i < limit; i += 1) {
      await this.undo();
      const scene = await this.scene();
      if (JSON.stringify(scene) === JSON.stringify(chain.at(-1))) break;
      chain.push(scene);
    }
    return chain;
  }
  /** The revisions the page has told the host about, in order. */
  revisions(): number[] {
    return this.posts.filter((post) => post.type === "document.changed").map((post) => post.payload.revision);
  }
}
