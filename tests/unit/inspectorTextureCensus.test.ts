// @vitest-environment jsdom
/*
 * Package B (Build 0173+): CONTROL COMPLETENESS of the Surface Texture palette. Every control and instruction of the page's card goes through `t()`. For
 * every pattern and every setting that reveals more, the real card is rendered and the message keys it asks for are recorded; the native rows must ask for
 * each of them. A key the native palette does not use is either a control it lacks (the test fails) or listed below with why.
 */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const seen = new Set<string>();
vi.mock("@/lib/i18n", async (original) => {
  const real = await original<typeof import("@/lib/i18n")>();
  return { ...real, t: ((key: never, vars?: never) => { seen.add(key); return real.t(key, vars); }) as typeof real.t };
});
vi.mock("@/lib/surfaceTextureShape", async (original) => {
  const real = await original<typeof import("@/lib/surfaceTextureShape")>();
  // an applied texture that can be changed: the card then shows every control of its pattern
  return { ...real, surfaceTextureEntry: (shape: { surfaceTexture?: unknown }) => (shape?.surfaceTexture ? ({} as never) : null), offersSurfaceTexture: () => true, offersSurfaceTextureMask: () => true };
});

const { SurfaceTextureCard } = await import("@/components/workplane/ShapeInspector");
const { textureRows } = await import("@/lib/inspector/textureRows");
const { normalizeSurfaceTexture, SURFACE_TEXTURE_PATTERNS } = await import("@/lib/surfaceTexture");
const { DEFAULT_WORKPLANE_WORKSPACE } = await import("@/lib/workplaneSettings");
const { makeShapeFromAsset, libraryShapeAssets } = await import("@/lib/shapeCatalog");

/** The card's text that is presentation of the web card itself, not a control or information the palette lacks. */
const NOT_NATIVE: Record<string, string> = {
  "inspector.surfaceLayerAddShort": "the web's short caption on its + tab; the native button carries the full label",
  "inspector.surfacePatternSearch": "the web picker's search field; the native picker lists all patterns (type-to-select)",
  "inspector.surfacePatternNone": "the search's empty result",
  "inspector.surfaceWorking": "the busy caption of Apply; the native row shows its spinner",
  "inspector.less": "the fold's caption when open; natively one 'More' switch",
  "guide.helpLink": "the small ? that opens the guide; native controls carry no help anchors (decision D10)",
  "editor.property.dragToChange": "the web label's drag tooltip; the native label scrubs and names itself in its tooltip",
};

const base = () => ({ ...makeShapeFromAsset(libraryShapeAssets.find((a) => a.kind === "box")!, { x: 0, z: 0 }), id: "A" });
const faces = [{ at: [0.5, 1, 0.5], normal: [0, 1, 0] }];
const region = { normal: [0, 0, 1], points: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]] };
type Variant = { name: string; settings: Record<string, unknown>; layers?: Record<string, unknown>[]; shown?: number; facePicking?: boolean; facesShown?: boolean; regionDrawing?: boolean };
const variants: Variant[] = [
  ...SURFACE_TEXTURE_PATTERNS.map((pattern) => ({ name: pattern, settings: { pattern } })),
  ...(["allRound", "flat", "perFace", "auto"] as const).map((projection) => ({ name: `grooves ${projection}`, settings: { pattern: "grooves", projection } })),
  { name: "cracks gold", settings: { pattern: "cracks", crackGold: true } },
  { name: "bricks vary", settings: { pattern: "bricks", brickVary: 0.5 } },
  { name: "image once", settings: { pattern: "image", imageTiling: "once" } },
  { name: "bark end rings", settings: { pattern: "bark", topFree: 0, bottomFree: 0 } },
  { name: "wood quarter", settings: { pattern: "wood", woodCut: "quarter" } },
  { name: "pattern part", settings: { pattern: "knurl", patternPart: true } },
  { name: "picked faces", settings: { pattern: "knurl", faces } },
  { name: "picking", settings: { pattern: "knurl", faces }, facePicking: true },
  { name: "faces shown", settings: { pattern: "knurl", faces }, facesShown: true },
  { name: "region", settings: { pattern: "knurl", region } },
  { name: "drawing a region", settings: { pattern: "knurl" }, regionDrawing: true },
  { name: "two layers", settings: { pattern: "knurl" }, layers: [{ pattern: "knurl" }] },
];

async function webKeys(v: Variant): Promise<Set<string>> {
  const shape: any = { ...base(), surfaceTexture: normalizeSurfaceTexture(v.settings as never), ...(v.layers ? { surfaceTextureLayers: v.layers.map((l) => normalizeSurfaceTexture(l as never)) } : {}) };
  seen.clear();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(React.createElement(SurfaceTextureCard, { shape, workspace: DEFAULT_WORKPLANE_WORKSPACE, disabled: false, open: true, onApply: () => undefined, onRemove: () => undefined, onFacePick: () => undefined, onRegionDraw: () => undefined, facePicking: v.facePicking, facesShown: v.facesShown, regionDrawing: v.regionDrawing, maskMode: "none", onMaskChange: () => undefined } as never));
  });
  const more = host.querySelector<HTMLButtonElement>(".name-tag-more");
  if (more) await act(async () => { more.click(); });
  const keys = new Set(seen);
  await act(async () => { root.unmount(); });
  host.remove();
  return keys;
}

function nativeKeys(v: Variant): { keys: Set<string>; ids: string[] } {
  const shape: any = { ...base(), surfaceTexture: normalizeSurfaceTexture(v.settings as never), ...(v.layers ? { surfaceTextureLayers: v.layers.map((l) => normalizeSurfaceTexture(l as never)) } : {}) };
  let draft: any;
  const tools = { facePicking: Boolean(v.facePicking), facesShown: Boolean(v.facesShown), pickedFaces: null, regionDrawing: Boolean(v.regionDrawing), drawnRegion: null, onFacePick: () => undefined, onRegionDraw: () => undefined };
  const build = () => textureRows({ shape, frozen: false, tools, draft: () => draft, keep: (next) => { draft = next; }, onMask: () => undefined, command: () => ({ status: "applied" }) });
  build();
  draft = { ...draft, open: true, more: true };
  seen.clear();
  const rows = build();
  return { keys: new Set(seen), ids: rows.map((r) => r.config.id) };
}

describe("the Surface Texture palette has every control of the page's card", () => {
  for (const v of variants) {
    it(v.name, async () => {
      const web = await webKeys(v);
      const native = nativeKeys(v);
      const missing = [...web].filter((key) => !native.keys.has(key) && !NOT_NATIVE[key]).sort();
      if (missing.length) console.log("MISSING", v.name, missing.join(" "));
      expect(missing).toEqual([]);
      expect(new Set(native.ids).size, "row ids are unique").toBe(native.ids.length);
      expect(native.ids).toContain("texture.apply");
      // the special cases really took effect
      if ((v.settings as { faces?: unknown }).faces) expect(native.ids).toContain("texture.clearFaces");
      if ((v.settings as { region?: unknown }).region) expect(native.ids).toContain("texture.clearRegion");
    });
  }
});
