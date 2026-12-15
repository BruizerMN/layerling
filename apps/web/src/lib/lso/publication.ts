/**
 * The published representation as bytes, and the hash that says whether linked copies would look different.
 *
 * Geometry and appearance are two assets, so a document that was only recoloured re-uses the geometry, and colour never
 * belongs to a mesh that another version might share.
 */
import { MAX_ANCESTORS, PublishedVersion, type Bounds, type Dependency, type PublishedAppearance, type PublishedBody, type PublishedGeometry, type VersionRecord } from "@/lib/lso/types";

export const PUBLISHED_SCHEMA = "hundchen.published/1";
const GEOMETRY_MAGIC = "LSOGEO1\n";
const APPEARANCE_MAGIC = "LSOCOL1\n";
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const MAX_VERTICES = 30_000_000;

const encoder = new TextEncoder();

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function header(magic: string, count: number, payload: number): { out: Uint8Array; view: DataView } {
  // 8 bytes of magic, the vertex count, 4 spare bytes: the numbers start on an 8-byte boundary.
  const out = new Uint8Array(16 + payload);
  out.set(encoder.encode(magic), 0);
  const view = new DataView(out.buffer);
  view.setUint32(8, count, true);
  return { out, view };
}

function read(bytes: Uint8Array, magic: string, bytesPerVertex: number, what: string): { count: number; view: DataView } {
  const fail = () => {
    throw new Error(`${what} is not readable`);
  };
  if (bytes.byteLength < 16) fail();
  for (let index = 0; index < 8; index += 1) if (bytes[index] !== magic.charCodeAt(index)) fail();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(8, true);
  if (count % 3 !== 0 || count > MAX_VERTICES || bytes.byteLength !== 16 + count * bytesPerVertex) fail();
  return { count, view };
}

export function encodeGeometry({ positions, normals }: PublishedGeometry): Uint8Array {
  const count = positions.length / 3;
  const { out, view } = header(GEOMETRY_MAGIC, count, count * 24);
  for (let index = 0; index < positions.length; index += 1) view.setFloat32(16 + index * 4, positions[index], true);
  const at = 16 + positions.length * 4;
  for (let index = 0; index < normals.length; index += 1) view.setFloat32(at + index * 4, normals[index], true);
  return out;
}

export function decodeGeometry(bytes: Uint8Array): PublishedGeometry {
  const { count, view } = read(bytes, GEOMETRY_MAGIC, 24, "Linked geometry");
  const positions = new Float32Array(count * 3);
  for (let index = 0; index < positions.length; index += 1) {
    positions[index] = view.getFloat32(16 + index * 4, true);
    if (!Number.isFinite(positions[index])) throw new Error("Linked geometry is not readable");
  }
  const at = 16 + positions.length * 4;
  const normals = new Float32Array(count * 3);
  for (let index = 0; index < normals.length; index += 1) {
    normals[index] = view.getFloat32(at + index * 4, true);
    if (!Number.isFinite(normals[index])) throw new Error("Linked geometry is not readable");
  }
  return { positions, normals };
}

export function encodeAppearance(colors: PublishedAppearance): Uint8Array {
  const count = colors.length / 3;
  const { out, view } = header(APPEARANCE_MAGIC, count, count * 12);
  for (let index = 0; index < colors.length; index += 1) view.setFloat32(16 + index * 4, colors[index], true);
  return out;
}

export function decodeAppearance(bytes: Uint8Array): PublishedAppearance {
  const { count, view } = read(bytes, APPEARANCE_MAGIC, 12, "Linked colour information");
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < colors.length; index += 1) {
    colors[index] = view.getFloat32(16 + index * 4, true);
    if (!Number.isFinite(colors[index])) throw new Error("Linked colour information is not readable");
  }
  return colors;
}

export function boundsOf(positions: ArrayLike<number>, origin: readonly number[] = [0, 0, 0]): Bounds {
  if (!positions.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 1) {
    const axis = index % 3;
    const value = positions[index] + origin[axis];
    if (value < min[axis]) min[axis] = value;
    if (value > max[axis]) max[axis] = value;
  }
  return { min, max };
}

/** Numbers as whole steps, so rounding noise between two compiles of one design does not read as a change. */
function stepped(values: ArrayLike<number>, stepsPerUnit: number): Uint8Array {
  const out = new Float64Array(values.length);
  for (let index = 0; index < values.length; index += 1) out[index] = Math.round(values[index] * stepsPerUnit) || 0;
  return new Uint8Array(out.buffer);
}

/**
 * What linked copies show and use, and nothing else: surfaces in the document's frame (to a nanometre), normals, colours
 * and the division into bodies. No names, ids or paths, so renaming a document or giving it a new identity changes nothing.
 */
export async function publishedContentHash(
  geometry: PublishedGeometry,
  appearance: PublishedAppearance,
  bodies: readonly PublishedBody[],
  origin: readonly [number, number, number],
): Promise<string> {
  const placed = new Float64Array(geometry.positions.length);
  for (let index = 0; index < placed.length; index += 1) placed[index] = geometry.positions[index] + origin[index % 3];
  const parts = [
    stepped(placed, 1e6),
    stepped(geometry.normals, 1e4),
    stepped(appearance, 4096),
    encoder.encode(JSON.stringify(bodies.map((body) => [body.firstVertex, body.vertexCount, body.color, body.geometry, body.appearance, ...(body.transparent ? ["see-through"] : [])]))),
  ];
  const digests: string[] = [];
  for (const part of parts) digests.push(await sha256Hex(part));
  return sha256Hex(encoder.encode(`${PUBLISHED_SCHEMA}:${digests.join(":")}`));
}

export type PublishedManifest = VersionRecord & { schema: typeof PUBLISHED_SCHEMA; geometrySha256: string; appearanceSha256: string };
/* The stored layout of all of this, byte for byte: docs/LSO-FORMAT.md. */

export async function writeVersion(version: PublishedVersion): Promise<{ manifest: PublishedManifest; geometry: Uint8Array; appearance: Uint8Array }> {
  const geometry = encodeGeometry(version.geometry);
  const appearance = encodeAppearance(version.appearance);
  return {
    manifest: { schema: PUBLISHED_SCHEMA, ...version.record(), geometrySha256: await sha256Hex(geometry), appearanceSha256: await sha256Hex(appearance) },
    geometry,
    appearance,
  };
}

const text = (value: unknown, limit = 512): value is string => typeof value === "string" && value.length > 0 && value.length <= limit;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= MAX_VERTICES;
const triple = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every((entry) => Number.isFinite(entry));

function validDependency(value: unknown): value is Dependency {
  const entry = value as Dependency;
  return Boolean(entry) && text(entry.documentId, 64) && HASH_PATTERN.test(entry.designContentHash) && HASH_PATTERN.test(entry.publishedContentHash);
}

/** A version read back, refused whole if anything about it does not agree with its own bytes. */
export async function readVersion(manifest: unknown, geometryBytes: Uint8Array, appearanceBytes: Uint8Array): Promise<PublishedVersion> {
  const m = manifest as PublishedManifest;
  if (await sha256Hex(geometryBytes) !== m?.geometrySha256) throw new Error("Linked object information is damaged: geometry does not match");
  if (await sha256Hex(appearanceBytes) !== m?.appearanceSha256) throw new Error("Linked object information is damaged: colours do not match");
  return parseVersion(manifest, geometryBytes, appearanceBytes);
}

/** As `readVersion`, without the checksums: for bytes that never left this application (the clipboard). */
export function parseVersion(manifest: unknown, geometryBytes: Uint8Array, appearanceBytes: Uint8Array): PublishedVersion {
  const fail = (why: string): never => {
    throw new Error(`Linked object information is damaged: ${why}`);
  };
  const m = manifest as PublishedManifest;
  if (!m || m.schema !== PUBLISHED_SCHEMA) fail("unknown kind");
  if (!text(m.documentId, 64) || !text(m.revisionId, 64) || !text(m.algorithm, 128)) fail("identity");
  if (!HASH_PATTERN.test(m.designContentHash) || !HASH_PATTERN.test(m.publishedContentHash)) fail("hashes");
  if (!Array.isArray(m.dependencies) || !m.dependencies.every(validDependency)) fail("dependencies");
  if (!Array.isArray(m.ancestors) || m.ancestors.length > MAX_ANCESTORS || !m.ancestors.every((entry) => text(entry, 64))) fail("ancestors");
  if (!m.bounds || !triple(m.bounds.min) || !triple(m.bounds.max)) fail("bounds");
  if (!triple(m.origin)) fail("origin");
  if (!Array.isArray(m.bodies)) fail("bodies");
  const geometry = decodeGeometry(geometryBytes);
  const appearance = decodeAppearance(appearanceBytes);
  if (appearance.length !== geometry.positions.length) fail("colours and geometry differ in size");
  const total = geometry.positions.length / 3;
  let next = 0;
  for (const body of m.bodies) {
    if (!body || typeof body.name !== "string" || !text(body.color, 32) || !count(body.firstVertex) || !count(body.vertexCount)) fail("a body");
    if (!["ok", "unavailable"].includes(body.geometry) || !["ok", "unavailable"].includes(body.appearance)) fail("a body's state");
    if (body.firstVertex !== next || body.vertexCount % 3 !== 0) fail("body ranges");
    next += body.vertexCount;
  }
  if (next !== total) fail("body ranges");
  const { documentId, revisionId, designContentHash, publishedContentHash, bodies, dependencies, algorithm, ancestors, origin } = m;
  return new PublishedVersion({ documentId, revisionId, designContentHash, publishedContentHash, bodies, dependencies, bounds: boundsOf(geometry.positions, origin), origin, algorithm, ancestors }, geometry, appearance);
}
