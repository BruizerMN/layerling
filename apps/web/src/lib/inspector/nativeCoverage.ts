import type { WorkplaneShape } from "@/types/layerling";

/**
 * Which part of the Object Inspector the native Inspector covers while the development gate is on (Option C, engineering-only migration; Build 0147, Package A).
 * Every kind of the library and every group is native in its properties, position, rotation and general rows. The specialized CARDS are Stage 4 content:
 * a native context carries a notice naming the ones its object has, and an object whose card IS its content keeps the page's own Inspector.
 * TRANSITIONAL (register T11): this file and its notices go away when the cards are native (Stage 4) and the gate is retired (Stage 5).
 */
export const NATIVE_TIER1_KINDS: readonly string[] = ["box", "roundedBox", "cylinder", "slot", "ellipse", "polygon", "sphere", "cone", "pyramid", "wedge", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus", "sector", "tube", "teardrop", "port", "finishingWasher", "spring", "hirth", "pulley", "knurl", "dovetail", "screwBoss", "rib", "star", "heart", "crescent", "ruler", "roof", "ring", "mesh"];
export const NATIVE_TIER2_KINDS: readonly string[] = ["gridfinity", "vase", "loft", "text", "hinge", "thread", "counterbore", "countersink", "snapFit", "doubleCountersink", "gear", "bentTube"];
/** Whether the native Inspector presents this object while the gate is on. One owner per context, no hybrid hosting. */
export function nativeObjectSupported(shape: WorkplaneShape | undefined): boolean {
  if (!shape) return false;
  return Boolean(shape.groupedShapes?.length) || NATIVE_TIER1_KINDS.includes(shape.kind) || NATIVE_TIER2_KINDS.includes(shape.kind);
}

/** What this object has that the native Inspector does not show: nothing since Package B (the host's notice line stays empty). */
export function objectNotices(_shape: WorkplaneShape): string[] {
  return [];
}
