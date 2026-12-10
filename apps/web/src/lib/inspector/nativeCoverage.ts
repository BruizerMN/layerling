import { qrCodeOf } from "@/lib/editorQrCode";
import { sbcBoardOf } from "@/lib/editorSbcBoard";
import { isReferenceImage } from "@/lib/referenceImage";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Which part of the Object Inspector the native Inspector covers while the development gate is on (Option C, engineering-only migration; Build 0147, Package A).
 * Every kind of the library and every group is native in its properties, position, rotation and general rows. The specialized CARDS are Stage 4 content:
 * a native context carries a notice naming the ones its object has, and an object whose card IS its content keeps the page's own Inspector.
 * TRANSITIONAL (register T11): this file and its notices go away when the cards are native (Stage 4) and the gate is retired (Stage 5).
 */
export const NATIVE_TIER1_KINDS: readonly string[] = ["box", "roundedBox", "cylinder", "slot", "ellipse", "polygon", "sphere", "cone", "pyramid", "wedge", "roundRoof", "halfSphere", "paraboloid", "curvedCone", "torus", "sector", "tube", "teardrop", "port", "finishingWasher", "spring", "hirth", "pulley", "knurl", "dovetail", "screwBoss", "rib", "star", "heart", "crescent", "ruler", "roof", "ring", "mesh"];
export const NATIVE_TIER2_KINDS: readonly string[] = ["gridfinity", "vase", "loft", "text", "hinge", "thread", "counterbore", "countersink", "snapFit", "doubleCountersink", "gear", "bentTube"];
export const UNIVERSAL_CARDS: readonly string[] = ["Surface texture", "Wrap around a cylinder", "Text block"];
const KIND_CARDS: Record<string, string> = { gridfinity: "Compartments", bentTube: "Segments", text: "Name list", vase: "Draw profile" };

/** Objects whose own card is what they are for: until that card is native, the page's Inspector shows them. */
export function keepsPageInspector(shape: WorkplaneShape): boolean {
  return Boolean(qrCodeOf(shape) || sbcBoardOf(shape) || isReferenceImage(shape) || shape.layeredIcon || shape.layeredText);
}

/** Whether the native Inspector presents this object while the gate is on. One owner per context, no hybrid hosting. */
export function nativeObjectSupported(shape: WorkplaneShape | undefined): boolean {
  if (!shape || keepsPageInspector(shape)) return false;
  return Boolean(shape.groupedShapes?.length) || NATIVE_TIER1_KINDS.includes(shape.kind) || NATIVE_TIER2_KINDS.includes(shape.kind);
}

/** What this object has that the native Inspector does not show yet (engineering placeholders; English). */
export function objectNotices(shape: WorkplaneShape): string[] {
  const own = shape.groupedShapes?.length ? undefined : KIND_CARDS[shape.kind];
  const cards = [...(own ? [own] : []), ...UNIVERSAL_CARDS];
  const out: string[] = [`Not yet native (use the web Inspector): ${cards.join(", ")}.`];
  if (shape.groupedShapes?.length) out.push("Group hole diameters are not native yet.");
  return out;
}
