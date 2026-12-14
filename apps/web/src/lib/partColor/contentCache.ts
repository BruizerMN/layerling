/**
 * Coloured bodies by content, one cache per page, so one per document window. A copy, a pasted object or a reopened
 * state with the same content takes the colours already worked out instead of working them out again.
 *
 * A hit needs the whole key text to be equal (see contentKey.ts); large arrays appear in it by the serial of their
 * exact content (arrayContents.ts). Nothing is persisted.
 *
 * WHAT THE BUDGET COUNTS. The budget bounds entries no mesh on screen uses ("unpinned"), counted as everything such
 * an entry keeps alive: the attributes of its geometry (those it shares with the merged mesh's geometry too, because
 * the entry may be the last thing holding them), its picking index and tree, its key text, and the source arrays its
 * key holds. Something held by several entries is counted once. The count errs high: the document often holds the
 * same arrays.
 *
 * It is NOT the page's memory use. Not counted: pinned entries (on screen, so alive with or without a cache), GPU
 * buffers, edge-line geometry, the JavaScript objects around the arrays, the viewport's per-object caches (which may
 * still hold a geometry this cache has let go), and the working memory of a computation.
 */
import type * as THREE from "three";
import { ArrayContents, type ArrayRecord } from "@/lib/partColor/arrayContents";
import type { PartColorKey } from "@/lib/partColor/contentKey";

export const PART_COLOR_CACHE_BUDGET = 256 * 1024 * 1024;

type Entry = { text: string; arrays: ArrayRecord[]; geometry: THREE.BufferGeometry | null; pins: number };

export type PartColorCacheStats = {
  entries: number;
  pinnedEntries: number;
  hits: number;
  misses: number;
  evictions: number;
  /** What the budget bounds. */
  unpinnedBytes: number;
  /** The same estimate for entries on screen: reported, not bounded. */
  pinnedBytes: number;
};

/** Attributes the result has of its own: not the ones it shares with the merged mesh's geometry. */
function ownAttributes(geometry: THREE.BufferGeometry): string[] {
  // Where no triangle was cut, position and normal are the merged mesh's (see colorByOwnership); `edgesSource` marks a cut result.
  return geometry.userData.edgesSource ? Object.keys(geometry.attributes) : ["color"];
}

/** The memory blocks a geometry keeps alive, with their sizes. */
function geometryBlocks(geometry: THREE.BufferGeometry | null): [object, number][] {
  if (!geometry) return [];
  const blocks: [object, number][] = [];
  const add = (array: ArrayBufferView | undefined) => {
    if (array) blocks.push([array, array.byteLength]);
  };
  const edges = geometry.userData.edgesSource as THREE.BufferGeometry | undefined;
  for (const source of edges ? [geometry, edges] : [geometry]) {
    for (const attribute of Object.values(source.attributes)) add((attribute as THREE.BufferAttribute).array as unknown as ArrayBufferView);
    add(source.index?.array as unknown as ArrayBufferView | undefined);
    const tree = (source as unknown as { boundsTree?: { _roots?: ArrayBuffer[] } }).boundsTree;
    for (const root of tree?._roots ?? []) blocks.push([root, root.byteLength]);
  }
  return blocks;
}

/**
 * Frees what the graphics card holds for this entry alone. The geometry stays usable: should anything still hold it
 * and draw it again, it is uploaded again. Attributes shared with the merged mesh's geometry are set aside while the
 * renderer is told, so that geometry, which may be on screen, keeps its buffers.
 */
function releaseDisplayBuffers(geometry: THREE.BufferGeometry) {
  const own = new Set(ownAttributes(geometry));
  const shared = Object.entries(geometry.attributes).filter(([name]) => !own.has(name));
  for (const [name] of shared) geometry.deleteAttribute(name);
  geometry.dispose();
  for (const [name, attribute] of shared) geometry.setAttribute(name, attribute);
}

export class PartColorCache {
  /** In order of last use, oldest first. */
  private entries = new Map<string, Entry>();
  private byGeometry = new WeakMap<THREE.BufferGeometry, Entry>();
  /** Which entry each mesh on screen holds. */
  private holders = new WeakMap<object, Entry>();
  private counts = { hits: 0, misses: 0, evictions: 0 };

  constructor(
    private budget = PART_COLOR_CACHE_BUDGET,
    readonly contents = new ArrayContents(),
  ) {}

  getOrCompute(key: PartColorKey, compute: () => THREE.BufferGeometry | null): THREE.BufferGeometry | null {
    const found = this.entries.get(key.text);
    if (found) {
      this.counts.hits += 1;
      this.entries.delete(key.text);
      this.entries.set(key.text, found);
      return found.geometry;
    }
    this.counts.misses += 1;
    // Held before computing, so that nothing computed on the way can let these records go.
    for (const record of key.arrays) this.contents.retain(record);
    let geometry: THREE.BufferGeometry | null;
    try {
      geometry = compute();
    } catch (error) {
      for (const record of key.arrays) this.contents.release(record);
      throw error;
    }
    // The computation may itself have stored this very content (a group among its own sources cannot, but be safe).
    const meanwhile = this.entries.get(key.text);
    if (meanwhile) {
      for (const record of key.arrays) this.contents.release(record);
      return meanwhile.geometry;
    }
    const entry: Entry = { text: key.text, arrays: key.arrays, geometry, pins: 0 };
    this.entries.set(key.text, entry);
    if (geometry) this.byGeometry.set(geometry, entry);
    this.trim();
    return geometry;
  }

  /** Told when a mesh lets go, whether or not it held an entry: the one signal that a view object is gone. */
  onRelease: ((holder: object) => void) | null = null;

  /** The result for this key, or undefined when it is not here (null is a result: nothing to colour). */
  get(text: string): THREE.BufferGeometry | null | undefined {
    const found = this.entries.get(text);
    if (!found) return undefined;
    this.counts.hits += 1;
    this.entries.delete(text);
    this.entries.set(text, found);
    return found.geometry;
  }

  /** Keeps a key's source arrays identified while its result is still being worked out; undone by `unhold`. */
  hold(key: PartColorKey) {
    for (const record of key.arrays) this.contents.retain(record);
  }

  unhold(key: PartColorKey) {
    for (const record of key.arrays) this.contents.release(record);
  }

  /** Stores a result worked out elsewhere. */
  put(key: PartColorKey, geometry: THREE.BufferGeometry | null) {
    if (this.entries.has(key.text)) return;
    this.counts.misses += 1;
    this.hold(key);
    const entry: Entry = { text: key.text, arrays: key.arrays, geometry, pins: 0 };
    this.entries.set(key.text, entry);
    if (geometry) this.byGeometry.set(geometry, entry);
    this.trim();
  }

  /** A mesh in a viewport took this geometry: the entry is not evicted until every such mesh has let go. */
  pin(holder: object, geometry: THREE.BufferGeometry) {
    const entry = this.byGeometry.get(geometry);
    if (!entry || this.holders.get(holder) === entry) return;
    this.drop(holder);
    entry.pins += 1;
    this.holders.set(holder, entry);
  }

  unpin(holder: object) {
    this.onRelease?.(holder);
    this.drop(holder);
  }

  private drop(holder: object) {
    const entry = this.holders.get(holder);
    if (!entry) return;
    this.holders.delete(holder);
    entry.pins -= 1;
    if (entry.pins === 0) this.trim();
  }

  /** The estimate for the pinned or the unpinned entries. What several hold is counted once, and as pinned if any of them is. */
  private bytes(pinned: boolean) {
    const counted = new Set<object>();
    if (!pinned) {
      for (const entry of this.entries.values()) {
        if (entry.pins === 0) continue;
        entry.arrays.forEach((record) => counted.add(record));
        geometryBlocks(entry.geometry).forEach(([block]) => counted.add(block));
      }
    }
    let total = 0;
    const count = (block: object, bytes: number) => {
      if (counted.has(block)) return;
      counted.add(block);
      total += bytes;
    };
    for (const entry of this.entries.values()) {
      if (entry.pins > 0 !== pinned) continue;
      total += entry.text.length * 2;
      entry.arrays.forEach((record) => count(record, record.bytes));
      geometryBlocks(entry.geometry).forEach(([block, bytes]) => count(block, bytes));
    }
    return total;
  }

  private evict(entry: Entry) {
    this.entries.delete(entry.text);
    for (const record of entry.arrays) this.contents.release(record);
    if (entry.geometry) {
      this.byGeometry.delete(entry.geometry);
      releaseDisplayBuffers(entry.geometry);
    }
    this.counts.evictions += 1;
  }

  /** Lets the least recently used unpinned entries go until the unpinned estimate is within the budget. */
  private trim() {
    let total = this.bytes(false);
    for (const entry of [...this.entries.values()]) {
      if (total <= this.budget) return;
      if (entry.pins > 0) continue;
      this.evict(entry);
      total = this.bytes(false);
    }
  }

  stats(): PartColorCacheStats {
    let pinnedEntries = 0;
    for (const entry of this.entries.values()) if (entry.pins > 0) pinnedEntries += 1;
    return { entries: this.entries.size, pinnedEntries, ...this.counts, unpinnedBytes: this.bytes(false), pinnedBytes: this.bytes(true) };
  }
}

/** The page's cache. A page is one document window. */
export const partColorCache = new PartColorCache();
