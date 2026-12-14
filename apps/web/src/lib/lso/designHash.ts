/**
 * Whether two saved states of a document are the same editable design, whatever its identity or location. Object ids are
 * part of a design (a packaged copy keeps them); document ids, revision ids, asset ids and storage handles are not. A
 * linked object counts by what it shows and was designed as, not by which file supplied it.
 */
import { sha256Hex } from "@/lib/lso/publication";
import type { LinkedReference } from "@/lib/lso/types";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";

const NOT_DESIGN = new Set(["assetId", "storageResourceId", "previewOnly"]);

function canonical(value: unknown, key: string): unknown {
  if (key === "linked" && value && typeof value === "object") {
    const linked = value as LinkedReference;
    return { scale: linked.scale, design: linked.version.designContentHash, published: linked.version.publishedContentHash };
  }
  if (!value || typeof value !== "object") return value;
  if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>);
  if (Array.isArray(value)) return value.map((entry) => canonical(entry, ""));
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(source).sort()) {
    if (NOT_DESIGN.has(name) || source[name] === undefined) continue;
    out[name] = canonical(source[name], name);
  }
  return out;
}

export async function designContentHash(design: { shapes: readonly WorkplaneShape[]; notes?: readonly WorkplaneNote[]; visualGroups?: unknown; settings?: unknown }): Promise<string> {
  // Object by object, so that no single text grows with the whole design.
  const digests: string[] = [];
  const encoder = new TextEncoder();
  for (const shape of design.shapes) digests.push(await sha256Hex(encoder.encode(JSON.stringify(canonical(shape, "")))));
  const rest = canonical({ notes: design.notes ?? [], visualGroups: design.visualGroups ?? null, settings: design.settings ?? null }, "");
  return sha256Hex(encoder.encode(`hundchen.design/1:${digests.join(":")}:${JSON.stringify(rest)}`));
}
