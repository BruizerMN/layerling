// @vitest-environment jsdom
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The docked Inspector is the NATIVE app's panel (layerling:// pages): its sections are session state and start open, as in the real app.
vi.mock("@/lib/appTheme", async (original) => ({ ...(await original<typeof import("@/lib/appTheme")>()), isNativeAppearance: () => true }));
import { ShapeInspector } from "@/components/workplane/ShapeInspector";
import { corpus, corpusTier2, type Scenario } from "./helpers/inspectorCorpus";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { loadTextFonts } from "@/lib/textFonts";
import { setSessionSectionOpen, writeInspectorCard } from "@/lib/inspectorCards";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * GOLDEN CAPTURE of the REAL React Inspector (Build 0147). `ShapeInspector` is rendered docked in jsdom for a fixed corpus of shapes and driven through its DOM exactly as a person would
 * (type a value and leave the field, click a switch, choose an option, press Solid or Hole, ...); what it displays and every `onUpdate(patch, options)` it makes is recorded.
 * The golden file `tests/golden/inspector/react-9916f9f8f.json` was captured from frontend commit 9916f9f8f BEFORE any logic was extracted from `ShapeInspector.tsx`. Every later implementation
 * (the React Inspector after extraction, and the native bridge's engine) is compared against it independently. A difference is never "fixed" by regenerating the file: a deliberate behavior
 * change or a defect found in the golden is recorded as an explicit exception in `tests/golden/inspector/exceptions.json` (reviewed), and only `GOLDEN_UPDATE=1` writes the file.
 */
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(Element.prototype as any).scrollTo = () => {};
(Element.prototype as any).scrollIntoView = () => {};
(Element.prototype as any).setPointerCapture = () => {};
(Element.prototype as any).hasPointerCapture = () => false;
(Element.prototype as any).releasePointerCapture = () => {};

const GOLDEN = path.resolve(__dirname, "../golden/inspector/react-9916f9f8f.json");
const TYPED = ["7", "0", "-3", "1000000", "abc", "2*3", "12.345"];

interface Capture { snapshot: unknown[]; interactions: unknown[] }
const noop = () => undefined;
const clean = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? String(x) : x === undefined ? null : x)));

async function mount(sc: Scenario, calls: unknown[]): Promise<{ host: HTMLElement; root: Root }> {
  // Every scenario starts from a clean page: no saved cards, no leftovers of a click in an earlier scenario (the first capture leaked the "measure from the edges" choice).
  window.localStorage.clear();
  for (const [card, open] of Object.entries(sc.cards ?? {})) writeInspectorCard(window.localStorage, card, open);
  // The sections that start closed (Position, Rotation, Taper, Twist & Lean, Slope Along, Narrow Along) are opened, so their rows are in the DOM and in the golden.
  for (const name of ["position", "rotation", "taper", "twist", "slope", "narrow"]) setSessionSectionOpen(name, true);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(ShapeInspector as any, {
      shape: sc.shape, snap: 1, snapOpen: false, workspace: DEFAULT_WORKPLANE_WORKSPACE, docked: true,
      onUpdate: (patch: unknown, options: unknown) => calls.push({ patch: clean(patch), options: clean(options ?? null) }),
      onSnapChange: noop, onSnapOpenChange: noop, onUnitsChange: noop, onProportionLockChange: noop, onShapeDefaultsChange: noop,
      canSeparateParts: sc.canSeparateParts ?? false, onSeparateParts: () => calls.push({ action: "separateParts" }),
      onOpenGroup: sc.group ? () => calls.push({ action: "openGroup" }) : undefined, onInteractionActiveChange: noop, onSnapGridAwayChange: noop,
    }));
  });
  return { host, root };
}
async function unmount(m: { host: HTMLElement; root: Root }) { await act(async () => { m.root.unmount(); }); m.host.remove(); }

const sectionOf = (el: Element) => (el.closest(".property-card")?.querySelector(".property-card-title")?.textContent ?? "").trim();
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

interface Control { key: string; type: "range" | "toggle" | "button" | "radio" | "select" | "name" | "color"; el: HTMLElement }
function controls(host: HTMLElement): Control[] {
  const out: Control[] = [];
  host.querySelectorAll<HTMLElement>("label.range-property").forEach((l) => { const input = l.querySelector<HTMLInputElement>(".range-value-control input"); if (input) out.push({ key: `${sectionOf(l)}|${text(l.querySelector(".range-property-name"))}`, type: "range", el: input }); });
  host.querySelectorAll<HTMLElement>("label.check-property").forEach((l) => { const input = l.querySelector<HTMLInputElement>("input"); if (input) out.push({ key: `${sectionOf(l)}|${text(l.querySelector("span"))}`, type: "toggle", el: input }); });
  host.querySelectorAll<HTMLElement>("button.solid-choice, button.hole-choice").forEach((b) => out.push({ key: `${sectionOf(b)}|${text(b)}`, type: "button", el: b }));
  host.querySelectorAll<HTMLElement>("button.inspector-action-button").forEach((b) => out.push({ key: `${sectionOf(b)}|${text(b)}`, type: "button", el: b }));
  host.querySelectorAll<HTMLElement>("button[role=radio]").forEach((b) => out.push({ key: `${sectionOf(b)}|radio ${text(b)}`, type: "radio", el: b }));
  host.querySelectorAll<HTMLElement>("select").forEach((s) => out.push({ key: `${sectionOf(s)}|select ${s.getAttribute("aria-label") ?? text(s.closest("label"))}`, type: "select", el: s }));
  const name = host.querySelector<HTMLInputElement>("input.inspector-name-field");
  if (name) out.push({ key: "General|Name", type: "name", el: name });
  const swatch = host.querySelector<HTMLInputElement>("input.solid-swatch-input");
  if (swatch) out.push({ key: "General|color swatch", type: "color", el: swatch });
  return out;
}

function snapshot(host: HTMLElement): unknown[] {
  return controls(host).map((c) => {
    const el = c.el as HTMLInputElement & HTMLButtonElement;
    return { key: c.key, type: c.type, value: c.type === "toggle" ? el.checked : c.type === "range" || c.type === "name" || c.type === "color" || c.type === "select" ? el.value : c.type === "radio" ? el.getAttribute("aria-checked") : el.getAttribute("aria-pressed"), disabled: Boolean(el.disabled), title: el.closest("label")?.getAttribute("title") ?? el.getAttribute("title") ?? null };
  });
}

function typeInto(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  input.focus();
  set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function capture(sc: Scenario, withChoices = false): Promise<Capture> {
  const base = await mount(sc, []);
  const snap = snapshot(base.host);
  const keys = controls(base.host).map((c) => ({ key: c.key, type: c.type }));
  await unmount(base);
  const interactions: unknown[] = [];
  for (const [index, k] of keys.entries()) {
    const variants: { label: string; run: (c: Control) => Promise<void> }[] = [];
    if (k.type === "range") {
      for (const v of TYPED) variants.push({ label: `type ${v} + leave`, run: async (c) => { await act(async () => { typeInto(c.el as HTMLInputElement, v); }); await act(async () => { (c.el as HTMLInputElement).blur(); }); } });
      variants.push({ label: "type 9 + Enter", run: async (c) => { await act(async () => { typeInto(c.el as HTMLInputElement, "9"); }); await act(async () => { c.el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); } });
      variants.push({ label: "type 8 + Escape", run: async (c) => { await act(async () => { typeInto(c.el as HTMLInputElement, "8"); }); await act(async () => { c.el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await act(async () => { (c.el as HTMLInputElement).blur(); }); } });
      // Dragging the field's name (Build 0149): one press, one move, one release, as a person's drag reaches the component.
      for (const spec of ["scrub 20", "scrub -12", "scrub 1", "Shift+scrub 20", "Alt+scrub -20"]) {
        const [mods, drag] = spec.includes("+") ? spec.split("+") : ["", spec];
        const dx = Number(drag.slice("scrub ".length));
        const at = (type: string, x: number) => new MouseEvent(type, { bubbles: true, button: 0, clientX: x, shiftKey: mods === "Shift", altKey: mods === "Alt" });
        variants.push({ label: spec, run: async (c) => {
          const name = (c.el as HTMLElement).closest("label.range-property")?.querySelector<HTMLElement>(".range-property-name");
          if (!name) return;
          await act(async () => { name.dispatchEvent(at("pointerdown", 100)); });
          await act(async () => { name.dispatchEvent(at("pointermove", 100 + dx)); });
          await act(async () => { name.dispatchEvent(at("pointerup", 100 + dx)); });
        } });
      }
      for (const spec of ["ArrowUp", "ArrowDown", "Shift+ArrowUp", "Alt+ArrowUp"]) {
        const [mods, arrow] = spec.includes("+") ? spec.split("+") : ["", spec];
        variants.push({ label: spec, run: async (c) => { await act(async () => { (c.el as HTMLInputElement).focus(); }); await act(async () => { c.el.dispatchEvent(new KeyboardEvent("keydown", { key: arrow, shiftKey: mods === "Shift", altKey: mods === "Alt", bubbles: true })); }); await act(async () => { (c.el as HTMLInputElement).blur(); }); } });
      }
    } else if (k.type === "select" && withChoices) {
      // Package A: Tier 2 settings are mostly choices (the older corpus records none, so it stays as captured).
      const probe = await mount(sc, []);
      const select = controls(probe.host).filter((c) => c.key === k.key && c.type === "select")[0]?.el as HTMLSelectElement | undefined;
      const options = select ? [...select.options].map((o) => o.value).filter((v) => v !== select.value).slice(0, 6) : [];
      await unmount(probe);
      for (const value of options) variants.push({ label: `choose ${value}`, run: async (c) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(c.el, value); c.el.dispatchEvent(new Event("change", { bubbles: true })); }); } });
    } else if (k.type === "toggle" || k.type === "button" || k.type === "radio") {
      variants.push({ label: "click", run: async (c) => { await act(async () => { c.el.click(); }); } });
    } else if (k.type === "name") {
      variants.push({ label: "rename X + leave", run: async (c) => { await act(async () => { typeInto(c.el as HTMLInputElement, "Renamed"); }); await act(async () => { (c.el as HTMLInputElement).blur(); }); } });
    } else if (k.type === "color") {
      variants.push({ label: "color #123456", run: async (c) => { await act(async () => { typeInto(c.el as HTMLInputElement, "#123456"); c.el.dispatchEvent(new Event("change", { bubbles: true })); }); await act(async () => { (c.el as HTMLInputElement).blur(); }); } });
    }
    for (const variant of variants) {
      const calls: unknown[] = [];
      const m = await mount(sc, calls);
      const all = controls(m.host);
      const target = all.filter((c) => c.key === k.key && c.type === k.type)[all.filter((c) => c.key === k.key && c.type === k.type).length > 1 ? Math.min(keys.slice(0, index).filter((x) => x.key === k.key && x.type === k.type).length, all.filter((c) => c.key === k.key && c.type === k.type).length - 1) : 0];
      let err = "";
      if (target) { try { await variant.run(target); } catch (e) { err = String(e).slice(0, 80); } }
      const after = target ? snapshot(m.host).find((s: any) => s.key === k.key && s.type === k.type) : null;
      interactions.push({ control: k.key, type: k.type, input: variant.label, calls, shownAfter: (after as any)?.value ?? null, ...(err ? { err } : {}) });
      await unmount(m);
    }
  }
  return { snapshot: clean(snap) as unknown[], interactions: clean(interactions) as unknown[] };
}

/** Everything captured, by scenario. Exported so the later parity tests (React after extraction, bridge engine) use the same corpus and the same controls. */
export async function captureAll(): Promise<Record<string, Capture>> {
  const out: Record<string, Capture> = {};
  for (const sc of corpus()) out[sc.id] = await capture(sc);
  return out;
}

describe("React Inspector golden (captured at frontend 9916f9f8f, before extraction)", () => {
  beforeAll(async () => { await loadTextFonts(); });
  it("matches the golden file", async () => {
    const origErr = console.error; console.error = () => {};
    const captured = await captureAll();
    console.error = origErr;
    if (process.env.GOLDEN_UPDATE === "1") {
      mkdirSync(path.dirname(GOLDEN), { recursive: true });
      writeFileSync(GOLDEN, JSON.stringify({ capturedAt: "frontend 9916f9f8f", scenarios: captured }, null, 1) + "\n");
      return;
    }
    expect(existsSync(GOLDEN)).toBe(true);
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")).scenarios;
    const exceptionsPath = path.resolve(__dirname, "../golden/inspector/exceptions.json");
    const exceptions: Record<string, string> = existsSync(exceptionsPath) ? JSON.parse(readFileSync(exceptionsPath, "utf8")) : {};
    for (const id of Object.keys(golden)) {
      if (exceptions[id]) continue;
      expect(captured[id], id).toEqual(golden[id]);
    }
    expect(Object.keys(captured).sort()).toEqual(Object.keys(golden).sort());
  }, 600_000);
});

/** Package A: the Tier 2 kinds, captured from the React Inspector at 067197eb3 (release 0.4.0). Written only with GOLDEN2_UPDATE=1, on that baseline. */
const GOLDEN2 = path.resolve(__dirname, "../golden/inspector/react-tier2-067197eb3.json");
describe("React Inspector golden, Tier 2 kinds (captured at 067197eb3)", () => {
  beforeAll(async () => { await loadTextFonts(); vi.stubGlobal("fetch", () => new Promise(() => {})); });
  it("matches the Tier 2 golden file", async () => {
    const origErr = console.error; console.error = () => {};
    const captured: Record<string, Capture> = {};
    for (const sc of corpusTier2()) captured[sc.id] = await capture(sc, true);
    console.error = origErr;
    if (process.env.GOLDEN2_UPDATE === "1") { writeFileSync(GOLDEN2, JSON.stringify({ capturedAt: "frontend 067197eb3", scenarios: captured }) + "\n"); return; }
    const golden = JSON.parse(readFileSync(GOLDEN2, "utf8")).scenarios;
    expect(Object.keys(captured).filter((id) => JSON.stringify(captured[id]) !== JSON.stringify(golden[id]))).toEqual([]);
  }, 2_400_000);
});
