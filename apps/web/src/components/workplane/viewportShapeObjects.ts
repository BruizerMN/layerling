"use client";

import type { ColourSeed, PublicationBuilder } from "@/lib/lso/compile";
import { lacksGeometry } from "@/lib/lso/condition";
import { linkWarningUniforms, linkWarns } from "@/lib/lso/warnings";
import { EMPTY_LINKED_SIZE, isEmptyVersion, versionBox } from "@/lib/lso/placement";
import { DimmingRegistry } from "@/components/workplane/viewportDimming";
import * as THREE from "three";
import { acceleratedRaycast } from "three-mesh-bvh";
import { groupDisplayMergeable, groupShowsPartColors } from "@/lib/groupColors";
import { partColorCache } from "@/lib/partColor/contentCache";
import { partColorKey, partFontStamp, portableContent, type PartColorEnvironment } from "@/lib/partColor/contentKey";
import { colorByOwnership } from "@/lib/partColor/ownership";
import { geometryFromOutput, copyOfAttribute, sourceData, type ColourInput, type SourceData } from "@/lib/partColor/job";
import { pageColourWorker, slicedRunner, workerRunner, type RunnerFactory } from "@/lib/partColor/runners";
import { ColourScheduler, type ColourTarget } from "@/lib/partColor/scheduler";
import { colourSourceParts, partColorSolids, sourceSurfaces, type PartObjects } from "@/lib/partColor/sources";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { type ResolvedAppTheme } from "@/lib/appTheme";
import { createGearGeometry } from "@/lib/gearGeometry";
import { createHirthGeometry } from "@/lib/hirthGeometry";
import { createPulleyGeometry } from "@/lib/pulleyGeometry";
import { createFinishingWasherGeometry } from "@/lib/finishingWasherGeometry";
import { createStarGeometry } from "@/lib/starGeometry";
import { createHeartGeometry } from "@/lib/heartGeometry";
import { createCrescentGeometry } from "@/lib/crescentGeometry";
import { createSectorGeometry } from "@/lib/sectorGeometry";
import { createSlotGeometry } from "@/lib/slotGeometry";
import { createDovetailGeometry } from "@/lib/dovetailGeometry";
import { createParaboloidGeometry } from "@/lib/roundBodyGeometry";
import { createCurvedConeGeometry } from "@/lib/curvedCone";
import { createScrewBossGeometry } from "@/lib/screwBoss";
import { createSnapFitGeometry } from "@/lib/snapFit";
import { createRibGeometry } from "@/lib/rib";
import { createLoftGeometry } from "@/lib/loftGeometry";
import { createHingeGeometry } from "@/lib/hingeGeometry";
import { createGridfinityGeometry, gridfinityLabelTextGiven } from "@/lib/gridfinityGeometry";
import { gridfinityLabelLetters } from "@/lib/gridfinityLabelText";
import { gridfinityLabelColor, gridfinityLetterGroups, gridfinityLettersInBox } from "@/lib/gridfinityLetterColor";
import { createKnurlGeometry } from "@/lib/knurlGeometry";
import { createVaseGeometry, fittedVaseMesh } from "@/lib/vaseShape";
import { createTeardropGeometry } from "@/lib/teardropGeometry";
import { createPortGeometry } from "@/lib/portGeometry";
import { createScrewHoleGeometry } from "@/lib/screwHoleGeometry";
import { shapeDrillPointAngle, shapeDrillPointLength } from "@/lib/drillPoint";
import { createPrismGeometry } from "@/lib/prismGeometry";
import { createHoneycombGeometry } from "@/lib/honeycombGeometry";
import { createRoundedBoxGeometry } from "@/lib/roundedBoxGeometry";
import { createBentTubeGeometry, createBentTubeSegmentGeometry } from "@/lib/bentTubeGeometry";
import { createThreadGeometry } from "@/lib/threadGeometry";
import { createSpringGeometry } from "@/lib/springGeometry";
import { textDisplayGeometry } from "@/lib/textFill";
import { loadedManifoldRuntime, manifoldRevision, requestManifoldRuntime } from "@/lib/manifoldHandle";
import { buildGroupDisplayMesh } from "@/lib/editorBooleans";
import { boundsForShapesOfVertices } from "@/lib/editorMeshCore";
import { customFontRevision, customFontRevisionSnapshot } from "@/lib/textFonts";
import { rulerTicks } from "@/lib/rulerDimensions";
import { horizontalPlacementWorkplane, placementWorkplaneIsBase, placementWorkplaneQuaternion, type PlacementWorkplane } from "@/lib/placementWorkplane";
import { groundFootprintForFrame, type SelectionFrame } from "@/lib/liftGeometry";
import { regularPolygonFootprintScale } from "@/lib/regularPolygonFootprint";
import { createRoundedPolygonGeometry } from "@/lib/roundedPolygonGeometry";
import { roundSideCount } from "@/lib/roundSideCount";
import { createPyramidGeometry } from "@/lib/pyramidGeometry";
import { bandLevels, positionsForTwist, twistBandCount, twistEdgeLength } from "@/lib/heightSlices";
import { toCreasedNormals } from "@/lib/creasedNormals";
import { canPaintShape } from "@/lib/paint";
import { paintedBodyMesh } from "@/lib/paintMesh";
import { shapeHasAlongDeform, slopePositions } from "@/lib/slopeAlong";
import { DEFAULT_EDGE_LINE_COLOR } from "@/lib/workplaneGrid";
import { deformsAboutOrigin, extrudeTwistPivot, mirroredAxisCount, mirrorSign, preservesEdgeTreatmentSize, resizedImportedCoordinates, resizedImportedMeshPositions, shapeDepth, shapeExtrudeDeformAt, shapeHasExtrudeDeform, shapeHasShapeDeform, shapeHasTaper, shapeSupportsTaper, shapeTaperDimensions, shapeTaperScaleAt, shapeWidth } from "@/lib/workplaneShapes";
import { sphereTessellation } from "@/lib/sphereTessellation";
import { torusTessellation } from "@/lib/torusTessellation";
import { torusRadii, torusTubeRatio } from "@/lib/torusShape";
import type { WorkplaneShape } from "@/types/layerling";
import { OVERHANG_PLATE_TOLERANCE, overhangDownwardLimit } from "@/lib/overhangLimits";
import type { CadModifierEdge } from "@/lib/cadModifierTypes";
import { cadFaceHighlightPositions, type CadFacePick } from "@/lib/cadFacePick";
import { cadFacePickMesh, disposeCadFacePickMesh } from "@/lib/cadFacePickMesh";
import { referenceImageOpacity } from "@/lib/referenceImage";
import { RENDER_LAYER_SHAPES } from "@/components/workplane/viewportPicking";
import { fastEdgesGeometry } from "@/lib/fastEdgesGeometry";
import { buildImportedMeshGeometry, computeImportedBoundsTree, putGeometryOnBase, takePreparedImportedMeshGeometry } from "@/lib/importedMeshDisplay";
import { RENDER_LAYER_HELPERS, sharedOverlayLineMaterial, sharedShapeGeometryCache, sharedEdgesGeometryCache, sharedShapeMaterialCache, type ThreeState, quaternionForShape, shapeCenter, projectShapeExtent, setObjectRenderLayer, freezeStaticObjectMatrices, trimSharedShapeGeometryCache, releaseSharedShapeGeometry, trimSharedShapeMaterialCache, releaseSharedShapeMaterials, disposeMaterialResource, disposeChildren, disposeObject } from "@/components/workplane/ViewportOverlays";

export const MIN_SHAPE_SIZE = 0.01;
export const RENDER_LAYER_MODIFIERS = 3;
export const RENDER_LAYER_PREVIEWS = 4;
export const BVH_PICKING_TRIANGLE_THRESHOLD = 512;
export const importedGeometryCache = new WeakMap<
  NonNullable<WorkplaneShape["importedMesh"]>,
  { geometry: THREE.BufferGeometry; edges: Map<number, THREE.EdgesGeometry> }
>();
export const preservedImportedGeometryCache = new WeakMap<WorkplaneShape, THREE.BufferGeometry>();
// Display-only group meshes, one per group (#1029). They are deliberately kept out of WorkplaneShape and therefore
// never become part of a saved project.
type GroupDisplayMesh = NonNullable<WorkplaneShape["importedMesh"]>;
type GroupDisplayEntry = { key: string; mesh: GroupDisplayMesh | null; round: number };
const displayGroupMeshes = new Map<string, GroupDisplayEntry>();
const DISPLAY_GROUP_MESH_LIMIT = 512;
/**
 * A group is merged this long after its last change, not while it is drawn: the union took 219 ms for 40 cylinders
 * and the part colours 2.6 s more, so a group being stretched or reshaped shows its separate parts and becomes
 * one body once it rests. Moving or turning it keeps the merged body, which is built round the group's centre.
 */
const DISPLAY_GROUP_MERGE_DELAY_MS = 250;
const pendingGroupMerges = new Map<string, { key: string; shape: WorkplaneShape }>();
let groupMergeTimer: ReturnType<typeof setTimeout> | undefined;
let groupDisplayRound = 0;
const groupDisplayListeners = new Set<() => void>();

/** The viewport draws again when a group has become one body. */
export function onGroupDisplayReady(listener: () => void) {
  groupDisplayListeners.add(listener);
  return () => {
    groupDisplayListeners.delete(listener);
  };
}

/** For a group's signature: changes when its merged body (or its colours) is ready, so only that group is built again. */
function groupDisplayRoundOf(shape: WorkplaneShape) {
  return displayGroupMeshes.get(shape.id)?.round ?? 0;
}

/** What the merged body depends on. The Multicolor switch is left out: it changes the colouring, not the union. */
function groupDisplayKey(shape: WorkplaneShape) {
  return JSON.stringify({
    width: shapeWidth(shape), depth: shapeDepth(shape), height: shape.height,
    children: (shape.groupedShapes ?? []).map((child) => ({
      id: child.id, hidden: child.hidden, width: shapeWidth(child), depth: shapeDepth(child), height: child.height,
      transform: shapeTransformSignature(child), geometry: shapeGeometrySignature(child),
    })),
  });
}

function partColorsReady(mesh: GroupDisplayMesh, parts: WorkplaneShape[] | undefined) {
  return !parts || mesh.triangleCount > PART_COLOR_TRIANGLE_LIMIT || Boolean(partColoredGeometryCache.get(mesh)?.has(parts) && coloursCurrent(parts));
}

function scheduleGroupMerge(shape: WorkplaneShape, key: string) {
  pendingGroupMerges.set(shape.id, { key, shape });
  if (groupMergeTimer !== undefined) clearTimeout(groupMergeTimer);
  groupMergeTimer = setTimeout(runGroupMerges, DISPLAY_GROUP_MERGE_DELAY_MS);
}

/** One group per turn, so the page answers in between when several wait (a design just opened). */
function runGroupMerges() {
  groupMergeTimer = undefined;
  if (!mergeNextGroup()) return;
  groupDisplayListeners.forEach((listener) => listener());
  if (pendingGroupMerges.size > 0) groupMergeTimer = setTimeout(runGroupMerges, 0);
}

function mergeNextGroup() {
  const next = pendingGroupMerges.entries().next();
  if (next.done) return false;
  const [id, { key, shape }] = next.value;
  pendingGroupMerges.delete(id);
  const known = displayGroupMeshes.get(id);
  const mesh = known?.key === key ? known.mesh : buildGroupDisplayMesh(shape);
  // The part colours are the slow half: worked out here as well, not while the group is drawn.
  if (mesh && groupShowsPartColors(shape)) {
    if (!asyncPartColors) getPartColoredMeshGeometry({ ...shape, importedMesh: mesh });
    else if (readyPartColors({ ...shape, importedMesh: mesh }) === undefined) requestDisplayColours(shape, mesh);
  }
  displayGroupMeshes.delete(id);
  displayGroupMeshes.set(id, { key, mesh, round: ++groupDisplayRound });
  while (displayGroupMeshes.size > DISPLAY_GROUP_MESH_LIMIT) {
    const oldest = displayGroupMeshes.keys().next().value;
    if (oldest === undefined) break;
    displayGroupMeshes.delete(oldest);
  }
  return true;
}

/** Merges every group that waits, at once: for tests, which draw without waiting. */
export function flushGroupDisplayMerges() {
  if (groupMergeTimer !== undefined) clearTimeout(groupMergeTimer);
  groupMergeTimer = undefined;
  while (mergeNextGroup()) { /* next group */ }
}

/** Set while the colouring builds its sources: what a source looks like must not depend on what the view has ready. */
let buildingColourSources = false;
const colourSourceMeshes = new WeakMap<WorkplaneShape, GroupDisplayMesh | null>();

const unlocked = (group: WorkplaneShape): WorkplaneShape => ({ ...group, groupedShapes: group.groupedShapes?.map((part) => ({ ...part, locked: undefined })) });
/** A plain group in one colour, which as a colour source is the one solid its parts make. A lock changes no geometry. */
const isUnionSource = (group: WorkplaneShape) => !groupShowsPartColors(group) && groupDisplayMergeable(unlocked(group));

/**
 * Build 0135 left a plain group among the sources drawn from its separate parts until its display merge happened to be
 * ready, and from the merged body afterwards. The group is one solid: it is probed as the union of its parts, made
 * here and now, with the operands in list order (ids play no part). Where the union cannot be made, the separate parts
 * stay, as in the view.
 */
function colourSourceMesh(group: WorkplaneShape): GroupDisplayMesh | null {
  if (!loadedManifoldRuntime() || !isUnionSource(group)) return null;
  let mesh = colourSourceMeshes.get(group);
  if (mesh === undefined) {
    const inListOrder = unlocked(group);
    inListOrder.groupedShapes = inListOrder.groupedShapes!.map((part, index) => ({ ...part, id: String(index).padStart(6, "0") }));
    mesh = buildGroupDisplayMesh(inListOrder);
    colourSourceMeshes.set(group, mesh);
  }
  return mesh;
}

/** Whether a source of these parts looks different before the geometry kernel is there. */
function partsNeedKernel(parts: WorkplaneShape[]): boolean {
  return parts.some((part) => (
    part.kind === "text" || part.kind === "gridfinity" || Boolean(part.paint?.length)
    || Boolean(part.groupedShapes?.length && (isUnionSource(part) || partsNeedKernel(part.groupedShapes)))
  ));
}

function displayMeshForGroup(shape: WorkplaneShape): GroupDisplayMesh | null {
  if (buildingColourSources) return colourSourceMesh(shape);
  if (!loadedManifoldRuntime()) {
    // Asking for the kernel can throw where it cannot be fetched (no window, as in a unit test): the group stays drawn
    // as separate parts, as it is until the kernel arrives.
    try { requestManifoldRuntime(); } catch { /* keep the separate-part view */ }
    return null;
  }
  if (!groupDisplayMergeable(shape)) return null;
  const key = groupDisplayKey(shape);
  const known = displayGroupMeshes.get(shape.id);
  if (known?.key !== key) {
    scheduleGroupMerge(shape, key);
    return null;
  }
  if (!known.mesh) return null;
  // Multicolor switched on after the merge: the separate parts show the colours until they are worked out.
  if (groupShowsPartColors(shape) && !partColorsReady(known.mesh, shape.groupedShapes)) {
    if (displayColoursFailed(known.mesh, shape.groupedShapes!)) return null;
    if (!displayColoursOnTheWay(known.mesh, shape.groupedShapes!)) scheduleGroupMerge(shape, key);
    return null;
  }
  return known.mesh;
}
/**
 * Build 0138 (Workspace View Isolation): whether a group can be DRAWN as it is meant to be drawn, so isolation never shows something else while a display mesh is prepared.
 *  - "ready": it has stored geometry (drawn as is, no kernel), or the standard renderer draws it from its parts (a bundle, a hole group, a group of groups: the application's own drawing of that group), or its display merge is cached for
 *    exactly this content;
 *  - "pending": a display merge is needed and has been requested (the existing cached, debounced scheduler; `onGroupDisplayReady` tells when it is done);
 *  - "unavailable": the merge was tried and could not be made (the caller says isolation is unavailable for that object; nothing is substituted).
 * Groups made of groups answer for their parts. The merge result lives in the viewport-private cache only: never in a WorkplaneShape, never an input of a modeling operation or an export.
 */
export type GroupDisplayStatus = "ready" | "pending" | "unavailable";
export function groupDisplayStatus(shape: WorkplaneShape): GroupDisplayStatus {
  const parts = shape.groupedShapes;
  if (!parts?.length || shape.importedMesh) return "ready";
  if (!groupDisplayMergeable(shape)) {
    let worst: GroupDisplayStatus = "ready";
    for (const part of parts) {
      const status = groupDisplayStatus(part);
      if (status === "unavailable") return status;
      if (status === "pending") worst = status;
    }
    return worst;
  }
  if (!loadedManifoldRuntime()) {
    try { requestManifoldRuntime(); } catch { return "unavailable"; }
    return "pending";
  }
  const key = groupDisplayKey(shape);
  const known = displayGroupMeshes.get(shape.id);
  if (known?.key !== key) {
    scheduleGroupMerge(shape, key);
    return "pending";
  }
  if (!known.mesh) return "unavailable";
  if (groupShowsPartColors(shape) && !partColorsReady(known.mesh, parts)) {
    if (displayColoursFailed(known.mesh, parts)) return "unavailable";
    if (!displayColoursOnTheWay(known.mesh, parts)) scheduleGroupMerge(shape, key);
    return "pending";
  }
  return "ready";
}
/**
 * Shared by every solid's material: switching overhangs on or changing the
 * angle only changes these values, no material is rebuilt.
 */
export const overhangUniforms = {
  uOverhangOn: { value: 0 },
  uOverhangLimit: { value: overhangDownwardLimit(45) },
  uOverhangPlateY: { value: OVERHANG_PLATE_TOLERANCE },
  uOverhangColor: { value: new THREE.Color("#e8322a") },
};
export const sharedLineMaterialCache = new Map<string, THREE.LineBasicMaterial>();
export const shapeResourceIds = new WeakMap<object, number>();
export let nextShapeResourceId = 1;
export const imageTextureLoader = new THREE.TextureLoader();
export const IMPORTED_SELECTED_EDGE_TRIANGLE_LIMIT = 40000;
/** Edge lines on every body leave out an imported mesh with more triangles than this; finding its edges would cost too much. */
export const ALL_EDGE_LINES_IMPORTED_TRIANGLE_LIMIT = 100_000;

/**
 * The "edge lines on all bodies" setting. Shapes are built outside React, so the
 * viewport hands the setting over here before it rebuilds them; it is part of
 * the material signature, which is how a change reaches shapes already on screen.
 */
export let edgeLineStyle = { enabled: false, color: DEFAULT_EDGE_LINE_COLOR };

/** "Show holes more clearly" (#662): darker, denser holes with a line round them, handed over like the edge lines. */
export let strongHoles = false;

/** The hole opacity slider (#1566) in percent, 10 to 90; 0 is automatic and follows strongHoles. */
export let holeOpacitySetting = 0;

export function setEdgeLineStyle(enabled: boolean, color: string) {
  const changed = edgeLineStyle.enabled !== enabled || (enabled && edgeLineStyle.color !== color);
  edgeLineStyle = { enabled, color };
  return changed;
}

export function setStrongHoles(enabled: boolean, opacityPercent = 0) {
  const changed = strongHoles !== enabled || holeOpacitySetting !== opacityPercent;
  strongHoles = enabled;
  holeOpacitySetting = opacityPercent;
  return changed;
}
export const STRONG_HOLE_COLOR = "#5b6670";
export const STRONG_HOLE_EDGE_COLOR = "#1f262c";
// A selected body is outlined in blue: a single shape and a group, as before. A selected bundle gets
// a green outline instead, so the two can be told apart at a glance (the way Tinkercad does it).
export const SELECTION_OUTLINE_COLOR = "#00aeea";
export const BUNDLE_SELECTION_OUTLINE_COLOR = "#1fc35a";

/** The colour a selected shape is outlined in: green for a bundle, blue for everything else. */
export function selectionOutlineColorForShape(shape: Pick<WorkplaneShape, "groupOperation" | "groupedShapes">) {
  return shape.groupOperation === "bundle" && Boolean(shape.groupedShapes?.length)
    ? BUNDLE_SELECTION_OUTLINE_COLOR
    : SELECTION_OUTLINE_COLOR;
}
export const NORMAL_IMPORTED_SELECTION_EDGE_ANGLE = 60;
// "Only visible edges": an edge lies on the body's own faces, so its line is
// moved this fraction of the way toward the camera before the depth test,
// or it would flicker in and out of the faces it borders.
export const MODIFIER_EDGE_DEPTH_PULL = 0.997;

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}


/** What a tape key reads besides the shape itself: the two things that can change while the shape does not. */
export type TapeRevisions = { manifold: number; font: (id: string | undefined) => number };
const tapeRevisions = (): TapeRevisions => ({ manifold: manifoldRevision(), font: customFontRevisionSnapshot() });

/**
 * Puts the tape's key on a built object. The key describes the shape's whole tree and is dear to make on a large design,
 * so it is made when the tape asks for it, not on every draw of every object. Shapes are immutable values and the
 * revisions are taken now, so it comes out as it would have if made now.
 */
export function keyForTape(object: THREE.Object3D, shape: WorkplaneShape) {
  const at = tapeRevisions();
  let key: string | undefined;
  Object.defineProperty(object.userData, "tapeTopologyKey", { configurable: true, enumerable: true, get: () => (key ??= tapeShapeTopologyKey(shape, at)) });
}

export function tapeShapeTopologyKey(shape: WorkplaneShape, at: TapeRevisions = tapeRevisions()): string {
  const positions = shape.importedMesh?.positions ?? [];
  const positionSample = positions.length > 0
    ? Array.from({ length: Math.min(12, positions.length) }, (_, index) => positions[Math.floor(index * (positions.length - 1) / Math.max(1, Math.min(12, positions.length) - 1))]?.toFixed(4) ?? "0").join(",")
    : "";
  const brep = shape.cadBrep ?? "";
  const brepSample = brep.length > 0
    ? Array.from({ length: Math.min(8, brep.length) }, (_, index) => brep.charCodeAt(Math.floor(index * (brep.length - 1) / Math.max(1, Math.min(8, brep.length) - 1)))).join(",")
    : "";
  return JSON.stringify({
    kind: shape.kind,
    radius: shape.radius,
    steps: shape.steps,
    sides: shape.sides,
    torusTubeRatio: shape.torusTubeRatio,
    bevel: shape.bevel,
    segments: shape.segments,
    topRadius: shape.topRadius,
    baseRadius: shape.baseRadius,
    curvedConeTop: shape.curvedConeTop,
    curvedConeBend: shape.curvedConeBend,
    screwBossFastener: shape.screwBossFastener,
    // A boss grouped as a hole is drawn as its hole alone (see screwBossCavityMesh).
    screwBossAsHole: shape.kind === "screwBoss" && shape.hole ? true : undefined,
    screwBossSize: shape.screwBossSize,
    screwBossHole: shape.screwBossHole,
    screwBossHoleDepth: shape.screwBossHoleDepth,
    screwBossDiameter: shape.screwBossDiameter,
    screwBossGussets: shape.screwBossGussets,
    screwBossGussetHeight: shape.screwBossGussetHeight,
    screwBossGussetThickness: shape.screwBossGussetThickness,
    snapFitPart: shape.snapFitPart,
    snapFitThickness: shape.snapFitThickness,
    snapFitUndercut: shape.snapFitUndercut,
    snapFitClearance: shape.snapFitClearance,
    snapFitLeadAngle: shape.snapFitLeadAngle,
    snapFitRetainAngle: shape.snapFitRetainAngle,
    snapFitFoot: shape.snapFitFoot,
    ribStyle: shape.ribStyle,
    ribTop: shape.ribTop,
    ribFoot: shape.ribFoot,
    ribThickness: shape.ribThickness,
    ribFootThickness: shape.ribFootThickness,
    ribFootShape: shape.ribFootShape,
    topWidth: shape.topWidth,
    topDepth: shape.topDepth,
    taperTopWidth: shape.taperTopWidth,
    taperTopDepth: shape.taperTopDepth,
    taperBottomWidth: shape.taperBottomWidth,
    taperBottomDepth: shape.taperBottomDepth,
    taperTopScale: shape.taperTopScale,
    taperBottomScale: shape.taperBottomScale,
    extrudeTwist: shape.extrudeTwist,
    extrudeTopOffsetX: shape.extrudeTopOffsetX,
    extrudeTopOffsetZ: shape.extrudeTopOffsetZ,
    slopeEnd: shape.slopeEnd,
    slopeSide: shape.slopeSide,
    slopeCurve: shape.slopeCurve,
    slopeFrom: shape.slopeFrom,
    sideDrop: shape.sideDrop,
    sideCurve: shape.sideCurve,
    narrowEnd: shape.narrowEnd,
    narrowSide: shape.narrowSide,
    narrowCurve: shape.narrowCurve,
    narrowStart: shape.narrowStart,
    teeth: shape.teeth,
    toothSize: shape.toothSize,
    toothWidth: shape.toothWidth,
    centerHoleSize: shape.centerHoleSize,
    hirthSteepFlank: shape.hirthSteepFlank,
    hirthReverse: shape.hirthReverse,
    pulleyBeltWidth: shape.pulleyBeltWidth,
    pulleyFlange: shape.pulleyFlange,
    pulleyFlangeRise: shape.pulleyFlangeRise,
    pulleyHubHeight: shape.pulleyHubHeight,
    pulleyHubDiameter: shape.pulleyHubDiameter,
    gearType: shape.gearType,
    gearRim: shape.gearRim,
    helixAngle: shape.helixAngle,
    bevelHelixAngle: shape.bevelHelixAngle,
    ringRackHelixAngle: shape.ringRackHelixAngle,
    ringRackHerringbone: shape.ringRackHerringbone,
    threadRole: shape.threadRole,
    threadHead: shape.threadHead,
    threadHand: shape.threadHand,
    threadProfile: shape.threadProfile,
    threadTaper: shape.threadTaper,
    threadDiameter: shape.threadDiameter,
    threadPitch: shape.threadPitch,
    threadClearance: shape.threadClearance,
    threadBoltClearance: shape.threadBoltClearance,
    threadAxialClearance: shape.threadAxialClearance,
    threadStarts: shape.threadStarts,
    threadDepth: shape.threadDepth,
    threadFlankAngle: shape.threadFlankAngle,
    threadQuality: shape.threadQuality,
    threadHeadHeight: shape.threadHeadHeight,
    threadChamfer: shape.threadChamfer,
    threadChamferBottom: shape.threadChamferBottom,
    threadHeadChamfer: shape.threadHeadChamfer,
    threadHeadDiameter: shape.threadHeadDiameter,
    threadDrive: shape.threadDrive,
    threadDriveSize: shape.threadDriveSize,
    threadDriveDepth: shape.threadDriveDepth,
    threadCollarHeight: shape.threadCollarHeight,
    threadCollarDiameter: shape.threadCollarDiameter,
    springTurns: shape.springTurns,
    springWire: shape.springWire,
    springHand: shape.springHand,
    springQuality: shape.springQuality,
    springForm: shape.springForm,
    springPattern: shape.springPattern,
    springEnds: shape.springEnds,
    helixQuality: shape.helixQuality,
    gearProfile: shape.gearProfile,
    gearPressureAngle: shape.gearPressureAngle,
    gearBacklash: shape.gearBacklash,
    starPoints: shape.starPoints,
    starInnerSize: shape.starInnerSize,
    starOuterFillet: shape.starOuterFillet,
    starInnerFillet: shape.starInnerFillet,
    starQuality: shape.starQuality,
    heartTipFillet: shape.heartTipFillet,
    heartQuality: shape.heartQuality,
    crescentThickness: shape.crescentThickness,
    crescentTipFillet: shape.crescentTipFillet,
    crescentQuality: shape.crescentQuality,
    sectorAngle: shape.sectorAngle,
    sectorInnerDiameter: shape.sectorInnerDiameter,
    sectorEndRadius: shape.sectorEndRadius,
    honeycombCellSize: shape.honeycombCellSize,
    honeycombWallThickness: shape.honeycombWallThickness,
    honeycombFrameWidth: shape.honeycombFrameWidth,
    hingeKnuckles: shape.hingeKnuckles,
    hingeKnuckleWidth: shape.hingeKnuckleWidth,
    hingeConeSize: shape.hingeConeSize,
    hingeStyle: shape.hingeStyle,
    hingeSnapGrip: shape.hingeSnapGrip,
    hingePinDiameter: shape.hingePinDiameter,
    hingeLeafThickness: shape.hingeLeafThickness,
    hingeClearance: shape.hingeClearance,
    hingePinless: shape.hingePinless,
    hingeAngle: shape.hingeAngle,
    hingeScrewHoles: shape.hingeScrewHoles,
    hingeScrewDiameter: shape.hingeScrewDiameter,
    hingeScrewSpacing: shape.hingeScrewSpacing,
    hingeScrewAcross: shape.hingeScrewAcross,
    hingeScrewCountersink: shape.hingeScrewCountersink,
    hingeCornerRadius: shape.hingeCornerRadius,
    hingeLeafStyle: shape.hingeLeafStyle,
    hingeScrewHead: shape.hingeScrewHead,
    hingeNutWidth: shape.hingeNutWidth,
    gridfinityType: shape.gridfinityType,
    gridfinityLip: shape.gridfinityLip,
    gridfinityMagnets: shape.gridfinityMagnets,
    gridfinityHalfGrid: shape.gridfinityHalfGrid,
    gridfinityLargePlate: shape.gridfinityLargePlate,
    gridfinitySwallowtail: shape.gridfinitySwallowtail,
    gridfinityLabelBack: shape.gridfinityLabelBack,
    gridfinityLabelFront: shape.gridfinityLabelFront,
    gridfinityLabelLeft: shape.gridfinityLabelLeft,
    gridfinityLabelRight: shape.gridfinityLabelRight,
    gridfinityLabelBackWidth: shape.gridfinityLabelBackWidth,
    gridfinityLabelBackLength: shape.gridfinityLabelBackLength,
    gridfinityLabelBackOffset: shape.gridfinityLabelBackOffset,
    gridfinityLabelFrontWidth: shape.gridfinityLabelFrontWidth,
    gridfinityLabelFrontLength: shape.gridfinityLabelFrontLength,
    gridfinityLabelFrontOffset: shape.gridfinityLabelFrontOffset,
    gridfinityLabelLeftWidth: shape.gridfinityLabelLeftWidth,
    gridfinityLabelLeftLength: shape.gridfinityLabelLeftLength,
    gridfinityLabelLeftOffset: shape.gridfinityLabelLeftOffset,
    gridfinityLabelRightWidth: shape.gridfinityLabelRightWidth,
    gridfinityLabelRightLength: shape.gridfinityLabelRightLength,
    gridfinityLabelRightOffset: shape.gridfinityLabelRightOffset,
    gridfinityLabelCorner: shape.gridfinityLabelCorner,
    gridfinityLabelCornerSize: shape.gridfinityLabelCornerSize,
    gridfinityLabelBackText: shape.gridfinityLabelBackText,
    gridfinityLabelFrontText: shape.gridfinityLabelFrontText,
    gridfinityLabelLeftText: shape.gridfinityLabelLeftText,
    gridfinityLabelRightText: shape.gridfinityLabelRightText,
    gridfinityLabelFont: shape.gridfinityLabelFont,
    gridfinityLabelTextSize: shape.gridfinityLabelTextSize,
    // The letters on the shelves are laid out against the mirroring, so they come out of it the right way round (#1308).
    gridfinityLabelMirror: shape.kind === "gridfinity" && gridfinityLabelTextGiven(shape) ? [shape.mirrorX, shape.mirrorY, shape.mirrorZ] : undefined,
    gridfinityScoopBack: shape.gridfinityScoopBack,
    gridfinityScoopFront: shape.gridfinityScoopFront,
    gridfinityScoopLeft: shape.gridfinityScoopLeft,
    gridfinityScoopRight: shape.gridfinityScoopRight,
    gridfinityScoopRadius: shape.gridfinityScoopRadius,
    gridfinityFloorHeight: shape.gridfinityFloorHeight,
    gridfinityOpenBack: shape.gridfinityOpenBack,
    gridfinityOpenFront: shape.gridfinityOpenFront,
    gridfinityOpenLeft: shape.gridfinityOpenLeft,
    gridfinityOpenRight: shape.gridfinityOpenRight,
    gridfinityLipChamfer: shape.gridfinityLipChamfer,
    gridfinityWallThickness: shape.gridfinityWallThickness,
    gridfinityPaddingBack: shape.gridfinityPaddingBack,
    gridfinityPaddingFront: shape.gridfinityPaddingFront,
    gridfinityPaddingLeft: shape.gridfinityPaddingLeft,
    gridfinityPaddingRight: shape.gridfinityPaddingRight,
    gridfinityOverhangBack: shape.gridfinityOverhangBack,
    gridfinityOverhangFront: shape.gridfinityOverhangFront,
    gridfinityOverhangLeft: shape.gridfinityOverhangLeft,
    gridfinityOverhangRight: shape.gridfinityOverhangRight,
    gridfinityOverhangChamfer: shape.gridfinityOverhangChamfer,
    gridfinityOverhangSolid: shape.gridfinityOverhangSolid,
    gridfinityOverhangLipOnGrid: shape.gridfinityOverhangLipOnGrid,
    gridfinityCornerRadius: shape.gridfinityCornerRadius,
    gridfinityBinCornerRadius: shape.gridfinityBinCornerRadius,
    gridfinityCompartmentsX: shape.gridfinityCompartmentsX,
    gridfinityCompartmentsZ: shape.gridfinityCompartmentsZ,
    gridfinityDividerThickness: shape.gridfinityDividerThickness,
    gridfinityDividerHeight: shape.gridfinityDividerHeight,
    gridfinityDividerPositionsX: shape.gridfinityDividerPositionsX,
    gridfinityDividerPositionsZ: shape.gridfinityDividerPositionsZ,
    gridfinityCompartmentLabels: shape.gridfinityCompartmentLabels,
    gridfinityOpenings: shape.gridfinityOpenings,
    gridfinityOpeningCorner: shape.gridfinityOpeningCorner,
    gridfinityOpeningCornerSize: shape.gridfinityOpeningCornerSize,
    gridfinityOutline: shape.gridfinityOutline,
    // Label shelves, finger scoops and dividers are joined by Manifold, and a side's notch and an outline plate's sockets are cut by it; until it has loaded the bin is drawn without them (#455, #554, #1061).
    labelKernel: shape.gridfinityLabelBack || shape.gridfinityLabelFront || shape.gridfinityLabelLeft || shape.gridfinityLabelRight || shape.gridfinityScoopBack || shape.gridfinityScoopFront || shape.gridfinityScoopLeft || shape.gridfinityScoopRight || (shape.gridfinityCompartmentsX ?? 1) > 1 || (shape.gridfinityCompartmentsZ ?? 1) > 1 || (shape.gridfinityOpenings?.length ?? 0) > 0 || (shape.gridfinityOutline?.length ?? 0) > 0 ? at.manifold : undefined,
    knurlPattern: shape.knurlPattern,
    knurlCount: shape.knurlCount,
    knurlDepth: shape.knurlDepth,
    knurlAngle: shape.knurlAngle,
    knurlChamfer: shape.knurlChamfer,
    vase: shape.kind === "vase" ? JSON.stringify(shape.vase ?? null) : undefined,
    dovetailNeckWidth: shape.dovetailNeckWidth,
    dovetailClearance: shape.dovetailClearance,
    loftBottomOutline: shape.loftBottomOutline,
    loftTopOutline: shape.loftTopOutline,
    loftBottomWidth: shape.loftBottomWidth,
    loftBottomDepth: shape.loftBottomDepth,
    loftTopWidth: shape.loftTopWidth,
    loftTopDepth: shape.loftTopDepth,
    loftBottomCorner: shape.loftBottomCorner,
    loftTopCorner: shape.loftTopCorner,
    loftBottomSides: shape.loftBottomSides,
    loftTopSides: shape.loftTopSides,
    loftOffsetX: shape.loftOffsetX,
    loftOffsetZ: shape.loftOffsetZ,
    loftWall: shape.loftWall,
    loftTopWall: shape.loftTopWall,
    loftTwist: shape.loftTwist,
    loftSmooth: shape.loftSmooth,
    loftSegments: shape.loftSegments,
    loftSections: shape.loftSections,
    loftThrough: shape.loftThrough,
    slotEndRatio: shape.slotEndRatio,
    loftTiltX: shape.loftTiltX,
    loftTiltZ: shape.loftTiltZ,
    screwHoleShaft: shape.screwHoleShaft,
    screwHoleHeadDepth: shape.screwHoleHeadDepth,
    screwHoleAngle: shape.screwHoleAngle,
    screwHoleSlot: shape.screwHoleSlot,
    screwHoleRecess: shape.screwHoleRecess,
    screwHoleChamfer: shape.screwHoleChamfer,
    // The drill point as built: a solid, the double countersink and a tapered body keep a flat end (drillPoint.ts).
    drillPoint: shapeDrillPointAngle(shape),
    portProfile: shape.portProfile,
    // A dovetail cut-out grows by its clearance, so body and socket differ.
    dovetailHole: shape.kind === "dovetail" ? Boolean(shape.hole) : undefined,
    cornerFillet: shape.cornerFillet,
    cornerFillets: shape.cornerFillets,
    topBottomFillet: shape.topBottomFillet,
        bottomFillet: shape.bottomFillet,
    roundedBoxQuality: shape.roundedBoxQuality,
    bentTubeProfile: shape.bentTubeProfile,
    bentTubeInnerProfile: shape.bentTubeInnerProfile,
    bentTubeSize: shape.bentTubeSize,
    bentTubeWall: shape.bentTubeWall,
    bentTubeQuality: shape.bentTubeQuality,
    bentTubeSegments: shape.bentTubeSegments,
    text: shape.text,
    font: shape.font,
    // A font of one's own can gain letters (a design's few, then the whole file): draw again then; a bin's letters (#1308) by their own font.
    fontRevision: at.font(shape.kind === "gridfinity" ? shape.gridfinityLabelFont : shape.font),
    textStroke: shape.textStroke,
    textSilhouette: shape.textSilhouette,
    textStretch: shape.textStretch,
    textVertical: shape.textVertical,
    textSpacing: shape.textSpacing,
    textKerning: shape.textKerning,
    textLetterWidth: shape.textLetterWidth,
    textKeyring: shape.textKeyring,
    textEdge: shape.textEdge,
    // A fill is built by the 2D kernel; until it has loaded the text is drawn plain (#215).
    fillKernel: shape.textStroke || shape.textSilhouette || shape.textKeyring || shape.textEdge ? at.manifold : undefined,
    textCurved: shape.textCurved,
    textRadius: shape.textRadius,
    textSize: shape.textSize,
    textInward: shape.textInward,
    textFlipped: shape.textFlipped,
    mesh: [positions.length, positionSample],
    brep: [brep.length, brepSample],
    treatments: shape.edgeTreatments,
  }) + nestedSignatures(shape.groupedShapes, (child) => [child.id], (child) => tapeShapeTopologyKey(child, at));
}

/**
 * The signatures of a group's parts, appended to the group's own as they are. They used to be put into the group's
 * JSON as strings, and every level of nesting then escaped the quotes of the level below it again: a group nested
 * 19 deep (a Tinkercad import) made a signature of 346 MB and the tab ran out of memory (#683).
 */
export function nestedSignatures(children: WorkplaneShape[] | undefined, own: (child: WorkplaneShape) => unknown[], signature: (child: WorkplaneShape) => string): string {
  if (!children?.length) return "";
  return `[${children.map((child) => `${JSON.stringify(own(child))}${signature(child)}`).join(",")}]`;
}

export function shapeResourceId(value: object | null | undefined) {
  if (!value) return 0;
  const existing = shapeResourceIds.get(value);
  if (existing) return existing;
  const next = nextShapeResourceId;
  nextShapeResourceId += 1;
  shapeResourceIds.set(value, next);
  return next;
}

export function shapeTransformSignature(shape: WorkplaneShape) {
  return [
    shape.x,
    shape.z,
    shape.elevation ?? 0,
    shape.rotation,
    shape.rotationX ?? 0,
    shape.rotationZ ?? 0,
    Boolean(shape.mirrorX),
    Boolean(shape.mirrorY),
    Boolean(shape.mirrorZ),
  ].join("|");
}

/**
 * A picture plate holds its image as a data URL of several MB. The material signature is built
 * on every sync, also while a shape is dragged, so it carries the length and four short samples
 * instead of the whole string.
 */
export function dataUrlFingerprint(dataUrl: string | undefined): string {
  if (!dataUrl) return "";
  const length = dataUrl.length;
  const sample = (at: number) => dataUrl.slice(at, at + 24);
  return `${length}:${sample(0)}:${sample(Math.floor(length / 3))}:${sample(Math.floor((length * 2) / 3))}:${sample(Math.max(0, length - 24))}`;
}

export function shapeMaterialSignature(shape: WorkplaneShape): string {
  return JSON.stringify({
    edgeLines: edgeLineStyle.enabled ? edgeLineStyle.color : "",
    color: shape.color,
    // A bin's letters in a colour of their own (#1308) are drawn in a second material; the mesh stays as it is.
    letterColor: gridfinityLabelColor(shape),
    hole: shape.hole ? `${strongHoles ? "strong" : "plain"}:${holeOpacitySetting}` : false,
    transparent: Boolean(shape.transparent),
    multicolor: shape.groupedShapes?.length ? groupShowsPartColors(shape) : shape.linked ? linkedShowsOwnColors(shape) : undefined,
    linkWarning: shape.linked ? linkWarns(shape.linked.link) : undefined,
    // A group turned into a bundle (or back) changes the colour of its selection outline.
    selectionOutline: selectionOutlineColorForShape(shape),
    imagePlate: shapeResourceId(shape.imagePlate),
    imageData: dataUrlFingerprint(shape.imagePlate?.dataUrl),
    imageOpacity: shape.imagePlate ? referenceImageOpacity(shape) : undefined,
    sourceFormat: shape.importedMesh?.sourceFormat ?? "",
    mirrored: mirroredAxisCount(shape) % 2,
    cadEdges: shapeResourceId(shape.cadDisplayEdges),
    cadEdgesVersion: shape.cadDisplayEdgesVersion ?? 0,
    cadEdgeDimensions: shape.cadDisplayEdges?.length ? [shapeWidth(shape), shapeDepth(shape), shape.height] : null,
  }) + nestedSignatures(shape.groupedShapes, (child) => [child.id, child.hidden], (child) => shapeMaterialSignature(groupChildAppearance(shape, child)));
}

/**
 * Die Seitenzahl der beiden Vielkoerper. Der Mehrkant ist eckig und bleibt bei
 * dem, was eingestellt ist; beim Zylinder waechst sie ohne eigene Angabe mit
 * dem Durchmesser mit.
 */
export function polygonSidesForShape(shape: WorkplaneShape) {
  if (shape.kind === "polygon") return shape.sides ?? 6;
  return roundSideCount(shape.sides, shapeWidth(shape), shapeDepth(shape));
}

export function shapeGeometrySignature(shape: WorkplaneShape): string {
  // A linked instance: one geometry per published content, at the linked document's own size; the mesh is scaled to the shape's.
  if (shape.linked) return `linked:${shape.linked.version.publishedContentHash}`;
  // A painted body is drawn from its mesh with the paint cut in, in millimetres (paintedBodyGeometry): its strokes,
  // its size and whether the kernel was there to cut them are part of it too.
  if (shapeShowsPaint(shape)) {
    return JSON.stringify({
      painted: shapeGeometrySignature({ ...shape, paint: undefined }),
      size: [shapeWidth(shape), shape.height, shapeDepth(shape)],
      strokes: shapeResourceId(shape.paint),
      kernel: manifoldRevision(),
    });
  }
  const taper = !shapeSupportsTaper(shape.kind) || !shapeHasTaper(shape)
    ? null
    : { ...shapeTaperDimensions(shape), baseWidth: shapeWidth(shape), baseDepth: shapeDepth(shape) };
  // Twist/lean reshape the mesh the same way taper does, so a change to
  // either has to bust this signature - otherwise the cached geometry from
  // before the twist stays on screen.
  // A slope along (slopeAlong.ts) rebuilds the mesh per vertex too, worked out in millimetres.
  const slope = shapeHasAlongDeform(shape)
    ? { end: shape.slopeEnd, side: shape.slopeSide, curve: shape.slopeCurve, from: shape.slopeFrom, sides: [shape.sideDrop, shape.sideCurve], narrow: [shape.narrowEnd, shape.narrowSide, shape.narrowCurve, shape.narrowStart], span: shape.slopeSpan }
    : null;
  const deform = shapeHasExtrudeDeform(shape) || slope
    ? { twist: shape.extrudeTwist, offsetX: shape.extrudeTopOffsetX, offsetZ: shape.extrudeTopOffsetZ, slope, pivot: extrudeTwistPivot(shape) }
    : null;
  if (shape.groupedShapes?.length && !shape.importedMesh) {
    return JSON.stringify({
      kind: "group",
      width: shapeWidth(shape),
      depth: shapeDepth(shape),
      height: shape.height,
      // A group drawn as separate parts is built again when the kernel has loaded and when its merged body is ready.
      displayMerge: groupDisplayMergeable(shape) ? [manifoldRevision(), groupDisplayRoundOf(shape)] : 0,
      // Changing Multicolor changes whether the merged mesh needs vertex colours, so the viewport object must be rebuilt.
      partColors: groupShowsPartColors(shape) ? shapeResourceId(shape.groupedShapes) : 0,
      taper,
      deform,
    }) + nestedSignatures(
      shape.groupedShapes,
      (child) => [child.id, child.hidden, shapeWidth(child), shapeDepth(child), child.height, shapeTransformSignature(child)],
      shapeGeometrySignature,
    );
  }

  if (shape.importedMesh) {
    return JSON.stringify({
      kind: "mesh",
      mesh: shapeResourceId(shape.importedMesh),
      // A cut group in its parts' colours carries them in the geometry.
      partColors: !shape.hole && groupShowsPartColors(shape) ? shapeResourceId(shape.groupedShapes) : 0,
      partColorKernel: !shape.hole && groupShowsPartColors(shape) && partsNeedKernel(shape.groupedShapes ?? []) ? manifoldRevision() : undefined,
      // Text among the sources: the object is built again when a font or its letters arrive, as a text shape is.
      partColorFonts: !shape.hole && groupShowsPartColors(shape) && partsNeedKernel(shape.groupedShapes ?? []) ? partFontStamp(shape.groupedShapes ?? []) : undefined,
      partColorRound: asyncPartColors && shape.groupedShapes ? colourRounds.get(shape.groupedShapes) : undefined,
      taper,
      deform,
      preserve: preservesEdgeTreatmentSize(shape)
        ? [shapeWidth(shape), shapeDepth(shape), shape.height, shape.edgeTreatments]
        : false,
    });
  }

  // These are unit bodies stretched by the mesh; a twist or lean is worked out in millimetres
  // (taperGeometryForShape), so then the size is part of the geometry too.
  const size = deform ? [shapeWidth(shape), shapeDepth(shape), shape.height] : undefined;
  if (shape.kind === "box" && !(shape.radius && shape.radius > 0)) {
    return JSON.stringify({ kind: "box", taper, deform, size });
  }
  if (shape.kind === "cylinder" || shape.kind === "ellipse") {
    // A drilled hole is built at its size (Discussion #621): its tip follows the diameter, not the height.
    const drillPoint = shapeDrillPointAngle(shape);
    return JSON.stringify({ kind: shape.kind, sides: polygonSidesForShape(shape), segments: shape.segments, taper, deform, size: drillPoint === undefined ? size : [shapeWidth(shape), shapeDepth(shape), shape.height], drillPoint });
  }
  if (shape.kind === "polygon") {
    // Rounded corners are built in millimetres, so the size is part of the geometry.
    if ((shape.cornerFillet ?? 0) > 0) {
      return JSON.stringify({ kind: "polygon", sides: shape.sides, cornerFillet: shape.cornerFillet, taper, deform, size: [shapeWidth(shape), shapeDepth(shape), shape.height] });
    }
    return JSON.stringify({ kind: "polygon", sides: shape.sides, segments: shape.segments, taper, deform, size });
  }
  if (shape.kind === "sphere") {
    return JSON.stringify({ kind: "sphere", steps: shape.steps, taper, deform, size });
  }

  return JSON.stringify({
    kind: shape.kind,
    rulerInch: shape.kind === "ruler" ? rulerInchScale : undefined,
    geometryRevision: shape.kind === "pyramid" ? 2 : undefined,
    width: shapeWidth(shape),
    depth: shapeDepth(shape),
    height: shape.height,
    radius: shape.radius,
    steps: shape.steps,
    sides: shape.sides,
    torusTubeRatio: shape.torusTubeRatio,
    bevel: shape.bevel,
    segments: shape.segments,
    topRadius: shape.topRadius,
    baseRadius: shape.baseRadius,
    curvedConeTop: shape.curvedConeTop,
    curvedConeBend: shape.curvedConeBend,
    screwBossFastener: shape.screwBossFastener,
    // A boss grouped as a hole is drawn as its hole alone (see screwBossCavityMesh).
    screwBossAsHole: shape.kind === "screwBoss" && shape.hole ? true : undefined,
    screwBossSize: shape.screwBossSize,
    screwBossHole: shape.screwBossHole,
    screwBossHoleDepth: shape.screwBossHoleDepth,
    screwBossDiameter: shape.screwBossDiameter,
    screwBossGussets: shape.screwBossGussets,
    screwBossGussetHeight: shape.screwBossGussetHeight,
    screwBossGussetThickness: shape.screwBossGussetThickness,
    snapFitPart: shape.snapFitPart,
    snapFitThickness: shape.snapFitThickness,
    snapFitUndercut: shape.snapFitUndercut,
    snapFitClearance: shape.snapFitClearance,
    snapFitLeadAngle: shape.snapFitLeadAngle,
    snapFitRetainAngle: shape.snapFitRetainAngle,
    snapFitFoot: shape.snapFitFoot,
    ribStyle: shape.ribStyle,
    ribTop: shape.ribTop,
    ribFoot: shape.ribFoot,
    ribThickness: shape.ribThickness,
    ribFootThickness: shape.ribFootThickness,
    ribFootShape: shape.ribFootShape,
    topWidth: shape.topWidth,
    topDepth: shape.topDepth,
    taperTopWidth: shape.taperTopWidth,
    taperTopDepth: shape.taperTopDepth,
    taperBottomWidth: shape.taperBottomWidth,
    taperBottomDepth: shape.taperBottomDepth,
    taperTopScale: shape.taperTopScale,
    taperBottomScale: shape.taperBottomScale,
    extrudeTwist: shape.extrudeTwist,
    twistPivot: extrudeTwistPivot(shape),
    extrudeTopOffsetX: shape.extrudeTopOffsetX,
    extrudeTopOffsetZ: shape.extrudeTopOffsetZ,
    slopeEnd: shape.slopeEnd,
    slopeSide: shape.slopeSide,
    slopeCurve: shape.slopeCurve,
    slopeFrom: shape.slopeFrom,
    sideDrop: shape.sideDrop,
    sideCurve: shape.sideCurve,
    narrowEnd: shape.narrowEnd,
    narrowSide: shape.narrowSide,
    narrowCurve: shape.narrowCurve,
    narrowStart: shape.narrowStart,
    teeth: shape.teeth,
    toothSize: shape.toothSize,
    toothWidth: shape.toothWidth,
    centerHoleSize: shape.centerHoleSize,
    hirthSteepFlank: shape.hirthSteepFlank,
    hirthReverse: shape.hirthReverse,
    pulleyBeltWidth: shape.pulleyBeltWidth,
    pulleyFlange: shape.pulleyFlange,
    pulleyFlangeRise: shape.pulleyFlangeRise,
    pulleyHubHeight: shape.pulleyHubHeight,
    pulleyHubDiameter: shape.pulleyHubDiameter,
    gearType: shape.gearType,
    gearRim: shape.gearRim,
    helixAngle: shape.helixAngle,
    bevelHelixAngle: shape.bevelHelixAngle,
    ringRackHelixAngle: shape.ringRackHelixAngle,
    ringRackHerringbone: shape.ringRackHerringbone,
    threadRole: shape.threadRole,
    threadHead: shape.threadHead,
    threadHand: shape.threadHand,
    threadProfile: shape.threadProfile,
    threadTaper: shape.threadTaper,
    threadDiameter: shape.threadDiameter,
    threadPitch: shape.threadPitch,
    threadClearance: shape.threadClearance,
    threadBoltClearance: shape.threadBoltClearance,
    threadAxialClearance: shape.threadAxialClearance,
    threadStarts: shape.threadStarts,
    threadDepth: shape.threadDepth,
    threadFlankAngle: shape.threadFlankAngle,
    threadQuality: shape.threadQuality,
    threadHeadHeight: shape.threadHeadHeight,
    threadChamfer: shape.threadChamfer,
    threadChamferBottom: shape.threadChamferBottom,
    threadHeadChamfer: shape.threadHeadChamfer,
    threadHeadDiameter: shape.threadHeadDiameter,
    threadDrive: shape.threadDrive,
    threadDriveSize: shape.threadDriveSize,
    threadDriveDepth: shape.threadDriveDepth,
    threadCollarHeight: shape.threadCollarHeight,
    threadCollarDiameter: shape.threadCollarDiameter,
    springTurns: shape.springTurns,
    springWire: shape.springWire,
    springHand: shape.springHand,
    springQuality: shape.springQuality,
    springForm: shape.springForm,
    springPattern: shape.springPattern,
    springEnds: shape.springEnds,
    helixQuality: shape.helixQuality,
    gearProfile: shape.gearProfile,
    gearPressureAngle: shape.gearPressureAngle,
    gearBacklash: shape.gearBacklash,
    starPoints: shape.starPoints,
    starInnerSize: shape.starInnerSize,
    starOuterFillet: shape.starOuterFillet,
    starInnerFillet: shape.starInnerFillet,
    starQuality: shape.starQuality,
    heartTipFillet: shape.heartTipFillet,
    heartQuality: shape.heartQuality,
    crescentThickness: shape.crescentThickness,
    crescentTipFillet: shape.crescentTipFillet,
    crescentQuality: shape.crescentQuality,
    sectorAngle: shape.sectorAngle,
    sectorInnerDiameter: shape.sectorInnerDiameter,
    sectorEndRadius: shape.sectorEndRadius,
    honeycombCellSize: shape.honeycombCellSize,
    honeycombWallThickness: shape.honeycombWallThickness,
    honeycombFrameWidth: shape.honeycombFrameWidth,
    hingeKnuckles: shape.hingeKnuckles,
    hingeKnuckleWidth: shape.hingeKnuckleWidth,
    hingeConeSize: shape.hingeConeSize,
    hingeStyle: shape.hingeStyle,
    hingeSnapGrip: shape.hingeSnapGrip,
    hingePinDiameter: shape.hingePinDiameter,
    hingeLeafThickness: shape.hingeLeafThickness,
    hingeClearance: shape.hingeClearance,
    hingePinless: shape.hingePinless,
    hingeAngle: shape.hingeAngle,
    hingeScrewHoles: shape.hingeScrewHoles,
    hingeScrewDiameter: shape.hingeScrewDiameter,
    hingeScrewSpacing: shape.hingeScrewSpacing,
    hingeScrewAcross: shape.hingeScrewAcross,
    hingeScrewCountersink: shape.hingeScrewCountersink,
    hingeCornerRadius: shape.hingeCornerRadius,
    hingeLeafStyle: shape.hingeLeafStyle,
    hingeScrewHead: shape.hingeScrewHead,
    hingeNutWidth: shape.hingeNutWidth,
    gridfinityType: shape.gridfinityType,
    gridfinityLip: shape.gridfinityLip,
    gridfinityMagnets: shape.gridfinityMagnets,
    gridfinityHalfGrid: shape.gridfinityHalfGrid,
    gridfinityLargePlate: shape.gridfinityLargePlate,
    gridfinitySwallowtail: shape.gridfinitySwallowtail,
    gridfinityLabelBack: shape.gridfinityLabelBack,
    gridfinityLabelFront: shape.gridfinityLabelFront,
    gridfinityLabelLeft: shape.gridfinityLabelLeft,
    gridfinityLabelRight: shape.gridfinityLabelRight,
    gridfinityLabelBackWidth: shape.gridfinityLabelBackWidth,
    gridfinityLabelBackLength: shape.gridfinityLabelBackLength,
    gridfinityLabelBackOffset: shape.gridfinityLabelBackOffset,
    gridfinityLabelFrontWidth: shape.gridfinityLabelFrontWidth,
    gridfinityLabelFrontLength: shape.gridfinityLabelFrontLength,
    gridfinityLabelFrontOffset: shape.gridfinityLabelFrontOffset,
    gridfinityLabelLeftWidth: shape.gridfinityLabelLeftWidth,
    gridfinityLabelLeftLength: shape.gridfinityLabelLeftLength,
    gridfinityLabelLeftOffset: shape.gridfinityLabelLeftOffset,
    gridfinityLabelRightWidth: shape.gridfinityLabelRightWidth,
    gridfinityLabelRightLength: shape.gridfinityLabelRightLength,
    gridfinityLabelRightOffset: shape.gridfinityLabelRightOffset,
    gridfinityLabelCorner: shape.gridfinityLabelCorner,
    gridfinityLabelCornerSize: shape.gridfinityLabelCornerSize,
    gridfinityLabelBackText: shape.gridfinityLabelBackText,
    gridfinityLabelFrontText: shape.gridfinityLabelFrontText,
    gridfinityLabelLeftText: shape.gridfinityLabelLeftText,
    gridfinityLabelRightText: shape.gridfinityLabelRightText,
    gridfinityLabelFont: shape.gridfinityLabelFont,
    gridfinityLabelTextSize: shape.gridfinityLabelTextSize,
    // The letters on the shelves are laid out against the mirroring, so they come out of it the right way round (#1308).
    gridfinityLabelMirror: shape.kind === "gridfinity" && gridfinityLabelTextGiven(shape) ? [shape.mirrorX, shape.mirrorY, shape.mirrorZ] : undefined,
    // The letters' faces are sorted into a group of their own once they have a colour of their own (#1308); which colour is the material's.
    gridfinityLetterGroups: gridfinityLabelColor(shape) !== undefined,
    gridfinityScoopBack: shape.gridfinityScoopBack,
    gridfinityScoopFront: shape.gridfinityScoopFront,
    gridfinityScoopLeft: shape.gridfinityScoopLeft,
    gridfinityScoopRight: shape.gridfinityScoopRight,
    gridfinityScoopRadius: shape.gridfinityScoopRadius,
    gridfinityFloorHeight: shape.gridfinityFloorHeight,
    gridfinityOpenBack: shape.gridfinityOpenBack,
    gridfinityOpenFront: shape.gridfinityOpenFront,
    gridfinityOpenLeft: shape.gridfinityOpenLeft,
    gridfinityOpenRight: shape.gridfinityOpenRight,
    gridfinityLipChamfer: shape.gridfinityLipChamfer,
    gridfinityWallThickness: shape.gridfinityWallThickness,
    gridfinityPaddingBack: shape.gridfinityPaddingBack,
    gridfinityPaddingFront: shape.gridfinityPaddingFront,
    gridfinityPaddingLeft: shape.gridfinityPaddingLeft,
    gridfinityPaddingRight: shape.gridfinityPaddingRight,
    gridfinityOverhangBack: shape.gridfinityOverhangBack,
    gridfinityOverhangFront: shape.gridfinityOverhangFront,
    gridfinityOverhangLeft: shape.gridfinityOverhangLeft,
    gridfinityOverhangRight: shape.gridfinityOverhangRight,
    gridfinityOverhangChamfer: shape.gridfinityOverhangChamfer,
    gridfinityOverhangSolid: shape.gridfinityOverhangSolid,
    gridfinityOverhangLipOnGrid: shape.gridfinityOverhangLipOnGrid,
    gridfinityCornerRadius: shape.gridfinityCornerRadius,
    gridfinityBinCornerRadius: shape.gridfinityBinCornerRadius,
    gridfinityCompartmentsX: shape.gridfinityCompartmentsX,
    gridfinityCompartmentsZ: shape.gridfinityCompartmentsZ,
    gridfinityDividerThickness: shape.gridfinityDividerThickness,
    gridfinityDividerHeight: shape.gridfinityDividerHeight,
    gridfinityDividerPositionsX: shape.gridfinityDividerPositionsX,
    gridfinityDividerPositionsZ: shape.gridfinityDividerPositionsZ,
    gridfinityCompartmentLabels: shape.gridfinityCompartmentLabels,
    gridfinityOpenings: shape.gridfinityOpenings,
    gridfinityOpeningCorner: shape.gridfinityOpeningCorner,
    gridfinityOpeningCornerSize: shape.gridfinityOpeningCornerSize,
    gridfinityOutline: shape.gridfinityOutline,
    // Label shelves, finger scoops and dividers are joined by Manifold, and a side's notch and an outline plate's sockets are cut by it; until it has loaded the bin is drawn without them (#455, #554, #1061).
    labelKernel: shape.gridfinityLabelBack || shape.gridfinityLabelFront || shape.gridfinityLabelLeft || shape.gridfinityLabelRight || shape.gridfinityScoopBack || shape.gridfinityScoopFront || shape.gridfinityScoopLeft || shape.gridfinityScoopRight || (shape.gridfinityCompartmentsX ?? 1) > 1 || (shape.gridfinityCompartmentsZ ?? 1) > 1 || (shape.gridfinityOpenings?.length ?? 0) > 0 || (shape.gridfinityOutline?.length ?? 0) > 0 ? manifoldRevision() : undefined,
    knurlPattern: shape.knurlPattern,
    knurlCount: shape.knurlCount,
    knurlDepth: shape.knurlDepth,
    knurlAngle: shape.knurlAngle,
    knurlChamfer: shape.knurlChamfer,
    vase: shape.kind === "vase" ? JSON.stringify(shape.vase ?? null) : undefined,
    dovetailNeckWidth: shape.dovetailNeckWidth,
    dovetailClearance: shape.dovetailClearance,
    loftBottomOutline: shape.loftBottomOutline,
    loftTopOutline: shape.loftTopOutline,
    loftBottomWidth: shape.loftBottomWidth,
    loftBottomDepth: shape.loftBottomDepth,
    loftTopWidth: shape.loftTopWidth,
    loftTopDepth: shape.loftTopDepth,
    loftBottomCorner: shape.loftBottomCorner,
    loftTopCorner: shape.loftTopCorner,
    loftBottomSides: shape.loftBottomSides,
    loftTopSides: shape.loftTopSides,
    loftOffsetX: shape.loftOffsetX,
    loftOffsetZ: shape.loftOffsetZ,
    loftWall: shape.loftWall,
    loftTopWall: shape.loftTopWall,
    loftTwist: shape.loftTwist,
    loftSmooth: shape.loftSmooth,
    loftSegments: shape.loftSegments,
    loftSections: shape.loftSections,
    loftThrough: shape.loftThrough,
    slotEndRatio: shape.slotEndRatio,
    loftTiltX: shape.loftTiltX,
    loftTiltZ: shape.loftTiltZ,
    screwHoleShaft: shape.screwHoleShaft,
    screwHoleHeadDepth: shape.screwHoleHeadDepth,
    screwHoleAngle: shape.screwHoleAngle,
    screwHoleSlot: shape.screwHoleSlot,
    screwHoleRecess: shape.screwHoleRecess,
    screwHoleChamfer: shape.screwHoleChamfer,
    // The drill point as built: a solid, the double countersink and a tapered body keep a flat end (drillPoint.ts).
    drillPoint: shapeDrillPointAngle(shape),
    portProfile: shape.portProfile,
    // A dovetail cut-out grows by its clearance, so body and socket differ.
    dovetailHole: shape.kind === "dovetail" ? Boolean(shape.hole) : undefined,
    cornerFillet: shape.cornerFillet,
    cornerFillets: shape.cornerFillets,
    topBottomFillet: shape.topBottomFillet,
        bottomFillet: shape.bottomFillet,
    roundedBoxQuality: shape.roundedBoxQuality,
    bentTubeProfile: shape.bentTubeProfile,
    bentTubeInnerProfile: shape.bentTubeInnerProfile,
    bentTubeSize: shape.bentTubeSize,
    bentTubeWall: shape.bentTubeWall,
    bentTubeQuality: shape.bentTubeQuality,
    bentTubeSegments: shape.bentTubeSegments,
    text: shape.text,
    font: shape.font,
    // A font of one's own can gain letters (a design's few, then the whole file): draw again then; a bin's letters (#1308) by their own font.
    fontRevision: customFontRevision(shape.kind === "gridfinity" ? shape.gridfinityLabelFont : shape.font),
    textStroke: shape.textStroke,
    textSilhouette: shape.textSilhouette,
    textStretch: shape.textStretch,
    textVertical: shape.textVertical,
    textSpacing: shape.textSpacing,
    textKerning: shape.textKerning,
    textLetterWidth: shape.textLetterWidth,
    textKeyring: shape.textKeyring,
    textEdge: shape.textEdge,
    // A fill is built by the 2D kernel; until it has loaded the text is drawn plain (#215).
    fillKernel: shape.textStroke || shape.textSilhouette || shape.textKeyring || shape.textEdge ? manifoldRevision() : undefined,
    textCurved: shape.textCurved,
    textRadius: shape.textRadius,
    textSize: shape.textSize,
    textInward: shape.textInward,
    textFlipped: shape.textFlipped,
  });
}


/** The dimension of a box (its own width, height or depth) that runs along each axis of a frame. */
export type BoxFrameDimensions = { x: "width" | "height" | "depth"; y: "width" | "height" | "depth"; z: "width" | "height" | "depth" };

/**
 * For a plain box that stands upright (turned only about its up axis) and three axes that each run along a
 * different one of the box's own axes, say those of a workplane on one of its side faces: which of the box's own
 * dimensions runs along each. Null for anything else, where the handles keep the shape's own axes.
 */
export function boxDimensionsAlongAxes(
  shape: WorkplaneShape,
  axes: { x: PlacementWorkplane["normal"]; y: PlacementWorkplane["normal"]; z: PlacementWorkplane["normal"] },
): BoxFrameDimensions | null {
  if (shape.kind !== "box" || shape.importedMesh || shapeHasTaper(shape) || shape.rotationX || shape.rotationZ) return null;
  const quaternion = quaternionForShape(shape);
  const own = [
    { name: "width" as const, vector: new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion) },
    { name: "height" as const, vector: new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion) },
    { name: "depth" as const, vector: new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion) },
  ];
  const along = (axis: PlacementWorkplane["normal"]) => {
    const direction = new THREE.Vector3(axis.x, axis.y, axis.z).normalize();
    return own.find((entry) => Math.abs(entry.vector.dot(direction)) > 0.999)?.name ?? null;
  };
  const x = along(axes.x);
  const y = along(axes.y);
  const z = along(axes.z);
  if (!x || !y || !z || new Set([x, y, z]).size !== 3) return null;
  return { x, y, z };
}

export function boxDimensionsAlongWorkplane(shape: WorkplaneShape, workplane: PlacementWorkplane): BoxFrameDimensions | null {
  return boxDimensionsAlongAxes(shape, { x: workplane.xAxis, y: workplane.normal, z: workplane.zAxis });
}

export function selectionFrameForShapes(
  shapes: WorkplaneShape[],
  selectedIds: string[],
  workplane?: PlacementWorkplane,
  /** The rotation handles' Global frame: a single shape that is not on a picked workplane is laid out on the world axes, as a selection of several is. Nothing but the rotation arrows asks for it. */
  worldAxes = false,
): SelectionFrame | null {
  const selected = selectedIds.map((id) => shapes.find((shape) => shape.id === id)).filter((shape): shape is WorkplaneShape => Boolean(shape && !shape.hidden));
  if (selected.length === 0) {
    return null;
  }

  const singleShape = selected.length === 1 ? selected[0] : null;
  // A workplane only wins over the shape's own rotation when it's a real,
  // user-picked plane - the always-present default (no plane ever chosen)
  // must not force a single rotated shape's resize/rotate handles onto world
  // axes, or a tilted cylinder distorts when dragged.
  // A shape's handles write their sizes to its own width, depth and height, so a workplane that stands across
  // its up axis (on a side face) must not give them its axes: the sizes would land on the wrong dimensions (#933).
  // Nor one the shape is turned on (a box turned 90° on a raised face): its width would become the depth (#1163).
  const singleQuaternion = singleShape ? quaternionForShape(singleShape) : null;
  const alongWorkplane = (axis: THREE.Vector3, workplaneAxis: PlacementWorkplane["normal"]) =>
    Math.abs(axis.applyQuaternion(singleQuaternion!).dot(new THREE.Vector3(workplaneAxis.x, workplaneAxis.y, workplaneAxis.z).normalize())) > 0.999;
  // A plain box on a workplane that stands on one of its side faces (Discussion #1351): the handles follow that
  // workplane, as in Tinkercad, and write each size to the box's own dimension that runs along their axis.
  const onSideFace = Boolean(singleShape && workplane && !placementWorkplaneIsBase(workplane))
    && (() => {
      const dimensions = boxDimensionsAlongWorkplane(singleShape!, workplane!);
      return Boolean(dimensions) && dimensions!.y !== "height";
    })();
  const useWorkplane = Boolean(workplane) && !placementWorkplaneIsBase(workplane!)
    && (!singleShape || (alongWorkplane(new THREE.Vector3(0, 1, 0), workplane!.normal) && alongWorkplane(new THREE.Vector3(1, 0, 0), workplane!.xAxis)) || onSideFace);
  const quaternion = useWorkplane
    ? placementWorkplaneQuaternion(workplane!)
    : singleShape && !worldAxes ? quaternionForShape(singleShape) : new THREE.Quaternion();
  const xAxis = useWorkplane
    ? new THREE.Vector3(workplane!.xAxis.x, workplane!.xAxis.y, workplane!.xAxis.z).normalize()
    : new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion).normalize();
  const yAxis = useWorkplane
    ? new THREE.Vector3(workplane!.normal.x, workplane!.normal.y, workplane!.normal.z).normalize()
    : new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion).normalize();
  const zAxis = useWorkplane
    ? new THREE.Vector3(workplane!.zAxis.x, workplane!.zAxis.y, workplane!.zAxis.z).normalize()
    : new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion).normalize();
  const localMin = new THREE.Vector3(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  const localMax = new THREE.Vector3(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY);
  const origin = useWorkplane
    ? new THREE.Vector3(workplane!.origin.x, workplane!.origin.y, workplane!.origin.z)
    : singleShape ? shapeCenter(singleShape) : new THREE.Vector3();

  if (!useWorkplane && !singleShape) {
    selected.forEach((shape) => origin.add(shapeCenter(shape)));
    origin.multiplyScalar(1 / selected.length);
  }

  selected.forEach((shape) => {
    const { min, max } = projectShapeExtent(shape, xAxis, yAxis, zAxis, origin);
    localMin.min(min);
    localMax.max(max);
  });

  const localCenter = localMin.clone().add(localMax).multiplyScalar(0.5);
  const center = origin.clone()
    .addScaledVector(xAxis, localCenter.x)
    .addScaledVector(yAxis, localCenter.y)
    .addScaledVector(zAxis, localCenter.z);
  const width = Math.max(MIN_SHAPE_SIZE, localMax.x - localMin.x);
  const height = Math.max(MIN_SHAPE_SIZE, localMax.y - localMin.y);
  const depth = Math.max(MIN_SHAPE_SIZE, localMax.z - localMin.z);

  return {
    ids: selected.map((shape) => shape.id),
    center,
    quaternion,
    xAxis,
    yAxis,
    zAxis,
    width,
    height,
    depth,
    min: new THREE.Vector3(-width / 2, -height / 2, -depth / 2),
    max: new THREE.Vector3(width / 2, height / 2, depth / 2),
    singleShape,
  };
}

export function refreshFrozenObjectMatrix(object: THREE.Object3D) {
  object.updateMatrix();
  object.updateMatrixWorld(true);
}
export const WORKPLANE_LABEL_FONT_STACK = '"Avenir Next", Avenir, "Helvetica Neue", Arial, sans-serif';

export function updateShapeObjectTransform(object: THREE.Group, shape: WorkplaneShape) {
  object.name = shape.name;
  object.userData.shapeId = shape.id;
  object.userData.tapeDimensions = [shapeWidth(shape), shape.height, shapeDepth(shape)] satisfies [number, number, number];
  keyForTape(object, shape);
  object.position.set(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
  object.rotation.set(
    THREE.MathUtils.degToRad(shape.rotationX ?? 0),
    THREE.MathUtils.degToRad(shape.rotation),
    THREE.MathUtils.degToRad(shape.rotationZ ?? 0),
  );
  object.scale.set(mirrorSign(shape.mirrorX), mirrorSign(shape.mirrorY), mirrorSign(shape.mirrorZ));
  refreshFrozenObjectMatrix(object);
}

export function syncShapeObjectDimensions(object: THREE.Group, shape: WorkplaneShape) {
  object.userData.tapeDimensions = [shapeWidth(shape), shape.height, shapeDepth(shape)] satisfies [number, number, number];
  keyForTape(object, shape);
  const surface = object.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && Boolean(child.userData.shapeSurface));
  // A painted body's mesh is built at its size (paintedBodyGeometry): it is no unit body to stretch.
  if (!surface || surface.geometry.userData.paintColors) return;
  const width = shapeWidth(shape);
  const depth = shapeDepth(shape);
  let scale: THREE.Vector3 | null = null;
  let offsetX = 0;
  let offsetZ = 0;
  if (shape.linked) {
    scale = linkedMeshScale(shape);
  } else if (shape.importedMesh && !preservesEdgeTreatmentSize(shape)) {
    scale = new THREE.Vector3(
      width / Math.max(0.001, shape.importedMesh.baseWidth),
      shape.height / Math.max(0.001, shape.importedMesh.baseHeight),
      depth / Math.max(0.001, shape.importedMesh.baseDepth),
    );
  } else if (shape.kind === "box" && !(shape.radius && shape.radius > 0)) {
    scale = new THREE.Vector3(width, shape.height, depth);
  } else if ((shape.kind === "cylinder" && shapeDrillPointLength(shape) === 0) || shape.kind === "ellipse" || (shape.kind === "polygon" && !((shape.cornerFillet ?? 0) > 0))) {
    // A drilled hole is no unit body (Discussion #621): it was built at its size and is built again when that changes.
    const fit = regularPolygonFootprintScale(width, depth, polygonSidesForShape(shape));
    scale = new THREE.Vector3(fit.x, shape.height, fit.z);
    offsetX = fit.offsetX;
    offsetZ = fit.offsetZ;
  } else if (shape.kind === "sphere") {
    scale = new THREE.Vector3(width / 2, shape.height / 2, depth / 2);
  }
  if (!scale) return;

  object.position.y = (shape.elevation ?? 0) + shape.height / 2;
  object.updateMatrix();
  surface.scale.copy(scale);
  // A twisted unit body already holds its stretch (taperGeometryForShape, addMesh).
  const stretchedBy = surface.geometry.userData.stretchedBy as [number, number, number] | undefined;
  if (stretchedBy) surface.scale.divide(new THREE.Vector3(...stretchedBy));
  // Ein Vieleck mit ungerader Seitenzahl liegt nicht mittig in seinem Rahmen.
  surface.position.set(offsetX, -shape.height / 2, offsetZ);
  surface.updateMatrix();
  object.children.forEach((child) => {
    if (!child.userData.shapeEdge) return;
    child.position.copy(surface.position);
    child.rotation.copy(surface.rotation);
    child.scale.copy(surface.scale);
    child.updateMatrix();
  });
  object.updateMatrixWorld(true);
}

export function removeShapeDecorations(object: THREE.Group) {
  object.children
    .filter((child) => Boolean(child.userData.shapeDecoration))
    .forEach((child) => {
      object.remove(child);
      disposeObject(child);
    });
}

export function syncShapeObjectAppearance(
  object: THREE.Group,
  shape: WorkplaneShape,
  selected: boolean,
  updateSurfaceMaterial: boolean,
  onTextureReady?: () => void,
  // Set for the parts inside a group or bundle: they are outlined in the colour of the selected body, not their own.
  outlineColor?: string,
) {
  object.userData.showEdges = selected;
  const selectionOutlineColor = outlineColor ?? selectionOutlineColorForShape(shape);
  object.userData.selectionOutlineColor = selectionOutlineColor;
  const groupedContent = object.children.find((child): child is THREE.Group => child instanceof THREE.Group && Boolean(child.userData.groupedShapeContent));
  if (groupedContent && shape.groupedShapes?.length && !shape.importedMesh) {
    shape.groupedShapes
      .filter((child) => !child.hidden)
      .forEach((child) => {
        const childObject = groupedContent.children.find((entry): entry is THREE.Group => entry instanceof THREE.Group && entry.userData.groupChildId === child.id);
        if (!childObject) return;
        const childShape = groupChildAppearance(shape, child);
        syncShapeObjectAppearance(childObject, childShape, selected, updateSurfaceMaterial, onTextureReady, selectionOutlineColor);
      });
    object.traverse((child) => {
      child.userData.shapeId = shape.id;
    });
    setObjectRenderLayer(object, RENDER_LAYER_SHAPES);
    freezeStaticObjectMatrices(object);
    return;
  }

  const surface = object.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && Boolean(child.userData.shapeSurface));
  if (!surface) return;
  if (updateSurfaceMaterial && !(shape.linked && surface.userData.notContent)) {
    // A group merged into one mesh shows its parts' colours through the colours of its vertices: the
    // material has to keep reading them, or the whole group turns into one colour on the next sync.
    const material = sharedShapeMaterial(shape, Boolean(surface.geometry.getAttribute("color")) && !shape.hole);
    const nextMaterial = shape.linked && !isEmptyVersion(shape.linked.version) ? linkedMaterials(shape, material, surface.geometry)
      : shape.kind === "box" && shape.imagePlate && !shape.hole
      ? createImagePlateMaterials(shape, material, onTextureReady)
      : surface.geometry.userData.paintColors ? paintMaterials(shape, material, surface.geometry)
        : shape.kind === "gridfinity" ? gridfinityMaterials(shape, material, surface.geometry) : material;
    const currentMaterials = Array.isArray(surface.material) ? surface.material : null;
    const sameMaterial = Array.isArray(nextMaterial)
      ? Boolean(currentMaterials && nextMaterial.every((entry, index) => currentMaterials[index] === entry))
      : surface.material === nextMaterial;
    if (!sameMaterial) {
      replaceObjectMaterials(surface, nextMaterial);
    }
  }
  removeShapeDecorations(object);
  addShapeEdgeDecorations(object, surface, surface.geometry, shape);
  object.traverse((child) => {
    child.userData.shapeId = shape.id;
  });
  setObjectRenderLayer(object, RENDER_LAYER_SHAPES);
  freezeStaticObjectMatrices(object);
}

export function applySectionClipping(state: ThreeState | null, plane: THREE.Plane | null) {
  if (!state) return;
  state.sectionPlane = plane;
  const planes = plane ? [plane] : null;

  state.shapeLayer.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.material) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materials.forEach((mat) => {
        if (!mat) return;
        const hadPlanes = Boolean(mat.clippingPlanes && mat.clippingPlanes.length > 0);
        const willHavePlanes = Boolean(planes && planes.length > 0);
        mat.clippingPlanes = planes;
        mat.clipShadows = true;
        if (hadPlanes !== willHavePlanes) {
          mat.needsUpdate = true;
        }
      });
    }
  });

  // Moving the plane only changes its numbers, which every material reads
  // each frame; a shader rebuild is needed only when clipping starts or stops.
  const setPlanes = (mat: THREE.Material) => {
    const changed = Boolean(mat.clippingPlanes?.length) !== Boolean(planes?.length);
    mat.clippingPlanes = planes;
    mat.clipShadows = true;
    if (changed) mat.needsUpdate = true;
  };
  sharedShapeMaterialCache.forEach((entry) => setPlanes(entry.material));
  sharedLineMaterialCache.forEach(setPlanes);
  // The faces Delete face lights up are cut like the body under them.
  state.cadFaceLayer?.children.forEach((child) => setPlanes((child as THREE.Mesh).material as THREE.Material));

  state.needsRender = true;
}

/**
 * Build 0131: puts the dimmed objects (`state.dimmingInput`) into the state the page asked for, or, with no input, undoes every temporary rendering change. Appearance only: no geometry, no record, no model data.
 * Runs at the end of every scene sync, so objects the sync created or re-materialed are dimmed consistently, and meshes it replaced or removed are forgotten.
 */
export function applyDimming(state: ThreeState) {
  const input = state.dimmingInput ?? null;
  if (!input) {
    state.dimming?.release();
    return;
  }
  const registry = (state.dimming ??= new DimmingRegistry());
  const roots: THREE.Object3D[] = [];
  input.ids.forEach((id) => {
    const record = state.shapeRecords.get(id);
    if (record) roots.push(record.object);
  });
  registry.sync(roots, input.presentation);
  state.needsRender = true;
}

/** An object the view shows: its colours may arrive later (when the switch is on). */
function createForView(...args: Parameters<typeof createShapeObject>) {
  const outer = drawingForView;
  drawingForView = true;
  try {
    return createShapeObject(...args);
  } finally {
    drawingForView = outer;
  }
}

export function rebuildShapes(
  state: ThreeState | null,
  shapes: WorkplaneShape[],
  selectedIds: string[],
  useOfficialModifierRendering = false,
  workplane: PlacementWorkplane = horizontalPlacementWorkplane(),
) {
  if (!state) {
    return;
  }

  // Build 0138: the objects of an isolated nested constituent are drawn like any other shape (materials, display merge, holes, Multicolor, section view) but belong to the scene only.
  if (state.presentationShapes?.length) shapes = [...shapes, ...state.presentationShapes];
  const selected = new Set(selectedIds);
  const visibleShapes = shapes.filter((shape) => !shape.hidden);
  if (asyncPartColors) {
    colourView = { camera: (state as { camera?: THREE.Camera }).camera ?? null, selected };
    releaseGoneDisplayColours(visibleShapes);
  }

  if (useOfficialModifierRendering) {
    disposeChildren(state.shapeLayer);
    state.shapeRecords.clear();
    state.officialShapeLayerActive = true;
    visibleShapes.forEach((shape) => {
      const object = createForView(shape, selected.has(shape.id), () => {
        state.needsRender = true;
      }, false);
      state.shapeLayer.add(object);
    });
    rebuildSelectionHelpers(state, shapes, selectedIds, workplane);
    if (state.sectionPlane) {
      applySectionClipping(state, state.sectionPlane);
    }
    applyDimming(state);
    state.needsRender = true;
    return;
  }

  if (state.officialShapeLayerActive) {
    disposeChildren(state.shapeLayer);
    state.shapeRecords.clear();
    state.officialShapeLayerActive = false;
  }

  const visibleIds = new Set(visibleShapes.map((shape) => shape.id));
  state.shapeRecords.forEach((record, id) => {
    if (visibleIds.has(id)) return;
    state.shapeLayer.remove(record.object);
    disposeObject(record.object);
    state.shapeRecords.delete(id);
  });

  visibleShapes.forEach((shape) => {
    const selectedShape = selected.has(shape.id);
    const transformSignature = shapeTransformSignature(shape);
    const materialSignature = shapeMaterialSignature(shape);
    const geometrySignature = shapeGeometrySignature(shape);
    let record = state.shapeRecords.get(shape.id);
    if (record && record.geometrySignature !== geometrySignature) {
      state.shapeLayer.remove(record.object);
      disposeObject(record.object);
      state.shapeRecords.delete(shape.id);
      record = undefined;
    }

    if (!record) {
      const object = createForView(shape, selectedShape, () => {
        state.needsRender = true;
      });
      state.shapeLayer.add(object);
      record = {
        object,
        shape,
        transformSignature,
        materialSignature,
        geometrySignature,
        selected: selectedShape,
      };
      state.shapeRecords.set(shape.id, record);
      return;
    }

    if (record.transformSignature !== transformSignature) {
      updateShapeObjectTransform(record.object, shape);
    }
    record.object.name = shape.name;
    syncShapeObjectDimensions(record.object, shape);
    const materialChanged = record.materialSignature !== materialSignature;
    if (materialChanged || record.selected !== selectedShape) {
      syncShapeObjectAppearance(record.object, shape, selectedShape, materialChanged, () => {
        state.needsRender = true;
      });
    }
    record.shape = shape;
    record.transformSignature = transformSignature;
    record.materialSignature = materialSignature;
    record.geometrySignature = geometrySignature;
    record.selected = selectedShape;
  });


  rebuildSelectionHelpers(state, shapes, selectedIds, workplane);
  if (state.sectionPlane) {
    applySectionClipping(state, state.sectionPlane);
  }
  applyDimming(state);
  state.needsRender = true;
}

export function modifierEdgeMaterialStyle(active: boolean, hovered: boolean, previewActive: boolean, belowThreshold = false, failed = false) {
  const subduedSelectedPreviewEdge = previewActive && active && !hovered;
  return {
    color: active ? (failed ? (hovered ? "#ff6b6b" : "#e5242a") : hovered ? "#ffbf45" : "#ff8a1d") : hovered ? "#84edff" : belowThreshold ? "#4d7f91" : "#17b7e5",
    opacity: subduedSelectedPreviewEdge ? 0.18 : active || hovered ? 1 : belowThreshold ? 0.35 : 0.72,
    linewidth: active || hovered ? 3 : 1,
  };
}

// Scaling a view-space point about the camera keeps it on the same pixel; in
// an orthographic view only its depth may change, towards the viewer also for
// a point behind the camera, which that view draws too.
/**
 * The thin edge lines' materials, one per look and shared (marked cached, so taking the lines
 * down leaves them): the lines are built again whenever the pointer moves onto another edge, and
 * a material per edge and per rebuild made three.js compile their shaders again each time.
 */
export const modifierEdgeMaterials = new Map<string, THREE.LineBasicMaterial>();

export function modifierEdgeMaterial(style: { color: string; opacity: number; linewidth: number }, onlyVisible: boolean) {
  const key = `${style.color}:${style.opacity}:${style.linewidth}:${onlyVisible}`;
  let material = modifierEdgeMaterials.get(key);
  if (!material) {
    material = new THREE.LineBasicMaterial({
      color: style.color,
      depthTest: onlyVisible,
      depthWrite: false,
      transparent: true,
      opacity: style.opacity,
      linewidth: style.linewidth,
    });
    if (onlyVisible) pullModifierEdgeTowardCamera(material);
    material.userData.cached = true;
    modifierEdgeMaterials.set(key, material);
  }
  return material;
}

export function pullModifierEdgeTowardCamera(material: THREE.LineBasicMaterial) {
  const pull = MODIFIER_EDGE_DEPTH_PULL.toFixed(4);
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      if (isOrthographic) mvPosition.z += abs(mvPosition.z) * (1.0 - ${pull});
      else mvPosition.xyz *= ${pull};
      gl_Position = projectionMatrix * mvPosition;`,
    );
  };
  material.customProgramCacheKey = () => "modifier-edge-depth-pull";
}

// Browsers draw a plain WebGL line 1px wide whatever its linewidth says, so the
// hovered edge and the edge to unselect get a screen-space wide line at twice that.
export const WIDE_MODIFIER_EDGE_PX = 2;
// The hovered edge also gets a darker, wider line under it: on the pale floor a
// light blue line alone has hardly any contrast, the outline keeps it readable
// on light and dark ground alike.
export const MODIFIER_EDGE_HALO_PX = 6;
export const MODIFIER_EDGE_HALO_COLOR = "#0a2a3a";

export function wideModifierEdgeLine(state: ThreeState, points: number[], color: string, renderOrder: number, linewidth = WIDE_MODIFIER_EDGE_PX, opacity = 1) {
  const segments: number[] = [];
  for (let index = 3; index + 2 < points.length; index += 3) {
    segments.push(points[index - 3], points[index - 2], points[index - 1], points[index], points[index + 1], points[index + 2]);
  }
  const geometry = new LineSegmentsGeometry();
  geometry.setPositions(segments);
  const line = new LineSegments2(geometry, sharedOverlayLineMaterial(state, { color, linewidth, opacity, depthTest: false }));
  line.renderOrder = renderOrder;
  line.frustumCulled = false;
  setObjectRenderLayer(line, RENDER_LAYER_MODIFIERS);
  return line;
}

export function rebuildModifierEdges(
  state: ThreeState | null,
  edges: CadModifierEdge[],
  selectedIds: number[],
  previewActive = false,
  hoverId: number | null = null,
  highlightedIds: number[] = [],
  failedIds: number[] = [],
  onlyVisible = false,
) {
  if (!state) return;
  disposeChildren(state.modifierLayer);
  const selected = new Set(selectedIds);
  const highlighted = new Set(highlightedIds);
  const failed = new Set(failedIds);
  // Drawn as if no edge were under the pointer; the one that is gets its own lines from
  // setModifierEdgeHover, so moving the pointer onto another edge leaves these thousands alone.
  edges.forEach((edge) => {
    if (edge.points.length < 6) return;
    const active = selected.has(edge.id);
    const belowThreshold = !active && !highlighted.has(edge.id);
    const style = modifierEdgeMaterialStyle(active, false, previewActive, belowThreshold, failed.has(edge.id));
    if (active && failed.has(edge.id)) {
      const wide = wideModifierEdgeLine(state, edge.points, style.color, 1002);
      wide.userData.modifierEdgeId = edge.id;
      state.modifierLayer.add(wide);
      return;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(edge.points, 3));
    const line = new THREE.Line(geometry, modifierEdgeMaterial(style, onlyVisible));
    line.userData.modifierEdgeId = edge.id;
    line.renderOrder = active ? 1002 : 1001;
    setObjectRenderLayer(line, RENDER_LAYER_MODIFIERS);
    freezeStaticObjectMatrices(line);
    state.modifierLayer.add(line);
  });
  setModifierEdgeHover(state, edges, hoverId, selectedIds, previewActive, failedIds);
}

/**
 * The edge under the pointer: a halo and a wide line in its hovered colour, and its own line from
 * rebuildModifierEdges hidden meanwhile. Only these two lines are made again when the pointer moves.
 */
export function setModifierEdgeHover(
  state: ThreeState | null,
  edges: CadModifierEdge[],
  hoverId: number | null,
  selectedIds: number[],
  previewActive = false,
  failedIds: number[] = [],
) {
  if (!state) return;
  const layer = state.modifierLayer;
  layer.children
    .filter((child) => child.userData.modifierEdgeHover)
    .forEach((child) => {
      layer.remove(child);
      disposeObject(child);
    });
  layer.children.forEach((child) => {
    if (typeof child.userData.modifierEdgeId === "number") child.visible = child.userData.modifierEdgeId !== hoverId;
  });
  const edge = hoverId === null ? undefined : edges.find((candidate) => candidate.id === hoverId);
  if (edge && edge.points.length >= 6) {
    const style = modifierEdgeMaterialStyle(selectedIds.includes(edge.id), true, previewActive, false, failedIds.includes(edge.id));
    const halo = wideModifierEdgeLine(state, edge.points, MODIFIER_EDGE_HALO_COLOR, 1002.5, MODIFIER_EDGE_HALO_PX, 0.85);
    const core = wideModifierEdgeLine(state, edge.points, style.color, 1003);
    halo.userData.modifierEdgeHover = true;
    core.userData.modifierEdgeHover = true;
    layer.add(halo, core);
  }
  state.needsRender = true;
}

export function rebuildSelectionHelpers(
  state: ThreeState | null,
  shapes: WorkplaneShape[],
  selectedIds: string[],
  workplane: PlacementWorkplane,
) {
  if (!state) {
    return;
  }

  disposeChildren(state.helperLayer);
  selectedIds.forEach((id) => {
    const shape = shapes.find((entry) => entry.id === id && !entry.hidden);
    if (!shape) {
      return;
    }
    const shadow = createSelectedGroundFootprint(shape, workplane);
    if (shadow) {
      setObjectRenderLayer(shadow, RENDER_LAYER_HELPERS);
      freezeStaticObjectMatrices(shadow);
      state.helperLayer.add(shadow);
    }
  });
}

/**
 * Delete face: the prepared body's own tessellation, kept out of the scene,
 * answers which face is under the pointer. A face hidden behind another body
 * or cut away by the section view is not picked; the body itself does not
 * hide its own faces, its display mesh lies on the same surface.
 */
export function cadFacePickLayerMesh(state: ThreeState, pick: CadFacePick) {
  let layer = state.cadFaceLayer;
  if (!layer) {
    layer = new THREE.Group();
    layer.name = "CadFacePick";
    layer.layers.set(RENDER_LAYER_PREVIEWS);
    layer.visible = false;
    state.cadFaceLayer = layer;
    state.scene.add(layer);
  }
  const existing = state.cadFacePickMesh;
  if (existing && existing.userData.positions === pick.positions) return existing;
  if (existing) disposeCadFacePickMesh(existing);
  const mesh = cadFacePickMesh(pick.positions, pick.indices, RENDER_LAYER_SHAPES);
  mesh.userData.positions = pick.positions;
  state.cadFacePickMesh = mesh;
  return mesh;
}

export function syncCadFaceLayer(state: ThreeState | null, pick: CadFacePick | null, theme: ResolvedAppTheme, hoverFaceId: number | null) {
  if (!state) return;
  if (!pick) {
    if (state.cadFaceLayer) {
      disposeChildren(state.cadFaceLayer);
      state.cadFaceLayer.visible = false;
      state.needsRender = true;
    }
    if (state.cadFacePickMesh) {
      disposeCadFacePickMesh(state.cadFacePickMesh);
      state.cadFacePickMesh = undefined;
    }
    return;
  }
  cadFacePickLayerMesh(state, pick);
  const layer = state.cadFaceLayer;
  if (!layer) return;
  disposeChildren(layer);
  const color = theme === "dark" ? "#69d9ff" : "#079bc6";
  const highlight = (faceIds: number[], opacity: number, renderOrder: number) => {
    const corners = cadFaceHighlightPositions(pick.positions, pick.indices, pick.triangleFaces, faceIds);
    if (corners.length === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(corners, 3));
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        clippingPlanes: state.sectionPlane ? [state.sectionPlane] : null,
      }),
    );
    mesh.layers.set(RENDER_LAYER_PREVIEWS);
    mesh.renderOrder = renderOrder;
    mesh.raycast = () => undefined;
    layer.add(mesh);
  };
  highlight(pick.selectedFaceIds, 0.55, 960);
  if (hoverFaceId !== null && !pick.selectedFaceIds.includes(hoverFaceId)) highlight([hoverFaceId], 0.3, 961);
  layer.visible = layer.children.length > 0;
  state.needsRender = true;
}

/**
 * Lights up one segment of a bent tube: a slightly wider sleeve over that
 * piece of the tube, placed like the shape itself. Drawn again whenever the
 * shape or the chosen segment changes; nothing is drawn for another shape.
 */
export function syncBentTubeSegment(state: ThreeState | null, shape: WorkplaneShape | null, segment: { shapeId: string; index: number } | null) {
  if (!state) return;
  let layer = state.bentTubeSegmentLayer;
  if (!layer) {
    layer = new THREE.Group();
    layer.name = "BentTubeSegment";
    layer.layers.set(RENDER_LAYER_PREVIEWS);
    layer.visible = false;
    state.bentTubeSegmentLayer = layer;
    state.scene.add(layer);
  }
  disposeChildren(layer);
  layer.visible = false;
  state.needsRender = true;
  if (!shape || shape.kind !== "bentTube" || !segment || segment.shapeId !== shape.id) return;

  const geometry = createBentTubeSegmentGeometry({
    width: shapeWidth(shape),
    depth: shapeDepth(shape),
    height: shape.height,
    bentTubeProfile: shape.bentTubeProfile,
    bentTubeInnerProfile: shape.bentTubeInnerProfile,
    bentTubeSize: shape.bentTubeSize,
    bentTubeWall: shape.bentTubeWall,
    bentTubeQuality: shape.bentTubeQuality,
    bentTubeSegments: shape.bentTubeSegments,
  }, segment.index);
  if (!geometry) return;

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: "#ff9a2e",
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  mesh.layers.set(RENDER_LAYER_PREVIEWS);
  mesh.renderOrder = 955;
  mesh.raycast = () => undefined;
  mesh.position.y -= shape.height / 2;
  layer.position.set(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
  layer.rotation.set(
    THREE.MathUtils.degToRad(shape.rotationX ?? 0),
    THREE.MathUtils.degToRad(shape.rotation),
    THREE.MathUtils.degToRad(shape.rotationZ ?? 0),
  );
  layer.scale.set(mirrorSign(shape.mirrorX), mirrorSign(shape.mirrorY), mirrorSign(shape.mirrorZ));
  layer.add(mesh);
  layer.visible = true;
}

/**
 * The footprint's two materials are the same for every selection, so they are made once and
 * shared (marked cached, so taking a footprint down leaves them). A new pair for each footprint
 * was thrown away with it at every change of the selected body, and with it three.js threw away
 * their compiled shaders and compiled them again for the next footprint.
 */
export let selectedFootprintMaterials: { fill: THREE.MeshBasicMaterial; outline: THREE.LineBasicMaterial } | null = null;

export function sharedSelectedFootprintMaterials() {
  if (!selectedFootprintMaterials) {
    const fill = new THREE.MeshBasicMaterial({
      color: "#7f8f95",
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outline = new THREE.LineBasicMaterial({ color: "#00aeea", transparent: true, opacity: 0.92 });
    fill.userData.cached = true;
    outline.userData.cached = true;
    selectedFootprintMaterials = { fill, outline };
  }
  return selectedFootprintMaterials;
}

export function createSelectedGroundFootprint(shape: WorkplaneShape, workplane: PlacementWorkplane) {
  const frame = selectionFrameForShapes([shape], [shape.id], workplane);
  if (!frame) {
    return null;
  }

  const footprint = groundFootprintForFrame(frame, workplane);
  if (!footprint) {
    return null;
  }

  const group = new THREE.Group();
  group.name = "SelectedGroundFootprint";
  group.userData.shapeId = shape.id;

  // The footprint is convex, so a fan from its first corner fills it.
  const fillPositions: number[] = [];
  for (let index = 1; index < footprint.length - 1; index += 1) {
    [footprint[0], footprint[index], footprint[index + 1]].forEach((point) => fillPositions.push(point.x, point.y, point.z));
  }
  const fillGeometry = new THREE.BufferGeometry();
  fillGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(fillPositions), 3));
  fillGeometry.computeVertexNormals();
  const materials = sharedSelectedFootprintMaterials();
  const fill = new THREE.Mesh(fillGeometry, materials.fill);
  group.add(fill);

  const points = [...footprint, footprint[0].clone()];
  const outline = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), materials.outline);
  outline.userData.shapeId = shape.id;
  group.add(outline);

  return group;
}

export function sharedShapeGeometry(key: string, create: () => THREE.BufferGeometry) {
  const cached = sharedShapeGeometryCache.get(key);
  if (cached) {
    sharedShapeGeometryCache.delete(key);
    sharedShapeGeometryCache.set(key, cached);
    return cached.geometry;
  }
  const geometry = putGeometryOnBase(create());
  geometry.userData.cached = true;
  geometry.userData.sharedShapeGeometryKey = key;
  sharedShapeGeometryCache.set(key, { geometry, users: 0 });
  return geometry;
}


export function retainSharedShapeGeometry(mesh: THREE.Mesh, geometry: THREE.BufferGeometry) {
  const key = geometry.userData.sharedShapeGeometryKey as string | undefined;
  if (!key) return;
  const entry = sharedShapeGeometryCache.get(key);
  if (!entry || entry.geometry !== geometry) return;
  entry.users += 1;
  mesh.userData.sharedShapeGeometryKey = key;
  trimSharedShapeGeometryCache();
}


/** A group hands its hole or see-through state down to every child it draws. */
export function groupChildAppearance(group: WorkplaneShape, child: WorkplaneShape): WorkplaneShape {
  if (group.hole) return { ...child, hole: true, color: "#b8c2cc" };
  // One colour for the whole group, nested groups included.
  // A part's paint shows where the part stays a body of its own, in a bundle; a group's own paint is the group's (paint.ts).
  const ownPaint = group.groupOperation === "bundle" ? child.paint : undefined;
  const tinted = groupShowsPartColors(group) ? { ...child, paint: ownPaint } : { ...child, color: group.color, multicolor: false, gridfinityLabelColor: undefined, paint: undefined };
  if (group.transparent) return { ...tinted, transparent: true };
  return tinted;
}

// A see-through solid keeps its colour. It writes no depth, so what lies
// behind or inside it - and the faces where it touches another body - stays
// visible from every side.
export const TRANSPARENT_SOLID_OPACITY = 0.4;

export function holeOpacity(shape: WorkplaneShape) {
  // A chosen opacity: an imported mesh a little lighter, as in the automatic values, since its inner faces add up.
  if (holeOpacitySetting > 0) return (holeOpacitySetting / 100) * (shape.importedMesh ? 0.75 : 1);
  if (strongHoles) return shape.importedMesh ? 0.6 : 0.72;
  return shape.importedMesh ? 0.34 : 0.52;
}

/** Whether a body is drawn with its paint (paint.ts): a solid body of its own with strokes; a hole shows none. */
export function shapeShowsPaint(shape: WorkplaneShape) {
  return Boolean(shape.paint?.length) && canPaintShape(shape);
}

/** The body as addMesh and the edge lines take it once its mesh already carries its taper, twist and slope. */
function shapeWithoutDeform(shape: WorkplaneShape): WorkplaneShape {
  return {
    ...shape,
    taperTopWidth: undefined,
    taperTopDepth: undefined,
    taperBottomWidth: undefined,
    taperBottomDepth: undefined,
    taperTopScale: undefined,
    taperBottomScale: undefined,
    extrudeTwist: undefined,
    extrudeTopOffsetX: undefined,
    extrudeTopOffsetZ: undefined,
    slopeEnd: undefined,
    sideDrop: undefined,
    narrowEnd: undefined,
  };
}

/** A painted body's materials: its own for the faces without paint, then one per colour of the paint, for the groups of paintedBodyGeometry. */
function paintMaterials(shape: WorkplaneShape, material: THREE.MeshStandardMaterial, geometry: THREE.BufferGeometry) {
  const colors = geometry.userData.paintColors as string[] | undefined;
  return colors?.length ? [material, ...colors.map((color) => sharedShapeMaterial({ ...shape, color }))] : material;
}

/**
 * A painted body's geometry, in the frame of its object as addMesh sets it: the faces of its painted mesh
 * (paintMesh.ts) in one group per colour, the body's own colour first, its normals creased at 30° as a
 * plain body's are smooth round a cylinder and sharp at a box's edges. Null when there is nothing to draw.
 */
function paintedBodyGeometry(shape: WorkplaneShape): THREE.BufferGeometry | null {
  const painted = paintedBodyMesh(shape);
  if (!painted || painted.faces.length === 0) return null;
  const colors: string[] = [];
  painted.colors.forEach((color) => {
    if (color && !colors.includes(color)) colors.push(color);
  });
  const positions = new Float32Array(painted.vertices.length * 3);
  painted.vertices.forEach(([x, y, z], index) => positions.set([x, y, z], index * 3));
  const index: number[] = [];
  const indexed = new THREE.BufferGeometry();
  indexed.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  [null, ...colors].forEach((color, materialIndex) => {
    const start = index.length;
    painted.faces.forEach((face, faceIndex) => {
      if ((painted.colors[faceIndex] ?? null) === color) index.push(face[0], face[1], face[2]);
    });
    if (index.length > start) indexed.addGroup(start, index.length - start, materialIndex);
  });
  indexed.setIndex(index);
  const geometry = toCreasedNormals(indexed, Math.PI / 6);
  if (geometry !== indexed) indexed.dispose();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.userData.paintColors = colors;
  geometry.userData.cached = true;
  return geometry;
}

/** A bin's material, and a second one in its letters' colour when they have one of their own (#1308), for the second group of its mesh, which holds their faces. */
function gridfinityMaterials(shape: WorkplaneShape, material: THREE.MeshStandardMaterial, geometry: THREE.BufferGeometry) {
  const letterColor = geometry.groups.length > 1 ? gridfinityLabelColor(shape) : undefined;
  return letterColor ? [material, sharedShapeMaterial({ ...shape, color: letterColor })] : material;
}

export function sharedShapeMaterial(shape: WorkplaneShape, vertexColors = false, linkWarning = false) {
  const seeThrough = !shape.hole && Boolean(shape.transparent);
  const color = shape.hole ? (strongHoles ? STRONG_HOLE_COLOR : "#b7c0c9") : vertexColors ? "#ffffff" : shape.color;
  const key = JSON.stringify({
    color,
    vertexColors,
    transparent: Boolean(shape.hole) || seeThrough,
    opacity: shape.hole ? holeOpacity(shape) : seeThrough ? TRANSPARENT_SOLID_OPACITY : 1,
    roughness: shape.hole ? 0.88 : 0.57,
    depthWrite: !seeThrough,
    side: "double",
    ...(linkWarning ? { linkWarning } : {}),
  });
  const cached = sharedShapeMaterialCache.get(key);
  if (cached) {
    sharedShapeMaterialCache.delete(key);
    sharedShapeMaterialCache.set(key, cached);
    return cached.material;
  }
  const material = new THREE.MeshStandardMaterial({
    color,
    vertexColors,
    transparent: Boolean(shape.hole) || seeThrough,
    opacity: shape.hole ? holeOpacity(shape) : seeThrough ? TRANSPARENT_SOLID_OPACITY : 1,
    roughness: shape.hole ? 0.88 : 0.57,
    metalness: 0.02,
    depthWrite: !seeThrough,
    side: THREE.DoubleSide,
  });
  if (!shape.hole) addOverhangTint(material);
  if (linkWarning) addLinkWarningHatch(material);
  material.userData.cached = true;
  material.userData.sharedShapeMaterialKey = key;
  sharedShapeMaterialCache.set(key, { material, users: 0 });
  return material;
}

/** The linked-object warning (lso/warnings.ts): coarse grey bands, running against the overhang hatch so the two are told apart. */
function addLinkWarningHatch(material: THREE.MeshStandardMaterial) {
  const before = material.onBeforeCompile.bind(material);
  const beforeKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, linkWarningUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uLinkWarning;")
      .replace("#include <color_fragment>", "#include <color_fragment>\nif ( uLinkWarning > 0.5 ) diffuseColor.rgb = mod( gl_FragCoord.x - gl_FragCoord.y, 28.0 ) < 10.0 ? vec3( 0.32 ) : mix( diffuseColor.rgb, vec3( 0.62 ), 0.55 );");
  };
  material.customProgramCacheKey = () => `${beforeKey()}|link-warning`;
  material.userData.linkWarning = true;
}

/**
 * Overhangs hatched red and white, so they show on a red body too - worked out per pixel from the face's own normal in world
 * space - steeper than the limit towards the ground and not lying on the
 * plate. Same rule as overhangArea() for MCP.
 */
export function addOverhangTint(material: THREE.MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, overhangUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vOverhangNormal;\nvarying float vOverhangY;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvOverhangNormal = normalize( transpose( inverse( mat3( modelMatrix ) ) ) * objectNormal );\nvOverhangY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec3 vOverhangNormal;\nvarying float vOverhangY;\nuniform float uOverhangOn;\nuniform float uOverhangLimit;\nuniform float uOverhangPlateY;\nuniform vec3 uOverhangColor;",
      )
      .replace(
        "#include <color_fragment>",
        "#include <color_fragment>\nif ( uOverhangOn > 0.5 && vOverhangY > uOverhangPlateY && -normalize( vOverhangNormal ).y > uOverhangLimit ) diffuseColor.rgb = mod( gl_FragCoord.x + gl_FragCoord.y, 14.0 ) < 7.0 ? uOverhangColor : vec3( 1.0, 0.86, 0.82 );",
      );
  };
  material.customProgramCacheKey = () => "layerling-overhang";
}


export function retainSharedShapeMaterials(mesh: THREE.Mesh, materials: THREE.Material | THREE.Material[]) {
  const retained: string[] = [];
  (Array.isArray(materials) ? materials : [materials]).forEach((material) => {
    const key = material.userData.sharedShapeMaterialKey as string | undefined;
    if (!key || retained.includes(key)) return;
    const entry = sharedShapeMaterialCache.get(key);
    if (!entry || entry.material !== material) return;
    entry.users += 1;
    retained.push(key);
  });
  mesh.userData.sharedShapeMaterialKeys = retained;
  trimSharedShapeMaterialCache();
}


export function sharedLineMaterial(color: string, opacity: number, depthWrite = true) {
  const key = `${color}|${opacity}|${depthWrite}`;
  const cached = sharedLineMaterialCache.get(key);
  if (cached) return cached;
  const material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite });
  material.userData.cached = true;
  sharedLineMaterialCache.set(key, material);
  return material;
}


export function replaceObjectMaterials(object: THREE.Mesh, materials: THREE.Material | THREE.Material[]) {
  const previous = Array.isArray(object.material) ? object.material : [object.material];
  releaseSharedShapeMaterials(object);
  object.material = materials;
  retainSharedShapeMaterials(object, materials);
  previous.forEach(disposeMaterialResource);
  trimSharedShapeMaterialCache();
}

function geometryTriangleCount(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute("position");
  return geometry.getIndex()?.count
    ? Math.floor((geometry.getIndex()?.count ?? 0) / 3)
    : Math.floor((position?.count ?? 0) / 3);
}

/** From this size a treated body's mesh gets a picking tree: a ray then costs 0.01 ms instead of 1 ms and up (14 ms at 400,000). */
export const TREATED_BVH_TRIANGLE_THRESHOLD = 20_000;

/**
 * A body with edge treatments is rebuilt for every preview and every change, so it gets no tree up front.
 * A large one builds it the first time a ray is cast against it (the tape measure, placing a shape on it).
 */
export function enableLazyMeshPicking(mesh: THREE.Mesh, geometry: THREE.BufferGeometry) {
  if (geometryTriangleCount(geometry) < TREATED_BVH_TRIANGLE_THRESHOLD) return;
  mesh.raycast = function lazyAcceleratedRaycast(this: THREE.Mesh, raycaster, intersects) {
    if (!(geometry as THREE.BufferGeometry & { boundsTree?: unknown }).boundsTree) computeImportedBoundsTree(geometry);
    acceleratedRaycast.call(this, raycaster, intersects);
  };
}

export function enableAcceleratedMeshPicking(mesh: THREE.Mesh, geometry: THREE.BufferGeometry, force = false) {
  const triangles = geometryTriangleCount(geometry);
  mesh.raycast = acceleratedRaycast;
  const bvhGeometry = geometry as THREE.BufferGeometry & { boundsTree?: unknown };
  if ((force || triangles >= BVH_PICKING_TRIANGLE_THRESHOLD) && !bvhGeometry.boundsTree) {
    computeImportedBoundsTree(geometry);
  }
}

export function createShapeObject(
  shape: WorkplaneShape,
  showEdges = false,
  onTextureReady?: () => void,
  acceleratedPicking = true,
  // Set for the parts inside a group or bundle: they are outlined in the colour of the selected body, not their own.
  outlineColor?: string,
) {
  const selectionOutlineColor = outlineColor ?? selectionOutlineColorForShape(shape);
  const group = new THREE.Group();
  group.name = shape.name;
  group.userData.shapeId = shape.id;
  group.userData.showEdges = showEdges;
  group.userData.selectionOutlineColor = selectionOutlineColor;
  group.userData.acceleratedPicking = acceleratedPicking;
  group.userData.tapeDimensions = [shapeWidth(shape), shape.height, shapeDepth(shape)] satisfies [number, number, number];
  keyForTape(group, shape);
  group.position.set(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
  group.rotation.set(
    THREE.MathUtils.degToRad(shape.rotationX ?? 0),
    THREE.MathUtils.degToRad(shape.rotation),
    THREE.MathUtils.degToRad(shape.rotationZ ?? 0),
  );
  group.scale.set(mirrorSign(shape.mirrorX), mirrorSign(shape.mirrorY), mirrorSign(shape.mirrorZ));

  if (shape.groupedShapes?.length && !shape.importedMesh) {
    // A plain group is drawn as one derived solid when the geometry kernel is ready. The original group and its
    // children remain untouched; until then (or if merging is unsupported) the established separate-part view stays.
    if (shape.groupOperation !== "bundle" && shape.groupOperation !== "hull" && !shape.hole) {
      const visibleParts = shape.groupedShapes.filter((part) => !part.hidden);
      const displayMesh = visibleParts.length === shape.groupedShapes.length ? displayMeshForGroup(shape) : null;
      if (displayMesh) {
        const allPartsTransparent = visibleParts.length > 0 && visibleParts.every((part) => part.transparent);
        return createShapeObject({
          ...shape,
          transparent: shape.transparent ?? (allPartsTransparent ? true : undefined),
          importedMesh: displayMesh,
        }, showEdges, onTextureReady, acceleratedPicking, selectionOutlineColor);
      }
    }
    const content = new THREE.Group();
    content.userData.groupedShapeContent = true;
    shape.groupedShapes
      .filter((child) => !child.hidden)
      .forEach((child) => {
        const childShape = groupChildAppearance(shape, child);
        const childObject = createShapeObject(childShape, showEdges, onTextureReady, acceleratedPicking, selectionOutlineColor);
        childObject.userData.groupChildId = child.id;
        content.add(childObject);
      });
    // Measured on the real vertices: the box of a turned part's own bounding box is wider than
    // the part, which stretched the content to a smaller size (a bundle shrank, #152).
    const contentBox = new THREE.Box3().setFromObject(content, true);
    // A hidden part still counts for the group's size, as it does when the group is measured,
    // exported or aligned (meshForShape): measured without it, the parts left were stretched
    // to fill the group's box (#1323).
    const hiddenParts = shape.groupedShapes.filter((child) => child.hidden);
    if (hiddenParts.length) {
      const hidden = boundsForShapesOfVertices(hiddenParts);
      contentBox.union(new THREE.Box3(new THREE.Vector3(hidden.minX, hidden.minY, hidden.minZ), new THREE.Vector3(hidden.maxX, hidden.maxY, hidden.maxZ)));
    }
    const contentSize = contentBox.getSize(new THREE.Vector3());
    content.scale.set(
      shapeWidth(shape) / Math.max(0.001, contentSize.x),
      shape.height / Math.max(0.001, contentSize.y),
      shapeDepth(shape) / Math.max(0.001, contentSize.z),
    );
    content.position.y = -shape.height / 2;
    group.add(content);
    applyGroupedContentTaper(content, shape, contentBox);
    group.traverse((child) => {
      child.userData.shapeId = shape.id;
    });
    setObjectRenderLayer(group, RENDER_LAYER_SHAPES);
    freezeStaticObjectMatrices(group);
    return group;
  }

  const material = sharedShapeMaterial(shape);

  const width = shapeWidth(shape);
  const depth = shapeDepth(shape);
  const size = Math.min(width, depth);
  const height = shape.height;
  const geometryCacheKey = shapeGeometrySignature(shape);

  // A painted body (paint.ts) is drawn from its mesh with the paint cut in, already tapered and twisted and in
  // millimetres: it is not stretched by the object, nor tapered once more by addMesh.
  if (shapeShowsPaint(shape)) {
    const painted = sharedShapeGeometry(geometryCacheKey, () => paintedBodyGeometry(shape) ?? new THREE.BufferGeometry());
    if (painted.getAttribute("position")) {
      addMesh(group, painted, paintMaterials(shape, material, painted), shapeWithoutDeform(shape));
      group.traverse((child) => {
        child.userData.shapeId = shape.id;
      });
      setObjectRenderLayer(group, RENDER_LAYER_SHAPES);
      freezeStaticObjectMatrices(group);
      return group;
    }
  }

  switch (shape.kind) {
    case "linked":
      addLinkedShape(group, material, shape, geometryCacheKey);
      break;
    case "box":
      addMesh(
        group,
        sharedShapeGeometry(
          geometryCacheKey,
          () => shape.radius && shape.radius > 0
            ? new RoundedBoxGeometry(width, height, depth, Math.max(1, shape.steps ?? 10), shape.radius)
            : new THREE.BoxGeometry(1, 1, 1),
        ),
        shape.imagePlate && !shape.hole ? createImagePlateMaterials(shape, material, onTextureReady) : material,
        shape,
        undefined,
        undefined,
        shape.radius && shape.radius > 0 ? undefined : new THREE.Vector3(width, height, depth),
      );
      break;
    case "ruler":
      addMesh(
        group,
        sharedShapeGeometry(geometryCacheKey, () => new THREE.BoxGeometry(1, 1, 1)),
        createRulerMaterials(shape, material),
        shape,
        undefined,
        undefined,
        new THREE.Vector3(width, height, depth),
      );
      break;
    case "cylinder":
    case "ellipse":
    case "polygon": {
      // Zylinder, Ellipse und Mehrkant sind derselbe Koerper, nur mit anderer
      // Seitenzahl bzw. Fussabdruck. Die Geometrie bleibt ein Einheitskoerper
      // und wird ueber die Maschenskalierung in den Rahmen gesetzt - so baut
      // ein Zug am Anfasser nicht jedes Mal ein neues Vieleck.
      const sides = polygonSidesForShape(shape);
      const drillPoint = shape.kind === "cylinder" ? shapeDrillPointLength(shape) : 0;
      if (drillPoint > 0) {
        // A cylinder set as a hole may end in a drill point (Discussion #621). The tip follows the diameter, so the
        // body is built at its size: stretched along the height, the tip would grow with it.
        addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createPrismGeometry(width, height, depth, sides, shape.segments ?? 1, drillPoint)), material, shape);
        break;
      }
      if (shape.kind === "polygon" && (shape.cornerFillet ?? 0) > 0) {
        // Rounded corners: built at its size, the rounding stays round when the polygon is stretched.
        addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createRoundedPolygonGeometry(width, height, depth, sides, shape.cornerFillet ?? 0)), material, shape);
        break;
      }
      const fit = regularPolygonFootprintScale(width, depth, sides);
      addMesh(
        group,
        sharedShapeGeometry(geometryCacheKey, () => new THREE.CylinderGeometry(1, 1, 1, sides, shape.segments ?? 1)),
        material,
        shape,
        new THREE.Vector3(fit.offsetX, 0, fit.offsetZ),
        undefined,
        new THREE.Vector3(fit.x, height, fit.z),
      );
      break;
    }
    case "counterbore":
    case "countersink":
    case "doubleCountersink":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createScrewHoleGeometry({ kind: shape.kind as "counterbore" | "countersink" | "doubleCountersink", width, depth, height, screwHoleShaft: shape.screwHoleShaft, screwHoleHeadDepth: shape.screwHoleHeadDepth, screwHoleAngle: shape.screwHoleAngle, screwHoleRecess: shape.screwHoleRecess, screwHoleChamfer: shape.screwHoleChamfer, drillPointAngle: shapeDrillPointAngle(shape), slot: shape.screwHoleSlot, sides: roundSideCount(shape.sides, width, depth) })), material, shape);
      break;
    case "finishingWasher":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createFinishingWasherGeometry({ width, depth, height, screwHoleShaft: shape.screwHoleShaft, screwHoleHeadDepth: shape.screwHoleHeadDepth, screwHoleAngle: shape.screwHoleAngle, sides: roundSideCount(shape.sides, width, depth) })), material, shape);
      break;
    case "teardrop":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createTeardropGeometry({ width, depth, height, sides: roundSideCount(shape.sides, width, depth) })), material, shape);
      break;
    case "port":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createPortGeometry({ width, depth, height, cornerFillet: shape.cornerFillet, portProfile: shape.portProfile })), material, shape);
      break;
    case "knurl":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createKnurlGeometry({ width, height, knurlPattern: shape.knurlPattern, knurlCount: shape.knurlCount, knurlDepth: shape.knurlDepth, knurlAngle: shape.knurlAngle, knurlChamfer: shape.knurlChamfer })), material, shape);
      break;
    case "vase":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createVaseGeometry({ width, depth, height, vase: shape.vase })), material, shape);
      break;
    case "hinge":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createHingeGeometry({
        width,
        depth,
        height,
        hingeKnuckles: shape.hingeKnuckles,
        hingeKnuckleWidth: shape.hingeKnuckleWidth,
        hingeConeSize: shape.hingeConeSize,
        hingeStyle: shape.hingeStyle,
        hingeSnapGrip: shape.hingeSnapGrip,
        hingePinDiameter: shape.hingePinDiameter,
        hingeLeafThickness: shape.hingeLeafThickness,
        hingeClearance: shape.hingeClearance,
        hingePinless: shape.hingePinless,
        hingeAngle: shape.hingeAngle,
        hingeScrewHoles: shape.hingeScrewHoles,
        hingeScrewDiameter: shape.hingeScrewDiameter,
        hingeScrewSpacing: shape.hingeScrewSpacing,
        hingeScrewAcross: shape.hingeScrewAcross,
        hingeScrewCountersink: shape.hingeScrewCountersink,
        hingeCornerRadius: shape.hingeCornerRadius,
        hingeLeafStyle: shape.hingeLeafStyle,
        hingeScrewHead: shape.hingeScrewHead,
        hingeNutWidth: shape.hingeNutWidth,
        sides: shape.sides,
      })), material, shape);
      break;
    case "gridfinity": {
      const fields = {
        width,
        depth,
        height,
        gridfinityType: shape.gridfinityType,
        gridfinityLip: shape.gridfinityLip,
        gridfinityMagnets: shape.gridfinityMagnets,
        gridfinityHalfGrid: shape.gridfinityHalfGrid,
        gridfinityLargePlate: shape.gridfinityLargePlate,
        gridfinitySwallowtail: shape.gridfinitySwallowtail,
        gridfinityLabelBack: shape.gridfinityLabelBack,
        gridfinityLabelFront: shape.gridfinityLabelFront,
        gridfinityLabelLeft: shape.gridfinityLabelLeft,
        gridfinityLabelRight: shape.gridfinityLabelRight,
        gridfinityLabelBackWidth: shape.gridfinityLabelBackWidth,
        gridfinityLabelBackLength: shape.gridfinityLabelBackLength,
        gridfinityLabelBackOffset: shape.gridfinityLabelBackOffset,
        gridfinityLabelFrontWidth: shape.gridfinityLabelFrontWidth,
        gridfinityLabelFrontLength: shape.gridfinityLabelFrontLength,
        gridfinityLabelFrontOffset: shape.gridfinityLabelFrontOffset,
        gridfinityLabelLeftWidth: shape.gridfinityLabelLeftWidth,
        gridfinityLabelLeftLength: shape.gridfinityLabelLeftLength,
        gridfinityLabelLeftOffset: shape.gridfinityLabelLeftOffset,
        gridfinityLabelRightWidth: shape.gridfinityLabelRightWidth,
        gridfinityLabelRightLength: shape.gridfinityLabelRightLength,
        gridfinityLabelRightOffset: shape.gridfinityLabelRightOffset,
        gridfinityLabelCorner: shape.gridfinityLabelCorner,
        gridfinityLabelCornerSize: shape.gridfinityLabelCornerSize,
        gridfinityLabelBackText: shape.gridfinityLabelBackText,
        gridfinityLabelFrontText: shape.gridfinityLabelFrontText,
        gridfinityLabelLeftText: shape.gridfinityLabelLeftText,
        gridfinityLabelRightText: shape.gridfinityLabelRightText,
        gridfinityScoopBack: shape.gridfinityScoopBack,
        gridfinityScoopFront: shape.gridfinityScoopFront,
        gridfinityScoopLeft: shape.gridfinityScoopLeft,
        gridfinityScoopRight: shape.gridfinityScoopRight,
        gridfinityScoopRadius: shape.gridfinityScoopRadius,
        gridfinityFloorHeight: shape.gridfinityFloorHeight,
        gridfinityOpenBack: shape.gridfinityOpenBack,
        gridfinityOpenFront: shape.gridfinityOpenFront,
        gridfinityOpenLeft: shape.gridfinityOpenLeft,
        gridfinityOpenRight: shape.gridfinityOpenRight,
        gridfinityLipChamfer: shape.gridfinityLipChamfer,
        gridfinityWallThickness: shape.gridfinityWallThickness,
        gridfinityPaddingBack: shape.gridfinityPaddingBack,
        gridfinityPaddingFront: shape.gridfinityPaddingFront,
        gridfinityPaddingLeft: shape.gridfinityPaddingLeft,
        gridfinityPaddingRight: shape.gridfinityPaddingRight,
        gridfinityOverhangBack: shape.gridfinityOverhangBack,
        gridfinityOverhangFront: shape.gridfinityOverhangFront,
        gridfinityOverhangLeft: shape.gridfinityOverhangLeft,
        gridfinityOverhangRight: shape.gridfinityOverhangRight,
        gridfinityOverhangChamfer: shape.gridfinityOverhangChamfer,
        gridfinityOverhangSolid: shape.gridfinityOverhangSolid,
        gridfinityOverhangLipOnGrid: shape.gridfinityOverhangLipOnGrid,
        gridfinityCornerRadius: shape.gridfinityCornerRadius,
        gridfinityBinCornerRadius: shape.gridfinityBinCornerRadius,
        gridfinityCompartmentsX: shape.gridfinityCompartmentsX,
        gridfinityCompartmentsZ: shape.gridfinityCompartmentsZ,
        gridfinityDividerThickness: shape.gridfinityDividerThickness,
        gridfinityDividerHeight: shape.gridfinityDividerHeight,
        gridfinityDividerPositionsX: shape.gridfinityDividerPositionsX,
        gridfinityDividerPositionsZ: shape.gridfinityDividerPositionsZ,
        gridfinityCompartmentLabels: shape.gridfinityCompartmentLabels,
        gridfinityOpenings: shape.gridfinityOpenings,
        gridfinityOpeningCorner: shape.gridfinityOpeningCorner,
        gridfinityOpeningCornerSize: shape.gridfinityOpeningCornerSize,
        gridfinityOutline: shape.gridfinityOutline,
      };
      const geometry = sharedShapeGeometry(geometryCacheKey, () => {
        const letters = gridfinityLabelLetters({ ...shape, width, depth, height });
        // Letters in a colour of their own (#1308): their faces come last, as a group drawn in that colour.
        return gridfinityLetterGroups(createGridfinityGeometry(fields, letters), gridfinityLabelColor(shape) ? gridfinityLettersInBox({ ...shape, width, depth, height }, letters) : []);
      });
      addMesh(group, geometry, gridfinityMaterials(shape, material, geometry), shape);
      break;
    }
    case "loft":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createLoftGeometry({ ...shape, width, depth, height })), material, shape);
      break;
    case "dovetail":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createDovetailGeometry({
        width,
        depth,
        height,
        dovetailNeckWidth: shape.dovetailNeckWidth,
        dovetailClearance: shape.dovetailClearance,
        hole: shape.hole,
      })), material, shape);
      break;
    case "slot":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createSlotGeometry({
        width,
        depth,
        height,
        sides: shape.sides,
        slotEndRatio: shape.slotEndRatio,
      })), material, shape);
      break;
    case "sphere": {
      const { widthSegments, heightSegments } = sphereTessellation(shape.steps);
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => new THREE.SphereGeometry(1, widthSegments, heightSegments)), material, shape, undefined, undefined, new THREE.Vector3(width / 2, height / 2, depth / 2));
      break;
    }
    case "cone":
      addMesh(
        group,
        sharedShapeGeometry(geometryCacheKey, () => new THREE.CylinderGeometry(shape.topRadius ?? 0, shape.baseRadius ?? width / 2, height, roundSideCount(shape.sides, width, depth))),
        material,
        shape,
        undefined,
        undefined,
        new THREE.Vector3(1, 1, depth / Math.max(0.001, width)),
      );
      break;
    case "pyramid":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createPyramidGeometry(width, height, depth, shape.sides ?? 4, shape.topWidth, shape.topDepth)), material, shape);
      break;
    case "roof":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createRoofGeometry(width, height, depth)), material, shape);
      break;
    case "roundRoof":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createRoundRoofGeometry(width, height, depth, shape.sides ?? 64)), material, shape);
      break;
    case "halfSphere":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createHalfSphereGeometry(width, height, depth, shape.steps ?? 32)), material, shape);
      break;
    case "paraboloid":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createParaboloidGeometry(width, height, depth, shape.steps ?? 32)), material, shape);
      break;
    case "curvedCone":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createCurvedConeGeometry(width, height, depth, shape.curvedConeTop, shape.curvedConeBend, roundSideCount(shape.sides, width, depth))), material, shape);
      break;
    case "screwBoss":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createScrewBossGeometry({ ...shape, width, depth, height })), material, shape);
      break;
    case "snapFit":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createSnapFitGeometry({ ...shape, width, depth, height })), material, shape);
      break;
    case "rib":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createRibGeometry({ ...shape, width, depth, height })), material, shape);
      break;
    case "torus":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createTorusGeometry(width, height, depth, shape)), material, shape);
      break;
    case "ring":
    case "tube":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createHollowCylinderGeometry(width, height, depth, shape.bevel ?? 4, roundSideCount(shape.sides, width, depth))), material, shape);
      break;
    case "star":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createStarGeometry({
        width,
        depth,
        height,
        starPoints: shape.starPoints,
        starInnerSize: shape.starInnerSize,
        starOuterFillet: shape.starOuterFillet,
        starInnerFillet: shape.starInnerFillet,
        starQuality: shape.starQuality,
      })), material, shape);
      break;
    case "heart":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createHeartGeometry({
        width,
        depth,
        height,
        heartTipFillet: shape.heartTipFillet,
        heartQuality: shape.heartQuality,
      })), material, shape);
      break;
    case "sector":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createSectorGeometry({
        width,
        depth,
        height,
        sectorAngle: shape.sectorAngle,
        sectorInnerDiameter: shape.sectorInnerDiameter,
        sectorEndRadius: shape.sectorEndRadius,
      })), material, shape);
      break;
    case "crescent":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createCrescentGeometry({
        width,
        depth,
        height,
        crescentThickness: shape.crescentThickness,
        crescentTipFillet: shape.crescentTipFillet,
        crescentQuality: shape.crescentQuality,
      })), material, shape);
      break;
    case "gear":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createGearGeometry({
        width,
        depth,
        height,
        teeth: shape.teeth,
        toothSize: shape.toothSize,
        toothWidth: shape.toothWidth,
        centerHoleSize: shape.centerHoleSize,
        gearType: shape.gearType,
        gearRim: shape.gearRim,
        helixAngle: shape.helixAngle,
        bevelHelixAngle: shape.bevelHelixAngle,
        ringRackHelixAngle: shape.ringRackHelixAngle,
        ringRackHerringbone: shape.ringRackHerringbone,
        helixQuality: shape.helixQuality,
        gearProfile: shape.gearProfile,
        gearPressureAngle: shape.gearPressureAngle,
        gearBacklash: shape.gearBacklash,
      })), material, shape);
      break;
    case "hirth":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createHirthGeometry(width, height, depth, shape)), material, shape);
      break;
    case "pulley":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createPulleyGeometry(shape)), material, shape);
      break;
    case "honeycomb":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createHoneycombGeometry({
        width,
        depth,
        height,
        honeycombCellSize: shape.honeycombCellSize,
        honeycombWallThickness: shape.honeycombWallThickness,
        honeycombFrameWidth: shape.honeycombFrameWidth,
      })), material, shape);
      break;
    case "bentTube":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createBentTubeGeometry({
        width,
        depth,
        height,
        bentTubeProfile: shape.bentTubeProfile,
        bentTubeInnerProfile: shape.bentTubeInnerProfile,
        bentTubeSize: shape.bentTubeSize,
        bentTubeWall: shape.bentTubeWall,
        bentTubeQuality: shape.bentTubeQuality,
        bentTubeSegments: shape.bentTubeSegments,
      })), material, shape);
      break;
    case "roundedBox":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createRoundedBoxGeometry({
        width,
        depth,
        height,
        cornerFillet: shape.cornerFillet,
        cornerFillets: shape.cornerFillets,
        topBottomFillet: shape.topBottomFillet,
        bottomFillet: shape.bottomFillet,
        roundedBoxQuality: shape.roundedBoxQuality,
      })), material, shape);
      break;
    case "thread":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createThreadGeometry({
        width,
        depth,
        height,
        threadRole: shape.threadRole,
        threadHead: shape.threadHead,
        threadHand: shape.threadHand,
        threadProfile: shape.threadProfile,
        threadTaper: shape.threadTaper,
        threadDiameter: shape.threadDiameter,
        threadPitch: shape.threadPitch,
        threadClearance: shape.threadClearance,
        threadBoltClearance: shape.threadBoltClearance,
        threadAxialClearance: shape.threadAxialClearance,
        threadStarts: shape.threadStarts,
        threadDepth: shape.threadDepth,
        threadFlankAngle: shape.threadFlankAngle,
        threadQuality: shape.threadQuality,
        threadHeadHeight: shape.threadHeadHeight,
        threadChamfer: shape.threadChamfer,
        threadChamferBottom: shape.threadChamferBottom,
        threadHeadChamfer: shape.threadHeadChamfer,
        threadHeadDiameter: shape.threadHeadDiameter,
        threadDrive: shape.threadDrive,
        threadDriveSize: shape.threadDriveSize,
        threadDriveDepth: shape.threadDriveDepth,
        threadCollarHeight: shape.threadCollarHeight,
        threadCollarDiameter: shape.threadCollarDiameter,
      })), material, shape);
      break;
    case "spring":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createSpringGeometry({
        width,
        depth,
        height,
        springTurns: shape.springTurns,
        springWire: shape.springWire,
        springHand: shape.springHand,
        springQuality: shape.springQuality,
        springForm: shape.springForm,
        springPattern: shape.springPattern,
        springEnds: shape.springEnds,
      })), material, shape);
      break;
    case "wedge":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => createWedgeGeometry(width, height, depth)), material, shape);
      break;
    case "icosahedron":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => new THREE.IcosahedronGeometry(size / 2, 1)), material, shape);
      break;
    case "text":
      addTextShape(group, material, shape, geometryCacheKey);
      break;
    case "mesh":
      if (shape.importedMesh) {
        const preserveEdgeSize = preservesEdgeTreatmentSize(shape);
        const wantsColors = !preserveEdgeSize && !shape.hole && groupShowsPartColors(shape);
        const mayWait = asyncPartColors && drawingForView && !buildingColourSources;
        const found = !wantsColors ? null : mayWait ? readyPartColors(shape) : getPartColoredMeshGeometry(shape);
        const partColored = found ?? null;
        addMesh(
          group,
          partColored ?? (preserveEdgeSize ? getPreservedImportedMeshGeometry(shape) : (found === undefined ? waitingBodyGeometry(getImportedMeshGeometry(shape.importedMesh)) : getImportedMeshGeometry(shape.importedMesh))),
          partColored ? sharedShapeMaterial(shape, true) : material,
          shape,
          undefined,
          undefined,
          preserveEdgeSize ? undefined : new THREE.Vector3(
            width / Math.max(0.001, shape.importedMesh.baseWidth),
            height / Math.max(0.001, shape.importedMesh.baseHeight),
            depth / Math.max(0.001, shape.importedMesh.baseDepth),
          ),
        );
        if (found === undefined) requestPartColors(shape, group.children.find((child) => child.userData.shapeSurface)!);
        // Colours that wait for the geometry kernel are on their way too: a picture taken now would not have them.
        else if (found === null && mayWait && shape.groupedShapes && !loadedManifoldRuntime() && partsNeedKernel(shape.groupedShapes)) {
          group.children.find((child) => child.userData.shapeSurface)!.userData.partColorsPending = true;
        }
      } else {
        addMesh(group, sharedShapeGeometry(geometryCacheKey, () => new THREE.BoxGeometry(size, Math.max(3, height * 0.35), size * 0.72)), material, shape);
      }
      break;
    case "scribble":
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => new THREE.TorusKnotGeometry(size * 0.22, size * 0.055, 120, 12)), material, shape);
      break;
    case "sketch":
    default:
      addMesh(group, sharedShapeGeometry(geometryCacheKey, () => new THREE.BoxGeometry(size, Math.max(3, height * 0.35), size * 0.72)), material, shape);
      break;
  }

  group.traverse((child) => {
    child.userData.shapeId = shape.id;
  });
  setObjectRenderLayer(group, RENDER_LAYER_SHAPES);
  freezeStaticObjectMatrices(group);

  return group;
}

export const RULER_TICK_TEXTURE_WIDTH = 2048;

/** From this width across (mm), a ruler carries both scales, millimetres and inches (#913). */
export const RULER_TWO_SCALES_MIN_WIDTH = 15;

/** Whether the rulers are scaled in inches: the workspace's unit is Imperial (#500). Read when a ruler is built, and part of its geometry key. */
export let rulerInchScale = false;

export function setRulerInchScale(inches: boolean) {
  rulerInchScale = inches;
}

/**
 * Zeichnet Teilstriche und Zehner-Zahlen auf einen deckenden Untergrund in der
 * Lineal-Farbe - anders als bei einer Bild-Deckplatte gibt es hier kein Foto,
 * das die Flaeche ohnehin fuellt, also muss die Tinte selbst fuer den
 * Untergrund sorgen, sonst waere die Deckflaeche stellenweise durchsichtig.
 */
export function createRulerTickTexture(length: number, crossWidth: number, baseColor: string, inches = false) {
  // No canvas in the publication worker; a picture on a face is not part of what is published.
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = RULER_TICK_TEXTURE_WIDTH;
  canvas.height = Math.max(1, Math.round((RULER_TICK_TEXTURE_WIDTH * crossWidth) / Math.max(1, length)));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = baseColor;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#1a1a1a";
  context.strokeStyle = "#1a1a1a";
  context.textAlign = "center";
  context.textBaseline = "top";
  const pxPerMm = canvas.width / length;
  // Wide enough for two rows of lines (#913): the scale of the unit goes along the top edge, the other one along the bottom edge.
  const both = crossWidth >= RULER_TWO_SCALES_MIN_WIDTH;
  const drawScale = (inchScale: boolean, fromBottom: boolean) => {
    // The numbers stand a ten millimetres or an inch apart, so they get that much room.
    const labelRoom = pxPerMm * (inchScale ? 24 : 9);
    const reach = both ? 0.5 : 1;
    rulerTicks(length, inchScale).forEach((tick) => {
      const x = tick.offset * pxPerMm;
      const end = canvas.height * tick.height * reach;
      context.lineWidth = tick.label !== undefined ? 3 : 1.6;
      context.beginPath();
      context.moveTo(x, fromBottom ? canvas.height : 0);
      context.lineTo(x, fromBottom ? canvas.height - end : end);
      context.stroke();
      if (tick.label !== undefined) {
        context.font = `600 ${Math.round(canvas.height * (both ? 0.17 : 0.24))}px ${WORKPLANE_LABEL_FONT_STACK}`;
        if (!both) context.fillText(tick.label, x, canvas.height * 0.66, labelRoom);
        else if (fromBottom) {
          context.textBaseline = "bottom";
          context.fillText(tick.label, x, canvas.height * (1 - tick.height * reach) - 2, labelRoom);
          context.textBaseline = "top";
        } else {
          context.fillText(tick.label, x, end + 2, labelRoom);
        }
      }
    });
  };
  drawScale(inches, false);
  if (both) drawScale(!inches, true);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function createRulerMaterials(shape: WorkplaneShape, sideMaterial: THREE.MeshStandardMaterial) {
  const sideMaterials = Array.from({ length: 5 }, (_, index) => (index === 0 ? sideMaterial : sideMaterial.clone()));
  const topMaterial = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.55, metalness: 0 });
  const texture = createRulerTickTexture(shapeWidth(shape), shapeDepth(shape), shape.color, rulerInchScale);
  if (texture) topMaterial.map = texture;
  return [sideMaterials[0], sideMaterials[1], topMaterial, sideMaterials[2], sideMaterials[3], sideMaterials[4]];
}

export function createImagePlateMaterials(shape: WorkplaneShape, sideMaterial: THREE.MeshStandardMaterial, onTextureReady?: () => void) {
  const sideMaterials = Array.from({ length: 5 }, (_, index) => (index === 0 ? sideMaterial : sideMaterial.clone()));
  // A reference image (#680) is drawn as see-through as it is set; its thin sides go with it.
  const opacity = referenceImageOpacity(shape);
  const seeThrough = opacity < 0.999;
  if (seeThrough) {
    sideMaterials.forEach((side, index) => {
      const faded = index === 0 ? side.clone() : side;
      faded.transparent = true;
      faded.opacity = Math.min(faded.opacity, opacity);
      faded.depthWrite = false;
      sideMaterials[index] = faded;
    });
  }
  const topMaterial = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    roughness: 0.64,
    metalness: 0,
    transparent: true,
    opacity,
    depthWrite: !seeThrough,
    alphaTest: 0.02,
    side: THREE.FrontSide,
  });

  if (shape.imagePlate?.dataUrl && typeof document !== "undefined") {
    const texture = imageTextureLoader.load(shape.imagePlate.dataUrl, () => {
      texture.needsUpdate = true;
      topMaterial.needsUpdate = true;
      onTextureReady?.();
    });
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    topMaterial.map = texture;
  }

  return [
    sideMaterials[0],
    sideMaterials[1],
    topMaterial,
    sideMaterials[2],
    sideMaterials[3],
    sideMaterials[4],
  ];
}

export function taperGeometryForShape(geometry: THREE.BufferGeometry, shape: WorkplaneShape) {
  if (!shapeHasShapeDeform(shape)) return geometry;
  let tapered = geometry.userData.cached ? geometry.clone() : geometry;
  if (tapered !== geometry) {
    tapered.userData = {};
  }
  tapered.computeBoundingBox();
  const box = tapered.boundingBox;
  if (!box || !tapered.getAttribute("position")) return tapered;
  // A twist needs vertices partway up to turn; a box or prism has none between its ends (#184).
  const bands = twistBandCount(shape.extrudeTwist ?? 0);
  // (An image plate keeps its material groups for the picture; it is left as it was.)
  if (bands > 1 && !shape.imagePlate) {
    const flat = tapered.index ? tapered.toNonIndexed() : tapered;
    const sliced = new THREE.BufferGeometry();
    // Lengths across are judged in millimetres, also for a unit body stretched afterwards.
    const drawnX = Math.max(1e-6, box.max.x - box.min.x);
    const drawnZ = Math.max(1e-6, box.max.z - box.min.z);
    const drawnY = Math.max(1e-6, box.max.y - box.min.y);
    const mm: [number, number, number] = [shapeWidth(shape) / drawnX, shape.height / drawnY, shapeDepth(shape) / drawnZ];
    sliced.setAttribute("position", new THREE.BufferAttribute(positionsForTwist(flat.getAttribute("position").array, box.min.y, box.max.y, shape.extrudeTwist ?? 0, mm), 3));
    if (flat !== tapered) flat.dispose();
    if (!tapered.userData.cached) tapered.dispose();
    tapered = sliced;
  }
  const position = tapered.getAttribute("position");
  const height = Math.max(1e-6, box.max.y - box.min.y);
  // A star turns about its own middle, not about the middle of its box (#476).
  const aboutOrigin = deformsAboutOrigin(shape.kind);
  const centerX = aboutOrigin ? 0 : (box.min.x + box.max.x) / 2;
  const centerZ = aboutOrigin ? 0 : (box.min.z + box.max.z) / 2;
  const deformed = shapeHasExtrudeDeform(shape);
  // A box, cylinder, polygon or sphere is drawn as a unit body (1 or 2 across) and stretched to
  // size afterwards; a turn and a lean belong to the stretched body, so they are worked out in
  // millimetres. A body drawn at its own size stretches by about 1 and is left alone.
  const stretch = (size: number, drawn: number) => {
    const factor = Math.max(1e-6, size) / Math.max(1e-6, drawn);
    return Math.abs(factor - 1) < 0.05 ? 1 : factor;
  };
  const scaleX = stretch(shapeWidth(shape), box.max.x - box.min.x);
  const scaleZ = stretch(shapeDepth(shape), box.max.z - box.min.z);
  const unit = scaleX !== 1 || scaleZ !== 1;
  // A body with a rotation pivot of its own twists about the vertical through it, not about its middle.
  // The pivot is in millimetres; the drawn body may be a unit one stretched afterwards, so it is brought back into
  // the geometry's own units, where the taper above and the turn below both work.
  const twistPivot = deformed ? extrudeTwistPivot(shape) : undefined;
  const twistX = twistPivot ? twistPivot.x / scaleX : centerX;
  const twistZ = twistPivot ? twistPivot.z / scaleZ : centerZ;
  for (let index = 0; index < position.count; index += 1) {
    const y = position.getY(index);
    const normalizedHeight = (y - box.min.y) / height;
    const widthScale = shapeTaperScaleAt(shape, normalizedHeight, "width");
    const depthScale = shapeTaperScaleAt(shape, normalizedHeight, "depth");
    let localX = centerX + (position.getX(index) - centerX) * widthScale;
    let localZ = centerZ + (position.getZ(index) - centerZ) * depthScale;
    if (deformed) {
      const deform = shapeExtrudeDeformAt(shape, normalizedHeight);
      const cos = Math.cos(deform.twistRadians);
      const sin = Math.sin(deform.twistRadians);
      const relativeX = (localX - twistX) * scaleX;
      const relativeZ = (localZ - twistZ) * scaleZ;
      localX = twistX + (relativeX * cos - relativeZ * sin + deform.offsetX) / scaleX;
      localZ = twistZ + (relativeX * sin + relativeZ * cos + deform.offsetZ) / scaleZ;
    }
    position.setXYZ(index, localX, y, localZ);
  }
  position.needsUpdate = true;
  // A slope along (slopeAlong.ts) lowers the top towards one end, after the taper and the twist.
  const sloped = shapeHasAlongDeform(shape) && !shape.imagePlate;
  if (sloped) {
    const flat = tapered.index ? tapered.toNonIndexed() : tapered;
    const next = new THREE.BufferGeometry();
    next.setAttribute("position", new THREE.BufferAttribute(slopePositions(flat.getAttribute("position").array, shape), 3));
    if (flat !== tapered) flat.dispose();
    if (!tapered.userData.cached) tapered.dispose();
    tapered = next;
  }
  if ((bands > 1 || sloped) && !shape.imagePlate) {
    // Smooth across the small folds between the bands, sharp at the body's own edges - judged in
    // millimetres: a unit body stretched afterwards would show its folds steeper or flatter.
    // The body stays in millimetres from here on, so its edge lines are judged there too;
    // addMesh takes the stretch it already holds out of the mesh's own.
    const scaleY = unit ? stretch(shape.height, box.max.y - box.min.y) : 1;
    if (unit) tapered.scale(scaleX, scaleY, scaleZ);
    tapered = toCreasedNormals(tapered, Math.PI / 6);
    if (unit) tapered.userData.stretchedBy = [scaleX, scaleY, scaleZ];
  } else {
    tapered.computeVertexNormals();
  }
  tapered.computeBoundingBox();
  tapered.computeBoundingSphere();
  return tapered;
}

export function applyGroupedContentTaper(content: THREE.Group, shape: WorkplaneShape, baseBounds: THREE.Box3) {
  if (!shapeHasShapeDeform(shape)) return;
  const height = Math.max(1e-6, baseBounds.max.y - baseBounds.min.y);
  const centerX = (baseBounds.min.x + baseBounds.max.x) / 2;
  const centerZ = (baseBounds.min.z + baseBounds.max.z) / 2;
  const deformed = shapeHasExtrudeDeform(shape);
  // A group with a rotation pivot of its own twists about the vertical through it, not about its middle. The
  // content is stretched to the group's size (content.scale) and the twist works in its own units, so the
  // pivot, in millimetres, is brought back by that stretch.
  const twistPivot = deformed ? extrudeTwistPivot(shape) : undefined;
  const twistX = twistPivot ? twistPivot.x / Math.max(1e-6, content.scale.x) : centerX;
  const twistZ = twistPivot ? twistPivot.z / Math.max(1e-6, content.scale.z) : centerZ;
  const deformPoint = (point: THREE.Vector3) => {
    const normalizedHeight = (point.y - baseBounds.min.y) / height;
    const widthScale = shapeTaperScaleAt(shape, normalizedHeight, "width");
    const depthScale = shapeTaperScaleAt(shape, normalizedHeight, "depth");
    point.x = centerX + (point.x - centerX) * widthScale;
    point.z = centerZ + (point.z - centerZ) * depthScale;
    if (deformed) {
      const deform = shapeExtrudeDeformAt(shape, normalizedHeight);
      const cos = Math.cos(deform.twistRadians);
      const sin = Math.sin(deform.twistRadians);
      const relativeX = point.x - twistX;
      const relativeZ = point.z - twistZ;
      point.x = twistX + relativeX * cos - relativeZ * sin + deform.offsetX;
      point.z = twistZ + relativeX * sin + relativeZ * cos + deform.offsetZ;
    }
  };
  // A twist needs vertices partway up to turn, as on a single body (#184): the parts are cut into
  // the same bands as the group's mesh (meshForShape). Turned at their ends only, the legs of a
  // twisted bundle stayed straight bars, the bundle was drawn narrower than it is, and grouped
  // with plates the plates were stretched to fill its true width (#1419).
  const twist = deformed ? shape.extrudeTwist ?? 0 : 0;
  const bands = twistBandCount(twist);
  const twistBands: GroupedTwistBands | null = bands > 1
    ? {
        minY: baseBounds.min.y,
        maxY: baseBounds.max.y,
        twist,
        levels: bandLevels(baseBounds.min.y, baseBounds.max.y, bands),
        // Lengths across are judged in millimetres: the content is stretched to the group's size.
        mm: [content.scale.x, content.scale.y, content.scale.z],
        edgeLength: twistEdgeLength(twist, height * content.scale.y),
      }
    : null;
  content.updateMatrixWorld(true);
  const contentWorldInverse = content.matrixWorld.clone().invert();
  content.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.LineSegments)) return;
    if (!(object.geometry instanceof THREE.BufferGeometry)) return;
    const sourcePosition = object.geometry.getAttribute("position");
    if (!sourcePosition) return;
    object.updateMatrixWorld(true);
    const localToContent = new THREE.Matrix4().multiplyMatrices(contentWorldInverse, object.matrixWorld);
    const contentToLocal = localToContent.clone().invert();
    if (object instanceof THREE.Mesh) {
      releaseSharedShapeGeometry(object);
    }
    // A picture keeps its texture coordinates and a part-coloured body the colours of its corners,
    // which the bands do not carry; a fat line is drawn from one template quad. They are turned at
    // their own vertices as before.
    const banded = twistBands !== null
      && !(object.geometry instanceof THREE.InstancedBufferGeometry)
      && sourcePosition.itemSize === 3
      && !object.geometry.getAttribute("color")
      && !(object instanceof THREE.Mesh && object.geometry.getAttribute("uv") && materialHasMap(object.material));
    let nextGeometry: THREE.BufferGeometry;
    if (banded && object instanceof THREE.Mesh) {
      nextGeometry = bandedMeshGeometry(object.geometry, localToContent, contentToLocal, twistBands, deformPoint);
    } else if (banded && object instanceof THREE.Line) {
      nextGeometry = bandedLineGeometry(object.geometry, object, localToContent, contentToLocal, twistBands, deformPoint);
    } else {
      nextGeometry = object.geometry.clone();
      nextGeometry.userData = {};
      const position = nextGeometry.getAttribute("position");
      const point = new THREE.Vector3();
      for (let index = 0; index < position.count; index += 1) {
        point.fromBufferAttribute(position, index).applyMatrix4(localToContent);
        deformPoint(point);
        point.applyMatrix4(contentToLocal);
        position.setXYZ(index, point.x, point.y, point.z);
      }
      position.needsUpdate = true;
      if (object instanceof THREE.Mesh) {
        nextGeometry.computeVertexNormals();
      }
    }
    nextGeometry.computeBoundingBox();
    nextGeometry.computeBoundingSphere();
    object.geometry = nextGeometry;
    if (object instanceof THREE.Mesh && content.userData.acceleratedPicking !== false) {
      enableAcceleratedMeshPicking(object, nextGeometry, Boolean(shape.importedMesh));
    }
  });
}

type GroupedTwistBands = {
  minY: number;
  maxY: number;
  twist: number;
  levels: number[];
  mm: [number, number, number];
  edgeLength: number;
};

function materialHasMap(material: THREE.Material | THREE.Material[]) {
  return (Array.isArray(material) ? material : [material]).some((entry) => Boolean((entry as THREE.MeshStandardMaterial).map));
}

/** A part's mesh cut into the group's twist bands in the group's space, turned there, and handed back in the part's own space. */
function bandedMeshGeometry(
  source: THREE.BufferGeometry,
  localToContent: THREE.Matrix4,
  contentToLocal: THREE.Matrix4,
  bands: GroupedTwistBands,
  deformPoint: (point: THREE.Vector3) => void,
) {
  const flat = source.index ? source.toNonIndexed() : source;
  const position = flat.getAttribute("position");
  const point = new THREE.Vector3();
  const inContent = new Float32Array(position.count * 3);
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index).applyMatrix4(localToContent);
    inContent[index * 3] = point.x;
    inContent[index * 3 + 1] = point.y;
    inContent[index * 3 + 2] = point.z;
  }
  // Each material group is cut on its own, so a part of several colours keeps them.
  const ranges = flat.groups.length ? flat.groups : [{ start: 0, count: position.count, materialIndex: 0 }];
  const pieces: Float32Array[] = [];
  const groups: Array<{ start: number; count: number; materialIndex: number }> = [];
  let total = 0;
  ranges.forEach((range) => {
    const end = Math.min(position.count, range.start + range.count);
    const piece = positionsForTwist(inContent.subarray(range.start * 3, end * 3), bands.minY, bands.maxY, bands.twist, bands.mm);
    pieces.push(piece);
    groups.push({ start: total, count: piece.length / 3, materialIndex: range.materialIndex ?? 0 });
    total += piece.length / 3;
  });
  const keepGroups = flat.groups.length > 0;
  if (flat !== source) flat.dispose();
  const positions = new Float32Array(total * 3);
  let offset = 0;
  pieces.forEach((piece) => {
    positions.set(piece, offset);
    offset += piece.length;
  });
  for (let index = 0; index < total; index += 1) {
    point.set(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
    deformPoint(point);
    positions[index * 3] = point.x;
    positions[index * 3 + 1] = point.y;
    positions[index * 3 + 2] = point.z;
  }
  const turned = new THREE.BufferGeometry();
  turned.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  if (keepGroups) groups.forEach((group) => turned.addGroup(group.start, group.count, group.materialIndex));
  // Smooth across the small folds between the bands, sharp at the parts' own edges - judged in the
  // group's space, where a part drawn as a stretched unit body has its true proportions.
  const normals = toCreasedNormals(turned, Math.PI / 6);
  // A mirrored part's corners run the other way round in the group's space.
  if (localToContent.determinant() < 0) {
    const normal = normals.getAttribute("normal");
    for (let index = 0; index < normal.count; index += 1) normal.setXYZ(index, -normal.getX(index), -normal.getY(index), -normal.getZ(index));
  }
  normals.applyMatrix4(contentToLocal);
  // Its sides fold a little at every band: lines drawn from it later (when it is selected) take
  // only its real edges, as on a twisted body of its own.
  normals.userData.twistBanded = true;
  return normals;
}

/** A part's edge lines cut at the same bands (and as short across) as its mesh, so they follow the turned sides. */
function bandedLineGeometry(
  source: THREE.BufferGeometry,
  line: THREE.Line,
  localToContent: THREE.Matrix4,
  contentToLocal: THREE.Matrix4,
  bands: GroupedTwistBands,
  deformPoint: (point: THREE.Vector3) => void,
) {
  const flat = source.index ? source.toNonIndexed() : source;
  const position = flat.getAttribute("position");
  const points: THREE.Vector3[] = [];
  for (let index = 0; index < position.count; index += 1) points.push(new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(localToContent));
  if (flat !== source) flat.dispose();
  // The points along a-b where it crosses a band or runs too far across, a and b included.
  const along = (a: THREE.Vector3, b: THREE.Vector3) => {
    const cuts = [0, 1];
    bands.levels.forEach((level) => {
      if ((a.y - level) * (b.y - level) < 0) cuts.push((level - a.y) / (b.y - a.y));
    });
    cuts.sort((left, right) => left - right);
    const result: THREE.Vector3[] = [a.clone()];
    for (let index = 1; index < cuts.length; index += 1) {
      const from = new THREE.Vector3().lerpVectors(a, b, cuts[index - 1]);
      const to = new THREE.Vector3().lerpVectors(a, b, cuts[index]);
      const across = Math.hypot((to.x - from.x) * bands.mm[0], (to.z - from.z) * bands.mm[2]);
      const steps = Math.min(64, Math.max(1, Math.ceil(across / bands.edgeLength)));
      for (let step = 1; step <= steps; step += 1) result.push(new THREE.Vector3().lerpVectors(from, to, step / steps));
    }
    return result;
  };
  const out: THREE.Vector3[] = [];
  if (line instanceof THREE.LineSegments) {
    for (let index = 0; index + 1 < points.length; index += 2) {
      const run = along(points[index], points[index + 1]);
      for (let step = 1; step < run.length; step += 1) out.push(run[step - 1], run[step]);
    }
  } else if (points.length) {
    out.push(points[0]);
    for (let index = 1; index < points.length; index += 1) out.push(...along(points[index - 1], points[index]).slice(1));
    // A loop closes itself from its last point back to its first: that stretch is cut too.
    if (line instanceof THREE.LineLoop && points.length > 2) out.push(...along(points[points.length - 1], points[0]).slice(1, -1));
  }
  const positions = new Float32Array(out.length * 3);
  out.forEach((point, index) => {
    deformPoint(point);
    point.applyMatrix4(contentToLocal);
    positions[index * 3] = point.x;
    positions[index * 3 + 1] = point.y;
    positions[index * 3 + 2] = point.z;
  });
  const turned = new THREE.BufferGeometry();
  turned.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return turned;
}

/** A linked instance with Multicolor off is drawn in its own colour; on (the default), in the linked document's colours. */
export function linkedShowsOwnColors(shape: WorkplaneShape): boolean {
  return Boolean(shape.linked) && shape.multicolor !== false && !shape.hole;
}

function linkedMeshScale(shape: WorkplaneShape): THREE.Vector3 {
  const { size } = versionBox(shape.linked!.version);
  return new THREE.Vector3(shapeWidth(shape) / size[0], shape.height / size[1], shapeDepth(shape) / size[2]);
}

/**
 * The published surfaces of a linked version, centred and standing on y = 0, with their colours. One geometry per published
 * content whatever the number of instances; turning Multicolor on or off only changes the material. A linked document with
 * nothing in it is shown as a faint box that can be picked and moved.
 */
function addLinkedShape(group: THREE.Group, material: THREE.Material, shape: WorkplaneShape, key: string) {
  const version = shape.linked!.version;
  if (isEmptyVersion(version) && lacksGeometry(version)) {
    addDiagnosticMarker(group, shape);
    return;
  }
  if (isEmptyVersion(version)) {
    const placeholder = sharedShapeGeometry("linked:empty", () => new THREE.BoxGeometry(EMPTY_LINKED_SIZE, EMPTY_LINKED_SIZE, EMPTY_LINKED_SIZE));
    addMesh(group, placeholder, sharedShapeMaterial({ ...shape, transparent: true }), shape, undefined, undefined, linkedMeshScale(shape));
    // Stands for an empty document on the screen; it is no body of this one.
    group.children.at(-1)!.userData.notContent = true;
    return;
  }
  const geometry = sharedShapeGeometry(key, () => {
    const { foot } = versionBox(version);
    const source = version.geometry.positions;
    const positions = new Float32Array(source.length);
    for (let index = 0; index < source.length; index += 1) positions[index] = source[index] + (version.origin[index % 3] - foot[index % 3]);
    const built = new THREE.BufferGeometry();
    // Already standing where the source has it (on its foot, y = 0): a body of several, taken on its own, must not be lowered to its own lowest point.
    built.userData.keepsItsHeight = true;
    built.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    built.setAttribute("normal", new THREE.BufferAttribute(version.geometry.normals.slice(), 3));
    built.setAttribute("color", new THREE.BufferAttribute(version.appearance.slice(), 3));
    // Bodies the source shows see-through take a second material, bodies without their colours a third; one group per body.
    if (version.bodies.some((body) => body.transparent || body.appearance !== "ok")) {
      for (const body of version.bodies) built.addGroup(body.firstVertex, body.vertexCount, body.appearance !== "ok" ? 2 : body.transparent ? 1 : 0);
      built.userData.linkedBodyMaterials = true;
    }
    return built;
  });
  addMesh(group, geometry, linkedMaterials(shape, material as THREE.MeshStandardMaterial, geometry), shape, undefined, undefined, linkedMeshScale(shape));
}

/**
 * Nothing of the source's shape was published: a hatched diamond stands on the instance's origin, so that the object can be
 * seen and picked. It is a note on the screen, not geometry: left out of pictures (with the hatch) and of publications.
 */
function addDiagnosticMarker(group: THREE.Group, shape: WorkplaneShape) {
  const geometry = sharedShapeGeometry("linked:marker", () => new THREE.OctahedronGeometry(EMPTY_LINKED_SIZE / 2));
  addMesh(group, geometry, diagnosticMarkerMaterial(), shape);
  group.children.at(-1)!.userData.notContent = true;
}

let markerMaterial: THREE.MeshStandardMaterial | null = null;
function diagnosticMarkerMaterial() {
  if (markerMaterial) return markerMaterial;
  const material = new THREE.MeshStandardMaterial({ color: "#9aa0a6", roughness: 0.6, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, linkWarningUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uLinkWarning;")
      .replace("#include <color_fragment>", "#include <color_fragment>\nif ( uLinkWarning < 0.5 ) discard;\nif ( mod( gl_FragCoord.x - gl_FragCoord.y, 14.0 ) < 6.0 ) diffuseColor.rgb = vec3( 0.25 );");
  };
  material.customProgramCacheKey = () => "link-marker";
  material.userData.cached = true;
  material.userData.linkWarning = true;
  return (markerMaterial = material);
}

/** A linked instance's materials: the source's own colours (see-through where it is), or the instance's one solid colour; hatched where warned. */
function linkedMaterials(shape: WorkplaneShape, solid: THREE.MeshStandardMaterial, geometry: THREE.BufferGeometry) {
  if (shape.hole) return solid;
  // The whole instance, when any of its shape is missing: what is drawn is not all of the source.
  const warned = linkWarns(shape.linked!.link) || lacksGeometry(shape.linked!.version);
  if (!linkedShowsOwnColors(shape)) return sharedShapeMaterial(shape, false, warned);
  const own = sharedShapeMaterial(shape, true, warned);
  if (!geometry.userData.linkedBodyMaterials) return own;
  return [own, sharedShapeMaterial({ ...shape, transparent: true }, true, warned), sharedShapeMaterial(shape, true, true)];
}

export function addMesh(
  group: THREE.Group,
  geometry: THREE.BufferGeometry,
  material: THREE.Material | THREE.Material[],
  shape: WorkplaneShape,
  position?: THREE.Vector3,
  rotation?: THREE.Euler,
  scale?: THREE.Vector3,
) {
  const based = geometry.userData.cached ? geometry : putGeometryOnBase(geometry);
  const prepared = taperGeometryForShape(based, shape);
  const mesh = new THREE.Mesh(prepared, material);
  mesh.userData.shapeSurface = true;
  retainSharedShapeGeometry(mesh, prepared);
  partColorCache.pin(mesh, prepared);
  retainSharedShapeMaterials(mesh, material);
  if (group.userData.acceleratedPicking !== false) {
    if (shape.edgeTreatments?.length) enableLazyMeshPicking(mesh, prepared);
    else enableAcceleratedMeshPicking(mesh, prepared, Boolean(shape.importedMesh));
  }
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  if (position) {
    mesh.position.copy(position);
  }
  mesh.position.y -= shape.height / 2;
  if (rotation) {
    mesh.rotation.copy(rotation);
  }
  if (scale) {
    mesh.scale.copy(scale);
    // A twisted unit body comes back already stretched to millimetres (taperGeometryForShape).
    const stretchedBy = prepared.userData.stretchedBy as [number, number, number] | undefined;
    if (stretchedBy) mesh.scale.divide(new THREE.Vector3(...stretchedBy));
  }
  group.add(mesh);
  addShapeEdgeDecorations(group, mesh, prepared, shape);
}

export function addShapeEdgeDecorations(group: THREE.Group, mesh: THREE.Mesh, prepared: THREE.BufferGeometry, shape: WorkplaneShape) {
  const complexEdges =
    shape.kind === "mesh" ||
    Boolean(shape.importedMesh) ||
    ["cone", "pyramid", "roof", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus", "tube", "ring", "star", "gear", "hirth", "pulley", "wedge", "polygon", "heart", "crescent", "sector", "slot", "dovetail", "screwBoss", "snapFit", "rib", "hinge", "gridfinity", "knurl", "teardrop", "port", "counterbore", "countersink", "doubleCountersink", "finishingWasher", "honeycomb", "loft"].includes(shape.kind);
  const importedTriangleCount = shape.importedMesh?.triangleCount ?? 0;
  // A vase's relief has an edge at every rib: drawn like a heavy imported mesh, without the lines.
  const skipHeavyImportedEdges = (Boolean(shape.importedMesh) && importedTriangleCount > IMPORTED_SELECTED_EDGE_TRIANGLE_LIMIT)
    || (shape.kind === "vase" && fittedVaseMesh(shape).triangleCount > IMPORTED_SELECTED_EDGE_TRIANGLE_LIMIT);
  // The setting draws a line on every body, in the colour chosen.
  // "Show holes more clearly" (#662) gives every hole that line too, darker.
  const allEdgeLines = (edgeLineStyle.enabled || (strongHoles && Boolean(shape.hole))) && importedTriangleCount <= ALL_EDGE_LINES_IMPORTED_TRIANGLE_LIMIT;
  if ((group.userData.showEdges || complexEdges || allEdgeLines) && (!skipHeavyImportedEdges || (allEdgeLines && !group.userData.showEdges))) {
    const selectedOutline = Boolean(group.userData.showEdges);
    const selectedRoundedBox = selectedOutline && shape.kind === "box" && Boolean(shape.radius && shape.radius > 0);
    const edgeColor = selectedOutline ? (group.userData.selectionOutlineColor as string | undefined) ?? selectionOutlineColorForShape(shape) : shape.hole ? (strongHoles ? STRONG_HOLE_EDGE_COLOR : "#697989") : allEdgeLines ? edgeLineStyle.color : complexEdges ? "#141b21" : darkenHex(shape.color, 0.34);
    // Edge lines on every body are a help to tell dark parts apart, not a drawing: half strength
    // keeps them readable without the hard black frame they had.
    const edgeOpacity = selectedRoundedBox ? 0 : selectedOutline ? 0.98 : shape.hole ? (strongHoles ? 0.85 : 0.44) : allEdgeLines ? 0.5 : complexEdges ? 0.38 : shape.kind === "text" ? 0.86 : 0.2;
    if (selectedOutline && shape.importedMesh && shape.cadDisplayEdgesVersion === 2 && Boolean(shape.cadDisplayEdges?.length)) {
      addCadDisplayEdges(group, shape, edgeColor, edgeOpacity);
    } else {
      // Ein Gewinde bei einem Grad Schwelle waere ein Knaeuel aus zehntausenden
      // Linien. Bei 25 Grad bleiben genau die Kanten stehen, die den Gang
      // zeichnen: Kuppe, Grund und die beiden Flanken.
      // Durch einen durchsichtigen Koerper scheinen auch die hinteren Kanten -
      // bei einem runden Koerper wird jede Facette zu einem Strich. Er zeigt
      // deshalb nur seine echten Kanten, etwa Deckel- und Bodenrand.
      // A twisted side folds a little at every band (#184): only its real edges get a line, as on a thread.
      // A slope along folds its curved top in short pieces the same way.
      // A part of a twisted group or bundle is cut into the group's bands (applyGroupedContentTaper) and folds the same way.
      const twisted = Math.abs(shape.extrudeTwist ?? 0) > 1e-6 || shapeHasAlongDeform(shape) || Boolean(prepared.userData.twistBanded);
      const selectedThreshold = shape.importedMesh ? NORMAL_IMPORTED_SELECTION_EDGE_ANGLE : shape.kind === "thread" || shape.kind === "sector" || (shape.kind === "polygon" && (shape.cornerFillet ?? 0) > 0) || twisted || (shape.transparent && !shape.hole) ? 25 : 1;
      // A part-coloured group's surface can carry extra corners for its colour boundaries; its lines follow the plain mesh.
      const edgeSource = (prepared.userData.edgesSource as THREE.BufferGeometry | undefined) ?? prepared;
      const edgesGeometry = !selectedOutline && allEdgeLines
        ? calmEdgesGeometry(shape, edgeSource)
        : getEdgesGeometry(shape, edgeSource, selectedOutline ? selectedThreshold : twisted ? 25 : complexEdges ? 14 : 25);
      const edges = new THREE.LineSegments(edgesGeometry, sharedLineMaterial(edgeColor, edgeOpacity));
      edges.userData.complexEdge = complexEdges;
      edges.userData.shapeDecoration = true;
      edges.userData.shapeEdge = true;
      edges.position.copy(mesh.position);
      edges.rotation.copy(mesh.rotation);
      edges.scale.copy(mesh.scale);
      group.add(edges);
    }
  }
}

export function addCadDisplayEdges(group: THREE.Group, shape: WorkplaneShape, color: string, opacity: number) {
  if (!shape.cadDisplayEdges?.length) return;
  const material = sharedLineMaterial(color, opacity, false);
  shape.cadDisplayEdges.forEach((edge) => {
    if (edge.points.length < 6) return;
    const positions = resizedImportedCoordinates(shape, edge.points);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const line = new THREE.Line(geometry, material);
    line.position.y -= shape.height / 2;
    line.renderOrder = 1003;
    line.userData.complexEdge = true;
    line.userData.shapeDecoration = true;
    line.userData.cadDisplayEdge = true;
    group.add(line);
  });
}

export function getImportedMeshCache(mesh: NonNullable<WorkplaneShape["importedMesh"]>) {
  const cached = importedGeometryCache.get(mesh);
  if (cached) {
    return cached;
  }

  // A mesh the geometry worker has just made comes with its geometry worked out (lib/importedMeshDisplay.ts).
  const geometry = takePreparedImportedMeshGeometry(mesh) ?? buildImportedMeshGeometry(mesh);
  geometry.userData.cached = true;
  const next = { geometry, edges: new Map<number, THREE.EdgesGeometry>() };
  importedGeometryCache.set(mesh, next);
  return next;
}

export function getImportedMeshGeometry(mesh: NonNullable<WorkplaneShape["importedMesh"]>) {
  return getImportedMeshCache(mesh).geometry;
}

export function getPreservedImportedMeshGeometry(shape: WorkplaneShape) {
  const cached = preservedImportedGeometryCache.get(shape);
  if (cached) return cached;
  const geometry = new THREE.BufferGeometry();
  const positions = resizedImportedMeshPositions(shape);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const normals = shape.importedMesh?.normals;
  const hasNormals = Boolean(normals && normals.length === positions.length);
  if (hasNormals && normals) {
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  } else {
    geometry.computeVertexNormals();
  }
  putGeometryOnBase(geometry, hasNormals);
  geometry.userData.cached = true;
  preservedImportedGeometryCache.set(shape, geometry);
  return geometry;
}

// Per mesh and per set of parts; a moved or resized group reuses the colours.
export const partColoredGeometryCache = new WeakMap<object, WeakMap<object, THREE.BufferGeometry | null>>();
export const PART_COLOR_TRIANGLE_LIMIT = 300_000;

/*
 * Colouring away from the draw (MC-2), ON by default. An object whose colours are not known yet is drawn in its group
 * colour and the colours are worked out by lib/partColor/scheduler.ts; when they arrive the view is asked to draw again,
 * and the object asks for what its present content needs. Only the view's own objects wait like this: everything else
 * (the colour sources among them, exports, tests of the colouring) is computed on the spot.
 *
 * A diagnostic escape hatch, to be removed after one release: the storage key below set to "1" (or "true", which is how
 * a host hands on a boolean preference) colours during the draw again, as before. It is read once, when the page loads.
 * Where there is no Worker at all the page also colours during the draw; a Worker that fails to start or dies is another
 * matter and is handled by the queue, which then works in slices on the page's own thread.
 */
const SYNCHRONOUS_PART_COLORS_KEY = "layerling.partColors.synchronous";
let asyncPartColors = (() => {
  if (typeof Worker === "undefined") return false;
  try {
    const off = globalThis.localStorage?.getItem(SYNCHRONOUS_PART_COLORS_KEY);
    return off !== "1" && off !== "true";
  } catch {
    return true;
  }
})();
let colourRunners: { runner: RunnerFactory; fallback: RunnerFactory; timeoutMs?: number; onTiming?: ColourScheduler["onTiming"] } = { runner: workerRunner(pageColourWorker), fallback: slicedRunner() };
let colourScheduler: ColourScheduler | null = null;
/** Set while the view builds the objects it shows. */
let drawingForView = false;
let colourView: { camera: THREE.Camera | null; selected: Set<string> } = { camera: null, selected: new Set() };
let colourDocument: () => string = () => "";
const colourRounds = new WeakMap<object, number>();
let colourRound = 0;
/** Plain groups whose display merge is made and whose colours are on the way, by group id. */
const displayColourHolders = new Map<string, { holder: object; mesh: object; parts: object }>();
const awaitingDisplayColours = new WeakMap<object, WeakSet<object>>();
/** Parts whose colouring for a merged body failed, with the fonts it was tried under: those colours are not coming. */
const failedDisplayColours = new WeakMap<object, WeakMap<object, string>>();
/** The note "on the way" goes with the request it stands for: given up, delivered or failed, it must not outlive it. */
function forgetAwaited(asked: { mesh: object; parts: object }) {
  awaitingDisplayColours.get(asked.mesh)?.delete(asked.parts);
}

function scheduler() {
  if (!colourScheduler) {
    colourScheduler = new ColourScheduler({ cache: partColorCache, ...colourRunners });
    colourScheduler.onTiming = colourRunners.onTiming ?? null;
    partColorCache.onRelease = (holder) => colourScheduler?.release(holder);
  }
  return colourScheduler;
}

/** Sets the mode, and in tests the runners to use. Turning it off gives up whatever is waiting. */
export function configureAsyncPartColors(options: { enabled: boolean; runner?: RunnerFactory; fallback?: RunnerFactory; timeoutMs?: number; onTiming?: ColourScheduler["onTiming"] }) {
  colourScheduler?.dispose();
  colourScheduler = null;
  partColorCache.onRelease = null;
  displayColourHolders.clear();
  asyncPartColors = options.enabled;
  colourRunners = { runner: options.runner ?? workerRunner(pageColourWorker), fallback: options.fallback ?? slicedRunner(), timeoutMs: options.timeoutMs, onTiming: options.onTiming };
}

/** Names the document on show, so that a result asked for under another one is not delivered. */
export function setPartColorDocument(name: () => string) {
  // Only the step from "no document named yet" to a name can give a target one: a later naming (another store, a remount) never does.
  const wasUnnamed = colourDocument() === "";
  colourDocument = name;
  if (wasUnnamed) colourScheduler?.adoptDocument(name());
}

const storeNames = new WeakMap<object, number>();
let storeCount = 0;
/** The same, from a document store: which store it is and how many times its document has been replaced. */
export function setPartColorDocumentStore(store: { readonly replacements: number }) {
  if (!storeNames.has(store)) storeNames.set(store, (storeCount += 1));
  setPartColorDocument(() => `${storeNames.get(store)}:${store.replacements}`);
}

export function asyncPartColorStats() {
  return colourScheduler?.stats() ?? null;
}

/** How colouring is going, as numbers: for diagnosis and for checking a built application. Changes nothing. */
export function partColorDiagnostics() {
  return { enabled: asyncPartColors, queue: asyncPartColorStats(), cache: partColorCache.stats() };
}
declare global {
  interface Window {
    layerlingPartColorDiagnostics?: typeof partColorDiagnostics;
  }
}
if (typeof globalThis.window !== "undefined") window.layerlingPartColorDiagnostics = partColorDiagnostics;

/** The input of one colouring as copies, made source by source. */
export function* colourInputSteps(mesh: NonNullable<WorkplaneShape["importedMesh"]>, parts: WorkplaneShape[]): Generator<void, ColourInput | null> {
  const sources: SourceData[] = [];
  for (const entry of colourSourceParts(parts)) {
    for (const surface of sourceSurfaces(entry, partObjects)) sources.push(sourceData(surface));
    yield;
  }
  if (!sources.length) return null;
  const base = getImportedMeshGeometry(mesh);
  return { positions: copyOfAttribute(base, "position")!, normals: copyOfAttribute(base, "normal"), offsetY: lowestY(mesh.positions), sources };
}

function colourPriority(object: THREE.Object3D | null, shapeId: string) {
  if (colourView.selected.has(shapeId)) return 0;
  const camera = colourView.camera;
  const geometry = (object as THREE.Mesh | null)?.geometry;
  if (!camera || !object || !geometry) return 1;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  object.updateWorldMatrix(true, false);
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return frustum.intersectsSphere(geometry.boundingSphere!.clone().applyMatrix4(object.matrixWorld)) ? 1 : 2;
}

/**
 * The fonts under which the colours kept for these parts were worked out. A colouring is kept by the identity of its
 * objects, which a font arriving does not change, so it has to be told apart some other way.
 */
const colourStamps = new WeakMap<object, string>();
const stampOf = (parts: WorkplaneShape[]) => (partsNeedKernel(parts) ? partFontStamp(parts) : "");
/** Whether colours kept for these parts were worked out under the fonts there are now. */
const coloursCurrent = (parts: WorkplaneShape[]) => colourStamps.get(parts) === stampOf(parts);

function keepColours(mesh: object, parts: WorkplaneShape[], geometry: THREE.BufferGeometry | null) {
  let byParts = partColoredGeometryCache.get(mesh);
  if (!byParts) {
    byParts = new WeakMap();
    partColoredGeometryCache.set(mesh, byParts);
  }
  byParts.set(parts, geometry);
  colourStamps.set(parts, stampOf(parts));
}

/** Colours already to hand for these very objects or this content; undefined when they still have to be worked out. */
function readyPartColors(shape: WorkplaneShape): THREE.BufferGeometry | null | undefined {
  const mesh = shape.importedMesh;
  const parts = shape.groupedShapes;
  if (!mesh || !parts?.length || mesh.triangleCount > PART_COLOR_TRIANGLE_LIMIT) return null;
  const known = partColoredGeometryCache.get(mesh);
  if (known?.has(parts) && coloursCurrent(parts)) return known.get(parts) ?? null;
  if (!loadedManifoldRuntime() && partsNeedKernel(parts)) {
    try { requestManifoldRuntime(); } catch { /* no way to load it here */ }
    return null; // the signature changes when the kernel comes, and the object is built again
  }
  const content = partColorCache.get(partColorKey(mesh, parts, partColorCache.contents, partColorEnvironment).text);
  if (content !== undefined) keepColours(mesh, parts, content);
  return content;
}

function colourTarget(shape: WorkplaneShape, holder: object, object: THREE.Object3D | null, ready: () => void, unavailable: () => void): ColourTarget {
  const mesh = shape.importedMesh!;
  const parts = shape.groupedShapes!;
  return {
    holder,
    priority: () => colourPriority(object, shape.id),
    key: () => partColorKey(mesh, parts, partColorCache.contents, partColorEnvironment),
    document: () => colourDocument(),
    prepare: () => colourInputSteps(mesh, parts),
    wrap: (output) => geometryFromOutput(getImportedMeshGeometry(mesh), output),
    deliver: (geometry) => {
      keepColours(mesh, parts, geometry);
      ready();
    },
    unavailable,
  };
}

/** How many visible bodies under `root` still wait for their part colours, and how many will not get them. */
export function pictureColourState(root: THREE.Object3D): { pending: number; failed: number } {
  let pending = 0;
  let failed = 0;
  root.traverseVisible((node) => {
    if (node.userData.partColorsUnavailable) failed += 1;
    else if (node.userData.partColorsPending) pending += 1;
  });
  return { pending, failed };
}

/** Which document is on show, as the colouring names it. */
export function partColorDocumentName() {
  return colourDocument();
}

/** A cut group's body drawn without colours asks for them; the body is built again when they come. */
function requestPartColors(shape: WorkplaneShape, body: THREE.Object3D) {
  body.userData.partColorsPending = true;
  scheduler().request(colourTarget(shape, body, body, () => {
    colourRounds.set(shape.groupedShapes!, (colourRound += 1));
    groupDisplayListeners.forEach((listener) => listener());
  }, () => {
    body.userData.partColorsUnavailable = true;
  }));
}

/** A plain group in Multicolor keeps showing its separate parts, which carry the colours, until the merged body's are there. */
function requestDisplayColours(shape: WorkplaneShape, mesh: GroupDisplayMesh) {
  const merged = { ...shape, importedMesh: mesh };
  const parts = shape.groupedShapes!;
  const earlier = displayColourHolders.get(shape.id);
  if (earlier) {
    forgetAwaited(earlier);
    scheduler().release(earlier.holder);
  }
  let awaiting = awaitingDisplayColours.get(mesh);
  if (!awaiting) awaitingDisplayColours.set(mesh, (awaiting = new WeakSet()));
  awaiting.add(parts);
  const holder = {};
  const asked = { holder, mesh, parts };
  displayColourHolders.set(shape.id, asked);
  scheduler().request(colourTarget(merged, holder, null, () => {
    forgetAwaited(asked);
    displayColourHolders.delete(shape.id);
    const entry = displayGroupMeshes.get(shape.id);
    if (entry?.mesh === mesh) entry.round = ++groupDisplayRound;
    groupDisplayListeners.forEach((listener) => listener());
  }, () => {
    forgetAwaited(asked);
    displayColourHolders.delete(shape.id);
    let failed = failedDisplayColours.get(mesh);
    if (!failed) failedDisplayColours.set(mesh, (failed = new WeakMap()));
    failed.set(parts, stampOf(parts));
    groupDisplayListeners.forEach((listener) => listener());
  }));
}

const displayColoursFailed = (mesh: GroupDisplayMesh, parts: WorkplaneShape[]) => asyncPartColors && failedDisplayColours.get(mesh)?.get(parts) === stampOf(parts);

const displayColoursOnTheWay = (mesh: GroupDisplayMesh, parts: WorkplaneShape[]) => asyncPartColors && Boolean(awaitingDisplayColours.get(mesh)?.has(parts));

/** Gives up the colours asked for by plain groups that are no longer shown. */
function releaseGoneDisplayColours(shapes: WorkplaneShape[]) {
  if (!displayColourHolders.size) return;
  const shown = new Set<string>();
  const walk = (list: WorkplaneShape[]) => list.forEach((shape) => {
    if (shape.hidden) return;
    shown.add(shape.id);
    if (shape.groupedShapes) walk(shape.groupedShapes);
  });
  walk(shapes);
  for (const [id, asked] of displayColourHolders) {
    if (shown.has(id)) continue;
    displayColourHolders.delete(id);
    forgetAwaited(asked);
    scheduler().release(asked.holder);
  }
}

/** What outside the shapes changes how a colour source looks (contentKey.ts). */
const partColorEnvironment: PartColorEnvironment = {
  get rulerInch() {
    return rulerInchScale;
  },
};

/**
 * The mesh of a group drawn as one body, with each exposed triangle coloured
 * by the source part whose surface contributes that boundary. The probe checks
 * the source surfaces near the face before using a stable geometric fallback.
 */
export function getPartColoredMeshGeometry(shape: WorkplaneShape): THREE.BufferGeometry | null {
  const mesh = shape.importedMesh;
  const parts = shape.groupedShapes;
  if (!mesh || !parts?.length || mesh.triangleCount > PART_COLOR_TRIANGLE_LIMIT) return null;
  let byParts = partColoredGeometryCache.get(mesh);
  if (!byParts) {
    byParts = new WeakMap();
    partColoredGeometryCache.set(mesh, byParts);
  }
  if (byParts.has(parts) && coloursCurrent(parts)) return byParts.get(parts) ?? null;
  // Colours wait for the kernel where a source needs it; nothing is kept meanwhile, and the signature changes when it comes.
  if (!loadedManifoldRuntime() && partsNeedKernel(parts)) {
    try { requestManifoldRuntime(); } catch { /* no way to load it here */ }
    return null;
  }
  // These objects are new here; their content may not be (a copy, a pasted object, a state come back to).
  const key = partColorKey(mesh, parts, partColorCache.contents, partColorEnvironment);
  const geometry = partColorCache.getOrCompute(key, () => buildPartColoredMeshGeometry(mesh, parts));
  byParts.set(parts, geometry);
  colourStamps.set(parts, stampOf(parts));
  return geometry;
}

export function buildPartColoredMeshGeometry(
  mesh: NonNullable<WorkplaneShape["importedMesh"]>,
  parts: WorkplaneShape[],
): THREE.BufferGeometry | null {
  // The parts in the frame of the mesh: both are stored around the group's
  // centre, standing on its lowest point.
  const solids = partColorSolids(parts, partObjects);
  if (solids.length === 0) return null;
  // The plate stands the mesh on y = 0; the parts were placed against the
  // stored positions, which may sit a hair higher or lower.
  return colorByOwnership(getImportedMeshGeometry(mesh), lowestY(mesh.positions), solids);
}

/**
 * The part colours this page has already worked out for the objects of a document (for the view), as data a worker can take
 * over. Only what is in the page's content cache now, for exactly these objects: nothing is worked out here, and an object
 * whose colours are still on their way, or that needs the kernel before it has come, gets no seed and is worked out afresh.
 */
function colourSeeds(shapes: readonly WorkplaneShape[]): ColourSeed[] {
  const seeds: ColourSeed[] = [];
  const walk = (list: readonly WorkplaneShape[], path: number[]) => list.forEach((shape, index) => {
    if (shape.hidden || shape.hole) return;
    const at = [...path, index];
    // Only a body the view colours by its parts (see the "mesh" case of createShapeObject): asking for any other would cost a key for nothing.
    if (shape.kind === "mesh" && shape.importedMesh && shape.groupedShapes?.length && !preservesEdgeTreatmentSize(shape) && groupShowsPartColors(shape)) {
      const geometry = readyPartColors(shape);
      const colors = geometry?.getAttribute("color")?.array as Float32Array | undefined;
      if (geometry && colors) {
        const split = Number(geometry.userData.splitTriangleCount ?? 0);
        const own = (name: string) => (split ? (geometry.getAttribute(name)?.array as Float32Array | undefined)?.slice() ?? null : null);
        const check = portableContent(partColorKey(shape.importedMesh, shape.groupedShapes, partColorCache.contents, partColorEnvironment));
        seeds.push({ path: at, check, output: { positions: own("position"), normals: own("normal"), colors: colors.slice(), splitTriangles: split } });
      }
    }
    if (shape.groupedShapes?.length) walk(shape.groupedShapes, at);
  });
  walk(shapes, []);
  return seeds;
}

/** In the worker: puts the seeds into its content cache, under the keys it works out for its own copies of the objects. */
function plantColourSeeds(shapes: readonly WorkplaneShape[], seeds: readonly ColourSeed[]): void {
  for (const { path, check, output } of seeds) {
    let shape: WorkplaneShape | undefined;
    let list: readonly WorkplaneShape[] | undefined = shapes;
    for (const index of path) {
      shape = list?.[index];
      list = shape?.groupedShapes;
    }
    const mesh = shape?.importedMesh;
    const parts = shape?.groupedShapes;
    if (!shape || !mesh || !parts?.length) continue;
    const key = partColorKey(mesh, parts, partColorCache.contents, partColorEnvironment);
    // Colours worked out for other content are never taken over: what stands at this place must read the same here as it did there.
    if (portableContent(key) !== check) continue;
    partColorCache.put(key, geometryFromOutput(getImportedMeshGeometry(mesh), output));
  }
}

/** The builder a document's publication is compiled with (lib/lso/compile.ts): exactly what the view draws, colours worked out now. */
export const publicationBuilder: PublicationBuilder = {
  seeds: colourSeeds,
  plant: plantColourSeeds,
  create: (shape) => createShapeObject(shape, false, undefined, false),
  dispose: (object) => disposeObject(object),
  // Without the kernel a cut body's part colours cannot be told, and paint falls on whole faces instead of its outline.
  coloursUnavailable: (shape) => !shape.hole && !loadedManifoldRuntime() && (
    Boolean(shape.paint?.length || shape.groupedShapes?.some((part) => part.paint?.length))
    || (Boolean(shape.importedMesh && shape.groupedShapes?.length) && groupShowsPartColors(shape) && partsNeedKernel(shape.groupedShapes!))
  ),
};

const partObjects: PartObjects = {
  create: (part) => {
    const outer = buildingColourSources;
    buildingColourSources = true;
    try {
      return createShapeObject(part, false, undefined, false);
    } finally {
      buildingColourSources = outer;
    }
  },
  dispose: (object) => disposeObject(object),
};

export function lowestY(positions: ArrayLike<number>) {
  let lowest = Number.POSITIVE_INFINITY;
  for (let index = 1; index < positions.length; index += 3) lowest = Math.min(lowest, positions[index]);
  return Number.isFinite(lowest) ? lowest : 0;
}

/**
 * The body drawn while its colours are on the way is a thin view of the merged mesh's geometry (the same attribute
 * objects). Building the picking tree of a geometry that has no index gives it one, in the tree's order, so a body drawn
 * straight from the merged mesh's geometry would leave that geometry indexed, and the finished body's edge lines, which
 * are read from it, would run in the tree's order and not in the mesh's own, as they do when the colours are worked out
 * before the first draw. The view takes the index instead, and its edge lines are kept apart from the mesh's.
 */
const waitingViews = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function waitingBodyGeometry(base: THREE.BufferGeometry): THREE.BufferGeometry {
  let view = waitingViews.get(base);
  if (!view) {
    view = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(base.attributes)) view.setAttribute(name, attribute);
    view.boundingBox = base.boundingBox?.clone() ?? null;
    view.boundingSphere = base.boundingSphere?.clone() ?? null;
    view.userData.cached = true;
    view.userData.waitingView = true;
    waitingViews.set(base, view);
  }
  return view;
}

export function getEdgesGeometry(shape: WorkplaneShape, geometry: THREE.BufferGeometry, threshold: number) {
  // A painted body is drawn from a mesh of its own, not the import's (paintedBodyGeometry): its edges are worked out from it.
  const importedCache = shape.importedMesh && !geometry.userData.paintColors && !geometry.userData.waitingView && !preservesEdgeTreatmentSize(shape) && !shapeHasShapeDeform(shape)
    ? getImportedMeshCache(shape.importedMesh).edges
    : null;
  let cache = importedCache ?? sharedEdgesGeometryCache.get(geometry);
  if (!cache) {
    cache = new Map<number, THREE.EdgesGeometry>();
    sharedEdgesGeometryCache.set(geometry, cache);
  }

  const cached = cache.get(threshold);
  if (cached) {
    return cached;
  }

  const edges = fastEdgesGeometry(geometry, threshold);
  edges.userData.cached = true;
  cache.set(threshold, edges);
  return edges;
}

/** Above this many line pieces a body's edges stop outlining it and start covering it. */
export const ALL_EDGE_LINES_SEGMENT_LIMIT = 1500;

/**
 * The edge lines drawn on every body: creases from 25°, but a body with a texture of small faces -
 * a thread, a knurl, a spring - would turn into a black mass of lines. For those the crease
 * angle steps up until only its real outline is left, such as the rims of the ends.
 */
export function calmEdgesGeometry(shape: WorkplaneShape, geometry: THREE.BufferGeometry) {
  let edges = getEdgesGeometry(shape, geometry, 25);
  for (const threshold of [45, 70]) {
    if (edges.getAttribute("position").count / 2 <= ALL_EDGE_LINES_SEGMENT_LIMIT) break;
    edges = getEdgesGeometry(shape, geometry, threshold);
  }
  return edges;
}

export function addTextShape(group: THREE.Group, material: THREE.MeshStandardMaterial, shape: WorkplaneShape, geometryCacheKey: string) {
  const geometry = sharedShapeGeometry(geometryCacheKey, () => textDisplayGeometry(shape));
  addMesh(group, geometry, material, shape);
}

export function createRoofGeometry(width: number, height: number, depth: number) {
  const w = width / 2;
  const d = depth / 2;
  const vertices = new Float32Array([
    -w, 0, -d, w, 0, -d, 0, height, -d,
    -w, 0, d, w, 0, d, 0, height, d,
  ]);
  const indices = [
    0, 2, 1,
    3, 4, 5,
    0, 1, 4, 0, 4, 3,
    0, 3, 5, 0, 5, 2,
    1, 2, 5, 1, 5, 4,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry.toNonIndexed();
}

export function createWedgeGeometry(width: number, height: number, depth: number) {
  const w = width / 2;
  const d = depth / 2;
  const vertices = new Float32Array([
    -w, 0, -d, w, 0, -d, w, height, -d,
    -w, 0, d, w, 0, d, w, height, d,
  ]);
  const indices = [
    0, 2, 1,
    3, 4, 5,
    0, 1, 4, 0, 4, 3,
    1, 2, 5, 1, 5, 4,
    0, 3, 5, 0, 5, 2,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry.toNonIndexed();
}

export function createTorusGeometry(width: number, height: number, depth: number, shape: Pick<WorkplaneShape, "sides" | "steps" | "torusTubeRatio">) {
  const { tubeRadius, majorRadius, outerDiameter, verticalScale } = torusRadii(width, depth, height, torusTubeRatio({ ...shape, width, depth, height }));
  const { ringSides, tubeSteps } = torusTessellation(shape, width, depth, height);
  const geometry = new THREE.TorusGeometry(majorRadius, tubeRadius, tubeSteps, ringSides);
  geometry.rotateX(Math.PI / 2);
  geometry.scale(width / outerDiameter, verticalScale, depth / outerDiameter);
  return geometry.toNonIndexed();
}

export function createHollowCylinderGeometry(width: number, height: number, depth: number, thickness: number, segments = 96) {
  const outerX = width / 2;
  const outerZ = depth / 2;
  const safeThickness = clamp(thickness, 0.1, Math.max(0.1, Math.min(outerX, outerZ) - 0.1));
  const innerX = Math.max(0.1, outerX - safeThickness);
  const innerZ = Math.max(0.1, outerZ - safeThickness);
  const count = Math.max(12, Math.round(segments));
  const positions: number[] = [];
  const point = (rx: number, rz: number, y: number, index: number): [number, number, number] => {
    const angle = (index / count) * Math.PI * 2;
    return [Math.cos(angle) * rx, y, Math.sin(angle) * rz];
  };
  const addTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => positions.push(...a, ...b, ...c);
  const addQuad = (a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number]) => {
    addTri(a, b, c);
    addTri(a, c, d);
  };

  for (let index = 0; index < count; index += 1) {
    const next = index + 1;
    const ob0 = point(outerX, outerZ, 0, index);
    const ob1 = point(outerX, outerZ, 0, next);
    const ot0 = point(outerX, outerZ, height, index);
    const ot1 = point(outerX, outerZ, height, next);
    const ib0 = point(innerX, innerZ, 0, index);
    const ib1 = point(innerX, innerZ, 0, next);
    const it0 = point(innerX, innerZ, height, index);
    const it1 = point(innerX, innerZ, height, next);

    addQuad(ob0, ot0, ot1, ob1);
    addQuad(ib1, it1, it0, ib0);
    addQuad(ot0, it0, it1, ot1);
    addQuad(ob0, ob1, ib1, ib0);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export function createRoundRoofGeometry(width: number, height: number, depth: number, sides = 64) {
  const radius = width / 2;
  const segments = Math.max(4, Math.round(sides));
  const shape = new THREE.Shape();
  shape.moveTo(-radius, 0);
  shape.absarc(0, 0, radius, Math.PI, 0, true);
  shape.lineTo(-radius, 0);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1, curveSegments: segments });
  geometry.translate(0, 0, -depth / 2);
  geometry.scale(1, height / Math.max(0.001, radius), 1);
  return geometry.toNonIndexed();
}

export function createHalfSphereGeometry(width: number, height: number, depth: number, steps = 32) {
  const lon = Math.max(8, Math.round(steps) * 2);
  const lat = Math.max(4, Math.round(steps / 2));
  const rx = width / 2;
  const rz = depth / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const point = (latIndex: number, lonIndex: number): [number, number, number] => {
    const theta = (latIndex / lat) * (Math.PI / 2);
    const phi = ((lonIndex % lon) / lon) * Math.PI * 2;
    const ring = Math.sin(theta);
    return [Math.cos(phi) * rx * ring, Math.cos(theta) * height, Math.sin(phi) * rz * ring];
  };
  const normal = ([x, y, z]: [number, number, number]): [number, number, number] => {
    const vector = new THREE.Vector3(x / Math.max(0.001, rx * rx), y / Math.max(0.001, height * height), z / Math.max(0.001, rz * rz)).normalize();
    return [vector.x, vector.y, vector.z];
  };
  const addTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(...a, ...b, ...c);
    normals.push(...normal(a), ...normal(b), ...normal(c));
  };
  const addCapTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(...a, ...b, ...c);
    normals.push(0, -1, 0, 0, -1, 0, 0, -1, 0);
  };

  const top: [number, number, number] = [0, height, 0];
  for (let xStep = 0; xStep < lon; xStep += 1) {
    addTri(top, point(1, xStep + 1), point(1, xStep));
  }

  for (let yStep = 1; yStep < lat; yStep += 1) {
    for (let xStep = 0; xStep < lon; xStep += 1) {
      const next = xStep + 1;
      const a = point(yStep, xStep);
      const b = point(yStep, next);
      const c = point(yStep + 1, next);
      const d = point(yStep + 1, xStep);
      addTri(a, c, d);
      addTri(a, b, c);
    }
  }

  const capY = 0;
  const bottomCenter: [number, number, number] = [0, capY, 0];
  const capPoint = (lonIndex: number): [number, number, number] => {
    const phi = ((lonIndex % lon) / lon) * Math.PI * 2;
    return [Math.cos(phi) * rx, capY, Math.sin(phi) * rz];
  };
  for (let xStep = 0; xStep < lon; xStep += 1) {
    addCapTri(bottomCenter, capPoint(xStep), capPoint(xStep + 1));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}


export function darkenHex(hex: string, amount: number) {
  const clean = hex.replace("#", "");
  const value = Number.parseInt(clean.length === 3 ? clean.split("").map((char) => char + char).join("") : clean, 16);
  const r = Math.max(0, Math.floor(((value >> 16) & 255) * (1 - amount)));
  const g = Math.max(0, Math.floor(((value >> 8) & 255) * (1 - amount)));
  const b = Math.max(0, Math.floor((value & 255) * (1 - amount)));
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}
