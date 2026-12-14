/**
 * How the editor (React) reads and writes its document store. The store is the authority; React only subscribes.
 * Nothing here copies state back into the store from a render or an effect.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { documentSettingsSignature } from "@/lib/host/documentRevision";
import { sameElements, type DocumentKey, type DocumentState, type DocumentStore, type DocumentStoreOptions, type Update } from "@/lib/document/store";
import { reselected } from "@/lib/editorHistory";

/** Development and tests freeze what the store holds; a shipped build does not walk the document to do so. */
export function freezeDocuments(): boolean {
  return typeof process !== "undefined" && (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test" || process.env.LAYERLING_FREEZE_DOCUMENT === "1");
}

/** What counts as a new revision of the document, where "another object" is not enough to say. */
export const DOCUMENT_CHANGE_RULES: DocumentStoreOptions["changed"] = {
  // Preferences travel with the file but do not make the document modified (documentRevision.ts).
  workspace: (before, after) => before !== after && documentSettingsSignature(before as unknown as Record<string, unknown>) !== documentSettingsSignature(after as unknown as Record<string, unknown>),
  shapes: (before, after) => !sameElements(before, after),
};

/**
 * The committed state for rendering, delivered with `setState` at its ordinary priority (the approved design: no
 * `useSyncExternalStore`, whose every notification renders synchronously). Rendering may lag; readers of the store never do.
 */
export function useDocumentSnapshot(store: DocumentStore): Readonly<DocumentState> {
  const [snapshot, setSnapshot] = useState(store.getSnapshot);
  useEffect(() => {
    const show = () => setSnapshot(store.getSnapshot());
    const stop = store.subscribe(show);
    show(); // anything written between the first render and this subscription
    return stop;
  }, [store]);
  return snapshot;
}

/** A setter with the shape of `useState`'s, writing the store at once. */
export function useDocumentSetter<K extends DocumentKey>(store: DocumentStore, key: K): (value: Update<DocumentState[K]>) => void {
  return useCallback((value: Update<DocumentState[K]>) => store.set(key, value), [store, key]);
}

/** A ref-shaped, READ-ONLY view of one value as it is now. Assigning to it is a type error and throws. */
export function useDocumentView<K extends DocumentKey>(store: DocumentStore, key: K): { readonly current: DocumentState[K] } {
  return useMemo(() => Object.freeze({ get current(): DocumentState[K] { return store.state[key] as DocumentState[K]; } }), [store, key]);
}

/** The current history entry remembers what is selected, so Undo and Redo bring the selection back with the state. */
export function recordSelectionInHistory(store: DocumentStore): void {
  // An updater, not a value: this write may complete an editing session first (a selection change ends a drag), and the session's own step must
  // not be overwritten by a history computed before it (L1-V59: the index then pointed past the history and a save failed).
  store.set("history", (history) => {
    const { historyIndex, selectedIds } = store.state;
    const index = Math.min(historyIndex, Math.max(0, history.length - 1));
    const entry = history[index];
    if (!entry || entry.selectedIds.join("\0") === selectedIds.join("\0")) return history;
    return history.map((candidate, at) => (at === index ? reselected(entry, [...selectedIds]) : candidate));
  });
}
