/**
 * The engine's part of Package Project (brief §17): what a saved document refers to, and the copy of it that goes into a
 * package. The host walks the graph, decides which packaged document each accepted version becomes, and writes the files.
 *
 * A packaged copy has its own identity, points only at its neighbours in the package, holds no location outside it, and is
 * in Manual update mode. Nothing else changes: objects, assets and both content hashes are byte for byte the original's
 * (the hashes leave identity and location out by definition).
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { sha256Hex } from "@/lib/host/nativeSave";
import { importLylProject } from "@/lib/lylProject";
import { lacksGeometry } from "@/lib/lso/condition";
import { PUBLICATION_PATHS } from "@/lib/lso/stored";
import type { Dependency, VersionRecord } from "@/lib/lso/types";

export type PackageReference = {
  /** The version's key in this document's own table: what `packagedCopy` is told about it by. */
  key: string;
  /** With `designContentHash`, `publishedContentHash`, `completeness` and `algorithm`: the accepted record a packaged document stands for. */
  documentId: string;
  revisionId: string;
  designContentHash: string;
  publishedContentHash: string;
  algorithm: string;
  /** One letter pair per body: geometry and appearance, available or not. */
  completeness: string;
  dependencies: readonly Dependency[];
  /** Where each relationship that shows this version last found its file. */
  links: { link: string; hint: Record<string, string> }[];
};

/** What one dependency, named as the original document records it, is in the package. Several entries for one dependency: it is several packaged documents. */
export type PackagedDependency = { documentId: string; designContentHash: string; publishedContentHash: string; becomes: string };

export type PackagedTarget = {
  documentId: string;
  revisionId: string;
  relativePath: string;
  /** What this packaged document's own dependencies are, where that differs from what the plan says for the whole copy. */
  dependencies?: PackagedDependency[];
};

export type PackagePlan = {
  documentId: string;
  revisionId: string;
  /** By `PackageReference.key`: the packaged document of every link that shows this version and is not named in `links`. */
  references: Record<string, PackagedTarget>;
  /**
   * By link key: the packaged document of that one link. Two files can hold the very same saved version (a duplicate that
   * has not been edited), and then their links show one version; each still becomes a packaged document of its own.
   */
  links?: Record<string, PackagedTarget>;
  /** What the dependencies of those versions become, for the ones that are not themselves referred to directly. */
  dependencies?: PackagedDependency[];
};

export class PackageRefused extends Error {}

type Json = Record<string, any>;

async function open(bytes: Uint8Array) {
  // The whole document is read and checked first; only a package that opens is copied.
  await importLylProject(bytes, { accept: "native" });
  const files = unzipSync(bytes);
  const document = JSON.parse(strFromU8(files["project.json"])) as Json;
  if (!document.documentId) throw new PackageRefused("The document has no identity; save it first");
  if (document.states.length !== 1) throw new PackageRefused("The document holds more than its current state");
  return { files, document };
}

const linksByVersion = (document: Json) => {
  const found = new Map<string, Set<string>>();
  for (const node of document.states[0].nodes as Json[]) {
    const { linkedVersion, linkKey } = node.definition;
    if (typeof linkedVersion === "string") found.set(linkedVersion, (found.get(linkedVersion) ?? new Set()).add(linkKey));
  }
  return found;
};

export async function packageReferences(bytes: Uint8Array): Promise<{ documentId: string; revisionId: string; references: PackageReference[] }> {
  const { document } = await open(bytes);
  const links = linksByVersion(document);
  return {
    documentId: document.documentId,
    revisionId: document.revisionId,
    references: Object.entries((document.linkedVersions ?? {}) as Record<string, Json>).map(([key, version]) => ({
      key,
      documentId: version.documentId,
      revisionId: version.revisionId,
      designContentHash: version.designContentHash,
      publishedContentHash: version.publishedContentHash,
      algorithm: version.algorithm,
      completeness: (version.bodies as Json[]).map((body) => `${body.geometry === "ok" ? "g" : "-"}${body.appearance === "ok" ? "a" : "-"}`).join(""),
      dependencies: version.dependencies,
      links: [...(links.get(key) ?? [])].map((link) => {
        const { documentId: _identity, ...hint } = document.links[link];
        return { link, hint };
      }),
    })),
  };
}

const dependencyKey = (entry: { documentId: string; designContentHash: string; publishedContentHash: string }) =>
  `${entry.documentId} ${entry.designContentHash} ${entry.publishedContentHash}`;

const addTo = (map: Map<string, Set<string>>, key: string, id: string) => void map.set(key, (map.get(key) ?? new Set()).add(id));

/** Each dependency once, in the order a document records its own. */
const eachOnce = (dependencies: readonly Dependency[]): Dependency[] => {
  const seen = new Map(dependencies.map((entry) => [dependencyKey(entry), entry]));
  return [...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, entry]) => entry);
};

export async function packagedCopy(bytes: Uint8Array, plan: PackagePlan): Promise<Uint8Array> {
  const { files, document } = await open(bytes);
  const versions = (document.linkedVersions ?? {}) as Record<string, Json>;
  // A package is meant to be whole (brief §17): a linked shape that was never published is not packaged.
  if (Object.values(versions).some((version) => lacksGeometry(version as Pick<VersionRecord, "bodies">))) throw new PackageRefused("Part of a linked object's shape was never published; save its source and update the link first");
  const used = linksByVersion(document);
  const present = new Set([...used.values()].flatMap((links) => [...links]));
  const perLink = plan.links ?? {};
  for (const link of Object.keys(perLink)) if (!present.has(link)) throw new PackageRefused(`This document has no link ${link}`);

  // Which packaged documents each version becomes, and which links show each of them. Usually one; more when several files hold the same version.
  const splits = new Map<string, { target: PackagedTarget; links: string[] }[]>();
  for (const key of Object.keys(versions)) {
    const links = [...(used.get(key) ?? [])].sort();
    const groups = new Map<string, { target: PackagedTarget; links: string[] }>();
    for (const link of links.length ? links : [null]) {
      const target = (link !== null ? perLink[link] : undefined) ?? plan.references[key];
      if (!target) throw new PackageRefused(`No packaged document was named for the linked version ${key}`);
      const { relativePath } = target;
      if (!relativePath || relativePath.startsWith("/") || relativePath.split("/").includes("..")) throw new PackageRefused(`'${relativePath}' is not a path inside the package`);
      const group = groups.get(target.documentId) ?? { target, links: [] };
      if (group.target.relativePath !== relativePath || group.target.revisionId !== target.revisionId) throw new PackageRefused(`Two different places were named for the packaged document ${target.documentId}`);
      if (link !== null) group.links.push(link);
      groups.set(target.documentId, group);
    }
    splits.set(key, [...groups.values()]);
  }

  const becomes = new Map<string, Set<string>>();
  for (const entry of plan.dependencies ?? []) addTo(becomes, dependencyKey(entry), entry.becomes);
  for (const [key, groups] of splits) for (const { target } of groups) addTo(becomes, dependencyKey(versions[key] as Dependency), target.documentId);
  const mapped = (dependencies: Dependency[], own?: PackagedDependency[]) => {
    const said = new Map<string, Set<string>>();
    for (const entry of own ?? []) addTo(said, dependencyKey(entry), entry.becomes);
    return eachOnce(dependencies.flatMap((entry) => {
      const ids = said.get(dependencyKey(entry)) ?? becomes.get(dependencyKey(entry));
      if (!ids) throw new PackageRefused(`Nothing was said about the linked document ${entry.documentId} further down`);
      return [...ids].map((documentId) => ({ ...entry, documentId }));
    }));
  };

  const links: Record<string, Json> = {};
  const published: Dependency[] = [];
  for (const [key, groups] of splits) {
    const original = versions[key];
    for (const [index, { target, links: showing }] of groups.entries()) {
      // The packaged document is a new saved state: what descends from it starts there.
      const version: Json = { ...original, documentId: target.documentId, revisionId: target.revisionId, ancestors: [], dependencies: mapped(original.dependencies, target.dependencies) };
      // A second packaged document of one version is a second entry in the table, shown by its own links. The surfaces are shared.
      const own = index === 0 ? key : `v-${(await sha256Hex(strToU8(JSON.stringify(version)))).slice(0, 32)}`;
      versions[own] = version;
      for (const link of showing) links[link] = { documentId: target.documentId, relativePath: target.relativePath };
      if (own !== key) {
        for (const node of document.states[0].nodes as Json[]) if (node.definition.linkedVersion === key && showing.includes(node.definition.linkKey)) node.definition.linkedVersion = own;
      }
      const { designContentHash, publishedContentHash } = version as unknown as Dependency;
      published.push({ documentId: target.documentId, designContentHash, publishedContentHash }, ...(version.dependencies as Dependency[]));
    }
  }
  document.documentId = plan.documentId;
  document.revisionId = plan.revisionId;
  delete document.ancestors;
  if (document.linkedVersions) {
    document.links = links;
    document.linkUpdateMode = "manual";
  }
  files["project.json"] = strToU8(JSON.stringify(document));
  const manifestBytes = files[PUBLICATION_PATHS.manifest];
  if (manifestBytes) {
    const manifest = JSON.parse(strFromU8(manifestBytes)) as Json;
    files[PUBLICATION_PATHS.manifest] = strToU8(JSON.stringify({ ...manifest, documentId: plan.documentId, revisionId: plan.revisionId, ancestors: [], dependencies: eachOnce(published) }));
  }
  return zipSync(Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))));
}
