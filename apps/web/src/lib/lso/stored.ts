/**
 * What linked objects put into a `.hly` package (docs/LSO-FORMAT.md). The package writer and reader in lylProject.ts call
 * in here; nothing in this file knows about zip archives.
 */
import { sha256Hex } from "@/lib/lso/publication";
import { linkedInstances } from "@/lib/lso/protection";
import type { PublishedVersion, VersionRecord } from "@/lib/lso/types";
import type { UpdateMode } from "@/lib/lso/updates";
import type { WorkplaneShape } from "@/types/layerling";

/** The name a document that holds linked objects lists in `requiredFeatures`. */
export const LINKED_FEATURE = "linked-objects-1";

export const PUBLICATION_PATHS = { manifest: "published/manifest.json", geometry: "published/geometry.bin", appearance: "published/appearance.bin" } as const;

/** Where a link's file was last found. The host works these out and the page writes what it is given. */
export type LinkHint = { relativePath?: string; absolutePath?: string; bookmark?: string; folder?: string };
/** What an open document holds about its links outside its history. */
export type LinkState = { hints: LinkHints; updateMode: UpdateMode; openedMode: UpdateMode; chosen: LinkHints; masterId: string | null };
/** By link key (the document's own), never by document identity. */
export type LinkHints = Record<string, LinkHint>;
/** One entry of `links`. */
export type StoredLink = LinkHint & { documentId: string };

/** One entry of `linkedVersions`: a version's description and the ids of its two assets. */
export type StoredVersion = VersionRecord & { geometryAssetId: string; appearanceAssetId: string };

const encoder = new TextEncoder();
const keys = new WeakMap<PublishedVersion, Promise<string>>();

/** The key instances name a version by inside one package. It means nothing outside it. */
export function versionKey(version: PublishedVersion): Promise<string> {
  let key = keys.get(version);
  if (!key) keys.set(version, (key = sha256Hex(encoder.encode(JSON.stringify(version.record()))).then((digest) => `v-${digest.slice(0, 32)}`)));
  return key;
}

/** Every version the written states use, each once. What only Undo still holds is left out. */
export async function versionsIn(states: readonly (readonly WorkplaneShape[])[]): Promise<[string, PublishedVersion][]> {
  const found = new Map<string, PublishedVersion>();
  for (const shapes of states) {
    for (const { shape } of linkedInstances(shapes)) found.set(await versionKey(shape.linked!.version), shape.linked!.version);
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
}

/** The links the written states use, each with its document and what is known about where its file is. */
export function linksIn(states: readonly (readonly WorkplaneShape[])[], hints: LinkHints | undefined): Record<string, StoredLink> {
  const found = new Map<string, string>();
  for (const shapes of states) {
    for (const { shape } of linkedInstances(shapes)) found.set(shape.linked!.link, shape.linked!.version.documentId);
  }
  return Object.fromEntries([...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([link, documentId]) => [link, { ...hints?.[link], documentId }]));
}

export function readHints(value: unknown): LinkHints {
  const out: LinkHints = {};
  if (!value || typeof value !== "object") return out;
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object" || id.length > 64) continue;
    const hint: LinkHint = {};
    for (const field of ["relativePath", "absolutePath", "bookmark", "folder"] as const) {
      const text = (raw as Record<string, unknown>)[field];
      if (typeof text === "string" && text.length <= 16_384) hint[field] = text;
    }
    out[id] = hint;
  }
  return out;
}

export const readUpdateMode = (value: unknown): UpdateMode => (value === "manual" ? "manual" : "automatic");

/** JSON with every object's keys in order, so that one design has one text. */
export function canonicalText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalText(entry === undefined ? null : entry)).join(",")}]`;
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    return `{${Object.keys(source).filter((key) => source[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonicalText(source[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

type StoredNode = {
  nodeId: string;
  definition: Record<string, unknown>;
  importedMesh?: unknown;
  groupedShapeNodeIds?: string[];
  edgeTreatmentHistory?: { id: string; feature: unknown; appliedFrame?: unknown; beforeNodeId: string }[];
  cadBrepAssetId?: string;
  cadDisplayEdgesAssetId?: string;
};

export type DesignDescription = {
  state: { rootNodeIds: string[]; nodes: StoredNode[]; notes?: unknown[] };
  linkedVersions?: Record<string, Pick<VersionRecord, "designContentHash" | "publishedContentHash">>;
  visualGroups?: unknown;
  /** The workspace settings that are part of the design (not the person's view preferences). */
  workspace?: unknown;
};

/**
 * `designContentHash`: whether two saved documents are the same editable design. Worked out from the stored current state,
 * so the writer and a later reader of the file get the same answer. Identity, location, history, selection and view are
 * not in it; asset ids are (they are made from the asset's content). A linked object counts by what it shows and was
 * designed as, not by which file supplied it.
 */
export async function designContentHash({ state, linkedVersions, visualGroups, workspace }: DesignDescription): Promise<string> {
  const nodes = new Map(state.nodes.map((node) => [node.nodeId, node]));
  const tree = (nodeId: string): unknown => {
    const node = nodes.get(nodeId)!;
    // The link key is this document's own bookkeeping, not part of the design.
    const { linkedVersion, linkKey: _linkKey, ...definition } = node.definition;
    const version = typeof linkedVersion === "string" ? linkedVersions?.[linkedVersion] : undefined;
    return {
      definition,
      ...(version ? { linked: { design: version.designContentHash, published: version.publishedContentHash } } : {}),
      mesh: node.importedMesh,
      brep: node.cadBrepAssetId,
      edges: node.cadDisplayEdgesAssetId,
      parts: node.groupedShapeNodeIds?.map(tree),
      history: node.edgeTreatmentHistory?.map((entry) => ({ id: entry.id, feature: entry.feature, frame: entry.appliedFrame, before: tree(entry.beforeNodeId) })),
    };
  };
  // Object by object, so that no single text grows with the whole design.
  const digests: string[] = [];
  for (const nodeId of state.rootNodeIds) digests.push(await sha256Hex(encoder.encode(canonicalText(tree(nodeId)))));
  const rest = canonicalText({ notes: state.notes ?? [], visualGroups: visualGroups ?? null, workspace: workspace ?? null });
  return sha256Hex(encoder.encode(`hundchen.design/1:${digests.join(":")}:${rest}`));
}
