import { describe, expect, it } from "vitest";
import { sameCopyContent } from "@/lib/historyStepDescription";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * The structural comparison of a copy and its source must answer exactly as the JSON text comparison it replaced
 * (docs/UNDO-OF-COPY-ASSESSMENT.md, section 5). The old signature is kept here, as the reference. Synthetic shapes only.
 */

function contentSignature(shape: WorkplaneShape): string {
  const { id: _id, x: _x, z: _z, elevation: _elevation, groupedShapes, ...rest } = shape;
  return JSON.stringify({ ...rest, groupedShapes: groupedShapes?.map(contentSignature) });
}
const reference = (a: WorkplaneShape, b: WorkplaneShape) => contentSignature(a) === contentSignature(b);

type Comparator = (a: WorkplaneShape, b: WorkplaneShape) => boolean;
const shape = (extra: Record<string, unknown> = {}) => ({ id: "s", name: "Body", kind: "mesh", x: 0, z: 0, width: 1, depth: 1, height: 1, ...extra }) as unknown as WorkplaneShape;
const value = (v: unknown) => shape({ v });
const deep = (last: number) => ({ positions: Array.from({ length: 3000 }, (_, i) => (i === 2999 ? last : i / 7)) });

/** Values that are or are not the same as JSON text; every one is compared with every other. */
const VALUES: unknown[] = [
  undefined, null, NaN, Infinity, -Infinity, 0, -0, 1, "1", "0", "null", "", true, false, () => 1,
  [], {}, [undefined], [null], [NaN], [0], [-0], [1, 2], [1, 2, 3], [2, 1], ["1", 2],
  { a: 1 }, { a: 1, b: 2 }, { b: 2, a: 1 }, { a: 1, b: undefined }, { a: 1, b: null }, { a: undefined }, { "0": 1, "1": 2 },
  { a: [{ b: NaN }] }, { a: [{ b: null }] },
  new Float32Array([1, 2]), new Int32Array([1, 2]), new Float64Array([1, 2]), new Float32Array([1, 3]), new Float32Array([1, 2, 3]),
  new Float32Array([NaN, 0]), new Float64Array([Infinity, -0]), new Int32Array(0), new Float32Array([0.1]), new Float64Array([0.1]),
  [null, 0], { "0": null, "1": 0 },
  new Date(0), "1970-01-01T00:00:00.000Z", new Number(1), deep(1), deep(2),
];

/** Shapes, for the rules that act on a shape and its parts rather than on a value. */
const SHAPES: WorkplaneShape[] = [
  shape(),
  shape({ id: "other", x: 5, z: -2, elevation: 3 }),
  shape({ elevation: undefined }),
  shape({ name: "Lid" }),
  shape({ y: 1 }),
  { kind: "mesh", name: "Body", id: "s", x: 0, z: 0, width: 1, depth: 1, height: 1 } as unknown as WorkplaneShape,
  shape({ groupedShapes: undefined }),
  shape({ groupedShapes: null }),
  shape({ groupedShapes: [] }),
  shape({ groupedShapes: [shape({ id: "p", x: 1 })] }),
  shape({ groupedShapes: [shape({ id: "q", x: 9, z: 9, elevation: 9 })] }),
  shape({ groupedShapes: [shape({ name: "Other part" })] }),
  shape({ groupedShapes: [shape(), shape()] }),
  shape({ groupedShapes: [shape({ groupedShapes: [shape({ x: 1, v: deep(1) })] })] }),
  shape({ groupedShapes: [shape({ groupedShapes: [shape({ x: 2, v: deep(1) })] })] }),
  shape({ groupedShapes: [shape({ groupedShapes: [shape({ x: 1, v: deep(2) })] })] }),
  // Positions count everywhere but on a shape and its parts, as in the text.
  shape({ edgeTreatmentHistory: [{ before: shape({ x: 1 }) }] }),
  shape({ edgeTreatmentHistory: [{ before: shape({ x: 2 }) }] }),
  shape({ position: { x: 1 } }),
  shape({ position: { x: 2 } }),
];

/** A seeded corpus of nested values drawn from few choices, so equal pairs come up often. */
function randomShapes(count: number) {
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const leaves: unknown[] = [undefined, null, NaN, 0, -0, 1, "1", new Float32Array([1]), new Int32Array([1])];
  const make = (depth: number): unknown => {
    const choice = depth > 2 ? 0 : pick(3);
    if (choice === 0) return leaves[pick(leaves.length)];
    if (choice === 1) return Array.from({ length: pick(3) }, () => make(depth + 1));
    return Object.fromEntries((pick(2) ? ["a", "b"] : ["b", "a"]).slice(0, pick(3)).map((key) => [key, make(depth + 1)]));
  };
  return Array.from({ length: count }, () => shape({ v: make(0), ...(pick(4) === 0 ? { groupedShapes: [shape({ x: pick(5), v: make(1) })] } : {}) }));
}

const CORPUS: WorkplaneShape[] = [...VALUES.map(value), ...SHAPES, ...randomShapes(400)];

/** How often a comparator answers otherwise than the text did, over every pair and a separately built copy of each. */
function disagreements(compare: Comparator, corpus = CORPUS) {
  let count = 0;
  let equal = 0;
  for (const a of corpus) {
    for (const b of corpus) {
      const expected = reference(a, b);
      if (expected) equal += 1;
      if (compare(a, b) !== expected) count += 1;
    }
  }
  return { count, equal };
}

/** Rewrites every object of a shape; for the broken comparators below. */
function rewrite(input: unknown, change: (entries: [string, unknown][]) => [string, unknown][]): unknown {
  if (Array.isArray(input)) return input.map((item) => rewrite(item, change));
  if (!input || typeof input !== "object" || Object.getPrototypeOf(input) !== Object.prototype) return input;
  return Object.fromEntries(change(Object.entries(input)).map(([key, item]) => [key, rewrite(item, change)]));
}

describe("sameCopyContent against the JSON text it replaced", () => {
  it("answers the same for every pair of the corpus", () => {
    const result = disagreements(sameCopyContent);
    expect(result.count).toBe(0);
    // Both answers are well represented.
    expect(result.equal).toBeGreaterThan(CORPUS.length);
  });

  it("answers the same between objects and copies built anew", () => {
    const copies = CORPUS.map((item) => ({ ...item }));
    for (const [index, item] of CORPUS.entries()) expect(sameCopyContent(item, copies[index])).toBe(reference(item, copies[index]));
    const big = shape({ importedMesh: deep(1) });
    expect(sameCopyContent(big, structuredClone(big))).toBe(true);
    expect(sameCopyContent(big, shape({ importedMesh: deep(1.0000001) }))).toBe(false);
  });

  it("takes a shared mesh as equal without reading it", () => {
    let reads = 0;
    const mesh = Object.defineProperty({}, "positions", { enumerable: true, get: () => { reads += 1; return [1]; } });
    expect(sameCopyContent(shape({ importedMesh: mesh }), shape({ id: "c", importedMesh: mesh }))).toBe(true);
    expect(reads).toBe(0);
  });

  // Negative controls: the corpus must catch a comparator that takes a shortcut.
  it("catches one that ignores typed arrays", () => {
    const strip = (item: WorkplaneShape) => rewrite(item, (entries) => entries.map(([key, v]) => [key, ArrayBuffer.isView(v) ? 0 : v])) as WorkplaneShape;
    expect(disagreements((a, b) => sameCopyContent(strip(a), strip(b))).count).toBeGreaterThan(0);
  });

  it("catches one that takes equal hashes for equal content", () => {
    // A stub hash with a certain collision: the length of the text.
    const hash = (item: WorkplaneShape) => contentSignature(item).length;
    expect(hash(value(1))).toBe(hash(value(2)));
    expect(disagreements((a, b) => hash(a) === hash(b), [value(1), value(2)]).count).toBeGreaterThan(0);
  });

  it("catches one that ignores the order of keys", () => {
    const sorted = (item: WorkplaneShape) => rewrite(item, (entries) => [...entries].sort(([a], [b]) => a.localeCompare(b))) as WorkplaneShape;
    expect(disagreements((a, b) => sameCopyContent(sorted(a), sorted(b)), [value({ a: 1, b: 2 }), value({ b: 2, a: 1 })]).count).toBeGreaterThan(0);
  });
});
