// @vitest-environment jsdom
/* Saving what has not changed does not compile its publication again; a change does. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as compileModule from "@/lib/lso/compile";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const ID = (n: number) => ({ documentId: "55555555-5555-4555-8555-555555555555", revisionId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` });

describe("compiling the publication on Save", () => {
  it("is done once for the same content, and again after a change", async () => {
    const compile = vi.spyOn(compileModule, "compilePublication");
    app = await App.open([box("Pane", {} as never), box("Other", { x: 40 } as never)]);
    await app.save("save", ID(1) as never);
    const first = compile.mock.calls.length;
    expect(first).toBe(1);
    await app.save("save", ID(2) as never);
    expect(compile.mock.calls.length).toBe(first);
    await app.inspector("Pane", "positionX", "setValue", { text: "12" });
    await app.save("save", ID(3) as never);
    expect(compile.mock.calls.length).toBe(first + 1);
    // Undo to the first content: a different list of objects, so it is compiled again (correct, if not free).
    await app.command("edit.undo");
    await app.save("save", ID(4) as never);
    expect(compile.mock.calls.length).toBeGreaterThan(first + 1);
    compile.mockRestore();
  });
});
