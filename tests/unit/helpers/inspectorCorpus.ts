import { readFileSync } from "node:fs";
import path from "node:path";
import { libraryShapeAssets, makeShapeFromAsset, sceneShape, shapeAssetDefaultDimensions } from "@/lib/shapeCatalog";
import type { WorkplaneShape } from "@/types/layerling";

/** The fixed corpus of the Inspector golden capture and of every implementation compared with it (Build 0147). */
export const TIER1 = ["box", "roundedBox", "cylinder", "slot", "ellipse", "polygon", "sphere", "cone", "pyramid", "wedge", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus", "sector", "tube", "teardrop", "port", "finishingWasher", "spring", "hirth", "pulley", "knurl", "dovetail", "screwBoss", "rib", "star", "heart", "crescent", "ruler", "roof", "ring", "mesh"];

export interface Scenario { id: string; shape: WorkplaneShape; canSeparateParts?: boolean; group?: boolean; /** Inspector card states saved in the page (the "measure from the edges" preference). */ cards?: Record<string, boolean> }

export function makeShape(kind: string, over: Partial<WorkplaneShape> = {}): WorkplaneShape {
  const asset: any = libraryShapeAssets.find((a: any) => a.kind === kind);
  let shape: any;
  try { shape = asset ? makeShapeFromAsset({ ...asset }) : sceneShape({ name: kind, kind, color: "#888888", ...shapeAssetDefaultDimensions(kind as any) } as any); } catch { shape = sceneShape({ name: kind, kind, color: "#888888", ...shapeAssetDefaultDimensions(kind as any) } as any); }
  return { ...shape, id: `gold-${kind}`, ...over } as WorkplaneShape;
}

export function corpus(): Scenario[] {
  const out: Scenario[] = TIER1.map((kind) => ({ id: kind, shape: makeShape(kind) }));
  for (const kind of ["box", "cylinder", "roundedBox", "cone", "ring", "star"]) out.push({ id: `${kind}:hole`, shape: makeShape(kind, { hole: true }) });
  out.push({ id: "box:locked", shape: makeShape("box", { locked: true }) });
  out.push({ id: "box:shapeLocked", shape: makeShape("box", { shapeLocked: true }) });
  out.push({ id: "box:hidden-transparent", shape: makeShape("box", { hidden: true, transparent: true }) });
  out.push({ id: "box:taper", shape: makeShape("box", { taperTopWidth: 10, taperTopDepth: 12 } as any) });
  out.push({ id: "box:slope", shape: makeShape("box", { slopeEnd: 5, slopeSide: "right" } as any) });
  out.push({ id: "box:edge", shape: makeShape("box"), cards: { positionAtEdge: true } });
  out.push({ id: "roundedBox:edge", shape: makeShape("roundedBox"), cards: { positionAtEdge: true } });
  const a = makeShape("box"), b = makeShape("cylinder");
  out.push({ id: "group:two", shape: makeShape("box", { groupedShapes: [a, b] } as any), canSeparateParts: true, group: true });
  out.push({ id: "group:keepParts", shape: makeShape("box", { groupedShapes: [a, b], groupResize: "keepParts" } as any), canSeparateParts: true, group: true });
  // Conditional rows (Build 0149): one state per Tier 1 kind and per distinct set of rows its settings can reveal or hide; found by driving every setting once.
  out.push({ id: "roundedBox:cornerSeparate=true", shape: makeShape("roundedBox", {"cornerFillets": [5, 5, 5, 5]} as any) });
  out.push({ id: "roundedBox:endsSeparate=true", shape: makeShape("roundedBox", {"bottomFillet": 0} as any) });
  out.push({ id: "polygon:sides=24", shape: makeShape("polygon", {"width": 20, "sides": 24} as any) });
  out.push({ id: "tube:topLength=480", shape: makeShape("tube", {"taperTopDepth": 480, "taperTopWidth": 20} as any) });
  out.push({ id: "spring:springForm=flat", shape: makeShape("spring", {"size": 60, "width": 60, "depth": 16, "height": 4, "springTurns": 4, "springWire": 2, "springForm": "flat"} as any) });
  out.push({ id: "hirth:hirthProfile=saw", shape: makeShape("hirth", {"hirthSteepFlank": 90} as any) });
  out.push({ id: "pulley:pulleyFlange=0", shape: makeShape("pulley", {"size": 12.224395447351629, "width": 12.224395447351629, "depth": 12.224395447351629, "height": 13, "pulleyFlange": 0} as any) });
  out.push({ id: "pulley:pulleyHubHeight=0", shape: makeShape("pulley", {"height": 9, "pulleyHubHeight": 0} as any) });
  out.push({ id: "knurl:knurlPattern=diamond", shape: makeShape("knurl", {"knurlPattern": "diamond"} as any) });
  out.push({ id: "screwBoss:screwBossFastener=custom", shape: makeShape("screwBoss", {"screwBossFastener": "custom"} as any) });
  out.push({ id: "screwBoss:screwBossGussets=6", shape: makeShape("screwBoss", {"width": 14, "depth": 14, "screwBossGussets": 6} as any) });
  out.push({ id: "rib:ribStyle=gusset", shape: makeShape("rib", {"width": 10, "height": 10, "ribStyle": "gusset"} as any) });
  out.push({ id: "rib:ribFoot=true", shape: makeShape("rib", {"depth": 4.8, "ribFoot": true, "ribThickness": 1.6} as any) });
  out.push({ id: "ring:topLength=480", shape: makeShape("ring", {"taperTopWidth": 22, "taperTopDepth": 480} as any) });
  return out;
}


/** Package A: the Tier 2 states, as captured with the slider golden (stage3-067197eb3.json), so they cannot drift with the code under test. */
export function corpusTier2(): Scenario[] {
  const golden = JSON.parse(readFileSync(path.resolve(__dirname, "../../golden/inspector/stage3-067197eb3.json"), "utf8"));
  const kinds = ["gridfinity", "vase", "loft", "text", "hinge", "thread", "counterbore", "countersink", "snapFit", "doubleCountersink", "gear", "bentTube"];
  const states: Scenario[] = golden.scenarios.filter((s: any) => kinds.includes(s.shape.kind)).map((s: any) => ({ id: s.id, shape: s.shape }));
  // The loft middle sections appear with a number, which the state search does not drive.
  const loft = states.find((s) => s.id === "loft")!.shape;
  const middle = { at: 0.5, outline: "round", width: 24, depth: 24, corner: 0, sides: 6, offsetX: 0, offsetZ: 0 };
  states.push({ id: "loft:sections=2", shape: { ...loft, loftSections: [{ ...middle, at: 0.33 }, { ...middle, at: 0.66, outline: "polygon" }] } as any });
  return states;
}
