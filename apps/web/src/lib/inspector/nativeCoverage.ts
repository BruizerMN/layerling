import type { WorkplaneShape } from "@/types/layerling";

/**
 * Build 0147 (Native Inspector, Stage 2): which part of the Object Inspector the native Inspector covers while the development gate is on (Option C, engineering-only migration).
 * Step 0 (docs/NATIVE-INSPECTOR-STAGE2-STEP0.md): every kind shows three universal cards (Surface texture, Wrap around a cylinder, Text block) that are Stage 4 content, so a native
 * object context always carries a notice saying what is not native yet. Tier 1 (34 kinds, at most 8 default rows and no kind card) is Stage 2; Tier 2 (12 kinds) is Stage 3.
 * TRANSITIONAL (register T11): this file and its notices go away when the cards are native (Stage 4) and the gate is retired (Stage 5).
 */
export const NATIVE_TIER1_KINDS: readonly string[] = ["box", "roundedBox", "cylinder", "slot", "ellipse", "polygon", "sphere", "cone", "pyramid", "wedge", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus", "sector", "tube", "teardrop", "port", "finishingWasher", "spring", "hirth", "pulley", "knurl", "dovetail", "screwBoss", "rib", "star", "heart", "crescent", "ruler", "roof", "ring", "mesh"];
export const UNIVERSAL_CARDS: readonly string[] = ["Surface texture", "Wrap around a cylinder", "Text block"];

/** Whether the native Inspector presents this object while the gate is on. Anything else (Tier 2 kinds, groups, bundles, kinds the census did not cover) KEEPS the page's own Inspector: one owner per context, no hybrid hosting. */
export function nativeObjectSupported(shape: WorkplaneShape | undefined): boolean {
  return Boolean(shape) && NATIVE_TIER1_KINDS.includes(shape!.kind) && !shape!.groupedShapes?.length;
}

/** What this object has that the native Inspector does not show yet (engineering placeholders; English). */
export function objectNotices(shape: WorkplaneShape): string[] {
  const out: string[] = [];
  out.push(`Not yet native (use the web Inspector): ${UNIVERSAL_CARDS.join(", ")}.`);
  if (!NATIVE_TIER1_KINDS.includes(shape.kind)) out.push("This kind's own settings are not all native yet (Stage 3).");
  if (shape.groupedShapes?.length) out.push("Group hole diameters, hull options and bundle controls are not native yet.");
  return out;
}
