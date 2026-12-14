/**
 * Exact identity for the contents of large numeric arrays (mesh positions, normals and the like).
 *
 * Two arrays share one record only when they are of the same kind and equal element for element: no tolerance, NaN
 * equals NaN, and -0 equals 0 (the colouring does not depend on the sign of a zero, and a copy that went through JSON
 * has lost it). The arrays themselves are never changed. The hash only picks which records to compare with: it never
 * decides equality. A record's serial
 * number is never used again, so "same serial" means "same content" for as long as anything holds the record.
 *
 * Like the viewport's per-object caches, this takes it that an array held by a document shape is never changed in
 * place: an array already seen is recognised by its identity and not read again.
 */
export type ArrayRecord = {
  readonly serial: number;
  /** The first array seen with this content, held for later comparisons (not a copy). */
  readonly array: ArrayLike<number>;
  readonly kind: string;
  readonly hash: string;
  /** Estimated bytes the array occupies: its buffer, or eight per element for a plain array. */
  readonly bytes: number;
  holders: number;
};

export type ArrayHash = (array: ArrayLike<number>) => string;

const scratch = new Float64Array(1);
const words = new Uint32Array(scratch.buffer);

/** Two independent 32-bit lanes over the values as float64. A lookup index only. */
export const hashNumbers: ArrayHash = (array) => {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let index = 0; index < array.length; index += 1) {
    scratch[0] = array[index] + 0; // -0 hashes as 0
    a = Math.imul(a ^ words[0], 0x01000193);
    a = Math.imul(a ^ words[1], 0x01000193);
    b = Math.imul(b ^ words[1], 0x85ebca6b);
    b = Math.imul(((b << 13) | (b >>> 19)) ^ words[0], 0xc2b2ae35);
  }
  return `${array.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
};

const kindOf = (array: ArrayLike<number>) => (ArrayBuffer.isView(array) ? array.constructor.name : "Array");

function sameValues(left: ArrayLike<number>, right: ArrayLike<number>) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    // `===` takes -0 and 0 as equal; the second test lets NaN equal NaN.
    if (a !== b && (a === a || b === b)) return false;
  }
  return true;
}

export class ArrayContents {
  private byHash = new Map<string, ArrayRecord[]>();
  private seen = new WeakMap<object, ArrayRecord>();
  private live = new Set<ArrayRecord>();
  private nextSerial = 1;

  constructor(private readonly hash: ArrayHash = hashNumbers) {}

  /** The record for this content. A new record has no holder yet: `retain` it, or `drop` it when done. */
  intern(array: ArrayLike<number>): ArrayRecord {
    const known = this.seen.get(array as object);
    if (known && this.live.has(known)) return known;
    const kind = kindOf(array);
    const hash = this.hash(array);
    const bucket = this.byHash.get(hash) ?? [];
    let record = bucket.find((candidate) => candidate.kind === kind && sameValues(candidate.array, array));
    if (!record) {
      const bytes = ArrayBuffer.isView(array) ? array.byteLength : array.length * 8;
      record = { serial: this.nextSerial++, array, kind, hash, bytes, holders: 0 };
      bucket.push(record);
      this.byHash.set(hash, bucket);
      this.live.add(record);
    }
    this.seen.set(array as object, record);
    return record;
  }

  /** Whether the record still stands for its content (one that was dropped gets a new serial next time). */
  has(record: ArrayRecord) {
    return this.live.has(record);
  }

  retain(record: ArrayRecord) {
    record.holders += 1;
  }

  release(record: ArrayRecord) {
    record.holders -= 1;
    this.drop(record);
  }

  /** Forgets a record nothing holds. */
  drop(record: ArrayRecord) {
    if (record.holders > 0 || !this.live.delete(record)) return;
    const bucket = this.byHash.get(record.hash)?.filter((candidate) => candidate !== record) ?? [];
    if (bucket.length) this.byHash.set(record.hash, bucket);
    else this.byHash.delete(record.hash);
  }

  get size() {
    return this.live.size;
  }
}
