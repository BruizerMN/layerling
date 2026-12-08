import { buildHoneycombHoles, normalizeHoneycombCellSize, normalizeHoneycombFrameWidth, normalizeHoneycombWallThickness } from "@/lib/honeycombGeometry";
import { honeycombReplacementParts } from "@/lib/honeycombMigration";
import { createLocalId } from "@/lib/localIds";
import { shapeDepth, shapeWidth } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * THE LEGACY HONEYCOMB UPGRADE (P18, decision 2: option a). A representation upgrade is not a modeling edit: it may reach a LOCKED honeycomb, but only when it
 * FAITHFULLY preserves the object. Fidelity outranks conversion: a honeycomb whose geometry or metadata the hole-pattern form cannot reproduce exactly is KEPT
 * as it is (it still opens, draws and exports as a legacy shape), and the editor says so.
 *
 * Why a new placement: the hole-pattern tool CENTRES its grid on the face, while the legacy honeycomb's lattice starts at the plate's middle and also cuts
 * half cells at the side frames. Measured on 0161 (`honeycombUpgrade.test.ts`): the tool's cells matched the legacy cells in none of the sampled honeycombs,
 * and their number differed in most. So the upgrade puts each hexagonal hole EXACTLY where the legacy cell is (same size, same orientation), and then checks
 * the result independently against the legacy geometry before anything is written.
 *
 * Kept (not converted), each with a reason the editor reports:
 *  - "halfCells":   the legacy pattern has half cells at the frame (a hexagonal hole cannot make them);
 *  - "orientation": tilted, mirrored or turned (the group's frame would not carry the turn as the honeycomb did: its size and rotation would change);
 *  - "metadata":    the honeycomb carries something the group would not (paint, a texture, edge treatments, formulas...);
 *  - "noCells":     no cell fits (the hole pattern makes nothing);
 *  - "unverified":  the independent check failed (a defect: the original is kept).
 *  - "changed":     (L1-5 part 2) the honeycomb was edited while its upgrade was built: it stays as the person left it.
 */
export type HoneycombKeptReason = "halfCells" | "orientation" | "metadata" | "noCells" | "unverified" | "changed";

/** What the honeycomb itself is, and what the upgrade carries over to the group. Any other field with a value keeps the honeycomb ("metadata"). */
const GEOMETRY_KEYS = new Set(["id", "kind", "x", "z", "elevation", "size", "width", "depth", "height", "rotation", "rotationX", "rotationZ", "mirrorX", "mirrorY", "mirrorZ", "honeycombCellSize", "honeycombWallThickness", "honeycombFrameWidth", "hole"]);
/** Carried to the group unchanged: identity, appearance and state (P18: identity, appearance, lock state, visibility). */
export const HONEYCOMB_CARRIED_KEYS = ["name", "color", "locked", "shapeLocked", "hidden", "transparent"] as const;
const CARRIED = new Set<string>(HONEYCOMB_CARRIED_KEYS);

const EPS = 1e-4;
const near = (a: number, b: number, eps = EPS) => Math.abs(a - b) <= eps;
const blank = (value: unknown) => value === undefined || value === null || value === false || value === 0 || value === "";

/** The legacy cells, in the honeycomb's own frame (X across, Z along the depth): full hexagons' centres, and how many half cells there are. */
export function legacyHoneycombCells(shape: WorkplaneShape) {
  const width = shapeWidth(shape);
  const depth = shapeDepth(shape);
  const holes = buildHoneycombHoles(width, depth, normalizeHoneycombCellSize(shape.honeycombCellSize), normalizeHoneycombWallThickness(shape.honeycombWallThickness), normalizeHoneycombFrameWidth(shape.honeycombFrameWidth));
  const full = holes.filter((hole) => hole.length === 6).map((hole) => ({ x: hole.reduce((sum, point) => sum + point.x, 0) / 6, z: hole.reduce((sum, point) => sum + point.y, 0) / 6 }));
  return { full, half: holes.length - full.length };
}

/** Why this honeycomb cannot be upgraded faithfully, judged from the honeycomb alone; null when it can be tried. */
export function honeycombKeptBefore(shape: WorkplaneShape): HoneycombKeptReason | null {
  if (shape.rotationX || shape.rotationZ || shape.mirrorX || shape.mirrorY || shape.mirrorZ || !near((shape.rotation ?? 0) % 360, 0)) return "orientation";
  for (const [key, value] of Object.entries(shape)) {
    if (GEOMETRY_KEYS.has(key) || CARRIED.has(key)) continue;
    if (!blank(value)) return "metadata";
  }
  const cells = legacyHoneycombCells(shape);
  if (cells.half > 0) return "halfCells";
  if (cells.full.length === 0) return "noCells";
  return null;
}

/**
 * The parts of a FAITHFUL upgrade: the box, and one hexagonal hole at each legacy cell (the hole-pattern tool's own hole, moved to the cell), or why the
 * honeycomb is kept. The parts are then checked by `honeycombPartsFaithful`, independently of how they were made.
 */
export function faithfulHoneycombParts(shape: WorkplaneShape): { body: WorkplaneShape; holes: WorkplaneShape[] } | { kept: HoneycombKeptReason } {
  if (shape.kind !== "honeycomb" || shape.hole) return { kept: "metadata" };
  const before = honeycombKeptBefore(shape);
  if (before) return { kept: before };
  const made = honeycombReplacementParts(shape);
  if (!made || made.holes.length === 0) return { kept: "noCells" };
  const template = made.holes[0];
  const cells = legacyHoneycombCells(shape);
  // Not turned (checked above): the honeycomb's frame is the world's, moved to its middle.
  const holes = cells.full.map((cell, index) => ({ ...template, id: createLocalId("polygon"), name: `${shape.name} ${index + 1}`, x: Math.round((shape.x + cell.x) * 1e6) / 1e6, z: Math.round((shape.z + cell.z) * 1e6) / 1e6 }));
  const parts = { body: made.body, holes };
  return honeycombPartsFaithful(shape, parts) ? parts : { kept: "unverified" };
}

/**
 * The independent check: the parts make exactly the legacy honeycomb. The box has the honeycomb's place and size; every hole is a hexagon of the legacy cell
 * (across the flats the cell size, corners along the depth), right through the plate, and the holes stand exactly on the legacy cells, one each.
 */
export function honeycombPartsFaithful(shape: WorkplaneShape, parts: { body: WorkplaneShape; holes: readonly WorkplaneShape[] }): boolean {
  const { body, holes } = parts;
  const width = shapeWidth(shape);
  const depth = shapeDepth(shape);
  const elevation = shape.elevation ?? 0;
  if (body.kind !== "box" || body.hole || !near(body.x, shape.x) || !near(body.z, shape.z) || !near(body.elevation ?? 0, elevation)) return false;
  if (!near(shapeWidth(body), width) || !near(shapeDepth(body), depth) || !near(body.height, shape.height) || !near(body.rotation ?? 0, 0) || body.rotationX || body.rotationZ) return false;
  const cell = normalizeHoneycombCellSize(shape.honeycombCellSize);
  const cells = legacyHoneycombCells(shape);
  if (cells.half > 0 || cells.full.length !== holes.length) return false;
  const unmatched = cells.full.map((entry) => ({ x: shape.x + entry.x, z: shape.z + entry.z }));
  for (const hole of holes) {
    if (hole.kind !== "polygon" || !hole.hole || hole.sides !== 6 || !near(hole.rotation ?? 0, 0) || hole.rotationX || hole.rotationZ) return false;
    if (!near(shapeWidth(hole), cell) || !near(shapeDepth(hole), (cell * 2) / Math.sqrt(3))) return false;
    // right through: from below the plate's underside to above its top
    if ((hole.elevation ?? 0) > elevation + EPS || (hole.elevation ?? 0) + hole.height < elevation + shape.height - EPS) return false;
    const at = unmatched.findIndex((entry) => near(entry.x, hole.x, 1e-3) && near(entry.z, hole.z, 1e-3));
    if (at < 0) return false;
    unmatched.splice(at, 1);
  }
  return unmatched.length === 0;
}

/** The upgraded object: the built group under the honeycomb's id, with what is carried over (identity, appearance, locks, visibility). */
export function upgradedHoneycomb(shape: WorkplaneShape, group: WorkplaneShape): WorkplaneShape {
  const carried: Partial<WorkplaneShape> = {};
  for (const key of HONEYCOMB_CARRIED_KEYS) if (shape[key] !== undefined) (carried as Record<string, unknown>)[key] = shape[key];
  return { ...group, ...carried, id: shape.id, groupOperation: "group" };
}

/**
 * The upgrade's own check of the WRITTEN object against the honeycomb (the command rules call it for a declared upgrade): same id, the carried fields
 * unchanged, a group in the honeycomb's place and size. What it does not repeat is the cell check (made before the group was built from these parts).
 */
export function honeycombUpgradeHolds(before: WorkplaneShape, after: WorkplaneShape): boolean {
  if (before.kind !== "honeycomb" || before.hole || !after.groupedShapes?.length || after.id !== before.id) return false;
  for (const key of HONEYCOMB_CARRIED_KEYS) if (!(before[key] === after[key] || (blank(before[key]) && blank(after[key])))) return false;
  return near(after.x, before.x, 1e-3) && near(after.z, before.z, 1e-3) && near(after.elevation ?? 0, before.elevation ?? 0, 1e-3)
    && near(shapeWidth(after), shapeWidth(before), 1e-3) && near(shapeDepth(after), shapeDepth(before), 1e-3) && near(after.height, before.height, 1e-3)
    && near(after.rotation ?? 0, 0) && !after.rotationX && !after.rotationZ;
}
