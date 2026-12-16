/**
 * The page's side of Package Project: the host hands over one saved document at a time and gets back what it refers to,
 * or its packaged copy, uploaded as a save is. The open document is not read or touched (lso/repackage.ts does the work).
 */
import { fetchDocumentBytes } from "@/lib/host/documentTransfer";
import type { FileDocumentDescriptor } from "@/lib/host/hostDocument";
import { sha256Hex, uploadPackage } from "@/lib/host/nativeSave";
import { PackageRefused, packagedCopy, packageReferences, type PackagePlan } from "@/lib/lso/repackage";

/** The largest document taken or written: the reader's own limit for a package. */
export const PACKAGE_MAX_BYTES = 512 * 1024 * 1024;

type WireDependency = { sourceDocumentId: string; designContentHash: string; publishedContentHash: string; newDocumentId: string };
type WireTarget = { newDocumentId: string; newRevisionId: string; relativePath: string; dependencies?: WireDependency[] };

/** `PackagePlan` as the host sends it: a file's identity is never called `documentId` on the wire. */
export type PackageCopyPlan = {
  newDocumentId: string;
  newRevisionId: string;
  references: Record<string, WireTarget>;
  links?: Record<string, WireTarget>;
  dependencies?: WireDependency[];
};

export type PackageEvent =
  | { type: "linked.packageRead"; payload: { documentId: string; requestId: string; file: FileDocumentDescriptor } }
  | { type: "linked.packageCopy"; payload: { documentId: string; requestId: string; file: FileDocumentDescriptor; plan: PackageCopyPlan; saveId: string; uploadToken: string } };

type Send = (type: "linked.packageReferences" | "linked.packageCopied", payload: Record<string, unknown>) => void;

const dependenciesFrom = (entries: WireDependency[] | undefined) => entries?.map((entry) => ({ documentId: entry.sourceDocumentId, designContentHash: entry.designContentHash, publishedContentHash: entry.publishedContentHash, becomes: entry.newDocumentId }));
const targetsFrom = (targets: Record<string, WireTarget>) => Object.fromEntries(Object.entries(targets).map(([key, to]) => [key, { documentId: to.newDocumentId, revisionId: to.newRevisionId, relativePath: to.relativePath, ...(to.dependencies ? { dependencies: dependenciesFrom(to.dependencies) } : {}) }]));
const planOf = (plan: PackageCopyPlan): PackagePlan => ({
  documentId: plan.newDocumentId,
  revisionId: plan.newRevisionId,
  references: targetsFrom(plan.references),
  ...(plan.links ? { links: targetsFrom(plan.links) } : {}),
  dependencies: dependenciesFrom(plan.dependencies),
});

async function read(file: FileDocumentDescriptor, fetchImpl?: typeof fetch, signal?: AbortSignal) {
  if (file.byteLength > PACKAGE_MAX_BYTES) throw new PackageRefused("The file is too large to package");
  return fetchDocumentBytes(file, { fetchImpl, signal });
}

/** Why a file was refused, for the host's report: this module's own words, or that it could not be read. */
const reasonFor = (error: unknown) => (error instanceof PackageRefused ? error.message : `The file could not be read: ${error instanceof Error ? error.message : String(error)}`).slice(0, 500);

/** Called off by the host (`linked.packageCancel`): nothing more is read, packed or uploaded, and no answer is sent. */
class PackageCancelled extends Error {}

export async function handlePackageEvent(event: PackageEvent, send: Send, options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}): Promise<void> {
  const { requestId, file } = event.payload;
  const { signal } = options;
  const check = () => { if (signal?.aborted) throw new PackageCancelled(); };
  const answer: Send = (type, payload) => { if (!signal?.aborted) send(type, payload); };
  if (event.type === "linked.packageRead") {
    try {
      const bytes = await read(file, options.fetchImpl, signal);
      check();
      const found = await packageReferences(bytes);
      check();
      answer("linked.packageReferences", {
        requestId,
        status: "ok",
        sourceDocumentId: found.documentId,
        revisionId: found.revisionId,
        references: found.references.map(({ documentId, dependencies, ...reference }) => ({
          ...reference,
          sourceDocumentId: documentId,
          dependencies: dependencies.map(({ documentId: source, ...hashes }) => ({ sourceDocumentId: source, ...hashes })),
        })),
      });
    } catch (error) {
      answer("linked.packageReferences", { requestId, status: "refused", reason: reasonFor(error) });
    }
    return;
  }
  const { saveId, uploadToken, plan } = event.payload;
  try {
    const bytes = await read(file, options.fetchImpl, signal);
    check();
    const copy = await packagedCopy(bytes, planOf(plan));
    check();
    if (copy.byteLength > PACKAGE_MAX_BYTES) throw new PackageRefused("The packaged copy is too large");
    const sha256 = await sha256Hex(copy);
    check();
    await uploadPackage(copy, { token: uploadToken, fetchImpl: options.fetchImpl, signal });
    check();
    answer("linked.packageCopied", { requestId, saveId, status: "ok", byteLength: copy.byteLength, sha256 });
  } catch (error) {
    answer("linked.packageCopied", { requestId, saveId, status: "refused", reason: reasonFor(error) });
  }
}
