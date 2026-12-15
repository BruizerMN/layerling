/**
 * The engine's part of Package Project (brief §17): what a saved document refers to, and the copy of it that goes into a
 * package. The host walks the graph, decides which packaged document each accepted version becomes, and writes the files.
 *
 * A packaged copy has its own identity, points only at its neighbours in the package, holds no location outside it, and is
 * in Manual update mode. Nothing else changes: objects, assets and both content hashes are byte for byte the original's
 * (the hashes leave identity and location out by definition).
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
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

export type PackagedTarget = { documentId: string; revisionId: string; relativePath: string };

export type PackagePlan = {
  documentId: string;
  revisionId: string;
  /** By `PackageReference.key`: every reference of the document. */
  references: Record<string, PackagedTarget>;
  /** What the dependencies of those versions become, for the ones that are not themselves referred to directly. */
  dependencies?: { documentId: string; designContentHash: string; publishedContentHash: string; becomes: string }[];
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

export async function packagedCopy(bytes: Uint8Array, plan: PackagePlan): Promise<Uint8Array> {
  const { files, document } = await open(bytes);
  const versions = (document.linkedVersions ?? {}) as Record<string, Json>;
  // A package is meant to be whole (brief §17): a linked shape that was never published is not packaged.
  if (Object.values(versions).some((version) => lacksGeometry(version as Pick<VersionRecord, "bodies">))) throw new PackageRefused("Part of a linked object's shape was never published; save its source and update the link first");
  const becomes = new Map<string, string>();
  for (const entry of plan.dependencies ?? []) becomes.set(dependencyKey(entry), entry.becomes);
  for (const [key, version] of Object.entries(versions)) {
    const target = plan.references[key];
    if (!target) throw new PackageRefused(`No packaged document was named for the linked version ${key}`);
    const { relativePath } = target;
    if (!relativePath || relativePath.startsWith("/") || relativePath.split("/").includes("..")) throw new PackageRefused(`'${relativePath}' is not a path inside the package`);
    becomes.set(dependencyKey(version as Dependency), target.documentId);
  }
  const mapped = (dependencies: Dependency[]) => dependencies.map((entry) => {
    const documentId = becomes.get(dependencyKey(entry));
    if (!documentId) throw new PackageRefused(`Nothing was said about the linked document ${entry.documentId} further down`);
    return { ...entry, documentId };
  });

  const links: Record<string, Json> = {};
  for (const [key, used] of linksByVersion(document)) {
    for (const link of used) links[link] = { documentId: plan.references[key].documentId, relativePath: plan.references[key].relativePath };
  }
  for (const [key, version] of Object.entries(versions)) {
    const target = plan.references[key];
    // The packaged document is a new saved state: what descends from it starts there.
    versions[key] = { ...version, documentId: target.documentId, revisionId: target.revisionId, ancestors: [], dependencies: mapped(version.dependencies) };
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
    files[PUBLICATION_PATHS.manifest] = strToU8(JSON.stringify({ ...manifest, documentId: plan.documentId, revisionId: plan.revisionId, ancestors: [], dependencies: mapped(manifest.dependencies) }));
  }
  return zipSync(Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))));
}
