/** What crosses between the page and workers/publication.worker.ts, and how linked versions survive the crossing. */
import type { ColourSeed, CompileInput } from "@/lib/lso/compile";
import { PublishedVersion, type VersionRecord } from "@/lib/lso/types";
import type { CustomTypeface } from "@/lib/customFonts";
import type { Language } from "@/lib/i18n";
import type { WorkplaneShape } from "@/types/layerling";

export type PublicationRequest = {
  language: Language;
  assetBase: string;
  fonts: (CustomTypeface & { complete: boolean })[];
  /** lib/geometryTransfer.ts `packValue` of the objects. */
  shapes: unknown;
  buffers: Float64Array[];
  /** Part colours the page had already worked out, for the worker to start from (never required: without them it works them out). */
  seeds?: ColourSeed[];
  input: Omit<CompileInput, "shapes">;
  /** Say how far it is (the host shows progress for a background compile). */
  wantsProgress?: boolean;
};

export type PublicationResponse =
  | { type: "done"; record: VersionRecord; positions: Float32Array; normals: Float32Array; appearance: Float32Array }
  | { type: "failed"; message: string }
  /** Bodies done of those to do, now and then, while the worker is at it. */
  | { type: "progress"; done: number; total: number };

/** A structured clone gives a linked version's data without its class; each distinct one is made whole again, once. */
export function reviveVersions(shapes: WorkplaneShape[]): WorkplaneShape[] {
  const revived = new Map<unknown, PublishedVersion>();
  const walk = (list: WorkplaneShape[]): WorkplaneShape[] => list.map((shape) => {
    let next = shape;
    if (shape.linked && !(shape.linked.version instanceof PublishedVersion)) {
      const held = shape.linked.version as PublishedVersion;
      let version = revived.get(held);
      if (!version) revived.set(held, version = new PublishedVersion(held, held.geometry, held.appearance));
      next = { ...next, linked: { ...shape.linked, version } };
    }
    if (next.groupedShapes?.length) next = { ...next, groupedShapes: walk(next.groupedShapes) };
    return next;
  });
  return walk(shapes);
}

/** Every short piece of text the objects carry, so that the typefaces they need are in before anything is built. */
export function shapeTexts(shapes: readonly WorkplaneShape[]): string {
  const found: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (value.length <= 2000) found.push(value);
    } else if (Array.isArray(value)) {
      if (typeof value[0] !== "number") value.forEach(walk);
    } else if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
      Object.values(value).forEach(walk);
    }
  };
  walk(shapes);
  return found.join("");
}
