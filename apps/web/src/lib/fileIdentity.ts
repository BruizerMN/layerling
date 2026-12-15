/**
 * The persistent identity of a native `.hly` document (format 2). The HOST owns it: the page writes exactly what it is given and
 * reports what it opened. Called `fileIdentity` in code because `documentId` in the host protocol is the per-window lifetime id;
 * only the JSON keys in project.json and inside `fileIdentity` are `documentId` and `revisionId`.
 */
export interface FileIdentity {
  documentId: string;
  revisionId: string;
  /** Earlier revisions this document came from, newest first, at most 256. The host keeps the list, as it does the ids. */
  ancestors?: string[];
  /**
   * Where a document that was made independent of another came from (brief 8.3, advisory B5): the identity it had and, for display only, the
   * name it went by. Written when the host hands it over; nothing else reads it, and no content hash depends on it.
   */
  identityOrigin?: { documentId: string; name?: string };
}

const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A copy holding only the ids, or null when either is not a lowercase UUID string. An ancestor list is kept when every entry is one. */
export function parseFileIdentity(value: unknown): FileIdentity | null {
  if (typeof value !== "object" || value === null) return null;
  const { documentId, revisionId, ancestors, identityOrigin } = value as Record<string, unknown>;
  if (typeof documentId !== "string" || !LOWERCASE_UUID.test(documentId) || typeof revisionId !== "string" || !LOWERCASE_UUID.test(revisionId)) return null;
  const earlier = Array.isArray(ancestors) && ancestors.every((entry) => typeof entry === "string" && LOWERCASE_UUID.test(entry)) ? (ancestors.slice(0, 256) as string[]) : [];
  const origin = typeof identityOrigin === "object" && identityOrigin !== null ? (identityOrigin as Record<string, unknown>) : null;
  const was = origin && typeof origin.documentId === "string" && LOWERCASE_UUID.test(origin.documentId)
    ? { documentId: origin.documentId, ...(typeof origin.name === "string" && origin.name ? { name: origin.name.slice(0, 200) } : {}) }
    : null;
  return { documentId, revisionId, ...(earlier.length ? { ancestors: earlier } : {}), ...(was ? { identityOrigin: was } : {}) };
}
