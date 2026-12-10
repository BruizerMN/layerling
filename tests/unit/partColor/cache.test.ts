/** The content cache's own rules: exact array identity, the unpinned budget, pins, and whose graphics buffers an eviction frees. */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ArrayContents, hashNumbers } from "@/lib/partColor/arrayContents";
import { PartColorCache } from "@/lib/partColor/contentCache";
import type { PartColorKey } from "@/lib/partColor/contentKey";

describe("array contents", () => {
  it("shares a record only for the same kind and exactly the same values", () => {
    const contents = new ArrayContents();
    const a = contents.intern([1, 2, 3]);
    expect(contents.intern([1, 2, 3])).toBe(a);
    expect(contents.intern([1, 2, 3.0000001])).not.toBe(a);
    expect(contents.intern(new Float32Array([1, 2, 3]))).not.toBe(a);
    expect(contents.intern([Number.NaN])).toBe(contents.intern([Number.NaN]));
  });

  it("compares the values even when every hash collides", () => {
    const contents = new ArrayContents(() => "same");
    expect(contents.intern([1, 2])).not.toBe(contents.intern([2, 1]));
    expect(contents.size).toBe(2);
  });

  it("forgets a record nothing holds and never gives its serial to other content", () => {
    const contents = new ArrayContents();
    const array = [4, 5, 6];
    const first = contents.intern(array);
    contents.retain(first);
    contents.release(first);
    expect(contents.size).toBe(0);
    expect(contents.intern(array).serial).toBeGreaterThan(first.serial);
  });

  it("takes -0 and 0 as one value, without changing either array", () => {
    const contents = new ArrayContents();
    const negative = [-0, 1, -0];
    const positive = [0, 1, 0];
    expect(hashNumbers(negative)).toBe(hashNumbers(positive));
    expect(contents.intern(positive)).toBe(contents.intern(negative));
    expect(Object.is(negative[0], -0)).toBe(true);
    expect(Object.is(positive[0], 0)).toBe(true);
    expect(contents.intern(new Float32Array(negative))).toBe(contents.intern(new Float32Array(positive)));
  });

  it("takes nothing else as zero: the smallest numbers and non-numbers stay apart", () => {
    const contents = new ArrayContents(() => "same");
    const zero = contents.intern([0]);
    for (const other of [Number.MIN_VALUE, -Number.MIN_VALUE, 1e-45, Number.NaN, null as unknown as number]) expect(contents.intern([other])).not.toBe(zero);
    expect(contents.intern([Number.POSITIVE_INFINITY])).not.toBe(contents.intern([Number.NEGATIVE_INFINITY]));
  });
});

/** A result that owns all three attributes (a cut one) or only its colours (position and normal are the merged mesh's). */
function result(triangles: number, base?: THREE.BufferGeometry) {
  const geometry = new THREE.BufferGeometry();
  const array = () => new THREE.BufferAttribute(new Float32Array(triangles * 9), 3);
  geometry.setAttribute("position", base ? base.getAttribute("position") : array());
  geometry.setAttribute("normal", base ? base.getAttribute("normal") : array());
  geometry.setAttribute("color", array());
  if (!base) geometry.userData.edgesSource = new THREE.BufferGeometry();
  return geometry;
}
const COLOURS_OF_100 = 100 * 9 * 4;

function freed(geometry: THREE.BufferGeometry) {
  const log: string[][] = [];
  geometry.addEventListener("dispose", () => log.push(Object.keys(geometry.attributes).sort()));
  return log;
}

const key = (text: string): PartColorKey => ({ text, arrays: [] });
const base = () => {
  const geometry = new THREE.BufferGeometry();
  for (const name of ["position", "normal"]) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(900), 3));
  return geometry;
};

describe("the budget on unpinned entries", () => {
  it("counts everything an entry keeps alive, once, including attributes shared with the merged mesh", () => {
    const cache = new PartColorCache();
    const merged = base();
    cache.getOrCompute(key("one"), () => result(100, merged));
    expect(cache.stats().unpinnedBytes).toBe(COLOURS_OF_100 * 3 + 6);
    cache.getOrCompute(key("two"), () => result(100, merged));
    expect(cache.stats().unpinnedBytes).toBe(COLOURS_OF_100 * 4 + 12);
  });

  it("evicts the least recently used first, and a hit counts as use", () => {
    const cache = new PartColorCache(2 * COLOURS_OF_100 * 3 + 100);
    const make = (name: string) => cache.getOrCompute(key(name), () => result(100, base()));
    const a = make("a");
    make("b");
    expect(make("a")).toBe(a);
    make("c");
    expect(cache.stats().evictions).toBe(1);
    expect(make("a")).toBe(a);
    const misses = cache.stats().misses;
    make("b");
    expect(cache.stats().misses).toBe(misses + 1);
  });

  it("never evicts a pinned entry and does not count it, until the last mesh lets go", () => {
    const cache = new PartColorCache(COLOURS_OF_100 * 3 + 100);
    const one = {};
    const two = {};
    const a = cache.getOrCompute(key("a"), () => result(100, base()))!;
    const log = freed(a);
    cache.pin(one, a);
    cache.pin(two, a);
    cache.pin(two, a);
    cache.getOrCompute(key("b"), () => result(100, base()));
    cache.getOrCompute(key("c"), () => result(100, base()));
    expect(cache.getOrCompute(key("a"), () => null)).toBe(a);
    expect(cache.stats()).toMatchObject({ pinnedEntries: 1, pinnedBytes: COLOURS_OF_100 * 3 + 2 });
    expect(cache.stats().unpinnedBytes).toBeLessThanOrEqual(COLOURS_OF_100 * 3 + 100);
    cache.unpin(one);
    expect(cache.stats().pinnedEntries).toBe(1);
    expect(log).toEqual([]);
    cache.getOrCompute(key("d"), () => result(100, base()));
    cache.unpin(two);
    expect(cache.stats().pinnedEntries).toBe(0);
    expect(cache.stats().unpinnedBytes).toBeLessThanOrEqual(COLOURS_OF_100 * 3 + 100);
  });

  it("frees only the entry's own graphics buffers, and leaves the geometry whole for anyone still holding it", () => {
    const cache = new PartColorCache(0);
    const shared = result(100, base());
    const sharedLog = freed(shared);
    cache.getOrCompute(key("shared"), () => shared);
    expect(sharedLog).toEqual([["color"]]);
    expect(Object.keys(shared.attributes).sort()).toEqual(["color", "normal", "position"]);

    const cut = result(100);
    const cutLog = freed(cut);
    cache.getOrCompute(key("cut"), () => cut);
    expect(cutLog).toEqual([["color", "normal", "position"]]);
  });

  it("holds the source arrays of a key while the entry lives, counts a shared one once, and lets them go with the last", () => {
    const cache = new PartColorCache();
    const records = () => cache.contents.intern(new Float32Array(1000));
    const first: PartColorKey = { text: "1", arrays: [records()] };
    const second: PartColorKey = { text: "2", arrays: [records()] };
    cache.getOrCompute(first, () => null);
    cache.getOrCompute(second, () => null);
    expect(cache.stats().unpinnedBytes).toBe(4000 + 4);
    expect(cache.contents.size).toBe(1);
    const small = new PartColorCache(0);
    const array = small.contents.intern([1, 2, 3]);
    small.getOrCompute({ text: "x", arrays: [array] }, () => null);
    expect(small.contents.size).toBe(0);
  });

  it("keeps nothing of a computation that fails", () => {
    const cache = new PartColorCache();
    const record = cache.contents.intern([1, 2, 3]);
    expect(() => cache.getOrCompute({ text: "x", arrays: [record] }, () => { throw new Error("no"); })).toThrow("no");
    expect(cache.stats().entries).toBe(0);
    expect(cache.contents.size).toBe(0);
  });
});
