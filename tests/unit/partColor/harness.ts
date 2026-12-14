/** Shared pieces of the Multicolor tests: a fresh computation, bit-exact comparison, equivalences, mutations and test groups. */
import { buildPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { groupShowsPartColors } from "@/lib/groupColors";
import { canonicalizeShape, cloneWorkplaneShapeTreeWithFreshIds } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";
import { primitive, TRIANGLE_LIMIT } from "../groupIntegrity/support";

export type Mesh = NonNullable<WorkplaneShape["importedMesh"]>;
export type Input = { mesh: Mesh; parts: WorkplaneShape[] };
export type Colouring = { position: Float32Array; normal: Float32Array | null; color: Float32Array } | null;

type Geometry = ReturnType<typeof buildPartColoredMeshGeometry>;
export const snapshot = (geometry: Geometry): Colouring =>
  geometry && {
    position: Float32Array.from(geometry.getAttribute("position").array),
    normal: geometry.getAttribute("normal") ? Float32Array.from(geometry.getAttribute("normal").array) : null,
    color: Float32Array.from(geometry.getAttribute("color").array),
  };

/** One computation with no cache. */
export const compute = (input: Input): Colouring => snapshot(buildPartColoredMeshGeometry(input.mesh, input.parts));

/**
 * Bit-for-bit equality (NaN-safe): null when equal, else where they first differ. `zeroSign: "ignored"` takes -0 and 0
 * as equal, for answers the cache may give across that difference.
 */
export function difference(a: Colouring, b: Colouring, zeroSign: "kept" | "ignored" = "kept"): string | null {
  if (!a || !b) return a === b ? null : "one result is empty";
  for (const name of ["position", "normal", "color"] as const) {
    const x = a[name];
    const y = b[name];
    if (!x || !y) {
      if (x !== y) return `${name}: present in one only`;
      continue;
    }
    if (x.length !== y.length) return `${name}: length ${x.length} and ${y.length}`;
    const u = new Uint32Array(x.buffer, x.byteOffset, x.length);
    const v = new Uint32Array(y.buffer, y.byteOffset, y.length);
    for (let index = 0; index < u.length; index += 1) if (u[index] !== v[index] && !(zeroSign === "ignored" && x[index] === y[index])) return `${name}[${index}]: ${x[index]} and ${y[index]}`;
  }
  return null;
}

/** Every number zero in a value, at any depth, with the sign given. */
export function zeros<T>(value: T, sign: 1 | -1): T {
  if (typeof value === "number") return (value === 0 ? 0 * sign : value) as T;
  if (Array.isArray(value)) return value.map((entry) => zeros(entry, sign)) as T;
  if (ArrayBuffer.isView(value)) return (value as unknown as Float32Array).map((entry) => (entry === 0 ? 0 * sign : entry)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, zeros(entry, sign)])) as T;
  return value;
}

export const equivalences: { name: string; make: (input: Input) => Input }[] = [
  { name: "same objects", make: (input) => input },
  { name: "deep copy", make: (input) => structuredClone(input) },
  { name: "fresh ids, as Duplicate and Paste give", make: ({ mesh, parts }) => ({ mesh, parts: parts.map((part) => cloneWorkplaneShapeTreeWithFreshIds(part, "copy")) }) },
  { name: "canonical form", make: ({ mesh, parts }) => ({ mesh, parts: parts.map(canonicalizeShape) }) },
  { name: "through JSON, as the system clipboard carries it", make: (input) => JSON.parse(JSON.stringify(input)) as Input },
  { name: "every zero negative", make: (input) => zeros(input, -1) },
];

type Path = number[];
const nodes = (parts: WorkplaneShape[], path: Path = []): { path: Path; shape: WorkplaneShape }[] =>
  parts.flatMap((shape, index) => [{ path: [...path, index], shape }, ...(shape.groupedShapes ? nodes(shape.groupedShapes, [...path, index]) : [])]);
const replaceAt = (parts: WorkplaneShape[], path: Path, change: (shape: WorkplaneShape) => WorkplaneShape): WorkplaneShape[] => {
  const [first, ...rest] = path;
  return parts.map((part, index) => (index !== first ? part : rest.length ? { ...part, groupedShapes: replaceAt(part.groupedShapes!, rest, change) } : change(part)));
};
/** The solid, visible leaves the colouring reads. */
const sources = (parts: WorkplaneShape[], path: Path = []): { path: Path; shape: WorkplaneShape }[] =>
  parts.flatMap((shape, index) => (shape.hole || shape.hidden ? [] : shape.groupedShapes?.length ? sources(shape.groupedShapes, [...path, index]) : [{ path: [...path, index], shape }]));
const nestedMulticolour = (parts: WorkplaneShape[]) =>
  nodes(parts).filter(({ shape }) => shape.groupedShapes?.length && !shape.hole && !shape.hidden && shape.groupOperation !== "bundle" && groupShowsPartColors(shape));

export function mutations(seed: number): { name: string; make: (input: Input) => Input | null }[] {
  const pick = <T>(list: T[]) => (list.length ? list[seed % list.length] : null);
  const on = (choose: (parts: WorkplaneShape[]) => { path: Path }[], change: (shape: WorkplaneShape) => WorkplaneShape) => ({ mesh, parts }: Input) => {
    const target = pick(choose(parts));
    return target ? { mesh, parts: replaceAt(parts, target.path, change) } : null;
  };
  return [
    { name: "recolour one source", make: on(sources, (s) => ({ ...s, color: s.color === "#13579b" ? "#fedcba" : "#13579b" })) },
    { name: "move one source 0.25 mm", make: on(sources, (s) => ({ ...s, x: s.x + 0.25 })) },
    { name: "mirror one source", make: on(sources, (s) => ({ ...s, mirrorX: !s.mirrorX || undefined })) },
    { name: "hide one source", make: on(sources, (s) => ({ ...s, hidden: true })) },
    { name: "make one source a hole", make: on(sources, (s) => ({ ...s, hole: true })) },
    { name: "nested group: Multicolor off", make: on(nestedMulticolour, (s) => ({ ...s, multicolor: false })) },
    { name: "nested group: stretched 10%", make: on(nestedMulticolour, (s) => ({ ...s, width: (s.width ?? s.size) * 1.1 })) },
    { name: "nested group: base width", make: on(nestedMulticolour, (s) => ({ ...s, groupedBaseWidth: (s.groupedBaseWidth ?? s.width ?? s.size) * 0.9 })) },
    {
      name: "mesh: one coordinate moved 0.001",
      make: ({ mesh, parts }) => {
        const positions = Array.from(mesh.positions);
        positions[0] += 1e-3;
        return { mesh: { ...mesh, positions }, parts };
      },
    },
    { name: "first two parts swapped", make: ({ mesh, parts }) => (parts.length < 2 ? null : { mesh, parts: [parts[1], parts[0], ...parts.slice(2)] }) },
  ];
}

export async function group(parts: WorkplaneShape[], id = "g"): Promise<WorkplaneShape> {
  const built = await buildGroupedShapeFromSelection(parts, TRIANGLE_LIMIT, { keepNestedGroups: true });
  if (!built.group) throw new Error(`no group: ${built.failureNotice ?? "?"}`);
  return { ...built.group, id, multicolor: true } as WorkplaneShape;
}

const hole = (id: string, extra: Partial<WorkplaneShape> = {}) => primitive(id, "box", { hole: true, width: 4, depth: 60, height: 4, elevation: 8, ...extra });
const box = (id: string, color: string, extra: Partial<WorkplaneShape> = {}) => primitive(id, "box", { color, width: 20, depth: 20, height: 20, ...extra });
export const tied = (a: string, b: string) => [box(a, "#ff0000"), box(b, "#0000ff")];
const beside = (id = "x") => box(id, "#00aa00", { x: 40 });

/** Ownership cases chosen to be hard: exact ties, shared planes, mirroring, nesting. */
export async function adversarial(): Promise<{ name: string; group: WorkplaneShape }[]> {
  const nested = async (a: string, b: string) => group([{ ...(await group(tied(a, b))), id: "inner" }, beside(), hole("h", { x: 20, width: 70, depth: 4 })]);
  return [
    { name: "two equal boxes", group: await group([...tied("a", "b"), hole("h")]) },
    { name: "tops in one plane", group: await group([box("a", "#ff0000"), box("b", "#0000ff", { x: 20 }), hole("h", { x: 10 })]) },
    { name: "overlap and shared top", group: await group([box("a", "#ff0000"), box("b", "#00aa00", { x: 10 }), hole("h", { x: 5 })]) },
    { name: "mirrored source", group: await group([primitive("a", "roof", { color: "#ff0000", width: 20, depth: 20, height: 20, mirrorX: true }), box("b", "#0000ff", { x: 15 }), hole("h", { x: 8 })]) },
    { name: "two parts with one id", group: await group([...tied("same", "same"), hole("h")]) },
    { name: "one id a prefix of the other", group: await group([...tied("box", "box-2"), hole("h")]) },
    { name: "nested tie, ids from one source", group: await nested("same-group-child-1111", "same-group-child-2222") },
    { name: "nested tie, unrelated ids", group: await nested("alpha-group-child-1111", "beta-group-child-2222") },
  ];
}

/** mulberry32: every random case is reproducible from its seed. */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTE = ["#d32f2f", "#1976d2", "#388e3c", "#fbc02d", "#7b1fa2", "#00838f"];

/** A small random cut group: boxes and cylinders on a 5 mm grid (so ties are common), a hole, nested groups, turns and mirrors. */
export async function randomGroup(seed: number, depth = 2, label = `r${seed}`, snap = true): Promise<WorkplaneShape> {
  const next = random(seed);
  const spread = (steps: number, unit: number) => (snap ? Math.round(next() * steps) * unit : next() * steps * unit + 0.37);
  const parts: WorkplaneShape[] = [];
  const count = 2 + Math.floor(next() * 3);
  for (let index = 0; index < count; index += 1) {
    const id = `${label}-${index}`;
    if (depth > 1 && next() < 0.35) {
      parts.push({ ...(await randomGroup(seed * 31 + index + 1, depth - 1, id, snap)), id, x: spread(4, 5), z: spread(2, 5) });
      continue;
    }
    const kind = next() < 0.7 ? "box" : "cylinder";
    const size = 10 + spread(3, 5);
    parts.push(primitive(id, kind, { color: PALETTE[Math.floor(next() * PALETTE.length)], x: spread(4, 5), z: spread(2, 5), elevation: snap ? 0 : next() * 3, width: size, depth: size, height: 10 + spread(2, 5), size, rotation: next() < 0.2 ? 90 : 0, mirrorX: next() < 0.15 || undefined }));
  }
  parts.push(hole(`${label}-h`, { x: Math.round(next() * 4) * 5, elevation: 2 + Math.round(next() * 2) * 2 }));
  return group(parts, label);
}

export const inputOf = (shape: WorkplaneShape): Input => ({ mesh: shape.importedMesh!, parts: shape.groupedShapes! });
