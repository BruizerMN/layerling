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
export type EditQueue = {
  readonly owesEdits: boolean;
  enqueue<T>(work: () => T): Promise<T>;
  rendered(): Promise<void>;
  /** Applies what was sent before a gesture on `targets` without waiting for a rebuild it need not wait for; what is sent after waits for `done`. */
  beforeGesture(targets: readonly string[]): { ready: Promise<void>; done(): void };
};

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
    case "linked.apply":
    case "linked.setUpdateMode":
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
export type Selection = {
  get(): readonly string[];
  set(ids: readonly string[]): void;
  /** The selection the editor's handlers currently see: that of the last render. */
  shown?(): readonly string[];
};

export type GestureTurn = { ready: Promise<boolean>; done(): void };

export class CommandOrder {
  private held = 0;
  /** What a held command acts on when the person has selected nothing by hand since the one before: what that one leaves. */
  private expected: readonly string[] = [];
  /** Selections made by hand while commands waited: how many, how many there were at the latest command, and the latest. */
  private hands = 0;
  private handsAtLatest = 0;
  private hand: readonly string[] = [];
  private running = false;
  /** Selections on loan to a card edit. */
  private lent = 0;

  /**
   * @param document a value that changes when the whole document is replaced: a command held for one document is never run
   * against another.
   */
  constructor(private readonly queue: () => EditQueue | null, private readonly document: () => unknown, private readonly selection: Selection) {}

  /** True when a command that changes the document would have to wait. */
  get mustWait(): boolean {
    return this.held > 0 || Boolean(this.queue()?.owesEdits);
  }

  /**
   * The person selected (a click in the 3D view does not come this way as a command). Told rather than guessed: the
   * selection also moves for other reasons, and those must not count as theirs.
   */
  selectedByHand(ids: readonly string[]): void {
    if (this.running || this.held === 0) return;
    this.hands += 1;
    this.hand = ids;
  }

  /**
   * Card commands (QR text, SBC board, text block, wrap...) and the actions on several objects work on the selection. When
   * one for `ids` gets its turn and something else is selected, `ids` are selected just long enough to start it, and then
   * what was selected is put back. Null when `ids` are already the selection. The returned function puts it back; the promise is null when the
   * document was replaced meanwhile, and the edit is then dropped. What lands later is judged as usual and leaves the
   * selection alone (U3).
   */
  borrow(ids: readonly string[]): Promise<(() => void) | null> | null {
    const before = [...this.selection.get()];
    if (same(before, ids)) return null;
    const askedFor = this.document();
    const hands = this.hands;
    // A command arriving while the selection is lent must not act on it: it waits, and acts on what was selected.
    if (this.held === 0) {
      this.expected = before;
      this.handsAtLatest = hands;
    }
    this.held += 1;
    this.lent += 1;
    this.selection.set(ids);
    return this.render().then(() => {
      if (this.document() !== askedFor) {
        this.held -= 1;
        this.lent -= 1;
        return null;
      }
      return () => {
        // A command may start with a short wait of its own (Group) before it notes what was selected: one turn first.
        void turn().then(() => {
          this.held -= 1;
          this.lent -= 1;
          if (this.document() === askedFor) this.selection.set(this.hands !== hands ? this.hand : before);
        });
      };
    });
  }

  /** Waits until the editor's handlers see the selection as it now is (bounded: a render that never comes must not stop the queue). */
  private async render(): Promise<void> {
    for (let turns = 0; turns < 50; turns += 1) {
      await turn();
      if (same(this.selection.shown?.() ?? this.selection.get(), this.selection.get())) return;
    }
  }

  /**
   * For a drag or resize in the 3D view, which does not come through `run`. Null when nothing is waiting: it starts at once. Otherwise resolves true once what was
   * asked for before it is applied and on the screen, and false when it is to be dropped: the document, what is selected, or `context` changed meanwhile.
   * `done` lets what was asked for after the gesture go on: once it has started, or been dropped.
   */
  beforeGesture(targets: readonly string[], context: () => unknown): GestureTurn | null {
    const queue = this.queue();
    if (!queue || !this.mustWait) return null;
    const askedFor = this.document();
    const was = context();
    const selected = [...this.selection.get()];
    const wanted = [...targets];
    const turnTaken = queue.beforeGesture(wanted);
    const ready = turnTaken.ready.then(async () => {
      // A selection lent to a card edit is given back a turn later.
      for (let turns = 0; turns < 50 && this.lent > 0; turns += 1) await turn();
      await frame();
      return this.document() === askedFor && context() === was && same(this.selection.get(), selected);
    });
    return { ready, done: () => turnTaken.done() };
  }

  /** True while a command is being run: what it calls in turn is part of it. */
  get inTurn(): boolean {
    return this.running;
  }

  /** `dropped`: the work was held and will never run (the document was replaced). */
  run(changes: boolean, work: () => void, dropped?: () => void): void {
    const queue = this.queue();
    const now = () => {
      this.running = true;
      try {
        work();
      } finally {
        this.running = false;
      }
    };
    if (!queue || (this.held === 0 && !(changes && queue.owesEdits))) {
      now();
      return;
    }
    const askedFor = this.document();
    // Asked for after a selection by hand: this command is for that. Otherwise for what the one before leaves.
    const own = this.held === 0 ? this.selection.get() : this.hands !== this.handsAtLatest ? this.hand : null;
    const hands = this.hands;
    this.handsAtLatest = hands;
    this.held += 1;
    void queue.enqueue(async () => {
      this.held -= 1;
      if (this.document() !== askedFor) {
        dropped?.();
        return;
      }
      // Nothing that happened meanwhile (a late rebuild, a later click) may change what the command acts on.
      const target = own ?? this.expected;
      if (!same(this.selection.get(), target)) {
        this.selection.set(target);
        await this.render();
      }
      now();
      // The next edit in the queue works from what this command left, once it has been rendered.
      await queue.rendered();
      await turn();
      this.expected = this.selection.get();
      // What was selected by hand after this command was asked for stays selected, less whatever the command removed.
      if (this.hands !== hands) {
        this.selection.set(this.hand);
        await turn();
      }
    });
  }
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));
/** Lets the editor render what was just written. */
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** Lets the 3D view place its handles for what was just rendered (bounded: a hidden window paints no frame). */
const frame = () => new Promise<void>((resolve) => {
  setTimeout(resolve, 50);
  globalThis.requestAnimationFrame?.(() => setTimeout(resolve, 0));
});
