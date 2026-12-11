// @vitest-environment jsdom
/*
 * Undo gives back what was selected before the step, and Redo what was selected after it. Lost from L1-2b (Build 0153) until
 * 2026-12-11: a commit applied the new selection while the OLD history step was still current, and the selection was written into
 * that old step; objects that did not exist yet were then filtered away, leaving nothing selected. Found by the extended GUI
 * regression ("Hide Selected did not hide the object" after Duplicate, Undo, Redo, Undo).
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const selected = () => ((([...app.posts].reverse().find((p) => p.type === "objects.selection")?.payload as { ids?: string[] })?.ids) ?? []);

async function open() {
  app = await App.open([box("A", { x: -40 }), box("B", { x: 40 }), box("C")]);
  app.send("objects.watch", { watching: true });
  app.send("ribbon.native", { enabled: true });
  await app.settle(300);
}
async function step(run: () => void, ms = 900) { run(); await app.settle(ms); return selected(); }

describe("selection and history", () => {
  it("Duplicate: Undo selects the original again, Redo the copy", async () => {
    await open();
    await step(() => app.select("B"), 300);
    await step(() => app.rename("B", "B2"));
    const copy = await step(() => app.command("edit.duplicate"), 1500);
    expect(copy).toHaveLength(1);
    expect(await step(() => app.command("edit.undo"))).toEqual(["B"]);
    expect(await step(() => app.command("edit.redo"))).toEqual(copy);
    expect(await step(() => app.command("edit.undo"))).toEqual(["B"]);
  });

  it("Delete: Undo selects what was deleted", async () => {
    await open();
    await step(() => app.select("A", "B"), 300);
    await step(() => app.rename("C", "C2"));
    expect(await step(() => app.command("edit.delete"), 1500)).toEqual([]);
    expect((await step(() => app.command("edit.undo"))).sort()).toEqual(["A", "B"]);
    expect(await step(() => app.command("edit.redo"))).toEqual([]);
  });

  it("Group: Undo selects the parts again", async () => {
    await open();
    await step(() => app.select("A", "B"), 300);
    await step(() => app.rename("C", "C2"));
    const group = await step(() => app.send("ribbon.invoke", { toolId: "group" }), 2500);
    expect(group).toHaveLength(1);
    expect((await step(() => app.command("edit.undo"), 1500)).sort()).toEqual(["A", "B"]);
    expect(await step(() => app.command("edit.redo"), 1500)).toEqual(group);
  });

  it("a selection changed after a step is still the one Undo of the NEXT step returns to", async () => {
    await open();
    await step(() => app.select("A"), 300);
    await step(() => app.rename("A", "A2"));
    await step(() => app.select("C"), 300);
    await step(() => app.command("edit.duplicate"), 1500);
    expect(await step(() => app.command("edit.undo"))).toEqual(["C"]);
  });
});
