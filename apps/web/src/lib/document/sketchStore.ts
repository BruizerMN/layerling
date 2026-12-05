/**
 * The open sketch (L1-3): its outline, its own Undo history and what is picked in it, held in ONE place that is
 * current for the next reader at once. The sketch interface renders from it and never writes it back.
 *
 * Plain TypeScript. What may be changed and what counts as a step is the editor's business; this keeps the values
 * together, so that a second addition made before React has drawn the first builds on the first (L1-V15).
 */
import type { SketchProfile } from "@/types/layerling";

export interface SketchState<Selection> {
  profile: SketchProfile;
  history: SketchProfile[];
  index: number;
  /** The point a chain of lines goes on from. */
  activePointId: string | null;
  selection: Selection;
}

export type SketchUpdate<T> = T | ((current: T) => T);

export class SketchStore<Selection> {
  private state: SketchState<Selection>;
  private readonly listeners = new Set<() => void>();

  constructor(initial: SketchState<Selection>) {
    this.state = initial;
  }

  /** The sketch NOW. Read-only; one object per change, safe to hand to a renderer. */
  get = (): Readonly<SketchState<Selection>> => this.state;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** One change of any of the values together. */
  change(patch: Partial<SketchState<Selection>>): void {
    const names = Object.keys(patch) as Array<keyof SketchState<Selection>>;
    if (names.every((name) => patch[name] === this.state[name])) return;
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  /** One value, with the shape of a `useState` setter. */
  set<K extends keyof SketchState<Selection>>(name: K, value: SketchUpdate<SketchState<Selection>[K]>): void {
    const current = this.state[name];
    const next = typeof value === "function" ? (value as (c: SketchState<Selection>[K]) => SketchState<Selection>[K])(current) : value;
    this.change({ [name]: next } as unknown as Partial<SketchState<Selection>>);
  }
}
