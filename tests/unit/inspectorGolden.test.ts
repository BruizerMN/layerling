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
import { libraryShapeAssets, makeShapeFromAsset, sceneShape, shapeAssetDefaultDimensions } from "@/lib/shapeCatalog";
import { DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { loadTextFonts } from "@/lib/textFonts";
import { setSessionSectionOpen } from "@/lib/inspectorCards";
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

const GOLDEN = path.resolve(__dirname, "../golden/inspector/react-9916f9f8f.json");
const TIER1 = ["box", "roundedBox", "cylinder", "slot", "ellipse", "polygon", "sphere", "cone", "pyramid", "wedge", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus", "sector", "tube", "teardrop", "port", "finishingWasher", "spring", "hirth", "pulley", "knurl", "dovetail", "screwBoss", "rib", "star", "heart", "crescent", "ruler", "roof", "ring", "mesh"];
const TYPED = ["7", "0", "-3", "1000000", "abc", "2*3", "12.345"];

interface Scenario { id: string; shape: WorkplaneShape; canSeparateParts?: boolean; group?: boolean }

function makeShape(kind: string, over: Partial<WorkplaneShape> = {}): WorkplaneShape {
  const asset: any = libraryShapeAssets.find((a: any) => a.kind === kind);
  let shape: any;
  try { shape = asset ? makeShapeFromAsset({ ...asset }) : sceneShape({ name: kind, kind, color: "#888888", ...shapeAssetDefaultDimensions(kind as any) } as any); } catch { shape = sceneShape({ name: kind, kind, color: "#888888", ...shapeAssetDefaultDimensions(kind as any) } as any); }
  return { ...shape, id: `gold-${kind}`, ...over } as WorkplaneShape;
}

function corpus(): Scenario[] {
  const out: Scenario[] = TIER1.map((kind) => ({ id: kind, shape: makeShape(kind) }));
  for (const kind of ["box", "cylinder", "roundedBox", "cone", "ring", "star"]) out.push({ id: `${kind}:hole`, shape: makeShape(kind, { hole: true }) });
  out.push({ id: "box:locked", shape: makeShape("box", { locked: true }) });
  out.push({ id: "box:shapeLocked", shape: makeShape("box", { shapeLocked: true }) });
  out.push({ id: "box:hidden-transparent", shape: makeShape("box", { hidden: true, transparent: true }) });
  out.push({ id: "box:taper", shape: makeShape("box", { taperTopWidth: 10, taperTopDepth: 12 } as any) });
  out.push({ id: "box:slope", shape: makeShape("box", { slopeEnd: 5, slopeSide: "right" } as any) });
  const a = makeShape("box"), b = makeShape("cylinder");
  out.push({ id: "group:two", shape: makeShape("box", { groupedShapes: [a, b] } as any), canSeparateParts: true, group: true });
  out.push({ id: "group:keepParts", shape: makeShape("box", { groupedShapes: [a, b], groupResize: "keepParts" } as any), canSeparateParts: true, group: true });
  return out;
}

interface Capture { snapshot: unknown[]; interactions: unknown[] }
const noop = () => undefined;
const clean = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? String(x) : x === undefined ? null : x)));

async function mount(sc: Scenario, calls: unknown[]): Promise<{ host: HTMLElement; root: Root }> {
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

async function capture(sc: Scenario): Promise<Capture> {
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
      variants.push({ label: "ArrowUp", run: async (c) => { await act(async () => { (c.el as HTMLInputElement).focus(); }); await act(async () => { c.el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); }); await act(async () => { (c.el as HTMLInputElement).blur(); }); } });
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
