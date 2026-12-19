/**
 * Copy Position / Paste Position (0.5.4): the text form of an object's position, as plain text so it also pastes usefully outside the app. Always millimetres (unit-independent between
 * documents), whatever the document displays: `X 12.5 mm, Y -3 mm, Z 0 mm`. The numbers are the Inspector's Position X, Y, Z as it shows them (centre or edge mode as set).
 */
export type PositionXyz = { x: number; y: number; z: number };

const MAX_ABS_MM = 1_000_000;
const TO_MM: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, '"': 25.4 };

/** Up to four decimals, trailing zeros trimmed, `.` as the decimal point, no grouping; never "-0". */
export function formatPositionNumber(value: number): string {
  const rounded = Math.round(value * 1e4) / 1e4;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

export function formatPositionText(position: PositionXyz): string {
  return `X ${formatPositionNumber(position.x)} mm, Y ${formatPositionNumber(position.y)} mm, Z ${formatPositionNumber(position.z)} mm`;
}

export type PositionParse = { ok: true; position: PositionXyz } | { ok: false; reason: "not-a-position" | "object-copy" | "out-of-range" };

const ENTRY = /(?:([xyz])\s*[:=]?\s*)?([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|m|in|")?(?![a-z0-9.])/gi;

/**
 * Exactly three finite numbers, in X, Y, Z order or labelled X, Y, Z in any order (all three labelled, or none); separators are commas, semicolons, tabs, spaces or line breaks; each number may
 * carry a unit (mm, cm, m, in, or the inch mark), converted to millimetres; a number without a unit is millimetres. A copied Layerling object is not a position.
 */
export function parsePositionText(text: string): PositionParse {
  const trimmed = text.trim();
  if (trimmed.startsWith("LAYERLING/")) return { ok: false, reason: "object-copy" };
  if (trimmed.length === 0 || trimmed.length > 200) return { ok: false, reason: "not-a-position" };
  const entries = [...trimmed.matchAll(ENTRY)];
  if (entries.length !== 3) return { ok: false, reason: "not-a-position" };
  // Nothing but separators may lie between and around the entries.
  const rest = entries.reduce((remaining, entry) => remaining.replace(entry[0], " "), trimmed).replace(/[\s,;:]/g, "");
  if (rest.length > 0) return { ok: false, reason: "not-a-position" };
  const labels = entries.map((entry) => entry[1]?.toLowerCase() ?? null);
  const labelled = labels.filter((label) => label !== null).length;
  if (labelled !== 0 && (labelled !== 3 || new Set(labels).size !== 3)) return { ok: false, reason: "not-a-position" };
  const values = entries.map((entry) => {
    const unit = (entry[3] ?? "mm").toLowerCase();
    // Rounded to a millionth of a millimetre only to drop the noise of a unit conversion (3 x 25.4).
    return Math.round(Number(entry[2]) * (TO_MM[unit] ?? 1) * 1e6) / 1e6;
  });
  if (!values.every((value) => Number.isFinite(value))) return { ok: false, reason: "not-a-position" };
  if (values.some((value) => Math.abs(value) > MAX_ABS_MM)) return { ok: false, reason: "out-of-range" };
  const at = (axis: "x" | "y" | "z") => (labelled === 3 ? values[labels.indexOf(axis)] : values[["x", "y", "z"].indexOf(axis)]);
  return { ok: true, position: { x: at("x"), y: at("y"), z: at("z") } };
}

export const POSITION_REFUSALS: Record<"not-a-position" | "object-copy" | "out-of-range", string> = {
  "not-a-position": "The clipboard does not hold a position. Use Copy Position first.",
  "object-copy": "The clipboard holds copied objects, not a position. Use Copy Position first.",
  "out-of-range": "That position is too far from the origin to use.",
};
