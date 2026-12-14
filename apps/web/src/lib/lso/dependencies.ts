/** Which linked documents a document uses, and why a link that would go in a circle is refused. Published information only: nothing is opened. */
import { linkedInstances } from "@/lib/lso/protection";
import type { Dependency, VersionRecord } from "@/lib/lso/types";
import type { WorkplaneShape } from "@/types/layerling";

const keyOf = (entry: Dependency) => `${entry.documentId} ${entry.designContentHash} ${entry.publishedContentHash}`;

/** What a document with these objects publishes as its dependencies: its linked versions and theirs, each once. Hidden instances count. */
export function dependenciesOf(shapes: readonly WorkplaneShape[]): Dependency[] {
  const seen = new Map<string, Dependency>();
  for (const { shape } of linkedInstances(shapes)) {
    const version = shape.linked!.version;
    for (const { documentId, designContentHash, publishedContentHash } of [version, ...version.dependencies]) {
      seen.set(keyOf({ documentId, designContentHash, publishedContentHash }), { documentId, designContentHash, publishedContentHash });
    }
  }
  return [...seen.values()].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
}

export type CircleRefusal = "self" | "circle";

/** Why `candidate` may not be linked into, or accepted by, the document `documentId`; null when it may. */
export function circleRefusal(documentId: string, candidate: VersionRecord): CircleRefusal | null {
  if (candidate.documentId === documentId) return "self";
  return candidate.dependencies.some((entry) => entry.documentId === documentId) ? "circle" : null;
}
