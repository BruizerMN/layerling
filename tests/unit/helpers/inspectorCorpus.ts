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
  return out;
}

