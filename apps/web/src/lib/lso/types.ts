/**
 * Linked Smart Objects: the data an instance refers to.
 *
 * A PublishedVersion is what a linked document showed when it was last accepted here: its surfaces in THAT DOCUMENT'S
 * frame and their colours, with the identity and hashes that say which version it is. It is immutable and SHARED: every
 * instance of one accepted version holds the same object, so history, Duplicate and Undo cost nothing extra and the
 * renderer makes one geometry for it.
 */

/** Triangle soup, three corners a triangle, in the linked document's frame (its own origin, millimetres). */
/** Positions are relative to the version's `origin`, so their precision depends on the content's size, not on where it stands. */
export type PublishedGeometry = { readonly positions: Float32Array; readonly normals: Float32Array };

/** Linear RGB per corner, as the linked document displays it with its own colours. */
export type PublishedAppearance = Float32Array;

/** One visible top-level object of the linked document: a range of corners, so separate bodies stay separate. */
export type PublishedBody = {
  readonly name: string;
  readonly firstVertex: number;
  readonly vertexCount: number;
  /** The body's own solid colour. */
  readonly color: string;
  /** False when this body's surfaces or colours could not be worked out when it was published. */
  readonly geometry: "ok" | "unavailable";
  readonly appearance: "ok" | "unavailable";
  /** Present, and true, for a body its document shows see-through. */
  readonly transparent?: true;
};

/** One linked document that a published version uses, at any depth. */
export type Dependency = { readonly documentId: string; readonly designContentHash: string; readonly publishedContentHash: string };

export type Bounds = { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };

export type VersionRecord = {
  readonly documentId: string;
  readonly revisionId: string;
  readonly designContentHash: string;
  readonly publishedContentHash: string;
  readonly bodies: readonly PublishedBody[];
  readonly dependencies: readonly Dependency[];
  readonly bounds: Bounds;
  /** What the stored positions are relative to, in the linked document's frame, in full precision. */
  readonly origin: readonly [number, number, number];
  /** The colouring rules the appearance was worked out under. */
  readonly algorithm: string;
  /** Earlier revisions of the linked document that this one came from, newest first, as the host recorded them. */
  readonly ancestors: readonly string[];
};

export const MAX_ANCESTORS = 256;

/** Whether `candidate` is `accepted` itself or a later save of it. Anything else is another copy, never taken unasked. */
export const descendsFrom = (candidate: VersionRecord, accepted: VersionRecord) =>
  candidate.documentId === accepted.documentId && (candidate.revisionId === accepted.revisionId || candidate.ancestors.includes(accepted.revisionId));

export class PublishedVersion implements VersionRecord {
  readonly documentId: string;
  readonly revisionId: string;
  readonly designContentHash: string;
  readonly publishedContentHash: string;
  readonly bodies: readonly PublishedBody[];
  readonly dependencies: readonly Dependency[];
  readonly bounds: Bounds;
  readonly origin: readonly [number, number, number];
  readonly algorithm: string;
  readonly ancestors: readonly string[];

  constructor(
    record: VersionRecord,
    readonly geometry: PublishedGeometry,
    readonly appearance: PublishedAppearance,
  ) {
    this.documentId = record.documentId;
    this.revisionId = record.revisionId;
    this.designContentHash = record.designContentHash;
    this.publishedContentHash = record.publishedContentHash;
    this.bodies = record.bodies;
    this.dependencies = record.dependencies;
    this.bounds = record.bounds;
    this.origin = record.origin;
    this.algorithm = record.algorithm;
    this.ancestors = record.ancestors;
    Object.freeze(this);
  }

  get vertexCount(): number {
    return this.geometry.positions.length / 3;
  }

  record(): VersionRecord {
    const { documentId, revisionId, designContentHash, publishedContentHash, bodies, dependencies, bounds, origin, algorithm, ancestors } = this;
    return { documentId, revisionId, designContentHash, publishedContentHash, bodies, dependencies, bounds, origin, algorithm, ancestors };
  }

  /**
   * What stands for a version wherever a shape is turned into text to be compared (dirty state, history steps, ticket
   * fields): which version it is, never its megabytes of triangles. Turning such text back into a shape does NOT give the
   * version back; whatever stores shapes has to store versions of its own.
   */
  toJSON() {
    return { linkedVersion: [this.documentId, this.designContentHash, this.publishedContentHash, this.revisionId] };
  }
}

/** The part of a shape that makes it a linked instance. Immutable: a change makes a new one. */
export type LinkedReference = {
  /**
   * Which source relationship of this document the instance belongs to: a key of this document's own, not the linked
   * document's identity. Two files can carry one identity; relinking between them changes this key, and so Undo does too.
   */
  readonly link: string;
  readonly version: PublishedVersion;
  /** Uniform scale, 1 = the size the linked document models it at. */
  readonly scale: number;
};

export const sameVersion = (a: VersionRecord, b: VersionRecord) =>
  a.documentId === b.documentId && a.designContentHash === b.designContentHash && a.publishedContentHash === b.publishedContentHash;

/** A linked object, or a group holding one: nothing that shapes, paints or cuts geometry of this document is offered for it (lso/rules.ts). */
export const holdsLink = (shape: { linked?: unknown; groupedShapes?: readonly unknown[] }): boolean =>
  Boolean(shape.linked) || Boolean(shape.groupedShapes?.some((part) => holdsLink(part as typeof shape)));
