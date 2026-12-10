import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { InspectorEngine, type InvokeRequest, type RowDescriptor } from "@/lib/inspector/engine";
import { inspectorPatchFor } from "@/lib/inspector/updatePatch";
import { loadTextFonts } from "@/lib/textFonts";
import { setManifoldAssetBase } from "@/lib/editorMeshCore";
import type { WorkplaneShape } from "@/types/layerling";
import { FakeEditor } from "./helpers/inspectorFakeEditor";
import { corpus, corpusTier2 } from "./helpers/inspectorCorpus";

/**
 * ENGINE PARITY (Build 0147): the native bridge's engine, driven with the same inputs a person gave the REAL React Inspector in the golden capture
 * (`tests/golden/inspector/react-9916f9f8f.json`, taken from frontend 9916f9f8f before any extraction), must make the same changes to the object. Independent of the React-after-extraction
 * comparison in `inspectorGolden.test.ts`: both are compared with the preserved baseline, never with each other.
 * Recorded exceptions (a deliberate difference or a defect found in the golden) live in `tests/golden/inspector/exceptions.json` (scenario id -> reason) and in EXPECTED_DIFFERENCES below.
 */
const GOLDEN = path.resolve(__dirname, "../golden/inspector/react-9916f9f8f.json");
const SECTION: Record<string, string> = { General: "general", Group: "group", Properties: "properties", Position: "position", Rotation: "rotation", Taper: "taper", "Twist & Lean": "twist", "Slope Along": "slope", "Narrow Along": "narrow", "": "group" };

/** Controls of the React Inspector with no counterpart row in the engine, and why. Each is reviewed; none is silently skipped. */
const NO_ENGINE_ROW: Record<string, string> = {
  "Properties|Keep proportions": "viewport proportion lock: engine row keepProportions (covered by the toggle test), not a patch of the object",
  "Taper|Keep proportions": "same row as taperKeepProportions? no: see TAPER below",
};

/** Controls of a kind's own card (Gridfinity Compartments, bent tube Segments): Stage 4 content, named by the native pane's notice. Key: kind|control. */
const STAGE4_CARD_CONTROLS = new Set(["gridfinity||Columns", "gridfinity||Rows", "bentTube||Straight length", "bentTube||Bend angle", "bentTube||Bend radius", "bentTube||Roll angle", "bentTube||Add segment", "bentTube||Remove segment"]);

/** REVIEWED exceptions: a difference between the golden and the engine that is the golden's artifact, not a behavior to match. Key: scenario|control prefix. */
const EXPECTED_DIFFERENCES: Record<string, string> = {
  "box:locked|General|color swatch": "the React Inspector's hidden color input is not itself disabled (only the visible swatch around it is), so jsdom can change a locked object's color through it; a person cannot, and the engine refuses (row disabled)",
  "box:shapeLocked|General|color swatch": "same: a shape-locked object's color cannot be changed through the visible control, and the engine refuses",
};

class Recorder extends FakeEditor {
  updates: Array<{ id: string; patch: Partial<WorkplaneShape> }> = [];
  actions: string[] = [];
  lock = false;
  private record(id: string, patch: Partial<WorkplaneShape>) { this.updates.push({ id, patch: JSON.parse(JSON.stringify(patch, (_k, v) => (v === undefined ? null : v))) }); }
  override updateShape(id: string, patch: Partial<WorkplaneShape>) { this.record(id, patch); return super.updateShape(id, patch); }
  // Build 0150: a drag's patch goes through the preview, from the object as it was when the drag began.
  override previewShape(base: WorkplaneShape, patch: Partial<WorkplaneShape>) { this.record(base.id, patch); return super.previewShape(base, patch); }
}

function envFor(editor: Recorder, sc: { group?: boolean; canSeparateParts?: boolean; cards?: Record<string, boolean> }) {
  let atEdge = sc.cards?.positionAtEdge ?? false;
  return Object.assign(editor, {
    canOpenGroup: () => Boolean(sc.group), openGroup: () => editor.actions.push("openGroup"), canSeparateParts: () => Boolean(sc.canSeparateParts), separateParts: () => editor.actions.push("separateParts"),
    snapStepMm: () => 1, /* the golden mounts the React Inspector with snap 1 */ setProportionLock: (v: boolean) => { editor.lock = v; }, getUpdateContext: () => ({ proportionLock: editor.lock, resizeAnchor: null }),
    getPositionAtEdge: () => atEdge, setPositionAtEdge: (v: boolean) => { atEdge = v; },
  });
}

const clean = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? String(x) : x === undefined ? null : x)));

const ordered = (v: unknown) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

describe("engine parity with the golden React Inspector", () => {
  // The golden was captured under jsdom, where the geometry kernel is asked for and never arrives (gridfinity then measures its plain stand-in). The same conditions here: a base URL that parses and serves nothing.
  beforeAll(async () => { setManifoldAssetBase("http://localhost/"); await loadTextFonts(); });
  it("every recorded interaction makes the same change through the engine", async () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const golden = { ...JSON.parse(readFileSync(GOLDEN, "utf8")).scenarios, ...JSON.parse(readFileSync(path.resolve(__dirname, "../golden/inspector/react-tier2-067197eb3.json"), "utf8")).scenarios } as Record<string, { interactions: any[]; snapshot: any[] }>;
    const exceptionsPath = path.resolve(__dirname, "../golden/inspector/exceptions.json");
    const exceptions: Record<string, string> = existsSync(exceptionsPath) ? JSON.parse(readFileSync(exceptionsPath, "utf8")) : {};
    const problems: string[] = [];
    let compared = 0, skipped = 0;
    const skippedControls = new Map<string, number>();
    for (const sc of [...corpus(), ...corpusTier2()] as ReturnType<typeof corpus>) {
      if (exceptions[sc.id]) continue;
      const g = golden[sc.id];
      expect(g, `golden has ${sc.id}`).toBeTruthy();
      for (const it of g.interactions) {
        const section = SECTION[String(it.control).split("|")[0]];
        const label = String(it.control).split("|").slice(1).join("|");
        const expectedKey = Object.keys(EXPECTED_DIFFERENCES).find((k) => `${sc.id}|${it.control}`.startsWith(k));
        if (expectedKey) { skipped++; continue; }
        const editor = new Recorder([sc.shape], [sc.shape.id]);
        const env = envFor(editor, sc);
        const engine = new InspectorEngine(env as any);
        const rows = engine.describe(sc.shape.id) ?? [];
        // Which engine row is this control?
        let row: RowDescriptor | undefined;
        let request: Partial<InvokeRequest> | null = null;
        let scrub: { pixels: number; modifiers: { shift: boolean; alt: boolean } } | null = null;
        if (it.type === "name") { row = rows.find((r) => r.id === "name"); request = { op: "setValue", text: "Renamed", openedWith: String(sc.shape.name) }; }
        else if (it.type === "color") { row = rows.find((r) => r.id === "shapeColor"); request = { op: "setValue", text: "#123456" }; }
        else if (it.type === "button" && /^Solid/.test(label)) { row = rows.find((r) => r.id === "solidHole"); request = { op: "choose", value: "solid" }; }
        else if (it.type === "button" && /^Hole/.test(label)) { row = rows.find((r) => r.id === "solidHole"); request = { op: "choose", value: "hole" }; }
        else if (it.type === "button" && /ellipse/i.test(label)) { row = rows.find((r) => r.id === "makeEllipse"); request = { op: "action" }; }
        else if (it.type === "button" && /^Edit/.test(label)) { row = rows.find((r) => r.id === "openGroup"); request = { op: "action" }; }
        else if (it.type === "button" && /^Separate/.test(label)) { row = rows.find((r) => r.id === "separateParts"); request = { op: "action" }; }
        else if (it.type === "radio" && section === "position") { row = rows.find((r) => r.id === "positionFrom"); request = { op: "choose", value: /Centre$/.test(label) ? "centre" : "edge" }; }
        else if (it.type === "radio") { row = rows.find((r) => r.id === "groupResize"); request = { op: "choose", value: /^radio Stretch/.test(label) ? "stretch" : "keepParts" }; }
        else if (/Lock Properties$/.test(label)) { row = rows.find((r) => r.id === "shapeLocked"); request = { op: "toggle", value: !row?.value }; }
        else if (it.type === "toggle" && label === "Keep proportions" && section === "properties") { row = rows.find((r) => r.id === "keepProportions"); request = { op: "toggle", value: !row?.value }; }
        else if (it.type === "toggle") {
          row = rows.find((r) => r.section === section && r.label === label) ?? rows.find((r) => r.label === label);
          request = { op: "toggle", value: !row?.value };
        } else if (it.type === "select") {
          const name = label.slice("select ".length);
          // the recorded name of a drop-down runs on into its options and help text: the row is the select whose label and first option it starts with, longest label first
          const selects = rows.filter((r) => r.type === "select" && name.startsWith(r.label + (r.options?.[0]?.label ?? ""))).sort((x, y) => y.label.length - x.label.length);
          row = selects.find((r) => r.section === section) ?? selects[0];
          request = { op: "choose", value: String(it.input).slice("choose ".length) };
        } else if (it.type === "range") {
          // the cards without a title (vase, gridfinity) show Properties rows
          row = rows.find((r) => r.section === section && r.label === label) ?? (String(it.control).startsWith("|") ? rows.find((r) => r.section === "properties" && r.label === label) : undefined);
          if (row) {
            const typed = /^type (.*) (\+ leave|\+ Enter)$/.exec(it.input);
            if (typed) request = { op: "setValue", text: typed[1], openedWith: row.editText ?? null };
            else if (/^(Shift\+|Alt\+)?scrub -?\d+$/.test(it.input)) {
              const m = /^(Shift\+|Alt\+)?scrub (-?\d+)$/.exec(it.input)!;
              scrub = { pixels: Number(m[2]), modifiers: { shift: m[1] === "Shift+", alt: m[1] === "Alt+" } };
              request = { op: "gesture" };
            }
            else if (/^(Shift\+|Alt\+)?Arrow(Up|Down)$/.test(it.input)) {
              const m = /^(Shift\+|Alt\+)?Arrow(Up|Down)$/.exec(it.input)!;
              request = { op: "step", dir: m[2] === "Up" ? 1 : -1, modifiers: { shift: m[1] === "Shift+", alt: m[1] === "Alt+" }, text: row.editText ?? "", baseline: Number(row.value) };
            }
            else if (it.input === "type 8 + Escape") request = null;      // Escape discards: nothing is sent
          }
        }
        if (!row) { skipped++; skippedControls.set(`${it.type} ${it.control}`, (skippedControls.get(`${it.type} ${it.control}`) ?? 0) + 1); if (it.calls.length && !STAGE4_CARD_CONTROLS.has(`${sc.shape.kind}|${it.control}`)) problems.push(`${sc.id} | ${it.control} | ${it.input}: no engine row for a control that made ${it.calls.length} call(s)`); continue; }
        compared++;
        // What the React Inspector's changes become once the viewport's wrapper has made them real (the same function the engine uses).
        const expected = it.calls.filter((c: any) => c.patch).map((c: any) => clean(inspectorPatchFor(sc.shape, c.patch, c.options ?? undefined, { proportionLock: false, resizeAnchor: null })));
        const expectedActions = it.calls.filter((c: any) => c.action).map((c: any) => c.action);
        if (scrub && Math.abs(scrub.pixels) >= 3) {
          // as the host sends it: a drag below the threshold is a click and sends nothing
          const base = { objectIds: [sc.shape.id], rowId: row.id, op: "gesture" as const };
          await engine.invoke({ ...base, opId: "p1", seq: 1, gesture: { id: "g", phase: "begin" } });
          await engine.invoke({ ...base, opId: "p2", seq: 2, gesture: { id: "g", phase: "change" }, pixels: scrub.pixels, modifiers: scrub.modifiers });
          await engine.invoke({ ...base, opId: "p3", seq: 3, gesture: { id: "g", phase: "end" } });
        } else if (request && !scrub) {
          await engine.invoke({ opId: "p", seq: 1, objectIds: [sc.shape.id], rowId: row.id, ...request } as InvokeRequest);
        }
        const got = editor.updates.map((u) => u.patch);
        // key order inside a settings object (vase) is not a difference: the same keys and values are
        const same = ordered(got) === ordered(expected) && JSON.stringify(editor.actions) === JSON.stringify(expectedActions);
        if (!same) problems.push(`${sc.id} | ${it.control} | ${it.input}\n   golden  ${JSON.stringify(expected)} ${JSON.stringify(expectedActions)}\n   engine  ${JSON.stringify(got)} ${JSON.stringify(editor.actions)}`);
      }
    }
    // eslint-disable-next-line no-console
    console.log(`SKIPPED (no engine row, no call made): ${JSON.stringify([...skippedControls])}`);
    // eslint-disable-next-line no-console
    console.log(`engine parity: ${compared} interactions compared, ${skipped} without an engine row, ${problems.length} differences`);
    if (process.env.PARITY_ALL) { const by: Record<string, number> = {}; for (const p of problems) { const k = p.split("\n")[0].split(" | ").slice(2).join(" | ").replace(/:.*/, ""); by[k] = (by[k] ?? 0) + 1; } console.log("BYINPUT", JSON.stringify(by)); }
    expect(problems.slice(0, 25)).toEqual([]);
  }, 900_000);
});
