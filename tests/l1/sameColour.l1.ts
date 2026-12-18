// @vitest-environment jsdom
/*
 * 053: Select All Same Colour (edit.selectSameColour) and the alternate that includes locked objects (edit.selectSameColourIncludingLocked).
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

let app: App;
afterEach(() => app?.close());

const RED = "#cc4433";
const BLUE = "#2244cc";
const selection = (): string[] => (window as any).__layerlingViewportHandlers.current.documentState().selectedIds;
const edit = () => ([...app.posts].reverse().find((post) => post.type === "ui.state")?.payload as { state: { edit: Record<string, boolean> } }).state.edit;
const sorted = (ids: string[]) => [...ids].sort();

async function open() {
  app = await App.open([
    box("R1", { color: RED }),
    box("R2", { color: RED, x: 40 }),
    box("RL", { color: RED, x: 80, locked: true }),
    box("RH", { color: RED, x: 120, hidden: true }),
    box("RHole", { color: RED, x: 160, hole: true } as never),
    box("B1", { color: BLUE, x: -40 }),
    box("B2", { color: "#2244CC", x: -80 }),
  ]);
  await app.settle(600);
}

describe("Select All Same Colour", () => {
  it("selects the visible, unlocked objects of the selected colour", async () => {
    await open();
    app.select("R1");
    await app.settle(300);
    app.command("edit.selectSameColour");
    await app.settle(500);
    expect(sorted(selection())).toEqual(["R1", "R2"]);
  });

  it("the alternate also takes locked objects; hidden objects and holes never match", async () => {
    await open();
    app.select("R1");
    await app.settle(300);
    app.command("edit.selectSameColourIncludingLocked");
    await app.settle(500);
    expect(sorted(selection())).toEqual(["R1", "R2", "RL"]);
  });

  it("several colours form a union; a locked object that is selected stays selected; hex case does not matter", async () => {
    await open();
    app.select("RL", "B1");
    await app.settle(300);
    app.command("edit.selectSameColour");
    await app.settle(500);
    expect(sorted(selection())).toEqual(["B1", "B2", "R1", "R2", "RL"]);
  });

  it("changes nothing in the document and is not available without a selection or with a hole alone", async () => {
    await open();
    const before = JSON.stringify(await app.scene());
    expect(edit().sameColour).toBe(false);
    app.select("RHole");
    await app.settle(300);
    expect(edit().sameColour).toBe(false);
    app.command("edit.selectSameColour");
    await app.settle(300);
    expect(selection()).toEqual(["RHole"]);
    app.select("R1");
    await app.settle(300);
    expect(edit()).toMatchObject({ sameColour: true, sameColourLocked: true });
    app.command("edit.selectSameColour");
    await app.settle(300);
    expect(JSON.stringify(await app.scene())).toBe(before);
  });
});
