// @vitest-environment jsdom
/*
 * Package B: the CONTROL-COMPLETENESS CENSUS of the whole one-object Inspector (P33). Every label, button, hint, note and warning of the page's Inspector
 * goes through `t()`. For every object state of the corpus, and the special objects whose cards it does not hold, the REAL page Inspector is rendered with
 * every section open and the message keys it asks for are recorded; the native engine's rows for the same object must ask for each of them. A key the native
 * side does not use is a missing control (the test fails) unless it is listed in ACCOUNTED with how it is accounted for.
 * What this cannot see: a control whose text the native side uses for something else, and anything drawn without text. Behaviour is the parity tests' job.
 */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { writeFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

const seen = new Map<string, Set<string>>();   // key -> the texts it was formatted to
vi.mock("@/lib/i18n", async (original) => {
  const real = await original<typeof import("@/lib/i18n")>();
  return { ...real, t: ((key: never, vars?: never) => { const text = real.t(key, vars); if (!seen.has(key)) seen.set(key, new Set()); seen.get(key)!.add(text); return text; }) as typeof real.t };
});
vi.mock("@/lib/inspectorCards", async (original) => {
  const real = await original<typeof import("@/lib/inspectorCards")>();
  return { ...real, useInspectorSection: () => [true, () => undefined] };
});

const { ShapeInspector } = await import("@/components/workplane/ShapeInspector");
const { InspectorEngine } = await import("@/lib/inspector/engine");
const { generalRows } = await import("@/lib/inspector/generalRows");
const { DEFAULT_WORKPLANE_WORKSPACE } = await import("@/lib/workplaneSettings");
const { loadTextFonts } = await import("@/lib/textFonts");
const { corpus, corpusTier2 } = await import("./helpers/inspectorCorpus");
const { FakeEditor, make } = await import("./helpers/inspectorFakeEditor");
const { normalizeQrSettings } = await import("@/lib/qrCode");
const { normalizeSbcBoardSettings, SBC_BOARD_ORDER } = await import("@/lib/sbcBoards");
const { offersTextLayers } = await import("@/lib/editorTextTags");
const { canWrapAroundCylinder } = await import("@/lib/cylinderWrap");
const { offersTextBlock } = await import("@/lib/textBlock");
const { offersSurfaceTexture, surfaceTextureEntry } = await import("@/lib/surfaceTextureShape");

/** Text the page's Inspector asks for that the native rows do not, and how each is accounted for. */
const LOCKED = /locked|shapeLocked/i;
type Account = { why: string; only?: RegExp };
const ACCOUNTED: Array<{ keys: RegExp } & Account> = [
  // documented deferrals and presentation differences (Package C)
  // Stage 5A (P41): for an ordinary object the native button reads Make Group (disabled). A real group keeps Edit Group: inspectorStage5a.test.ts.
  { keys: /^group\.edit$/, why: "an ordinary object has Make Group in its place" },
  { keys: /^guide\.helpLink$/, why: "deferral: the '?' links into the web guide (D10)" },
  { keys: /^inspector\.less$/, why: "presentation: the More/Less fold; every row is simply listed" },
  { keys: /^inspector\.(vaseForm|vaseFloor)$/, why: "presentation: sub-headings; the rows are in Properties" },
  { keys: /^inspector\.groupResize(KeepParts|Stretch)?$/, why: "presentation: the greyed-out Group placeholder the page draws on objects that are not groups" },
  { keys: /^(textBlock\.linesPlaceholder|textLayers\.namesPlaceholder)$/, why: "presentation: example text inside an empty box of a sheet" },
  { keys: /^textBlock\.makeNone$/, why: "native: said when the sheet is confirmed with too few lines" },
  // replaced by the platform's own control
  { keys: /^editor\.property\.dragToChange$/, why: "native: tooltip of the page's draggable labels; native rows have sliders" },
  { keys: /^inspector\.resetProperty$/, why: "native: the reset button of a row (resettable)" },
  { keys: /^inspector\.customColor$/, why: "native: the colour well and picker" },
  { keys: /^(outliner\.rename|inspector\.settingsFor)$/, why: "native: the name field is edited directly; the label is the page's accessibility name" },
  { keys: /^inspector\.(position|rotation|taper|twist|slope|narrow)$/, why: "native: section titles drawn by the Mac app (InspectorFormView.sectionTitles)" },
  // locked objects
  { keys: /^status\.shapeLockRefused$/, why: "presentation: tooltip on disabled controls of a locked object", only: LOCKED },
  { keys: /^(inspector\.surface|surfaceTexture\.)/, why: "locked object: the palette button is disabled, so the greyed-out settings cannot be browsed", only: LOCKED },
  // false match of this test
  { keys: /^port\.custom$/, why: "not drawn: the page computes the option but shows no such row (matches 'Custom color')", only: /^(polygon:sides=24|tube:topLength=480)$/ },
];
const accounted = (key: string, id: string) => ACCOUNTED.some((a) => a.keys.test(key) && (!a.only || a.only.test(id)));

const noop = () => undefined;
(globalThis as any).HTMLElement.prototype.scrollTo = noop;
(globalThis as any).HTMLElement.prototype.scrollIntoView = noop;
type State = { id: string; shape: any; extra?: Record<string, unknown>; env?: Record<string, unknown> };

const qr = normalizeQrSettings({ text: "HUNDCHEN", errorCorrection: "M", quietZone: true, style: "code", codeHeight: 4, plateThickness: 3 })!;
const imageControls = (calibration: unknown) => ({ seeThrough: 0, onSeeThrough: noop, calibration, onCalibrate: noop, onCalibrateDistance: noop, onCancelCalibration: noop });
const sketch = { points: [[-8, -8], [8, -8], [8, 8], [-8, 8]].map(([x, z], i) => ({ id: `p${i}`, x, z, mode: "corner" })), segments: [0, 1, 2, 3].map((i) => ({ id: `s${i}`, startId: `p${i}`, endId: `p${(i + 1) % 4}`, kind: "line" })) };
const part = (id: string, extra: Record<string, unknown> = {}) => make("cylinder", id, extra as never);

function special(): State[] {
  const out: State[] = [];
  const add = (id: string, shape: any, extra?: Record<string, unknown>, env?: Record<string, unknown>) => out.push({ id, shape, extra, env });
  add("qr", make("box", "Q", { qrCode: qr } as never), { qrCode: { settings: qr, onRegenerate: async () => undefined } });
  for (const board of SBC_BOARD_ORDER) {
    const settings = normalizeSbcBoardSettings({ board, ribbonUp: true, gpioUp: true, lensUp: true } as never)!;
    add(`sbc ${board}`, make("box", "S", { sbcBoard: settings } as never), { sbcBoard: { settings, onRegenerate: async () => undefined } });
  }
  const picture = make("box", "I", { imagePlate: { dataUrl: "data:image/png;base64,AA==", mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 } } as never);
  for (const calibration of [null, { step: "first" }, { step: "second" }, { step: "distance", measured: 12 }]) {
    add(`image ${calibration?.step ?? "idle"}`, picture, { referenceImage: imageControls(calibration) }, { referenceImage: () => imageControls(calibration) });
  }
  add("sketch body", make("box", "K", { sketchProfile: sketch, sketchOperation: "extrude" } as never));
  add("keyring tab", make("box", "T", { kind: "mesh", keyringTab: true, groupedShapes: [part("a"), part("b", { hole: true })] } as never));
  add("group with holes", make("box", "G", { kind: "mesh", groupedShapes: [make("box", "g1"), part("g2", { hole: true, width: 5, depth: 5, size: 5 }), part("g3", { hole: true, width: 8, depth: 8, size: 8 })] } as never));
  add("bundle", make("box", "B", { kind: "mesh", groupOperation: "bundle", groupedShapes: [make("box", "b1"), make("box", "b2")] } as never));
  add("thread bolt as hole", make("thread", "H", { hole: true } as never));
  add("tilted box", make("box", "X", { rotationX: 30, rotation: 20 } as never));
  add("pivot", make("box", "P", { rotationPivot: [0.5, 0, 0] } as never));
  add("swallowtail baseplate", make("gridfinity", "W", { gridfinityType: "baseplate", gridfinitySwallowtail: true, gridfinityUnitsX: 8, gridfinityUnitsZ: 8, width: 336, depth: 336 } as never));
  add("vase", make("vase", "V"));
  add("locked", make("box", "L", { locked: true } as never));
  add("image locked", { ...picture, id: "J", locked: true }, { referenceImage: imageControls(null) }, { referenceImage: () => imageControls(null) });
  add("shape locked", make("box", "M", { shapeLocked: true } as never));
  // Kinds only a file brings (no library entry), native since Stage 5A.
  for (const kind of ["sketch", "scribble", "icosahedron", "honeycomb"]) add(`kind ${kind}`, make("box", `K-${kind}`, { kind } as never));
  add("honeycomb hole", make("box", "HH", { kind: "honeycomb", hole: true } as never));
  return out;
}

/** The keys whose text is actually ON the page's Inspector: drawn, or in a tooltip, an accessibility label or a field. */
async function webKeys(state: State): Promise<Map<string, string>> {
  window.localStorage.clear();
  seen.clear();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const props: Record<string, unknown> = {
    shape: state.shape, snap: 1, snapOpen: false, workspace: DEFAULT_WORKPLANE_WORKSPACE, docked: true,
    onUpdate: noop, onSnapChange: noop, onSnapOpenChange: noop, onUnitsChange: noop, onProportionLockChange: noop, onShapeDefaultsChange: noop,
    canSeparateParts: Boolean(state.shape.groupedShapes), onSeparateParts: noop, onOpenGroup: state.shape.groupedShapes ? noop : undefined,
    onEditSketch: state.shape.sketchProfile ? noop : undefined, onHullKeepHolesChange: state.shape.groupOperation === "hull" ? noop : undefined,
    onGroupHoleDiameters: state.shape.groupedShapes ? noop : undefined, onWrapAroundCylinder: canWrapAroundCylinder(state.shape) ? noop : undefined,
    onLayerText: offersTextLayers(state.shape) ? noop : undefined, onTextTags: offersTextLayers(state.shape) ? noop : undefined, onTextBlock: offersTextBlock(state.shape) ? noop : undefined,
    onFixKeyringTab: noop, onVaseAccessories: noop, onGridfinityKeys: noop, onGridfinitySplit: noop, onBentTubeSegmentChange: noop,
    onSurfaceTexture: offersSurfaceTexture(state.shape) ? noop : undefined, onRemoveSurfaceTexture: surfaceTextureEntry(state.shape) ? noop : undefined, onSurfaceFacePick: noop, onSurfaceRegionDraw: noop, surfaceTextureOpen: true, onSurfaceTextureOpenChange: noop,
    onInteractionActiveChange: noop, onSnapGridAwayChange: noop, ...state.extra,
  };
  await act(async () => { root.render(React.createElement(ShapeInspector as never, props)); });
  for (const more of Array.from(host.querySelectorAll<HTMLButtonElement>(".name-tag-more[aria-expanded=false]"))) await act(async () => { more.click(); });
  const squash = (v: string) => v.replace(/\s+/g, " ").trim();
  const shownText = squash([host.textContent ?? "", ...Array.from(host.querySelectorAll("*")).flatMap((el) => ["title", "aria-label", "placeholder", "alt", "value"].map((a) => el.getAttribute(a) ?? ""))].join(" \n "));
  const keys = new Map<string, string>();
  for (const [key, texts] of seen) { const found = [...texts].find((text) => squash(text).length > 0 && shownText.includes(squash(text))); if (found) keys.set(key, squash(found)); }
  await act(async () => { root.unmount(); });
  host.remove();
  return keys;
}

/** Every text the native rows of the object carry. */
async function nativeText(state: State): Promise<string> {
  const editor = new FakeEditor([state.shape], [state.shape.id]);
  Object.assign(editor, {
    canOpenGroup: () => Boolean(state.shape.groupedShapes), openGroup: noop, canSeparateParts: () => Boolean(state.shape.groupedShapes), separateParts: noop,
    setProportionLock: noop, setPositionAtEdge: noop, getRotationFrame: () => "global", setRotationFrame: noop, editSketch: noop, setHullKeepHoles: noop, card: () => ({ status: "applied" }),
    surfaceTools: () => ({ facePicking: false, facesShown: false, pickedFaces: null, regionDrawing: false, drawnRegion: null, onFacePick: noop, onRegionDraw: noop }),
    ...state.env,
  });
  const engine = new InspectorEngine(editor as never);
  const act1 = (rowId: string, extra: Record<string, unknown> = { op: "action" }) => engine.invoke({ opId: "c", seq: 1, objectIds: [state.shape.id], rowId, ...extra } as never);
  const leaves: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") leaves.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(engine.describe(state.shape.id));
  await act1("texture.palette");
  await act1("texture.more", { op: "toggle", value: true });
  await act1("holes.oneByOne", { op: "toggle", value: true });
  walk(engine.describe(state.shape.id));
  return leaves.join(" \n ").replace(/[ \t]+/g, " ");
}

describe("control-completeness census of the Object Inspector", () => {
  beforeAll(async () => { await loadTextFonts(); });
  it("every text of the page's Inspector is asked for by the native rows, or accounted for", async () => {
    const states: State[] = [...(corpus() as any[]), ...(corpusTier2() as any[])].map((sc) => ({ id: sc.id, shape: sc.shape })).concat(special());
    const missing = new Map<string, string[]>();
    let webTotal = new Set<string>();
    const quiet = console.error;
    console.error = noop;
    for (const state of states) {
      const web = await webKeys(state);
      const native = await nativeText(state);
      for (const [key, shownAs] of web) {
        webTotal.add(key);
        if (!native.includes(shownAs) && !accounted(key, state.id)) missing.set(key, [...(missing.get(key) ?? []), state.id]);
      }
    }
    console.error = quiet;
    console.log(`CENSUS states ${states.length}, distinct page texts ${webTotal.size}, unaccounted ${missing.size}`);
    if (process.env.CENSUS_OUT) writeFileSync(process.env.CENSUS_OUT, [...missing].map(([key, where]) => `${key}\t${where.length}\t${where.slice(0, 3).join(" | ")}`).sort().join("\n"));
    expect([...missing.keys()].sort()).toEqual([]);
    expect(generalRows).toBeTruthy();
  }, 900_000);
});
