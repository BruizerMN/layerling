// @vitest-environment jsdom
/*
 * L1-6b (P21): writes the DISPOSABLE fixture for the manual Plates check (docs/PLATES-MANUAL-CHECK.md in the native repository), through the real editor and
 * its real save path, only when HL_PLATES_FIXTURE names where to write it (skipped otherwise). Three named plates; plate 2 holds a locked object.
 * Plates gain no functionality here (P19, P21: maintenance only); this only prepares a document for looking at what exists.
 */
import { writeFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import manifoldModule from "manifold-3d";
import { App, box } from "./harness";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";

const out = process.env.HL_PLATES_FIXTURE;
let app: App;
beforeAll(async () => { const runtime = await manifoldModule(); runtime.setup(); rememberManifoldRuntime(runtime); });
afterEach(() => app?.close());
const h = () => (window as any).__layerlingViewportHandlers.current;
const step = async (run: () => unknown) => { run(); await app.settle(600); };

describe("the Plates manual-check fixture", () => {
  it.skipIf(!out)("writes plates-manual-check.hly", async () => {
    // A23/A25 (P23): the new Plates check opens a group, so the fixture holds one: "Pair Group" (two small boxes) on the first plate, in front of the others.
    const pair = await buildGroupedShapeFromSelection([box("Pair A", { x: -10, z: 60, width: 14, depth: 14, height: 14, color: "#ff8800" }), box("Pair B", { x: 10, z: 60, width: 14, depth: 14, height: 14, color: "#00aa88" })], 100_000);
    app = await App.open([
      { ...pair.group!, id: "Pair Group", name: "Pair Group", multicolor: true } as WorkplaneShape,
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
