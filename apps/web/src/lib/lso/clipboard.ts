/** Linked versions as clipboard text, so that a copy of a linked object can be pasted into another document's window. */
import { encodeAppearance, encodeGeometry, parseVersion, PUBLISHED_SCHEMA } from "@/lib/lso/publication";
import { linkedInstances } from "@/lib/lso/protection";
import type { LinkHint, LinkHints } from "@/lib/lso/stored";
import { readHints } from "@/lib/lso/stored";
import type { PublishedVersion } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

const keyOf = (version: PublishedVersion) => JSON.stringify(version.toJSON().linkedVersion);

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(binary);
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

type ClipboardVersion = { key: string; record: unknown; geometry: string; appearance: string; links?: LinkHints };

/**
 * Where the files of copied links were found, for a paste into another document. A path relative to the source document
 * means nothing there and is not carried. Held for the page, as the copy itself is.
 */
const hintsOfCopies = new Map<string, LinkHint>();

export function rememberCopiedHints(shapes: readonly WorkplaneShape[], hints: LinkHints) {
  for (const { shape } of linkedInstances(shapes)) {
    const { relativePath: _relativePath, ...hint } = hints[shape.linked!.link] ?? {};
    if (Object.keys(hint).length) hintsOfCopies.set(shape.linked!.link, hint);
  }
}

export const copiedHint = (link: string): LinkHint | undefined => hintsOfCopies.get(link);

/** The versions these objects use, each once; undefined when they use none. */
export function clipboardVersions(shapes: readonly WorkplaneShape[]): ClipboardVersion[] | undefined {
  const versions = new Map<string, PublishedVersion>();
  for (const { shape } of linkedInstances(shapes)) versions.set(keyOf(shape.linked!.version), shape.linked!.version);
  if (!versions.size) return undefined;
  return [...versions].map(([key, version]) => ({
    key, record: version.record(), geometry: toBase64(encodeGeometry(version.geometry)), appearance: toBase64(encodeAppearance(version.appearance)),
    links: Object.fromEntries(linkedInstances(shapes).flatMap(({ shape }) => (shape.linked!.version === version && hintsOfCopies.has(shape.linked!.link) ? [[shape.linked!.link, hintsOfCopies.get(shape.linked!.link)!]] : []))),
  }));
}

/** Puts versions back into pasted objects. An object whose version did not come with it is left out, never pasted hollow. */
export function withClipboardVersions(shapes: readonly unknown[], table: unknown): unknown[] {
  const versions = new Map<string, PublishedVersion>();
  if (Array.isArray(table)) {
    for (const entry of table as ClipboardVersion[]) {
      try {
        const record = entry.record as Record<string, unknown>;
        versions.set(entry.key, parseVersion({ ...record, schema: PUBLISHED_SCHEMA }, fromBase64(entry.geometry), fromBase64(entry.appearance)));
        for (const [link, hint] of Object.entries(readHints(entry.links))) hintsOfCopies.set(link, hint);
      } catch {
        // damaged: its instances are left out below
      }
    }
  }
  const restore = (raw: unknown): unknown => {
    if (!raw || typeof raw !== "object") return raw;
    const shape = raw as { linked?: { link?: unknown; version?: { linkedVersion?: unknown }; scale?: unknown }; groupedShapes?: unknown[] };
    if (shape.linked !== undefined) {
      const version = versions.get(JSON.stringify(shape.linked?.version?.linkedVersion));
      const { scale, link } = shape.linked ?? {};
      return version && typeof link === "string" && link.length <= 64 && typeof scale === "number" && Number.isFinite(scale) && scale > 0 ? { ...shape, linked: { link, version, scale } } : null;
    }
    if (!Array.isArray(shape.groupedShapes)) return raw;
    const parts = shape.groupedShapes.map(restore);
    // A group that lost a part is not the group that was copied.
    return parts.includes(null) ? null : { ...shape, groupedShapes: parts };
  };
  return shapes.map(restore).filter((shape) => shape !== null);
}
