/**
 * The order the person did things in (U1). Inspector edits wait their turn in the Inspector's queue: behind a rebuild, or
 * behind the render of the edit before. A command that changes the document and arrives by any other way (Sidebar, Visual
 * Groups, toolbar, menu, keyboard) must not overtake an edit that has not been applied yet, so it takes a turn behind it.
 * With every edit applied it runs at once, as before, even while a rebuild is under way: that is judged against whatever
 * was done while it ran (L1-5), and this changes nothing about it.
 *
 * Selecting and looking do not change the document: they run at once even while an edit is waiting (an ordinary edit
 * names its own objects), unless a command is already waiting, after which everything keeps its place, so that a held
 * Delete acts on the selection that was there when it was asked for.
 */
import type { HostEvent } from "@/lib/host/hostProtocol";
import { isEditingCommand } from "@/lib/host/sessionBarrier";

/** The part of the Inspector's engine that keeps the order. */
export type EditQueue = { readonly owesEdits: boolean; enqueue<T>(work: () => T): Promise<T>; rendered(): Promise<void> };

/**
 * Null for what is not a command (watching, settings, and the Inspector's own messages, which the engine orders itself);
 * otherwise whether the command changes the document.
 */
export function commandChanges(event: HostEvent): boolean | null {
  switch (event.type) {
    case "ui.command":
      return isEditingCommand(event.payload.command);
    case "ribbon.invoke":
    case "designInsert.insert":
      return true;
    case "objects.invoke":
      return !["select", "focus", "isolation"].includes(event.payload.op);
    case "visualGroups.invoke":
      return !["select", "focusGroup"].includes(event.payload.op);
    default:
      return null;
  }
}

/** A key that may change the document: any plain key (Delete, arrows, letters), and the editing chords. Not the modifiers themselves. */
export function isEditingKey(event: { key?: string; metaKey: boolean; ctrlKey: boolean }): boolean {
  const key = (event.key ?? "").toLowerCase();
  if (!key || ["shift", "control", "alt", "meta", "capslock"].includes(key)) return false;
  return event.metaKey || event.ctrlKey ? ["z", "y", "d", "x", "v", "g"].includes(key) : true;
}

/** The objects selected in the document. */
export type Selection = { get(): readonly string[]; set(ids: readonly string[]): void };

export class CommandOrder {
  private held = 0;
  /** The selection the next held command was asked for: that of the first one, then what each held command leaves. */
  private expected: readonly string[] = [];

  /**
   * @param document a value that changes when the whole document is replaced: a command held for one document is never run
   * against another.
   */
  constructor(private readonly queue: () => EditQueue | null, private readonly document: () => unknown, private readonly selection: Selection) {}

  /** True when a command that changes the document would have to wait. */
  get mustWait(): boolean {
    return this.held > 0 || Boolean(this.queue()?.owesEdits);
  }

  run(changes: boolean, work: () => void): void {
    const queue = this.queue();
    if (!queue || (this.held === 0 && !(changes && queue.owesEdits))) {
      work();
      return;
    }
    const askedFor = this.document();
    if (this.held === 0) this.expected = this.selection.get();
    this.held += 1;
    void queue.enqueue(async () => {
      this.held -= 1;
      if (this.document() !== askedFor) return;
      // An edit that landed in the meantime (a late rebuild selects its own object) must not change what the command acts
      // on: only other held commands, and the selections made between them, do that.
      const now = this.selection.get();
      if (now.length !== this.expected.length || now.some((id, index) => id !== this.expected[index])) {
        this.selection.set(this.expected);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      work();
      // The next edit in the queue works from what this command left, once it has been rendered.
      await queue.rendered();
      await new Promise((resolve) => setTimeout(resolve, 0));
      this.expected = this.selection.get();
    });
  }
}
