// @vitest-environment jsdom
/*
 * L1-6b (P21): writes the DISPOSABLE fixture for the manual Plates check (docs/PLATES-MANUAL-CHECK.md in the native repository), through the real editor and
 * its real save path, only when HL_PLATES_FIXTURE names where to write it (skipped otherwise). Three named plates; plate 2 holds a locked object.
 * Plates gain no functionality here (P19, P21: maintenance only); this only prepares a document for looking at what exists.
 */
import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";

const out = process.env.HL_PLATES_FIXTURE;
let app: App;
afterEach(() => app?.close());
const h = () => (window as any).__layerlingViewportHandlers.current;
const step = async (run: () => unknown) => { run(); await app.settle(600); };

describe("the Plates manual-check fixture", () => {
  it.skipIf(!out)("writes plates-manual-check.hly", async () => {
    app = await App.open([
      box("Red Box", { x: -30, color: "#d41721" }),
      box("Blue Box", { x: 30, color: "#0098c7" }),
      box("Locked Box", { x: -30, color: "#6e2786" }),
      box("Green Box", { x: 30, color: "#78b96b" }),
      box("Yellow Box", { x: 0, color: "#f2cf10" }),
    ]);
    app.send("ribbon.native", { enabled: true });
    await app.settle(600);
    const ids = await app.ids();
    app.select(ids["Locked Box"], ids["Green Box"]);
    await app.settle(300);
    await step(() => h().toPlate(-1));
    app.select(ids["Yellow Box"]);
    await app.settle(300);
    await step(() => h().toPlate(-1));
    await step(() => h().plateRename(0, "Base"));
    await step(() => h().plateRename(1, "Lid"));
    await step(() => h().plateRename(2, "Spare"));
    app.setLocked(ids["Locked Box"], true);
    await app.settle(400);
    app.select();
    await app.settle(300);
    const saved = await app.save("save");
    expect(saved.document.editor.workspace.plates).toEqual(["Base", "Lid", "Spare"]);
    writeFileSync(out!, saved.bytes);
  });
});
