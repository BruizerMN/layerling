import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHostBridge, type HostEnvironment, type HostReceiver } from "@/lib/host/hostBridge";
import { DOCUMENT_CAPABILITY, OBJECTS_OPS, SAVE_CAPABILITY, UI_CAPABILITY, parseHostEvent, type HostEvent, type HostRequest } from "@/lib/host/hostProtocol";
import { parseObjectsInvoke } from "@/lib/host/nativeObjects";

/*
 * Build 0138, regression for the activation blocker (the toggle and the View menu item did nothing in the delivered app): the op `isolation` was handled by the page's parser but missing from the protocol's op lists on BOTH
 * sides (this file's `OBJECTS_OPS`, and the host's `HostProtocol.objectsOps`), so the host never sent it and the page would have refused it. The earlier tests looked at each side alone (the parser, the source text); none sent
 * the request across the BOUNDARY. These do: every op the page can act on must pass the protocol's own event parser, and the request and the state report must cross a real bridge.
 */
const uiDir = path.resolve(__dirname, "../../apps/web/src/lib/host/fixtures/ui");
const v3Dir = path.resolve(__dirname, "../../apps/web/src/lib/host/fixtures/v3");
const fx = (name: string, dir = uiDir) => JSON.parse(readFileSync(path.join(dir, name), "utf8")) as Record<string, unknown>;
const DOC = "d0c00002-aaaa-4bbb-8ccc-000000000002";

/** Every op of `ObjectsInvoke` with arguments the page's parser accepts. Adding an op to the page without adding it here (and so to the protocol) fails the first test. */
const OPS: Record<string, Record<string, unknown>> = {
  select: { ids: ["a"], mode: "replace" },
  focus: { rootId: "g", indices: [0] },
  rename: { id: "a", name: "n" },
  setHidden: { id: "a", value: true },
  setLocked: { id: "a", value: true },
  setShapeLocked: { id: "a", value: true },
  moveObjects: { ids: ["a"], beforeId: null },
  addToGroup: { ids: ["a"], groupId: "g" },
  takeOutOfGroup: { groupId: "g", partId: "p", beforeId: null, intoGroupId: null },
  reparent: { ids: ["p"], to: { up: 1 } },
  ungroup: { ids: ["g"] },
  group: { ids: ["a", "b"] },
  openGroup: { rootId: "g", indices: [] },
  finishGroup: {},
  finishToLevel: { groupId: "g" },
  cancelGroup: {},
  cancelGroupConfirmed: {},
  isolation: { enabled: true },
};

describe("the objects.invoke ops cross the protocol boundary", () => {
  it("the protocol's op list is exactly the set of ops the page acts on", () => {
    expect([...OBJECTS_OPS].sort()).toEqual(Object.keys(OPS).sort());
  });
  it("every op the page's parser accepts is also accepted by the protocol's event parser (no silent refusal)", () => {
    for (const [op, args] of Object.entries(OPS)) {
      expect(parseObjectsInvoke(op, args), `page parser: ${op}`).not.toBeNull();
      const event = parseHostEvent({ ...fx("ui.command.event.json"), type: "objects.invoke", payload: { documentId: DOC, op, args } });
      expect(event, `protocol parser: ${op}`).not.toHaveProperty("invalid");
    }
  });
  it("an op nobody handles is refused by the protocol (the list is a real gate)", () => {
    expect(parseHostEvent({ ...fx("ui.command.event.json"), type: "objects.invoke", payload: { documentId: DOC, op: "selfDestruct", args: {} } })).toHaveProperty("invalid");
  });
});

describe("the toggle's request and the state report cross a real bridge (objects.v1 granted)", () => {
  function connected() {
    const posts: HostRequest[] = [];
    let receiver: HostReceiver | null = null;
    const hello = fx("hello.ui.ok.response.json");
    (hello.payload as { capabilities: string[] }).capabilities = [DOCUMENT_CAPABILITY, SAVE_CAPABILITY, UI_CAPABILITY, "objects.v1"];
    const env: HostEnvironment = {
      bootstrap: fx("bootstrap.json", v3Dir),
      post: async (request) => {
        posts.push(request);
        if (request.type === "hello") return { ...hello, id: request.id };
        if (request.type === "ready") return { ...fx("../v1/ready.ok.response.json", v3Dir), id: request.id };
        return { ...fx("ui.state.ok.response.json"), id: request.id, type: `${request.type}.ok` };      // as the host answers: objects.isolation.ok
      },
      installReceiver: (r) => ((receiver = r), () => (receiver = null)),
      log: () => undefined,
    };
    const bridge = createHostBridge(env, { editorVersion: "1.165.2", editorBuild: "abc123def", capabilities: [DOCUMENT_CAPABILITY, SAVE_CAPABILITY, UI_CAPABILITY, "objects.v1"] });
    return { bridge, posts, receiver: () => receiver };
  }
  it("a host `objects.invoke` with op isolation reaches the page's listeners and parses to the command", async () => {
    const h = connected();
    await h.bridge.connect();
    expect(h.bridge.supportsObjects()).toBe(true);
    const seen: HostEvent[] = [];
    h.bridge.onEvent((e) => seen.push(e));
    const reply = h.receiver()!({ ...fx("ui.command.event.json"), type: "objects.invoke", payload: { documentId: DOC, op: "isolation", args: { enabled: true } } });
    expect(reply).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    const event = seen[0] as Extract<HostEvent, { type: "objects.invoke" }>;
    expect(event.type).toBe("objects.invoke");
    expect(parseObjectsInvoke(event.payload.op, event.payload.args)).toEqual({ op: "isolation", enabled: true });
  });
  it("the page's state report `objects.isolation` is posted to the host", async () => {
    const h = connected();
    await h.bridge.connect();
    h.posts.length = 0;
    expect(await h.bridge.sendUi("objects.isolation", { documentId: DOC, enabled: true, paused: false, shown: 2 })).toMatchObject({ ok: true });
    expect(h.posts).toHaveLength(1);
    expect(h.posts[0]).toMatchObject({ type: "objects.isolation", payload: { documentId: DOC, enabled: true, paused: false, shown: 2 } });
  });
  it("without objects.v1 the report is refused cleanly (no throw)", async () => {
    const posts: HostRequest[] = [];
    const env: HostEnvironment = { bootstrap: fx("bootstrap.json", v3Dir), post: async (request) => (posts.push(request), request.type === "hello" ? { ...fx("hello.ui.ok.response.json"), id: request.id } : { ...fx("../v1/ready.ok.response.json", v3Dir), id: request.id }), installReceiver: () => () => undefined, log: () => undefined };
    const bridge = createHostBridge(env, { editorVersion: "1.165.2", editorBuild: "abc123def", capabilities: [DOCUMENT_CAPABILITY, SAVE_CAPABILITY, UI_CAPABILITY] });
    await bridge.connect();
    expect(await bridge.sendUi("objects.isolation", { documentId: DOC, enabled: true, paused: false, shown: null })).toMatchObject({ ok: false });
  });
});

describe("the refusal sheet event (objects.refusals.v1)", () => {
  const withCapabilities = (granted: string[]) => {
    const posts: HostRequest[] = [];
    const hello = fx("hello.ui.ok.response.json");
    (hello.payload as { capabilities: string[] }).capabilities = granted;
    const env: HostEnvironment = {
      bootstrap: fx("bootstrap.json", v3Dir),
      post: async (request) => {
        posts.push(request);
        if (request.type === "hello") return { ...hello, id: request.id };
        if (request.type === "ready") return { ...fx("../v1/ready.ok.response.json", v3Dir), id: request.id };
        return { ...fx("ui.state.ok.response.json"), id: request.id, type: `${request.type}.ok` };
      },
      installReceiver: () => () => undefined,
      log: () => undefined,
    };
    const bridge = createHostBridge(env, { editorVersion: "1.165.2", editorBuild: "abc123def", capabilities: [DOCUMENT_CAPABILITY, SAVE_CAPABILITY, UI_CAPABILITY, "objects.v1", "objects.refusals.v1"] });
    return { bridge, posts };
  };
  it("a host that grants it receives objects.refused with the page's own text", async () => {
    const h = withCapabilities([DOCUMENT_CAPABILITY, SAVE_CAPABILITY, UI_CAPABILITY, "objects.v1", "objects.refusals.v1"]);
    await h.bridge.connect();
    expect(h.bridge.supportsObjectRefusals()).toBe(true);
    h.posts.length = 0;
    expect(await h.bridge.sendUi("objects.refused", { documentId: DOC, op: "ungroup", title: "Can\u2019t ungroup", message: "“Body” has an edge treatment. Nothing was changed." })).toMatchObject({ ok: true });
    expect(h.posts[0]).toMatchObject({ type: "objects.refused", payload: { op: "ungroup", message: "“Body” has an edge treatment. Nothing was changed." } });
  });
  it("a host that does not grant it gets nothing: the send is refused cleanly and the page falls back to its notice", async () => {
    const h = withCapabilities([DOCUMENT_CAPABILITY, SAVE_CAPABILITY, UI_CAPABILITY, "objects.v1"]);
    await h.bridge.connect();
    expect(h.bridge.supportsObjectRefusals()).toBe(false);
    h.posts.length = 0;
    expect(await h.bridge.sendUi("objects.refused", { documentId: DOC, op: "reparent", title: "t", message: "m" })).toMatchObject({ ok: false });
    expect(h.posts).toHaveLength(0);
  });
});
