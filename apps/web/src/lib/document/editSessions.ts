/**
 * Editing sessions (L1-3, docs/L1-3-DESIGN.md in the native repository): a drag, a focused field, a scrub, a native
 * Inspector gesture or a held key that changes the document many times and is ONE Undo step.
 *
 *  - A session's writes go straight into the document store: every reader sees them at once. Only the history step waits.
 *  - A session knows what it owns (the objects it wrote, as they were before and as it left them), so cancelling takes
 *    back its own changes and nothing else.
 *  - An operation that is not part of the interaction ends the session before it WRITES (`complete`; `independently` marks
 *    it as such), so it never joins the interaction's history step. The store tells us of a write that came past that
 *    rule (`foreignWrite`).
 *  - Nothing here waits for a render or a timer.
 *
 * Plain TypeScript: no React, page or host. What a history step is, and how one is written, belongs to the editor.
 */
import type { DocumentStore } from "@/lib/document/store";
import type { WorkplaneShape } from "@/types/layerling";

/** `interaction`: something the person holds (pointer, focused field, gesture). `keys`: a held key's run. */
export type SessionKind = "interaction" | "keys";
export type SessionStatus = "active" | "completed" | "cancelled";

/** One object a session changed: `null` stands for "not there". */
export type Owned = { before: WorkplaneShape | null; after: WorkplaneShape | null };

export interface EditSession {
  readonly id: number;
  readonly kind: SessionKind;
  status: SessionStatus;
  /** By object id, in the order first touched. */
  readonly owned: ReadonlyMap<string, Owned>;
}

export interface SessionOptions {
  /**
   * Writes the session's history step. Called once, when the session wrote something. `startKey` is what a step recorded
   * when the session began: the writer leaves no step for a state equal to it. (Compared there, on the entry it builds
   * anyway: working the key out again here would walk the whole scene a second time.)
   */
  finish: (startKey: string) => void;
}

export interface EditSessionsDeps {
  store: DocumentStore;
  /** What a history step records, as one comparable string (selection excluded). */
  sceneKey: () => string;
}

export interface CancelOutcome {
  /** Put back as the session found them. */
  restored: string[];
  /** Changed by something else since the session last wrote them: left as they are. */
  kept: string[];
}

type Open = EditSession & { owned: Map<string, Owned>; startKey: string; finish: (startKey: string) => void };

export class EditSessions {
  private open: Open | null = null;
  private nextId = 1;
  private writing = 0;
  private independent = 0;
  private held = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: EditSessionsDeps) {}

  /** The session in progress, or null. */
  get active(): EditSession | null {
    return this.open;
  }

  /** Something is being held (a pointer drag, a focused field, a gesture), whether or not it has changed anything. */
  get holding(): boolean {
    return this.held;
  }

  /** An update arriving now belongs to what is held, not to an operation of its own. */
  get capturing(): boolean {
    return this.held && this.independent === 0;
  }

  /** The session has changes that no history step records yet. */
  get pending(): boolean {
    return this.open !== null && this.open.owned.size > 0;
  }

  /** Told when a session ends (completed or cancelled). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The person takes hold. The session itself starts with the first `begin` or write. */
  hold(options: SessionOptions): EditSession {
    const session = this.begin("interaction", options);
    this.held = true;
    return session;
  }

  /** The person lets go: the interaction's step is written now. */
  release(): void {
    this.held = false;
    if (this.open?.kind === "interaction") this.complete();
  }

  /** Opens a session. One of the same kind already open is joined; one of another kind is completed first. */
  begin(kind: SessionKind, options: SessionOptions): EditSession {
    if (this.open?.kind === kind) return this.open;
    this.complete();
    this.open = { id: this.nextId++, kind, status: "active", owned: new Map(), startKey: this.deps.sceneKey(), finish: options.finish };
    return this.open;
  }

  /** A change the session owns: visible at once, no history step yet. */
  write<T>(change: () => T): T {
    const session = this.open;
    if (!session) throw new Error("There is no editing session to write into");
    const { store } = this.deps;
    this.writing += 1;
    try {
      return store.transact("session write", () => {
        const before = store.state.shapes;
        const result = change();
        record(session.owned, before, store.state.shapes);
        return result;
      });
    } finally {
      this.writing -= 1;
    }
  }

  /** Ends the session, keeping its changes as one history step (none when it changed nothing). */
  complete(): void {
    const session = this.open;
    if (!session) return;
    this.open = null;
    session.status = "completed";
    if (session.owned.size > 0) {
      this.writing += 1;
      try {
        session.finish(session.startKey);
      } finally {
        this.writing -= 1;
      }
    }
    this.ended();
  }

  /** Ends the session and takes its own changes back. Anything another operation changed since stays. */
  cancel(): CancelOutcome {
    const outcome: CancelOutcome = { restored: [], kept: [] };
    const session = this.open;
    if (!session) return outcome;
    this.open = null; // the hold itself is let go by whoever holds
    session.status = "cancelled";
    const { store } = this.deps;
    this.writing += 1;
    try {
      store.set("shapes", (shapes) => {
        const now = new Map(shapes.map((shape) => [shape.id, shape]));
        const back = new Map<string, WorkplaneShape | null>();
        const missing: WorkplaneShape[] = [];
        for (const [id, { before, after }] of session.owned) {
          if ((now.get(id) ?? null) !== after) {
            outcome.kept.push(id);
            continue;
          }
          outcome.restored.push(id);
          if (after === null && before) missing.push(before);
          else back.set(id, before);
        }
        if (outcome.restored.length === 0) return shapes;
        const next: WorkplaneShape[] = [];
        for (const shape of shapes) {
          if (!back.has(shape.id)) next.push(shape);
          else if (back.get(shape.id)) next.push(back.get(shape.id)!);
        }
        return [...next, ...missing];
      });
    } finally {
      this.writing -= 1;
    }
    this.ended();
    return outcome;
  }

  /**
   * Runs an operation that is not part of whatever is held: updates made inside are operations of their own, and the
   * first write of the document completes the session (the editor's commits do so; the store's guard does for the rest).
   * An operation that is refused, or writes nothing, leaves the session whole. Gates that refuse during a hold still see
   * `holding`.
   */
  independently<T>(operation: () => T): T {
    this.independent += 1;
    try {
      return operation();
    } finally {
      this.independent -= 1;
    }
  }

  /** The document is about to be written outside a session's own writes: the session's step comes first. */
  foreignWrite(): void {
    if (this.writing === 0) this.complete();
  }

  /** The document was replaced: what the session knew is gone, and it writes nothing. */
  discard(): void {
    if (this.open) this.open.status = "cancelled";
    this.open = null;
    this.held = false;
    this.ended();
  }

  private ended() {
    for (const listener of [...this.listeners]) listener();
  }
}

/** Adds what differs between two scenes to what the session owns. Objects are immutable, so identity tells. */
function record(owned: Map<string, Owned>, before: WorkplaneShape[], after: WorkplaneShape[]) {
  if (before === after) return;
  const was = new Map(before.map((shape) => [shape.id, shape]));
  const note = (id: string, from: WorkplaneShape | null, to: WorkplaneShape | null) => {
    const known = owned.get(id);
    owned.set(id, { before: known ? known.before : from, after: to });
  };
  for (const shape of after) {
    const old = was.get(shape.id) ?? null;
    was.delete(shape.id);
    if (old !== shape) note(shape.id, old, shape);
  }
  for (const [id, old] of was) note(id, old, null);
}
