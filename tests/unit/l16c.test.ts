/*
 * L1-6c (P22), tests first. Three things:
 *  1. The tool session store: the fillet/chamfer tool's session state is read from where it is written (L1-6-PLAN section 4), like the sketch (L1-V15).
 *  2. The AI/MCP bridge is compiled out of the native product (section 6): the build constant is fixed in next.config, every entry into the bridge is
 *     guarded by it, and a production safeguard reads the real artifact.
 *  3. The renderer mirrors are RENDERER state: nothing that writes the document reads them (census.ts `rendererMirrorUsers`).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ToolSessionStore } from "@/lib/document/toolSessionStore";

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");

describe("ToolSessionStore: the value NOW, for the next reader at once", () => {
  it("get returns what was set, before anything renders", () => {
    const store = new ToolSessionStore<{ amount: number } | null>(null);
    expect(store.get()).toBeNull();
    store.set({ amount: 2 });
    expect(store.get()).toEqual({ amount: 2 });
  });
  it("a second change made before React has drawn the first builds on the first (the updater sees the first)", () => {
    const store = new ToolSessionStore<{ amount: number; error: string | null }>({ amount: 1, error: null });
    store.set((current) => ({ ...current, amount: current.amount + 1 }));
    store.set((current) => ({ ...current, amount: current.amount * 10 }));
    expect(store.get().amount).toBe(20);
  });
  it("notifies subscribers once per real change, not for the same value, and stops after unsubscribe", () => {
    const store = new ToolSessionStore<number>(0);
    let calls = 0;
    const stop = store.subscribe(() => { calls += 1; });
    store.set(1);
    store.set(1);
    store.set((current) => current);
    expect(calls).toBe(1);
    stop();
    store.set(2);
    expect(calls).toBe(1);
  });
  it("hands out the very value that was set (no copy): identity is kept for the renderer", () => {
    const value = { edges: [1, 2, 3] };
    const store = new ToolSessionStore<typeof value | null>(null);
    store.set(value);
    expect(store.get()).toBe(value);
  });
});

describe("the AI/MCP bridge is compiled out of the native product", () => {
  const config = read("apps/web/next.config.ts");
  const editor = read("apps/web/src/components/LayerlingEditor.tsx");
  it("next.config fixes the constant: off for the static export (the native product), on otherwise, whatever the environment says", () => {
    expect(config).toMatch(/LAYERLING_MCP_BRIDGE:\s*isStaticExport\s*\?\s*"off"\s*:\s*"on"/);
  });
  it("executeMcpCommand refuses first, before anything else of its body", () => {
    const start = editor.indexOf("const executeMcpCommand = useCallback(async (command: LayerlingMcpCommand): Promise<unknown> => {");
    expect(start).toBeGreaterThan(0);
    const body = editor.slice(start, start + 600);
    const guard = body.indexOf('if (process.env.LAYERLING_MCP_BRIDGE === "off") throw');
    expect(guard).toBeGreaterThan(0);
    expect(body.indexOf("const params")).toBeGreaterThan(guard);
  });
  it("the bridge effect does not start, and the command ref is not assigned, when the constant is off", () => {
    const effect = editor.indexOf("The static export has no bridge.");
    expect(effect).toBeGreaterThan(0);
    const before = editor.slice(effect - 400, effect);
    expect(before).toContain('process.env.LAYERLING_MCP_BRIDGE === "off"');
    expect(editor).toMatch(/executeMcpCommandRef\.current = process\.env\.LAYERLING_MCP_BRIDGE === "off" \? null : executeMcpCommand/);
  });
  it("nothing else calls the command ref", () => {
    const calls = editor.split("executeMcpCommandRef.current?.(").length - 1;
    expect(calls).toBe(1);
  });
});
