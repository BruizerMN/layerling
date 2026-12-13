/**
 * The persistent identity of a native `.hly` document (format 2). The HOST owns it: the page writes exactly what it is given and
 * reports what it opened. Called `fileIdentity` in code because `documentId` in the host protocol is the per-window lifetime id;
 * only the JSON keys in project.json and inside `fileIdentity` are `documentId` and `revisionId`.
 */
export interface FileIdentity {
  documentId: string;
  revisionId: string;
}

const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A copy holding only the two ids, or null when either is not a lowercase UUID string. */
export function parseFileIdentity(value: unknown): FileIdentity | null {
  if (typeof value !== "object" || value === null) return null;
  const { documentId, revisionId } = value as Record<string, unknown>;
  if (typeof documentId !== "string" || !LOWERCASE_UUID.test(documentId) || typeof revisionId !== "string" || !LOWERCASE_UUID.test(revisionId)) return null;
  return { documentId, revisionId };
}
