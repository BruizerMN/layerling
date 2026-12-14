/** U1: the ordering rule on its own. */
import { describe, expect, it } from "vitest";
import { commandChanges, CommandOrder, isEditingKey, type EditQueue } from "@/lib/host/commandOrder";

function queue() {
  let chain: Promise<unknown> = Promise.resolve();
  let outstanding = 0;
  const q: EditQueue & { release: () => void; hold: () => void } = {
    get owesEdits() { return outstanding > 0; },
    enqueue<T>(work: () => T) {
      outstanding += 1;
      const run = chain.then(() => work());
      chain = run.catch(() => undefined).then(() => { outstanding -= 1; });
      return run;
    },
    rendered: () => Promise.resolve(),
    release: () => {},
    hold() {
      const gate = new Promise<void>((resolve) => { q.release = resolve; });
      void q.enqueue(() => gate);
    },
  };
  return q;
}
function chosen(start: string[] = []) {
  let ids: readonly string[] = start;
  return { get: () => ids, set: (next: readonly string[]) => void (ids = next) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const event = (type: string, payload: object) => ({ type, payload }) as never;

describe("which commands change the document", () => {
  it("tells commands from the rest, and changes from looking", () => {
    expect(commandChanges(event("objects.invoke", { op: "setLocked" }))).toBe(true);
    expect(commandChanges(event("objects.invoke", { op: "select" }))).toBe(false);
    expect(commandChanges(event("visualGroups.invoke", { op: "assign" }))).toBe(true);
    expect(commandChanges(event("ui.command", { command: "edit.delete" }))).toBe(true);
    expect(commandChanges(event("ui.command", { command: "inspector.toggle" }))).toBe(false);
    expect(commandChanges(event("ribbon.invoke", { toolId: "x" }))).toBe(true);
    // The Inspector's own messages are ordered by its engine: wrapping them would put a later one behind a later command.
    for (const type of ["inspector.invoke", "inspector.act", "inspector.flush", "objects.watch", "settings.apply"]) expect(commandChanges(event(type, {}))).toBeNull();
  });
  it("knows a key that edits", () => {
    expect([isEditingKey({ key: "Delete", metaKey: false, ctrlKey: false }), isEditingKey({ key: "z", metaKey: true, ctrlKey: false })]).toEqual([true, true]);
    expect([isEditingKey({ key: "Shift", metaKey: false, ctrlKey: false }), isEditingKey({ key: "q", metaKey: true, ctrlKey: false }), isEditingKey({ key: "w", metaKey: true, ctrlKey: false })]).toEqual([false, false, false]);
  });
});

describe("the order", () => {
  it("runs at once with nothing waiting, and keeps every later thing behind a held command", async () => {
    const q = queue();
    const order = new CommandOrder(() => q, () => 1, chosen());
    const done: string[] = [];
    order.run(true, () => done.push("idle"));
    expect(done).toEqual(["idle"]);
    q.hold();
    order.run(false, () => done.push("select while only edits wait"));
    order.run(true, () => done.push("delete"));
    order.run(false, () => done.push("select after delete"));
    expect(done).toEqual(["idle", "select while only edits wait"]);
    q.release();
    await settle();
    expect(done).toEqual(["idle", "select while only edits wait", "delete", "select after delete"]);
    expect([order.mustWait, q.owesEdits]).toEqual([false, false]);
  });
  it("never runs a held command against another document, and works with no Inspector at all", async () => {
    const q = queue();
    let document = 1;
    const order = new CommandOrder(() => q, () => document, chosen());
    const done: string[] = [];
    q.hold();
    order.run(true, () => done.push("for the old document"));
    document = 2;
    q.release();
    await settle();
    expect(done).toEqual([]);
    new CommandOrder(() => null, () => 1, chosen()).run(true, () => done.push("no Inspector"));
    expect(done).toEqual(["no Inspector"]);
  });
  it("gives a held command the selection it was asked for, and the next one what that command left", async () => {
    const q = queue();
    const selection = chosen(["b"]);
    const order = new CommandOrder(() => q, () => 1, selection);
    const acted: string[] = [];
    q.hold();
    order.run(true, () => { acted.push(`duplicate ${selection.get()}`); selection.set(["copy"]); });
    order.run(true, () => acted.push(`delete ${selection.get()}`));
    void q.enqueue(() => undefined);
    selection.set(["late rebuild"]);
    q.release();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(acted).toEqual(["duplicate b", "delete copy"]);
  });
  it("acts on what was asked for and then gives back what was selected by hand since", async () => {
    const q = queue();
    const selection = chosen(["q"]);
    const order = new CommandOrder(() => q, () => 1, selection);
    const acted: string[] = [];
    q.hold();
    order.run(true, () => { acted.push(`delete ${selection.get()}`); selection.set([]); });
    selection.set(["b"]);
    order.selectedByHand(["b"]); // a click in the 3D view
    q.release();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect([acted, selection.get()]).toEqual([["delete q"], ["b"]]);
  });
  it("takes a command asked for after such a click to be for what was clicked", async () => {
    const q = queue();
    const selection = chosen(["q"]);
    const order = new CommandOrder(() => q, () => 1, selection);
    const acted: string[] = [];
    q.hold();
    order.run(true, () => acted.push(`hide ${selection.get()}`));
    selection.set(["b"]);
    order.selectedByHand(["b"]);
    order.run(true, () => acted.push(`lock ${selection.get()}`));
    q.release();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect([acted, selection.get()]).toEqual([["hide q", "lock b"], ["b"]]);
  });
  it("is one per window: a busy Inspector elsewhere holds nothing here", () => {
    const busy = queue();
    busy.hold();
    const done: string[] = [];
    new CommandOrder(() => busy, () => 1, chosen()).run(true, () => done.push("there"));
    new CommandOrder(() => queue(), () => 1, chosen()).run(true, () => done.push("here"));
    expect(done).toEqual(["here"]);
    busy.release();
  });
});
