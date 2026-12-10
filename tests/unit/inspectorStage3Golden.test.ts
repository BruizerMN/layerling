// @vitest-environment jsdom
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/appTheme", async (original) => ({ ...(await original<typeof import("@/lib/appTheme")>()), isNativeAppearance: () => true }));
import { ShapeInspector } from "@/components/workplane/ShapeInspector";
import { shapeWithInspectorPatch } from "@/components/LayerlingEditor";
import { cleanShapePatch } from "@/lib/editorBooleans";
import { InspectorEngine, sameData, type InvokeRequest } from "@/lib/inspector/engine";
import { inspectorPatchFor } from "@/lib/inspector/updatePatch";
import { loadTextFonts } from "@/lib/textFonts";
import { setSessionSectionOpen, writeInspectorCard } from "@/lib/inspectorCards";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { workplaneShapesEqual } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { corpus, makeShape } from "./helpers/inspectorCorpus";
import { FakeEditor } from "./helpers/inspectorFakeEditor";

/**
 * Package A GOLDEN (sliders and Tier 2 kinds), captured from the REAL React Inspector at frontend 067197eb3 (release 0.4.0), BEFORE the slider arithmetic was
 * moved into lib/inspector/slider.ts. `STAGE3_GOLDEN_UPDATE=1` writes it, only on that baseline. Afterwards both the React Inspector and the native bridge's
 * engine are compared with it. The scenarios (shapes) are stored in the file, so the states cannot drift with the code under test.
 */
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(Element.prototype as any).scrollTo = () => {};
(Element.prototype as any).scrollIntoView = () => {};
(Element.prototype as any).setPointerCapture = () => {};
(Element.prototype as any).hasPointerCapture = () => false;
(Element.prototype as any).releasePointerCapture = () => {};

const GOLDEN = path.resolve(__dirname, "../golden/inspector/stage3-067197eb3.json");
export const TIER2 = ["gridfinity", "vase", "loft", "text", "hinge", "thread", "counterbore", "countersink", "snapFit", "doubleCountersink", "gear", "bentTube"];
const UPDATE = process.env.STAGE3_GOLDEN_UPDATE === "1";
const clean = (v: unknown): any => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? String(x) : typeof x === "number" ? Number(x.toFixed(6)) : x === undefined ? null : x)));
const FRACTIONS = [0, 0.13, 0.5, 0.87, 1];

class RealEditor extends FakeEditor {
  private patched(base: WorkplaneShape, patch: Partial<WorkplaneShape>) { const next = shapeWithInspectorPatch(base, cleanShapePatch(patch)); return workplaneShapesEqual(base, next) ? base : next; }
  override previewShape(base: WorkplaneShape, patch: Partial<WorkplaneShape>) { return { shape: this.patched(base, patch) }; }
}

/** Default Tier 2 kinds, and one state for every distinct set of rows a select or toggle can reveal or hide. */
function tier2States(): { id: string; shape: WorkplaneShape }[] {
  const out: { id: string; shape: WorkplaneShape }[] = [];
  for (const kind of TIER2) {
    const base = makeShape(kind);
    out.push({ id: kind, shape: base });
    const setOf = (shape: WorkplaneShape) => (new InspectorEngine(new FakeEditor([shape], [shape.id]) as any).describe(shape.id) ?? []).map((r) => r.id).join(",");
    const seen = new Set([setOf(base)]);
    for (const row of new InspectorEngine(new FakeEditor([base], [base.id]) as any).describe(base.id) ?? []) {
      if (!row.enabled || (row.type !== "select" && row.type !== "toggle") || ["shapeLocked", "hidden", "locked", "positionFrom", "keepProportions", "solidHole"].includes(row.id)) continue;
      const values = row.type === "toggle" ? [!row.value] : (row.options ?? []).map((o) => o.value).filter((v) => v !== row.value).slice(0, 12);
      for (const value of values) {
        const editor = new RealEditor([base], [base.id]);
        let next: WorkplaneShape | null = null;
        (editor as any).updateShape = (_id: string, patch: Partial<WorkplaneShape>) => { next = (editor.previewShape(base, patch) as any).shape; return { status: "applied" }; };
        const engine = new InspectorEngine(editor as any);
        const seqNo = out.length * 100;
        (engine as any).apply({ opId: "s", seq: seqNo, objectIds: [base.id], rowId: row.id, op: row.type === "toggle" ? "toggle" : "choose", value });
        if (!next) continue;
        const set = setOf(next);
        if (seen.has(set)) continue;
        seen.add(set);
        out.push({ id: `${kind}:${row.id}=${value}`, shape: next });
      }
    }
  }
  return out;
}

async function mount(shape: WorkplaneShape, cards: Record<string, boolean> | undefined, calls: unknown[], extra: Record<string, unknown> = {}) {
  window.localStorage.clear();
  for (const [card, open] of Object.entries(cards ?? {})) writeInspectorCard(window.localStorage, card, open);
  for (const name of ["position", "rotation", "taper", "twist", "slope", "narrow"]) setSessionSectionOpen(name, true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const noop = () => undefined;
  await act(async () => {
    root.render(createElement(ShapeInspector as any, { shape, snap: 1, snapOpen: false, workspace: DEFAULT_WORKPLANE_WORKSPACE, docked: true,
      onUpdate: (patch: unknown, options: unknown) => calls.push({ patch: clean(patch), options: clean(options ?? null) }),
      onSnapChange: noop, onSnapOpenChange: noop, onUnitsChange: noop, onProportionLockChange: noop, onShapeDefaultsChange: noop, onInteractionActiveChange: noop, onSnapGridAwayChange: noop, ...extra }));
  });
  return { host, done: async () => { await act(async () => { root.unmount(); }); host.remove(); } };
}
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const sectionOf = (el: Element) => text(el.closest(".property-card")?.querySelector(".property-card-title"));
const sliders = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("label.range-property")].map((l) => ({ key: `${sectionOf(l)}|${text(l.querySelector(".range-property-name"))}`, range: l.querySelector<HTMLInputElement>("input[type=range]")! })).filter((s) => s.range);

async function captureSliders(shape: WorkplaneShape, cards?: Record<string, boolean>) {
  const first = await mount(shape, cards, []);
  const list = sliders(first.host).map((s) => ({ key: s.key, min: s.range.min, max: s.range.max, step: s.range.step, value: s.range.value, disabled: s.range.disabled }));
  await first.done();
  const out: any[] = [];
  for (const [index, entry] of list.entries()) {
    if (entry.disabled) { out.push({ ...entry, drags: [] }); continue; }
    const drags: any[] = [];
    for (const fraction of FRACTIONS) {
      const calls: any[] = [];
      const m = await mount(shape, cards, calls);
      const input = sliders(m.host)[index].range;
      const target = Number(entry.min) + (Number(entry.max) - Number(entry.min)) * fraction;
      // A browser's range input offers only values on its step grid (counted from min); jsdom does not apply it, so the capture does, by its own arithmetic.
      const lo = Number(entry.min), hi = Number(entry.max), step = Number(entry.step);
      let position = step > 0 ? lo + Math.round((target - lo) / step) * step : target;
      if (position > hi + 1e-9) position -= step;
      position = Number(position.toFixed(8));
      await act(async () => { input.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })); });
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(position)); input.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { input.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 })); });
      await m.done();
      drags.push({ target, position, calls });
    }
    out.push({ ...entry, drags });
  }
  return out;
}

describe("Package A golden (sliders and Tier 2), React at 067197eb3", () => {
  // The on-demand Japanese font has no server in the test: leave its request pending (no row or patch of the corpus depends on it).
  beforeAll(async () => { await loadTextFonts(); vi.stubGlobal("fetch", () => new Promise(() => {})); });
  it("the React Inspector still does what it did", async () => {
    const origError = console.error; console.error = () => {};
    const golden = !UPDATE && existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, "utf8")) : null;
    const scenarios: { id: string; shape: WorkplaneShape; cards?: Record<string, boolean> }[] = golden
      ? golden.scenarios.map((s: any) => ({ id: s.id, shape: s.shape, cards: s.cards }))
      : [...corpus().map((c) => ({ id: c.id, shape: c.shape, cards: c.cards })), ...tier2States()];
    const result: any[] = [];
    for (const sc of scenarios) result.push({ id: sc.id, shape: sc.shape, ...(sc.cards ? { cards: sc.cards } : {}), sliders: await captureSliders(sc.shape, sc.cards) });
    console.error = origError;
    if (UPDATE) { writeFileSync(GOLDEN, JSON.stringify({ capturedAt: "frontend 067197eb3", scenarios: result.map((s) => ({ ...s, sliders: clean(s.sliders) })) }) + "\n"); return; }
    expect(golden, "golden present").toBeTruthy();
    const differences: string[] = [];
    for (const [i, now] of result.entries()) {
      const was = golden.scenarios[i];
      const a = JSON.stringify(clean(now.sliders)), b = JSON.stringify(was.sliders);
      if (a !== b) differences.push(now.id);
    }
    expect(differences).toEqual([]);
    console.log(`stage3 golden: ${result.length} states, ${result.reduce((n, s) => n + s.sliders.reduce((m: number, x: any) => m + x.drags.length, 0), 0)} slider drags unchanged`);
  }, 1_200_000);
});

/** The native bridge, dragged to the very positions the golden's React slider was dragged to, must leave the object as the React patch does. */
const SECTION: Record<string, string> = { General: "general", Group: "group", Properties: "properties", Position: "position", Rotation: "rotation", Taper: "taper", "Twist & Lean": "twist", "Slope Along": "slope", "Narrow Along": "narrow", "": "group" };
const context = { proportionLock: false, resizeAnchor: null };
class Writing extends RealEditor {
  override writeShape(shape: WorkplaneShape) { this.shapes = this.shapes.map((s) => (s.id === shape.id ? shape : s)); return true; }
}
describe.skipIf(UPDATE)("the native slider path against the same golden", () => {
  beforeAll(async () => { await loadTextFonts(); vi.stubGlobal("fetch", () => new Promise(() => {})); });
  it("every recorded drag makes the same object; every row without a native slider is one of the numeric-entry-only rows", async () => {
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));
    const problems: string[] = [];
    const without = new Set<string>();
    let compared = 0, atStart = 0, noRow = 0;
    const unmatched = new Set<string>();
    for (const sc of golden.scenarios) {
      const looker = new FakeEditor([sc.shape], [sc.shape.id]);
      (looker as any).getPositionAtEdge = () => sc.cards?.positionAtEdge ?? false;
      const describeRows = new InspectorEngine(looker as any).describe(sc.shape.id) ?? [];
      for (const slider of sc.sliders) {
        const [section, ...rest] = slider.key.split("|");
        const label = rest.join("|");
        const row = describeRows.find((r) => r.section === SECTION[section] && r.label === label) ?? describeRows.find((r) => r.section === "pivot" && r.label === label)
          // the cards without a title (vase, gridfinity) show Properties rows
          ?? (section === "" ? describeRows.find((r) => r.section === "properties" && r.label === label) : undefined);
        if (!row) { noRow += slider.drags.length; unmatched.add(`${sc.shape.kind}:${slider.key}`); continue; }
        if (!row.slider) { without.add(row.id); continue; }
        if (!row.enabled) continue;
        for (const drag of slider.drags) {
          const editor = new Writing([sc.shape], [sc.shape.id]);
          (editor as any).snapStepMm = () => 1;
          (editor as any).getPositionAtEdge = () => sc.cards?.positionAtEdge ?? false;
          (editor as any).getUpdateContext = () => context;
          const engine = new InspectorEngine(editor as any);
          const send = (phase: "begin" | "change" | "end", extra: Partial<InvokeRequest> = {}) => engine.invoke({ opId: phase, seq: 1, objectIds: [sc.shape.id], rowId: row.id, op: "gesture", gesture: { id: "g", phase }, ...extra });
          await send("begin");
          await send("change", { position: drag.position });
          await send("end");
          let expected: WorkplaneShape = sc.shape;
          for (const call of drag.calls) {
            if (!call.patch) continue;
            const options = call.options ?? undefined;
            const patch = Object.fromEntries(Object.entries(call.patch).map(([k, v]) => [k, v === null ? undefined : v]));
            expected = (editor.previewShape(expected, inspectorPatchFor(expected, patch as any, options, context)) as { shape: WorkplaneShape }).shape;
          }
          // BD1, approved: back where the knob began, the object is left exactly as it was.
          // The knob cannot rest off the step grid, so a start value off it (a maximum such as 19.45 with steps of 0.5) is "here" at its grid position.
          const lo = Number(slider.min), step = Number(slider.step);
          let gridStart = step > 0 ? lo + Math.round((Number(slider.value) - lo) / step) * step : Number(slider.value);
          if (gridStart > Number(slider.max) + 1e-9) gridStart -= step;
          if (Math.abs(drag.position - gridStart) <= step / 2 || Math.abs(drag.position - Number(slider.value)) <= step / 2) { atStart++; if (!sameData(editor.get(sc.shape.id), sc.shape)) problems.push(`${sc.id}|${slider.key} @start changed the object`); continue; }
          compared++;
          if (!sameData(clean(editor.get(sc.shape.id)), clean(expected))) { const a: any = clean(editor.get(sc.shape.id)), b: any = clean(expected); problems.push(`${sc.id}|${slider.key} @${drag.position} row=${row.id} ` + Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k}: native ${JSON.stringify(a[k])} react ${JSON.stringify(b[k])}`).join(", ")); }
        }
      }
    }
    const NUMERIC_ONLY = [...(await import("@/lib/inspector/slider")).NUMERIC_ENTRY_ONLY_IDS];
    expect([...without].filter((id) => !NUMERIC_ONLY.includes(id))).toEqual([]);
    console.log(`stage3 engine: ${compared} drags compared, ${atStart} at the start position, ${noRow} drags on controls without an engine row; numeric-only rows seen: ${[...without].join(" ")}`);
    console.log(`stage3 engine unmatched controls (${unmatched.size}): ${[...unmatched].slice(0, 60).join("; ")}`);
    console.log(`stage3 engine problems (${problems.length}):\n${problems.slice(0, 60).join("\n")}`);
    expect(problems.length).toBe(0);
  }, 1_200_000);
});
