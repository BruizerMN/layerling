/** U3: when a late result may move the selection. */
import { describe, expect, it } from "vitest";
import { mayMoveSelection } from "@/lib/document/asyncTicket";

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
