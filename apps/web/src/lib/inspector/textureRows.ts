/**
 * Package B, B3: the Surface Texture card as the rows of the native palette (decision D1). Same controls, conditions, limits and commands as the page's card
 * (`SurfaceTextureCard`); the completeness test renders that card for every pattern and checks each of its controls is here. What is being set up and not yet
 * applied is Inspector view state per object (`TextureDraft`): never in the document, never carried to another object.
 */
import { BUMP_SHAPES, SURFACE_COVERAGE_LABEL, SURFACE_SPACING_LABEL, SURFACE_TEXTURE_MAX_LAYERS, surfaceImageFromFile, surfaceSettingsForPattern, surfaceTextFontOptions, type ShapePropertyConfig } from "@/components/workplane/ShapeInspector";
import { t, type MessageKey } from "@/lib/i18n";
import type { CardActionConfig, CardRow, CardRowConfig } from "@/lib/inspector/cardRows";
import type { UpdateOutcome } from "@/lib/inspector/engine";
import { normalizeSurfaceTexture, surfaceTextureImageTile, SURFACE_TEXTURE_AXES, SURFACE_TEXTURE_BARK_TYPES, SURFACE_TEXTURE_BRICK_BONDS, SURFACE_TEXTURE_BUMP_GRIDS, SURFACE_TEXTURE_CAP_EDGES, SURFACE_TEXTURE_CAP_STYLES, SURFACE_TEXTURE_CARBON_WEAVES, SURFACE_TEXTURE_CRACK_STARTS, SURFACE_TEXTURE_CRACK_STYLES, SURFACE_TEXTURE_DEFAULTS, SURFACE_TEXTURE_DETAILS, SURFACE_TEXTURE_DIRECTIONS, SURFACE_TEXTURE_IMAGES, SURFACE_TEXTURE_LIMITS, SURFACE_TEXTURE_MASK_MODES, SURFACE_TEXTURE_PATTERNS, SURFACE_TEXTURE_PROFILES, SURFACE_TEXTURE_PROJECTIONS, SURFACE_TEXTURE_TILINGS, SURFACE_TEXTURE_TIMBER_BRACINGS, SURFACE_TEXTURE_WOOD_CUTS, SURFACE_TEXTURE_WOOD_TYPES, type SurfaceTextureFace, type SurfaceTextureRegion, type SurfaceTextureSettings, type SurfaceTextureMaskMode } from "@/lib/surfaceTexture";
import { offersSurfaceTexture, offersSurfaceTextureMask, surfacePatternColor, surfacePatternLabel, surfacePatternPartOf, surfacePatternPartWay, surfaceTextureEntry, surfaceTextureLayerPlaced, SURFACE_TEXTURE_LABELS } from "@/lib/surfaceTextureShape";
import { BARK_STARTS, WOOD_RINGS } from "@/lib/surfaceTextureWood";
import type { WorkplaneShape } from "@/types/layerling";

/** What the editor offers for the selected body, as the page's card gets it. */
export interface SurfaceTools {
  facePicking: boolean;
  facesShown: boolean;
  pickedFaces: SurfaceTextureFace[] | null;
  regionDrawing: boolean;
  drawnRegion: { region: SurfaceTextureRegion } | null;
  onFacePick?: (faces: SurfaceTextureFace[] | null, edgeAngle: number, review?: boolean) => void;
  onRegionDraw?: (drawing: boolean) => void;
}

export interface TextureDraft {
  open: boolean;
  more: boolean;
  layers: SurfaceTextureSettings[];
  shown: number;
  /** The applied texture the draft was read from: when it changes (applied, Undo), the draft is read again, as the card does. */
  key: string;
  /** The picked faces and drawn region already taken into the draft, and the layer they go to. */
  seenFaces: unknown;
  seenRegion: unknown;
  target: number;
  imageError: string;
}

const layersOf = (body: WorkplaneShape) => [normalizeSurfaceTexture(body.surfaceTexture ?? {}), ...(body.surfaceTextureLayers ?? []).map((layer) => normalizeSurfaceTexture(layer))];
const keyOf = (layer: SurfaceTextureSettings) => ({ ...layer, masks: layer.masks.length, textOutline: layer.textOutline.length, imageOwn: layer.imageOwn ? layer.imageOwn.data.length : 0 });
const appliedKeyOf = (shape: WorkplaneShape) => (shape.surfaceTexture ? JSON.stringify([keyOf(shape.surfaceTexture), ...(shape.surfaceTextureLayers ?? []).map(keyOf)]) : "");

/** The draft brought up to date with the document and the Workspace (a new applied texture; faces picked or a region drawn there). */
export function currentTextureDraft(shape: WorkplaneShape, held: TextureDraft | undefined, tools: SurfaceTools | null): TextureDraft {
  const key = appliedKeyOf(shape);
  let draft: TextureDraft = held ?? { open: false, more: false, layers: layersOf(shape), shown: 0, key, seenFaces: tools?.pickedFaces ?? null, seenRegion: tools?.drawnRegion ?? null, target: 0, imageError: "" };
  if (draft.key !== key) draft = { ...draft, key, ...(shape.surfaceTexture ? { layers: layersOf(shape), shown: 0, target: 0 } : {}) };
  const into = (patch: Partial<SurfaceTextureSettings>) => draft.layers.map((layer, index) => (index === draft.target ? normalizeSurfaceTexture({ ...layer, ...patch }) : layer));
  if (tools?.pickedFaces && tools.pickedFaces !== draft.seenFaces) draft = { ...draft, layers: into({ faces: tools.pickedFaces }), seenFaces: tools.pickedFaces };
  if (tools?.drawnRegion && tools.drawnRegion !== draft.seenRegion) draft = { ...draft, layers: into({ region: tools.drawnRegion.region, faces: [] }), seenRegion: tools.drawnRegion };
  return draft;
}

export interface TextureContext {
  shape: WorkplaneShape;
  frozen: boolean;
  tools: SurfaceTools | null;
  draft(): TextureDraft | undefined;
  keep(next: TextureDraft): void;
  onMask(mode: "none" | SurfaceTextureMaskMode): unknown;
  command: (name: string, args?: unknown) => UpdateOutcome | Promise<UpdateOutcome | "superseded">;
}

const unchanged: UpdateOutcome = { status: "unchanged" };

export function textureRows(c: TextureContext): CardRow[] {
  const { shape, frozen, tools, command } = c;
  const mask = offersSurfaceTextureMask(shape);
  const offered = offersSurfaceTexture(shape);
  if (!offered && !mask && !shape.surfaceTexture) return [];
  const rows: CardRow[] = [];
  const title = t("inspector.surfaceTexture");
  const applied = shape.surfaceTexture;
  const appliedPatterns = applied ? [applied.pattern, ...(shape.surfaceTextureLayers ?? []).map((layer) => layer.pattern)].map(surfacePatternLabel).join(" + ") : "";
  const changeable = Boolean(applied && surfaceTextureEntry(shape));

  // ---- the Inspector's own section: what is applied, the mask, the palette and Remove ----
  const here = (config: CardRowConfig, disabled = frozen) => rows.push({ section: "texture", title, config, disabled });
  const maskMode = shape.surfaceTextureMask ?? "none";
  if (mask) {
    here({ type: "select", id: "texture.mask", label: t("inspector.surfaceMask"), value: maskMode, options: (["none", ...SURFACE_TEXTURE_MASK_MODES] as const).map((value) => ({ value, label: t(SURFACE_TEXTURE_LABELS.mask[value]) })), onChange: (value: string) => c.onMask(value as "none" | SurfaceTextureMaskMode) as never });
    if (maskMode !== "none") here({ type: "note", id: "texture.maskHint", label: t("inspector.surfaceMaskHint") }, false);
  }
  if (applied) here({ type: "note", id: "texture.applied", label: t(changeable ? "inspector.surfaceChangeHint" : "inspector.surfaceApplied", { pattern: appliedPatterns }) }, false);
  if (!offered && !changeable) return rows;
  const draft = currentTextureDraft(shape, c.draft(), tools);
  c.keep(draft);
  const endTools = () => {
    if (tools?.facePicking || tools?.facesShown) tools.onFacePick?.(null, draft.layers[draft.shown]?.edgeAngle ?? 0);
    if (tools?.regionDrawing) tools.onRegionDraw?.(false);
  };
  here({ type: "action", id: "texture.palette", label: t("inspector.surfaceTexture"), onInvoke: () => { c.keep({ ...draft, open: true }); return unchanged; } });
  if (applied) here({ type: "action", id: "texture.remove", label: t("inspector.surfaceRemove"), onInvoke: () => { endTools(); return command("textureRemove"); } });
  if (!draft.open) return rows;

  // ---- the palette ----
  const add = (config: CardRowConfig, disabled = frozen, extra: Partial<CardRow> = {}) => rows.push({ section: "palette", config, disabled, ...extra });
  const note = (id: string, label: string, tone?: "warning") => add({ type: "note", id, label, tone }, false);
  const button = (id: string, label: string, run: () => unknown, disabled = frozen) => add({ type: "action", id, label, onInvoke: run } as CardActionConfig, disabled);
  const layers = draft.layers;
  const shown = Math.min(draft.shown, layers.length - 1);
  const s = layers[shown];
  const keep = (patch: Partial<TextureDraft>) => c.keep({ ...(c.draft() ?? draft), ...patch });
  const write = (index: number, patch: Partial<SurfaceTextureSettings>) => keep({ layers: (c.draft() ?? draft).layers.map((layer, at) => (at === index ? normalizeSurfaceTexture({ ...layer, ...patch }) : layer)) });
  const set = (patch: Partial<SurfaceTextureSettings>) => write(shown, patch);
  const select = (id: string, label: string, value: string, options: Array<{ value: string; label: string }>, onChange: (value: string) => void, hint?: string) => add({ type: "select", id, label, value, options, hint, onChange } as ShapePropertyConfig);
  const choice = <T extends string>(id: string, label: MessageKey, value: T, values: readonly T[], text: (value: T) => string, onChange: (value: T) => void, hint?: string) => select(id, t(label), value, values.map((entry) => ({ value: entry, label: text(entry) })), (next) => onChange(next as T), hint);
  const toggle = (id: string, label: MessageKey, value: boolean, onChange: (value: boolean) => void) => add({ type: "toggle", id, label: t(label), value, onChange } as ShapePropertyConfig);
  const range = (id: string, label: string, value: number, [min, max]: readonly [number, number] | number[], step: number, onChange: (value: number) => void) => add({ id, label, value, min, max, step, onChange } as ShapePropertyConfig);
  const percent = (id: string, label: MessageKey, value: number, onChange: (value: number) => void) => range(id, t(label), Math.round(value * 100), [0, 100], 1, (share) => onChange(share / 100));
  const L = SURFACE_TEXTURE_LABELS;
  const LIMITS = SURFACE_TEXTURE_LIMITS;

  const striped = s.pattern === "grooves" || s.pattern === "knurl";
  const cracks = s.pattern === "cracks", carbon = s.pattern === "carbon", bricks = s.pattern === "bricks", timber = s.pattern === "timber", stones = s.pattern === "stones", bark = s.pattern === "bark", wood = s.pattern === "wood", grain = s.pattern === "grain", image = s.pattern === "image", text = s.pattern === "text";
  const tiles = s.pattern === "squares" || s.pattern === "triangles";
  const endRings = s.topFree === 0 && s.bottomFree === 0;
  const ringPattern = s.pattern === "grooves" || s.pattern === "rope" || s.pattern === "knit";
  const capEdgeShown = !ringPattern && (s.capEdge === "over" || s.capEdge === "fold") ? "auto" : s.capEdge;
  const once = image && s.imageTiling === "once";
  const placedHere = text || once;
  const picked = s.faces.length > 0;
  const needsFaces = shown > 0 && !surfaceTextureLayerPlaced(s);

  // Several patterns on one body: a choice of layer; the first takes the faces the others leave.
  if (tools?.onFacePick) {
    select("texture.layer", t("inspector.surfaceLayers"), String(shown), layers.map((layer, index) => ({ value: String(index), label: `${index + 1}  ${surfacePatternLabel(layer.pattern)}` })), (value) => {
      const index = Number(value);
      keep({ shown: index, target: index });
      if (tools.facePicking) tools.onFacePick?.(layers[index].faces, layers[index].edgeAngle);
      else if (tools.facesShown) tools.onFacePick?.(layers[index].faces.length > 0 ? layers[index].faces : null, layers[index].edgeAngle, true);
      if (tools.regionDrawing) tools.onRegionDraw?.(false);
    });
    if (layers.length < SURFACE_TEXTURE_MAX_LAYERS) button("texture.addLayer", t("inspector.surfaceLayerAdd"), () => {
      const next = normalizeSurfaceTexture({ pattern: "knurl" });
      keep({ layers: [...layers, next], shown: layers.length, target: layers.length });
      tools.onFacePick?.([], next.edgeAngle);
      return unchanged;
    });
  }
  if (layers.length > 1) note("texture.layersHint", t("inspector.surfaceLayersHint"));

  add({ type: "select", id: "texture.pattern", label: t("inspector.surfacePattern"), value: s.pattern, pictures: "surface-patterns", options: SURFACE_TEXTURE_PATTERNS.map((value) => ({ value, label: surfacePatternLabel(value) })), onChange: (value: string) => set(surfaceSettingsForPattern(s, value as SurfaceTextureSettings["pattern"])) } as unknown as ShapePropertyConfig);

  if (cracks) {
    choice("texture.crackStyle", "inspector.surfaceCrackStyle", s.crackStyle, SURFACE_TEXTURE_CRACK_STYLES, (v) => t(L.crackStyle[v]), (crackStyle) => set({ crackStyle }));
    choice("texture.crackStart", "inspector.surfaceCrackStart", s.crackStart, SURFACE_TEXTURE_CRACK_STARTS, (v) => t(L.crackStart[v]), (crackStart) => set({ crackStart }));
    range("surfaceCrackCount", t("inspector.surfaceCrackCount"), s.crackCount, [1, LIMITS.crackCount[1]], 1, (crackCount) => set({ crackCount }));
    range("surfaceCrackLength", t("inspector.surfaceCrackLength"), s.crackLength, [LIMITS.crackLength[0], 150], 1, (crackLength) => set({ crackLength }));
    range("surfaceCrackWidth", t("inspector.surfaceCrackWidth"), s.crackWidth, LIMITS.crackWidth, 0.1, (crackWidth) => set({ crackWidth }));
  } else if (text) {
    add({ type: "text", id: "texture.textContent", label: t("inspector.surfaceTextContent"), value: s.textContent, maxLength: 200, onChange: (textContent: string) => set({ textContent }) } as ShapePropertyConfig);
    select("texture.textFont", t("prop.font"), s.textFont, surfaceTextFontOptions(s.textFont), (textFont) => set({ textFont }));
    toggle("texture.textVertical", "prop.textVertical", s.textVertical, (textVertical) => set({ textVertical }));
    range("surfaceTextSize", t("inspector.surfaceTextSize"), s.textSize, [LIMITS.textSize[0], 60], 0.5, (textSize) => set({ textSize }));
    range("surfaceTextAround", t("inspector.surfaceTextAround"), s.textAround, LIMITS.textAround, 1, (textAround) => set({ textAround }));
    range("surfaceTextHeight", t("inspector.surfaceTextHeight"), s.textHeight, LIMITS.textHeight, 1, (textHeight) => set({ textHeight }));
    range("surfaceTextTurn", t("inspector.surfaceTextTurn"), s.textTurn, LIMITS.textTurn, 1, (textTurn) => set({ textTurn }));
    note("texture.textHint", t("inspector.surfaceTextHint"));
  } else {
    if (image) {
      choice("texture.image", "inspector.surfaceImage", s.image, SURFACE_TEXTURE_IMAGES.filter((v) => v !== "own" || s.imageOwn), (v) => t(L.image[v]), (next) => set({ image: next, spacing: surfaceTextureImageTile(next), tileHeight: 0 }));
      add({
        type: "file", id: "texture.imageFile", label: t("inspector.surfaceImageLoad"), accept: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"],
        onInvoke: (values) => {
          const name = String(values?.name ?? "image.png");
          const file = new File([Uint8Array.from(atob(String(values?.data ?? "")), (ch) => ch.charCodeAt(0))], name, { type: /\.svg$/i.test(name) ? "image/svg+xml" : `image/${/\.jpe?g$/i.test(name) ? "jpeg" : name.split(".").pop()!.toLowerCase()}` });
          return surfaceImageFromFile(file).then(
            (imageOwn) => { keep({ imageError: "" }); write(shown, { image: "own", imageOwn, tileHeight: 0 }); return unchanged; },
            (error) => { const message = t("status.surfaceImageFailed", { error: error instanceof Error ? error.message : String(error) }); keep({ imageError: message }); return { status: "refused", message } as UpdateOutcome; },
          );
        },
      });
      if (draft.imageError) note("texture.imageError", draft.imageError, "warning");
    }
    if (carbon) choice("texture.carbonWeave", "inspector.surfaceCarbonWeave", s.carbonWeave, SURFACE_TEXTURE_CARBON_WEAVES, (v) => t(L.carbonWeave[v]), (carbonWeave) => set({ carbonWeave }), t(L.carbonWeaveHint[s.carbonWeave]));
    if (bricks) choice("texture.brickBond", "inspector.surfaceBrickBond", s.brickBond, SURFACE_TEXTURE_BRICK_BONDS, (v) => t(L.brickBond[v]), (brickBond) => set({ brickBond }), t(L.brickBondHint[s.brickBond]));
    if (timber) choice("texture.timberBracing", "inspector.surfaceTimberBracing", s.timberBracing, SURFACE_TEXTURE_TIMBER_BRACINGS, (v) => t(L.timberBracing[v]), (timberBracing) => set({ timberBracing }), t(L.timberBracingHint[s.timberBracing]));
    if (bark) choice("texture.barkType", "inspector.surfaceBarkType", s.barkType, SURFACE_TEXTURE_BARK_TYPES, (v) => t(L.barkType[v]), (barkType) => set({ barkType, spacing: BARK_STARTS[barkType].spacing, depth: BARK_STARTS[barkType].depth }), t(L.barkTypeHint[s.barkType]));
    if (wood) {
      choice("texture.woodType", "inspector.surfaceWoodType", s.woodType, SURFACE_TEXTURE_WOOD_TYPES, (v) => t(L.woodType[v]), (woodType) => set({ woodType, ringWidth: WOOD_RINGS[woodType] }));
      choice("texture.woodCut", "inspector.surfaceWoodCut", s.woodCut, SURFACE_TEXTURE_WOOD_CUTS, (v) => t(L.woodCut[v]), (woodCut) => set({ woodCut }), t(L.woodCutHint[s.woodCut]));
    }
    range("surfaceSpacing", t(once ? "inspector.surfaceImageWidth" : (SURFACE_SPACING_LABEL[s.pattern] ?? "inspector.surfaceSpacing")), s.spacing, [LIMITS.spacing[0], image ? LIMITS.spacing[1] : 50], 0.1, (spacing) => set({ spacing }));
    if (bark || wood) toggle("texture.endRings", "inspector.surfaceEndRings", endRings, (on) => set({ topFree: on ? 0 : SURFACE_TEXTURE_DEFAULTS.topFree, bottomFree: on ? 0 : SURFACE_TEXTURE_DEFAULTS.bottomFree }));
    if ((bark || wood) && (wood || endRings)) range("surfaceRingWidth", t("inspector.surfaceRingWidth"), s.ringWidth, [LIMITS.ringWidth[0], 10], 0.1, (ringWidth) => set({ ringWidth }));
    if (image) {
      range("surfaceTileHeight", t(once ? "inspector.surfaceImageHeight" : "inspector.surfaceTileHeight"), s.tileHeight, LIMITS.tileHeight, 0.5, (tileHeight) => set({ tileHeight }));
      choice("texture.tiling", "inspector.surfaceImageTiling", s.imageTiling, SURFACE_TEXTURE_TILINGS, (v) => t(L.tiling[v]), (imageTiling) => set({ imageTiling, ...(imageTiling === "once" && s.spacing > 40 ? { spacing: 40 } : {}) }));
      if (once) {
        range("surfaceTextAround", t("inspector.surfaceTextAround"), s.textAround, LIMITS.textAround, 1, (textAround) => set({ textAround }));
        range("surfaceTextHeight", t("inspector.surfaceTextHeight"), s.textHeight, LIMITS.textHeight, 1, (textHeight) => set({ textHeight }));
        range("surfaceImageTurn", t("inspector.surfaceImageTurn"), s.imageTurn, LIMITS.imageTurn, 1, (imageTurn) => set({ imageTurn }));
      }
      toggle("texture.invert", "inspector.surfaceImageInvert", s.imageInvert, (imageInvert) => set({ imageInvert }));
      note("texture.imageHint", t(once ? "inspector.surfaceImageOnceHint" : "inspector.surfaceImageHint"));
    }
    if (carbon) { range("surfaceCarbonCross", t("inspector.surfaceCarbonCross"), s.carbonCross, [LIMITS.carbonCross[0], 10], 0.1, (carbonCross) => set({ carbonCross })); note("texture.carbonHint", t("inspector.surfaceCarbonHint")); }
    if (bricks) {
      range("surfaceBrickHeight", t("inspector.surfaceBrickHeight"), s.brickHeight, [LIMITS.brickHeight[0], 30], 0.1, (brickHeight) => set({ brickHeight }));
      range("surfaceBrickJoint", t("inspector.surfaceBrickJoint"), s.brickJoint, [LIMITS.brickJoint[0], 5], 0.05, (brickJoint) => set({ brickJoint }));
      note("texture.brickHint", t("inspector.surfaceBrickHint"));
    }
    if (timber) {
      range("surfaceTimberHeight", t("inspector.surfaceTimberHeight"), s.timberHeight, [LIMITS.timberHeight[0], 100], 0.5, (timberHeight) => set({ timberHeight }));
      range("surfaceTimberBeam", t("inspector.surfaceTimberBeam"), s.timberBeam, [LIMITS.timberBeam[0], 10], 0.1, (timberBeam) => set({ timberBeam }));
      range("surfaceTimberRails", t("inspector.surfaceTimberRails"), s.timberRails, LIMITS.timberRails, 1, (timberRails) => set({ timberRails }));
      percent("surfaceTimberGrain", "inspector.surfaceTimberGrain", s.timberGrain, (timberGrain) => set({ timberGrain }));
      note("texture.timberGrainHint", t("inspector.surfaceTimberGrainHint")); note("texture.timberHint", t("inspector.surfaceTimberHint"));
    }
    if (stones) {
      percent("surfaceStoneVary", "inspector.surfaceStoneVary", s.stoneVary, (stoneVary) => set({ stoneVary }));
      percent("surfaceStoneRound", "inspector.surfaceStoneRound", s.stoneRound, (stoneRound) => set({ stoneRound }));
      note("texture.stoneRoundHint", t("inspector.surfaceStoneRoundHint"));
      range("surfaceStoneJoint", t("inspector.surfaceBrickJoint"), s.stoneJoint, [LIMITS.stoneJoint[0], 5], 0.05, (stoneJoint) => set({ stoneJoint }));
      range("surfaceSeed", t("inspector.surfaceSeed"), s.seed, [1, 999], 1, (seed) => set({ seed }));
      note("texture.stoneSeedHint", t("inspector.surfaceStoneSeedHint")); note("texture.stoneHint", t("inspector.surfaceStoneHint"));
    }
    if (tiles) {
      range("surfaceTileGap", t("inspector.surfaceTileGap"), s.tileGap, [LIMITS.tileGap[0], 20], 0.1, (tileGap) => set({ tileGap }));
      toggle("texture.tileFromBottom", "inspector.surfaceTileFromBottom", s.tileFromBottom, (tileFromBottom) => set({ tileFromBottom }));
      note("texture.tileHint", t("inspector.surfaceTileHint"));
    }
    if (s.pattern === "cells" || grain) { range("surfaceSeed", t("inspector.surfaceSeed"), s.seed, [1, 999], 1, (seed) => set({ seed })); note("texture.seedHint", t("inspector.surfaceSeedHint")); }
    if (s.pattern === "bumps") {
      choice("texture.bumpShape", "inspector.surfaceBumpShape", s.profile, BUMP_SHAPES, (v) => t(L.bumpShape[v]), (profile) => set({ profile }));
      choice("texture.bumpGrid", "inspector.surfaceBumpGrid", s.bumpGrid, SURFACE_TEXTURE_BUMP_GRIDS, (v) => t(L.bumpGrid[v]), (bumpGrid) => set({ bumpGrid }));
    }
  }
  range("surfaceDepth", t(timber ? "inspector.surfaceDepthTimber" : "inspector.surfaceDepth"), s.depth, LIMITS.depth, 0.05, (depth) => set({ depth }));
  choice("texture.direction", "inspector.surfaceDirection", s.direction, SURFACE_TEXTURE_DIRECTIONS, (v) => t(L.direction[v]), (direction) => set({ direction }));
  if (cracks) {
    toggle("texture.crackGold", "inspector.surfaceCrackGold", s.crackGold, (crackGold) => set({ crackGold, ...(crackGold ? { direction: "inward" as const, ...(shown === 0 ? { patternPart: false } : {}) } : {}) }));
    if (s.crackGold) { range("surfaceCrackRecess", t("inspector.surfaceCrackRecess"), s.crackRecess, LIMITS.crackRecess, 0.05, (crackRecess) => set({ crackRecess })); note("texture.crackGoldHint", t("inspector.surfaceCrackGoldHint")); }
  } else if (!placedHere) {
    if (grain) note("texture.grainHint", t("inspector.surfaceGrainHint"));
    else if (wood) note("texture.woodHint", t("inspector.surfaceWoodHint"));
    else choice("texture.projection", "inspector.surfaceProjection", s.projection, SURFACE_TEXTURE_PROJECTIONS, (v) => t(L.projection[v]), (projection) => set({ projection }), t(L.projectionHint[s.projection]));
  }
  if (!grain && !(wood && s.woodCut !== "log") && (cracks || placedHere || wood || s.projection !== "allRound")) choice("texture.axis", "inspector.surfaceAxis", s.axis, SURFACE_TEXTURE_AXES, (v) => v.toUpperCase(), (axis) => set({ axis }));

  const patternPart = layers[0].patternPart;
  toggle("texture.patternPart", "inspector.surfacePatternPart", patternPart, (on) => write(0, { patternPart: on, ...(on ? { crackGold: false } : {}) }));
  if (patternPart) {
    const color = layers[0].patternColor || surfacePatternPartOf(shape)?.color || surfacePatternColor(layers[0], shape.color);
    add({ type: "color", id: "texture.patternColor", label: t("inspector.surfacePatternColor"), value: color, onChange: (patternColor: string) => write(0, { patternColor }) } as unknown as ShapePropertyConfig);
    const way = surfacePatternPartWay(layers[0], layers.slice(1));
    note("texture.patternPartHint", t(way === "outward" ? "inspector.surfacePatternRaisedHint" : way === "inward" ? "inspector.surfacePatternCutHint" : "inspector.surfacePatternWayHint"));
  }

  // ---- where it goes: faces picked or a region drawn in the Workspace (engine-owned) ----
  if (!text && tools?.onFacePick && !s.region) {
    note("texture.faces", picked ? t("inspector.surfaceFacesSome", { count: s.faces.length }) : needsFaces ? t("inspector.surfaceLayerNeedsFaces") : layers.length > 1 ? t("inspector.surfaceFacesRest") : t("inspector.surfaceFacesAll"), needsFaces ? "warning" : undefined);
    button("texture.pickFaces", t(tools.facePicking ? "inspector.surfaceFacesDone" : "inspector.surfaceFacesPick"), () => { keep({ target: shown }); tools.onFacePick?.(tools.facePicking ? null : s.faces, s.edgeAngle); return unchanged; });
    if (picked && !tools.facePicking) button("texture.showFaces", t(tools.facesShown ? "inspector.surfaceFacesShowDone" : "inspector.surfaceFacesShow"), () => { tools.onFacePick?.(tools.facesShown ? null : s.faces, s.edgeAngle, true); return unchanged; });
    if (tools.facesShown) note("texture.facesShowHint", t("inspector.surfaceFacesShowHint"));
    if (picked && shown === 0) button("texture.clearFaces", t("inspector.surfaceFacesClear"), () => { set({ faces: [] }); if (tools.facePicking) tools.onFacePick?.([], s.edgeAngle); else if (tools.facesShown) tools.onFacePick?.(null, s.edgeAngle); return unchanged; });
    if (tools.facePicking) note("texture.facesPickHint", t("inspector.surfaceFacesPickHint"));
  }
  if (!text && tools?.onRegionDraw) {
    note("texture.region", s.region ? t("inspector.surfaceRegionSome", { count: s.region.points.length }) : t("inspector.surfaceRegionNone"));
    button("texture.drawRegion", t(tools.regionDrawing ? "inspector.surfaceRegionStop" : s.region ? "inspector.surfaceRegionAgain" : "inspector.surfaceRegionDraw"), () => {
      keep({ target: shown });
      if (!tools.regionDrawing && (tools.facePicking || tools.facesShown)) tools.onFacePick?.(null, s.edgeAngle);
      tools.onRegionDraw?.(!tools.regionDrawing);
      return unchanged;
    });
    if (s.region) button("texture.clearRegion", t("inspector.surfaceRegionClear"), () => { set({ region: null }); if (tools.regionDrawing) tools.onRegionDraw?.(false); return unchanged; });
    if (tools.regionDrawing) note("texture.regionDrawHint", t("inspector.surfaceRegionDrawHint"));
  }
  if (shown > 0) button("texture.removeLayer", t("inspector.surfaceLayerRemove"), () => {
    keep({ layers: layers.filter((_, at) => at !== shown), shown: shown - 1, target: shown - 1 });
    if (tools?.facePicking || tools?.facesShown) tools.onFacePick?.(null, s.edgeAngle);
    if (tools?.regionDrawing) tools.onRegionDraw?.(false);
    return unchanged;
  });

  // ---- the fold of finer settings ----
  toggle("texture.more", "inspector.more", draft.more, (more) => keep({ more }));
  if (draft.more) {
    if (cracks) {
      percent("surfaceCrackBranch", "inspector.surfaceCrackBranch", s.crackBranch, (crackBranch) => set({ crackBranch }));
      percent("surfaceCrackJag", "inspector.surfaceCrackJag", s.crackJag, (crackJag) => set({ crackJag }));
      percent("surfaceCrackRough", "inspector.surfaceCrackRough", s.crackRough, (crackRough) => set({ crackRough }));
      range("surfaceCrackSeed", t("inspector.surfaceCrackSeed"), s.crackSeed, [0, 999], 1, (crackSeed) => set({ crackSeed }));
      note("texture.crackSeedHint", t("inspector.surfaceCrackSeedHint"));
    } else if (bark || wood) {
      if (wood) { range("surfaceWoodKnots", t("inspector.surfaceWoodKnots"), s.woodKnots, LIMITS.woodKnots, 1, (woodKnots) => set({ woodKnots })); percent("surfaceWoodWobble", "inspector.surfaceWoodWobble", s.woodWobble, (woodWobble) => set({ woodWobble })); }
      range("surfaceSeed", t("inspector.surfaceSeed"), s.seed, [1, 999], 1, (seed) => set({ seed }));
      note("texture.moreSeedHint", t(wood ? "inspector.surfaceWoodSeedHint" : "inspector.surfaceBarkSeedHint"));
    } else if (!text && !grain) {
      if (image) {
        if (!once) range("surfaceImageTurn", t("inspector.surfaceImageTurn"), s.imageTurn, LIMITS.imageTurn, 1, (imageTurn) => set({ imageTurn }));
        range("surfaceImageBlur", t("inspector.surfaceImageBlur"), s.imageBlur, LIMITS.imageBlur, 1, (imageBlur) => set({ imageBlur }));
      } else if (bricks) {
        percent("surfaceBrickVary", "inspector.surfaceBrickVary", s.brickVary, (brickVary) => set({ brickVary }));
        if (s.brickVary > 0) { range("surfaceSeed", t("inspector.surfaceSeed"), s.seed, [1, 999], 1, (seed) => set({ seed })); note("texture.brickVaryHint", t("inspector.surfaceBrickVaryHint")); }
      } else if (!tiles && !timber && !stones) {
        range("surfaceCoverage", t(SURFACE_COVERAGE_LABEL[s.pattern] ?? "inspector.surfaceCoverage"), Math.round(s.width * 100), [LIMITS.width[0] * 100, 100], 1, (share) => set({ width: share / 100 }));
      }
    }
    if (!placedHere) {
      if (!(s.pattern === "bumps" || grain || image || bark || wood || timber || stones)) choice("texture.profile", "inspector.surfaceProfile", s.profile, SURFACE_TEXTURE_PROFILES, (v) => t(L.profile[v]), (profile) => set({ profile }), tiles ? t("inspector.surfaceTileProfileHint") : undefined);
      if (striped) range("surfaceAngle", t("inspector.surfaceAngle"), s.angle, LIMITS.angle, 1, (angle) => set({ angle }));
      if (ringPattern && s.projection !== "allRound" && s.projection !== "flat") choice("texture.capStyle", "inspector.surfaceCapStyle", s.capStyle, SURFACE_TEXTURE_CAP_STYLES, (v) => t(L.capStyle[v]), (capStyle) => set({ capStyle }), t("inspector.surfaceCapStyleHint"));
      if (s.projection !== "allRound" && s.projection !== "flat" && !grain && !cracks && !wood && s.pattern !== "text") {
        choice("texture.capEdge", "inspector.surfaceCapEdge", capEdgeShown, SURFACE_TEXTURE_CAP_EDGES.filter((v) => ringPattern || (v !== "over" && v !== "fold")), (v) => t(L.capEdge[v]), (capEdge) => set({ capEdge }));
        note("texture.capEdgeHint", t(L.capEdgeHint[capEdgeShown]));
      }
      if (!(grain || cracks || bricks || tiles || timber || stones || wood || bark)) {
        range("surfaceFaceTurn", t("inspector.surfaceFaceTurn"), s.faceTurn, LIMITS.faceTurn, 1, (faceTurn) => set({ faceTurn }));
        note("texture.faceTurnHint", t("inspector.surfaceFaceTurnHint"));
      }
      if (!picked) {
        toggle("texture.outside", "inspector.surfaceOutside", s.outside, (outside) => set({ outside }));
        toggle("texture.inside", "inspector.surfaceInside", s.inside, (inside) => set({ inside }));
        range("surfaceBottomFree", t("inspector.surfaceBottomFree"), s.bottomFree, LIMITS.bottomFree, 1, (bottomFree) => set({ bottomFree }));
        range("surfaceTopFree", t("inspector.surfaceTopFree"), s.topFree, LIMITS.topFree, 1, (topFree) => set({ topFree }));
        range("surfaceZoneFrom", t("inspector.surfaceZoneFrom"), s.zoneFrom, LIMITS.zoneFrom, 1, (zoneFrom) => set({ zoneFrom }));
        range("surfaceZoneTo", t("inspector.surfaceZoneTo"), s.zoneTo, LIMITS.zoneTo, 1, (zoneTo) => set({ zoneTo }));
      }
      toggle("texture.keepEdges", "inspector.surfaceKeepEdges", s.keepEdges, (keepEdges) => set({ keepEdges }));
    }
    range("surfaceFade", t("inspector.surfaceFade"), s.fade, LIMITS.fade, 0.1, (fade) => set({ fade }));
    note("texture.fadeHint", t("inspector.surfaceFadeHint"));
    choice("texture.detail", "inspector.surfaceDetail", s.detail, SURFACE_TEXTURE_DETAILS, (v) => t(L.detail[v]), (detail) => set({ detail }));
    note("texture.maskTip", t("inspector.surfaceMaskTip"));
  }

  note("texture.hint", applied ? t("inspector.surfaceChangeHint", { pattern: appliedPatterns }) : t("inspector.surfaceHint"));
  const without = layers.findIndex((layer, index) => index > 0 && !surfaceTextureLayerPlaced(layer));
  if (without > 0) note("texture.layerWithoutFaces", t("inspector.surfaceLayerNeedsFacesNumber", { number: without + 1 }), "warning");
  button("texture.apply", t(applied ? "inspector.surfaceChange" : "inspector.surfaceApply"), () => { endTools(); return command("texture", { first: layers[0], rest: layers.slice(1) }); }, frozen || without > 0);
  return rows;
}
