/**
 * The state of an open TOOL (the fillet/chamfer tool's session, L1-6c): held in ONE place that is current for the next reader at once.
 * The interface renders from a copy it is told about and never writes it back; every action reads `get()`, never what was last rendered
 * (the sketch did the same in L1-3: SketchStore, L1-V15). Before, a mirror effect copied the rendered value into a ref after each draw.
 *
 * Plain TypeScript, no React. What a tool may change and what counts as a step is the editor's business; a tool session is never by itself a
 * change of the document.
 */
export type ToolSessionUpdate<T> = T | ((current: T) => T);

export class ToolSessionStore<T> {
  private value: T;
  private readonly listeners = new Set<() => void>();

  constructor(initial: T) {
    this.value = initial;
  }

  /** The value NOW: the very object that was set. */
  get = (): T => this.value;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** With the shape of a `useState` setter: a value, or a function of the value NOW. Nothing is notified when the value is the same. */
  set(update: ToolSessionUpdate<T>): void {
    const next = typeof update === "function" ? (update as (current: T) => T)(this.value) : update;
    if (Object.is(next, this.value)) return;
    this.value = next;
    for (const listener of [...this.listeners]) listener();
  }
}
