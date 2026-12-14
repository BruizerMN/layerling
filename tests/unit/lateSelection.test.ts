/** U3: when a late result may move the selection. */
import { describe, expect, it } from "vitest";
import { mayMoveSelection, selectionAfterWait } from "@/lib/document/asyncTicket";

describe("a late result's selection", () => {
  it("is applied when nothing was selected differently since it was asked for", () => {
    expect(mayMoveSelection(["q"], ["q"], ["q"], ["q"])).toBe(true); // a rebuild, stayed on it
    expect(mayMoveSelection(["group"], ["a", "b"], ["b", "a"], ["a", "b"])).toBe(true); // made from the selection
    expect(mayMoveSelection(["new"], [], [], [])).toBe(true); // something placed
  });
  it("is not applied over a later selection, added object or deselection", () => {
    expect(mayMoveSelection(["q"], ["q"], ["b"], ["q"])).toBe(false);
    expect(mayMoveSelection(["q"], ["q"], ["q", "b"], ["q"])).toBe(false);
    expect(mayMoveSelection(["new"], ["a"], [], [])).toBe(false);
  });
  it("does not go back to an object it worked on that is no longer selected, whenever the ticket was taken", () => {
    expect(mayMoveSelection(["q"], ["b"], ["b"], ["q"])).toBe(false);
  });
});

describe("the same rule for a write without a ticket", () => {
  const shapes = (...ids: string[]) => ids.map((id) => ({ id }));
  it("selects its result when nothing was selected since it was asked for", () => {
    expect(selectionAfterWait(["new"], ["a"], ["a"], shapes("new"))).toEqual(["new"]);
  });
  it("keeps a later selection or deselection, less what the write removes", () => {
    expect(selectionAfterWait(["new"], ["a"], ["b"], shapes("b", "new"))).toEqual(["b"]);
    expect(selectionAfterWait(["new"], ["a"], [], shapes("new"))).toEqual([]);
    expect(selectionAfterWait(["new"], ["a"], ["b", "gone"], shapes("b", "new"))).toEqual(["b"]);
  });
  it("selects its result when nothing of the later selection survives (a part of a group the write closes)", () => {
    expect(selectionAfterWait(["group"], ["a"], ["part"], shapes("group"))).toEqual(["group"]);
  });
});
