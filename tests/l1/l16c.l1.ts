// @vitest-environment jsdom
/*
 * L1-6c (P22), tests first: the AI/MCP bridge in the native product, and in development.
 * The product build fixes LAYERLING_MCP_BRIDGE to "off" (next.config.ts); development and the tests leave it on. The bridge answers a command with a
 * plain error when it is off (the product never starts it: this is the last line), writes nothing, and the development server keeps its bridge.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";

let app: App;
beforeAll(() => { App.mcp = true; });
afterEach(() => { vi.unstubAllEnvs(); app?.close(); });

describe("the bridge", () => {
  it("development: the bridge answers (the constant is not off)", async () => {
    app = await App.open([box("A", { x: -40 }), box("B")]);
    await app.settle(600);
    const answer = await app.mcp("get_scene", {});
    expect(answer.ok).toBe(true);
  });
  it("product: with the constant off, a command is refused in plain words and nothing is written", async () => {
    app = await App.open([box("A", { x: -40 }), box("B")]);
    await app.settle(600);
    const shapes = () => (window as any).__layerlingViewportHandlers.current.documentState().shapes;
    const before = shapes();
    vi.stubEnv("LAYERLING_MCP_BRIDGE", "off");
    const answer = await app.mcp("delete_objects", { ids: ["A"] });
    expect(answer.ok).toBe(false);
    expect(String(answer.error)).toMatch(/not part of this application/i);
    await app.settle(400);
    expect(shapes()).toBe(before);
  });
});
