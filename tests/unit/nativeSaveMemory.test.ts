import { describe, expect, it, vi } from "vitest";
import { exportLylProject } from "@/lib/lylProject";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { make } from "./helpers/inspectorFakeEditor";
import { loadTextFonts } from "@/lib/textFonts";

// S2: the Mac app saves one state at a time; only the newest state's serialized text may stay in memory.
describe("what a native save keeps", () => {
  const meta = { projectName: "t", createdAt: 0, modifiedAt: 0, identity: "hundchen" as const, assets: [] };
  const entries = async () => {
    await loadTextFonts();
    return [1, 2].map((n) => editorHistoryEntry([{ ...make("box", "a"), x: n * 7 }], [], [], undefined));
  };
  // A state is serialized again (not taken from the cache) exactly when JSON.stringify sees a state object with its id.
  const serialized = async (run: () => Promise<unknown>) => {
    const spy = vi.spyOn(JSON, "stringify");
    await run();
    const count = spy.mock.calls.filter(([value]) => typeof (value as { id?: unknown })?.id === "string" && String((value as { id: string }).id).startsWith("state-")).length;
    spy.mockRestore();
    return count;
  };
  const save = (entry: ReturnType<typeof editorHistoryEntry>, retainStates?: "latest") =>
    exportLylProject({ ...meta, shapes: entry.shapes, history: [entry], historyIndex: 0, ...(retainStates ? { retainStates } : {}) } as never);

  it("keeps the newest state only", async () => {
    const [first, second] = await entries();
    expect(await serialized(() => save(first, "latest"))).toBe(1);
    expect(await serialized(() => save(first, "latest"))).toBe(0);    // the same state again (recovery, then Save): reused
    expect(await serialized(() => save(second, "latest"))).toBe(1);
    expect(await serialized(() => save(first, "latest"))).toBe(1);    // the older text was released
  });

  it("without it every state stays remembered (the browser's packaging)", async () => {
    const [first, second] = await entries();
    await save(first);
    await save(second);
    expect(await serialized(() => save(first))).toBe(0);
  });
});
