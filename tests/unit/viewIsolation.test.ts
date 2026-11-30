import { describe, expect, it } from "vitest";
import {
  applySidebarSelection, beginGroupEditing, createViewIsolation, effectiveShownIds, endGroupEditing, followReplacement, forgetIds, recordHistoryTarget, restoreFromHistory, setEnabled, setIsolationOpacity, setIsolationReferences,
} from "@/lib/viewIsolation";

/*
 * Build 0138 Step 1: the PURE state of Workspace View Isolation, written before it exists (failing first). Decisions of 2026-11-30 (docs/WORKSPACE-VIEW-ISOLATION.md section 1): the enabled state and the target are
 * independent; the target follows the SIDEBAR only; an empty selection retains the last target; replacement identities are followed only when the relationship is unambiguous; deleting the last target restores normal
 * visibility but leaves the mode on; Group Editing suspends the mode and seeds from its settings; nothing here is saved, in history or dirty.
 */
const live = (...ids: string[]) => new Set(ids);

describe("enabling and targets (Q3)", () => {
  it("starts off, with no target, 0% surroundings and references on", () => {
    const s = createViewIsolation();
    expect(s).toMatchObject({ enabled: false, target: [], paused: false, settings: { opacity: 0, references: true } });
  });
  it("enabled with no eligible selection leaves the Workspace normally visible (null: nothing is isolated away)", () => {
    const s = setEnabled(createViewIsolation(), true);
    expect(s.enabled).toBe(true);
    expect(effectiveShownIds(s, live("a", "b"), live())).toBeNull();
  });
  it("the first eligible sidebar selection becomes the target; a later one retargets", () => {
    let s = setEnabled(createViewIsolation(), true);
    s = applySidebarSelection(s, ["a"]);
    expect([...effectiveShownIds(s, live("a", "b"), live())!]).toEqual(["a"]);
    s = applySidebarSelection(s, ["b", "a"]);
    expect([...effectiveShownIds(s, live("a", "b"), live())!].sort()).toEqual(["a", "b"]);
  });
  it("clearing the selection RETAINS the last target; the enabled state and the target are independent", () => {
    let s = applySidebarSelection(setEnabled(createViewIsolation(), true), ["a"]);
    s = applySidebarSelection(s, []);
    expect(s.target).toEqual(["a"]);
    s = setEnabled(s, false);
    expect(effectiveShownIds(s, live("a", "b"), live())).toBeNull();
    s = setEnabled(s, true);
    expect([...effectiveShownIds(s, live("a", "b"), live())!]).toEqual(["a"]);
  });
  it("a selection made while the mode is off is not remembered as a target", () => {
    const s = applySidebarSelection(createViewIsolation(), ["a"]);
    expect(s.target).toEqual([]);
  });
  it("persistently hidden objects stay hidden: they are never in the shown set", () => {
    const s = applySidebarSelection(setEnabled(createViewIsolation(), true), ["a", "h"]);
    expect([...effectiveShownIds(s, live("a", "h", "b"), live("h"))!]).toEqual(["a"]);
  });
});

describe("identity changes (Q4): follow only the unambiguous, never guess", () => {
  const on = (...target: string[]) => applySidebarSelection(setEnabled(createViewIsolation(), true), target);
  it("rename, move, rotate, resize keep the id and so the target", () => {
    expect(forgetIds(on("a"), live("a", "b")).target).toEqual(["a"]);
  });
  it("Group: the targets that were grouped are replaced by the resulting group", () => {
    const s = followReplacement(on("a", "b"), { from: ["a", "b"], to: ["g"] });
    expect(s.target).toEqual(["g"]);
  });
  it("Ungroup: the group is replaced by its resulting constituents", () => {
    expect(followReplacement(on("g"), { from: ["g"], to: ["p", "q"] }).target.sort()).toEqual(["p", "q"]);
  });
  it("Boolean: the operands that were targets are replaced by the resulting body", () => {
    expect(followReplacement(on("a", "b"), { from: ["a", "b"], to: ["r"] }).target).toEqual(["r"]);
  });
  it("only part of the target was replaced: the rest stays and the result joins", () => {
    expect(followReplacement(on("a", "b", "c"), { from: ["a", "b"], to: ["g"] }).target.sort()).toEqual(["c", "g"]);
  });
  it("a relationship that does not involve the target changes nothing", () => {
    expect(followReplacement(on("a"), { from: ["x", "y"], to: ["z"] }).target).toEqual(["a"]);
  });
  it("an ambiguous replacement (the result is not stated) is NOT guessed: the vanished ids are dropped", () => {
    const s = forgetIds(on("a", "b"), live("b"));
    expect(s.target).toEqual(["b"]);
  });
  it("Delete removes the deleted target; deleting the last one restores normal visibility and leaves the mode on", () => {
    const s = forgetIds(on("a"), live("b"));
    expect(s.enabled).toBe(true);
    expect(s.target).toEqual([]);
    expect(effectiveShownIds(s, live("b"), live())).toBeNull();
  });
});

describe("Undo and Redo (no history entries of its own)", () => {
  it("restores the target recorded for that history state when its ids are live again", () => {
    let s = applySidebarSelection(setEnabled(createViewIsolation(), true), ["a", "b"]);
    s = recordHistoryTarget(s, "fp-before");
    s = followReplacement(s, { from: ["a", "b"], to: ["g"] });
    s = recordHistoryTarget(s, "fp-after");
    // Undo: the group is gone, a and b are back
    const undone = restoreFromHistory(s, "fp-before", live("a", "b"));
    expect(undone.target.sort()).toEqual(["a", "b"]);
    // Redo
    expect(restoreFromHistory(undone, "fp-after", live("g")).target).toEqual(["g"]);
  });
  it("without a record for that state the target is only filtered to live ids (never an unrelated object)", () => {
    const s = applySidebarSelection(setEnabled(createViewIsolation(), true), ["a", "b"]);
    expect(restoreFromHistory(s, "unknown", live("b", "z")).target).toEqual(["b"]);
  });
  it("a recorded target whose ids are not all live is not used", () => {
    let s = applySidebarSelection(setEnabled(createViewIsolation(), true), ["a"]);
    s = recordHistoryTarget(s, "fp1");
    expect(restoreFromHistory({ ...s, target: ["q"] }, "fp1", live("q", "r")).target).toEqual(["q"]);
  });
});

describe("Group Editing yields completely (Q6) and the settings carry into it (Q7)", () => {
  it("beginning a session pauses isolation, keeps target and settings, and returns the settings to seed the session", () => {
    let s = applySidebarSelection(setEnabled(createViewIsolation(), true), ["wallA"]);
    s = setIsolationOpacity(s, 0.25); s = setIsolationReferences(s, false);
    const begun = beginGroupEditing(s);
    expect(begun.state.paused).toBe(true);
    expect(begun.seed).toEqual({ opacity: 0.25, references: false });
    expect(effectiveShownIds(begun.state, live("wallA", "other"), live())).toBeNull();      // it contributes NOTHING while paused
    expect(begun.state.target).toEqual(["wallA"]);
  });
  it("a session entered normally (isolation off) seeds nothing", () => {
    expect(beginGroupEditing(createViewIsolation()).seed).toBeNull();
    expect(beginGroupEditing(setEnabled(createViewIsolation(), true)).seed).not.toBeNull();   // enabled: the carried settings apply even without a target
  });
  it("ending the session resumes the previous target and settings; ids that no longer resolve drop, nothing is guessed", () => {
    let s = applySidebarSelection(setEnabled(createViewIsolation(), true), ["wallA", "gone"]);
    s = setIsolationOpacity(s, 0.4);
    const ended = endGroupEditing(beginGroupEditing(s).state, live("wallA", "x"));
    expect(ended.paused).toBe(false);
    expect(ended.target).toEqual(["wallA"]);
    expect(ended.settings.opacity).toBe(0.4);
  });
  it("sidebar selection during the session does not retarget", () => {
    const paused = beginGroupEditing(applySidebarSelection(setEnabled(createViewIsolation(), true), ["a"])).state;
    expect(applySidebarSelection(paused, ["b"]).target).toEqual(["a"]);
  });
  it("the session's own surroundings changes never write back into isolation's settings", () => {
    // the session state is a separate value (lib/surroundings); this module exposes no setter that takes a session state
    const s = beginGroupEditing(setIsolationOpacity(setEnabled(createViewIsolation(), true), 0.3)).state;
    expect(s.settings.opacity).toBe(0.3);
  });
});
