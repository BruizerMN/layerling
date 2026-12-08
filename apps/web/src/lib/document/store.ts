/**
 * The authoritative store of one open document (L1-2, docs/L1-2-DESIGN.md in the native repository).
 *
 * It is the ONLY holder of the document, its history and the selection. It knows nothing of React, the DOM or the host:
 * a write is visible to the next reader at once, whatever has or has not been rendered. Rendering subscribes; it never
 * writes.
 *
 *  - `transact` groups writes: nothing is visible outside until the outermost one ends, readers inside see their own
 *    writes, and `abort` (or a thrown error) leaves everything as it was.
 *  - `revision` goes up once for each outermost transaction that changed PERSISTENT content, Undo and Redo included. It
 *    is not the history position, and it never goes down.
 *  - Values are shared, never copied: an unchanged object, parts array or history entry keeps its identity.
 *  - The whole document is replaced only by `replace`, with a reason.
 */
import type { EditorHistoryEntry } from "@/lib/editorHistory";
import type { PlacementWorkplane } from "@/lib/placementWorkplane";
import type { VisualGroupsRegistry } from "@/lib/visualGroups";
import type { GridSize, ProjectAsset, ProjectAttachment, WorkplaneNote, WorkplaneShape, WorkplaneWorkspaceSettings } from "@/types/layerling";

/** What a saved file holds that lives here. */
export interface PersistentState {
  shapes: WorkplaneShape[];
  notes: WorkplaneNote[];
  placementWorkplane: PlacementWorkplane;
  placementElevation: number;
  snapGrid: GridSize;
  workspace: WorkplaneWorkspaceSettings;
  assets: ProjectAsset[];
  attachments: ProjectAttachment[];
  visualGroups: VisualGroupsRegistry;
}

/** What belongs to the editing session: never by itself a change of the document. */
export interface SessionState {
  selectedIds: string[];
  history: EditorHistoryEntry[];
  historyIndex: number;
}

export type DocumentState = PersistentState & SessionState;
export type DocumentKey = keyof DocumentState;

export const PERSISTENT_KEYS: ReadonlyArray<keyof PersistentState> = ["shapes", "notes", "placementWorkplane", "placementElevation", "snapGrid", "workspace", "assets", "attachments", "visualGroups"];

/** What a history step records, and what is kept with it: writing one of these ends an editing session first. */
export const CONTENT_KEYS: ReadonlySet<DocumentKey> = new Set<DocumentKey>(["shapes", "notes", "placementWorkplane", "visualGroups", "attachments", "history", "historyIndex"]);

export type ReplaceReason = "open" | "revert" | "recovery" | "history-restore" | "new-from-state" | "load-project";

export interface Commit {
  /** What the outermost transaction called itself. */
  label: string;
  changed: ReadonlySet<DocumentKey>;
  revisionChanged: boolean;
  /** Set when the document was replaced as a whole. */
  replaced?: ReplaceReason;
}

export type Update<T> = T | ((current: T) => T);

export interface DocumentStoreOptions {
  /** Whether a persistent value really changed (default: by identity; arrays element by element). */
  changed?: Partial<{ [K in keyof PersistentState]: (before: PersistentState[K], after: PersistentState[K]) => boolean }>;
  /** Development and tests: freeze what enters the store, so that changing it in place throws. */
  freeze?: boolean;
  /**
   * About to write content (L1-3): editing sessions complete themselves here when the write is not their own. What this
   * writes is kept even if the transaction that provoked it is aborted: the session's work was done either way.
   */
  foreignWrite?: () => void;
}

/** The same elements in the same order count as no change, whatever array carries them. */
export function sameElements(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

export class DocumentStore {
  private committed: DocumentState;
  private draft: DocumentState | null = null;
  private aborted = false;
  /** Written by `foreignWrite` in the open transaction. */
  private kept: Partial<DocumentState> = {};
  private depth = 0;
  private label = "";
  private frames: Array<{ history: EditorHistoryEntry[]; historyIndex: number }> = [];
  private draftFrames: DocumentStore["frames"] | null = null;
  private currentRevision = 0;
  /** How many times the whole document was replaced (open, revert, recovery, history restore, load): what an asynchronous command's ticket holds (L1-5). */
  private replacementCount = 0;
  private readonly listeners = new Set<(commit: Commit) => void>();
  private readonly frozen = new WeakSet<object>();

  constructor(initial: DocumentState, private readonly options: DocumentStoreOptions = {}) {
    this.committed = { ...initial };
    if (options.freeze) for (const value of Object.values(this.committed)) this.freeze(value);
  }

  /** The state NOW; inside a transaction, with its own writes. Treat it as read-only. */
  get state(): Readonly<DocumentState> {
    return this.draft ?? this.committed;
  }

  /** The last committed state: one object per revision of anything, safe to hand to a renderer. */
  getSnapshot = (): Readonly<DocumentState> => this.committed;

  get replacements(): number {
    return this.replacementCount;
  }

  get revision(): number {
    return this.currentRevision;
  }

  subscribe(listener: (commit: Commit) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Runs `change` as one transaction. A transaction inside another joins it. */
  transact<T>(label: string, change: (current: () => Readonly<DocumentState>) => T): T {
    const outermost = this.depth === 0;
    if (outermost) {
      this.draft = { ...this.committed };
      this.draftFrames = [...this.frames];
      this.aborted = false;
      this.label = label;
      this.kept = {};
    }
    this.depth += 1;
    let result: T;
    try {
      result = change(() => this.state);
    } catch (error) {
      this.aborted = true;
      throw error;
    } finally {
      this.depth -= 1;
      if (this.depth === 0) this.finish();
    }
    return result;
  }

  /** Makes the whole outermost transaction come to nothing. Outside a transaction it does nothing. */
  abort(): void {
    if (this.depth > 0) this.aborted = true;
  }

  private finish() {
    let draft = this.draft!;
    let frames = this.draftFrames!;
    this.draft = null;
    this.draftFrames = null;
    if (this.aborted) {
      if (Object.keys(this.kept).length === 0) return;
      draft = { ...this.committed, ...this.kept };
      frames = this.frames;
    }
    const changed = new Set<DocumentKey>();
    for (const key of Object.keys(draft) as DocumentKey[]) if (draft[key] !== this.committed[key]) changed.add(key);
    this.frames = frames;
    if (changed.size === 0) return;
    const revisionChanged = PERSISTENT_KEYS.some((key) => {
      if (!changed.has(key)) return false;
      const compare = this.options.changed?.[key] as ((a: unknown, b: unknown) => boolean) | undefined;
      return compare ? compare(this.committed[key], draft[key]) : !sameElements(this.committed[key], draft[key]);
    });
    this.committed = draft;
    if (revisionChanged) this.currentRevision += 1;
    this.publish({ label: this.label, changed, revisionChanged });
  }

  private publish(commit: Commit) {
    for (const listener of [...this.listeners]) {
      try {
        listener(commit);
      } catch (error) {
        console.error("layerling: a document listener failed", error);
      }
    }
  }

  /** Writes one value. Alone it is a transaction of its own. */
  set<K extends DocumentKey>(key: K, value: Update<DocumentState[K]>): void {
    this.transact(`set ${key}`, () => {
      const compute = () => (typeof value === "function" ? (value as (c: DocumentState[K]) => DocumentState[K])(this.draft![key]) : value);
      let next = compute();
      if (next === this.draft![key]) return;
      if (this.options.foreignWrite && CONTENT_KEYS.has(key) && !sameElements(this.draft![key], next)) {
        const before = { ...this.draft! };
        this.options.foreignWrite();
        let wrote = false;
        for (const name of Object.keys(before) as DocumentKey[]) {
          if (this.draft![name] === before[name]) continue;
          wrote = true;
          (this.kept as Record<string, unknown>)[name] = this.draft![name];
        }
        if (wrote) {
          next = compute(); // from the state as it is now
          if (next === this.draft![key]) return;
        }
      }
      if (this.options.freeze) this.freeze(next);
      this.draft![key] = next;
    });
  }

  // ---- history frames (a group being edited has a history of its own; the document's waits underneath) ----

  /** The history underneath the current one, or null. */
  get stashedHistory(): { history: EditorHistoryEntry[]; historyIndex: number } | null {
    return (this.draftFrames ?? this.frames).at(-1) ?? null;
  }

  /** Puts the document's history aside and continues with another. */
  pushHistoryFrame(history: EditorHistoryEntry[], historyIndex: number): void {
    this.transact("push history frame", () => {
      this.draftFrames!.push({ history: this.draft!.history, historyIndex: this.draft!.historyIndex });
      this.set("history", history);
      this.set("historyIndex", historyIndex);
    });
  }

  /** Discards the current history and brings back the one underneath. False when there is none. */
  popHistoryFrame(): boolean {
    return this.transact("pop history frame", () => {
      const below = this.draftFrames!.pop();
      if (!below) return false;
      this.set("history", below.history);
      this.set("historyIndex", below.historyIndex);
      return true;
    });
  }

  dropHistoryFrames(): void {
    this.transact("drop history frames", () => {
      this.draftFrames!.length = 0;
    });
  }

  // ---- replacement ----

  /** The one way another document takes this one's place. Ends every frame; the revision goes on counting. */
  replace(next: DocumentState, reason: ReplaceReason): void {
    if (this.depth > 0) throw new Error("A document cannot be replaced inside a transaction");
    const changed = new Set<DocumentKey>(Object.keys(next) as DocumentKey[]);
    this.committed = { ...next };
    if (this.options.freeze) for (const value of Object.values(this.committed)) this.freeze(value);
    this.frames = [];
    this.currentRevision += 1;
    this.replacementCount += 1;
    this.publish({ label: `replace: ${reason}`, changed, revisionChanged: true, replaced: reason });
  }

  /** Deep, once per object: what was frozen before is not walked again. Typed arrays cannot be frozen and are left. */
  private freeze(value: unknown) {
    if (value === null || typeof value !== "object" || ArrayBuffer.isView(value) || value instanceof ArrayBuffer || this.frozen.has(value)) return;
    const prototype = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return;
    this.frozen.add(value);
    for (const child of Object.values(value)) this.freeze(child);
    Object.freeze(value);
  }
}
