/** Linked versions as clipboard text, so that a copy of a linked object can be pasted into another document's window. */
import { encodeAppearance, encodeGeometry, parseVersion, PUBLISHED_SCHEMA } from "@/lib/lso/publication";
import { linkedInstances } from "@/lib/lso/protection";
import type { PublishedVersion } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

const keyOf = (version: PublishedVersion) => JSON.stringify(version.toJSON().linkedVersion);

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return btoa(binary);
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

type ClipboardVersion = { key: string; record: unknown; geometry: string; appearance: string };

/** The versions these objects use, each once; undefined when they use none. */
export function clipboardVersions(shapes: readonly WorkplaneShape[]): ClipboardVersion[] | undefined {
  const versions = new Map<string, PublishedVersion>();
  for (const { shape } of linkedInstances(shapes)) versions.set(keyOf(shape.linked!.version), shape.linked!.version);
  if (!versions.size) return undefined;
  return [...versions].map(([key, version]) => ({ key, record: version.record(), geometry: toBase64(encodeGeometry(version.geometry)), appearance: toBase64(encodeAppearance(version.appearance)) }));
}

/** Puts versions back into pasted objects. An object whose version did not come with it is left out, never pasted hollow. */
export function withClipboardVersions(shapes: readonly unknown[], table: unknown): unknown[] {
  const versions = new Map<string, PublishedVersion>();
  if (Array.isArray(table)) {
    for (const entry of table as ClipboardVersion[]) {
      try {
        const record = entry.record as Record<string, unknown>;
        versions.set(entry.key, parseVersion({ ...record, schema: PUBLISHED_SCHEMA }, fromBase64(entry.geometry), fromBase64(entry.appearance)));
      } catch {
        // damaged: its instances are left out below
      }
    }
  }
  const restore = (raw: unknown): unknown => {
    if (!raw || typeof raw !== "object") return raw;
    const shape = raw as { linked?: { version?: { linkedVersion?: unknown }; scale?: unknown }; groupedShapes?: unknown[] };
    if (shape.linked !== undefined) {
      const version = versions.get(JSON.stringify(shape.linked?.version?.linkedVersion));
      const scale = shape.linked?.scale;
      return version && typeof scale === "number" && Number.isFinite(scale) && scale > 0 ? { ...shape, linked: { version, scale } } : null;
    }
    if (!Array.isArray(shape.groupedShapes)) return raw;
    const parts = shape.groupedShapes.map(restore);
    // A group that lost a part is not the group that was copied.
    return parts.includes(null) ? null : { ...shape, groupedShapes: parts };
  };
  return shapes.map(restore).filter((shape) => shape !== null);
}
