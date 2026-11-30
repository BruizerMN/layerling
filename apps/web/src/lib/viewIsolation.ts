import { clampOpacity } from "@/lib/surroundings";
import type { NestedFocusPath } from "@/lib/objectsFocus";

/**
 * Build 0138: Workspace View Isolation, the PURE state (docs/WORKSPACE-VIEW-ISOLATION.md). A viewing mode, not an editing context: per editor instance (document window), never saved, never in history, never dirty.
 *
 * Decisions this module embodies (Bill, 2026-11-30): the enabled state and the target are INDEPENDENT; the target follows the SIDEBAR only and an empty sidebar selection RETAINS it; identities replaced by a command are followed
 * only when the relationship is unambiguous (never guessed); deleting the last target restores normal visibility but leaves the mode on; objects created while isolating join the target; Undo and Redo restore the target recorded
 * for the state reached; Group Editing suspends the mode completely and seeds its Surroundings from this mode's settings; persistently hidden objects stay hidden.
 */
export type IsolationSettings = { opacity: number; references: boolean };
export type ViewIsolationState = {
  enabled: boolean;
  /** The isolated live object ids (selection order is irrelevant here). */
  target: string[];
  /** Alternatively one object INSIDE a closed group (the Objects Sidebar's nested focus); `target` is empty then. */
  nested: NestedFocusPath | null;
  /** Derived by the editor from "a Group Editing session is open"; kept in the state so the pure functions can honour it. */
  paused: boolean;
  settings: IsolationSettings;
  /** Target in force at each history state, by the entry's fingerprint (bounded). Not part of history. */
  lineage: Record<string, { target: string[]; nested: NestedFocusPath | null }>;
};

export const MAX_LINEAGE = 5000;
export const createViewIsolation = (): ViewIsolationState => ({ enabled: false, target: [], nested: null, paused: false, settings: { opacity: 0, references: true }, lineage: {} });

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
const unique = (ids: readonly string[]) => ids.filter((id, index) => ids.indexOf(id) === index);

export const setEnabled = (state: ViewIsolationState, enabled: boolean): ViewIsolationState => (state.enabled === enabled ? state : { ...state, enabled });
export const setIsolationOpacity = (state: ViewIsolationState, value: number): ViewIsolationState => {
  const opacity = clampOpacity(value);
  return opacity === state.settings.opacity ? state : { ...state, settings: { ...state.settings, opacity } };
};
export const setIsolationReferences = (state: ViewIsolationState, references: boolean): ViewIsolationState => (references === state.settings.references ? state : { ...state, settings: { ...state.settings, references } });

/**
 * A selection made in the Objects Sidebar or the Visual Groups tab. Only while the mode is on and not paused; an EMPTY selection retains the last target (Q3). Ids are the live ids the sidebar named (the caller filters).
 */
export function applySidebarSelection(state: ViewIsolationState, ids: readonly string[]): ViewIsolationState {
  if (!state.enabled || state.paused || ids.length === 0) return state;
  const target = unique(ids);
  return sameIds(target, state.target) && !state.nested ? state : { ...state, target, nested: null };
}
/** The sidebar focused an object inside a closed group. */
export function applySidebarFocus(state: ViewIsolationState, path: NestedFocusPath): ViewIsolationState {
  if (!state.enabled || state.paused) return state;
  const same = state.nested && state.nested.rootId === path.rootId && sameIds(state.nested.indices.map(String), path.indices.map(String));
  return same ? state : { ...state, target: [], nested: { rootId: path.rootId, indices: [...path.indices] } };
}

/**
 * What the Workspace shows: null = everything (normal visibility: not enabled, paused, no target, or no target object is alive any more); otherwise the set of live, persistently visible target ids (it can be EMPTY when the
 * whole target is hidden: then nothing is drawn and the bar says why). A nested target shows no live object (the viewport draws the constituent), so it is the empty set.
 */
export function effectiveShownIds(state: ViewIsolationState, live: ReadonlySet<string>, hidden: ReadonlySet<string>): Set<string> | null {
  if (!state.enabled || state.paused) return null;
  if (state.nested) return live.has(state.nested.rootId) ? new Set() : null;
  const alive = state.target.filter((id) => live.has(id));
  if (alive.length === 0) return null;
  return new Set(alive.filter((id) => !hidden.has(id)));
}

/** Ids that no longer exist leave the target (delete; an unreported disappearance): never replaced by a guess. Deleting the last one leaves the mode enabled with an empty target (normal visibility). */
export function forgetIds(state: ViewIsolationState, live: ReadonlySet<string>): ViewIsolationState {
  const nested = state.nested && live.has(state.nested.rootId) ? state.nested : null;
  const target = state.target.filter((id) => live.has(id));
  return target.length === state.target.length && nested === state.nested ? state : { ...state, target, nested };
}

/** A command replaced `from` by `to` (Group, Ungroup, Boolean). Only the part of the target that was replaced is followed; a relationship that does not involve the target changes nothing. */
export function followReplacement(state: ViewIsolationState, change: { from: readonly string[]; to: readonly string[] }): ViewIsolationState {
  const from = new Set(change.from);
  const nestedHit = state.nested && from.has(state.nested.rootId);
  if (!state.target.some((id) => from.has(id)) && !nestedHit) return state;
  const kept = state.target.filter((id) => !from.has(id));
  return { ...state, target: unique([...kept, ...change.to]), nested: nestedHit ? null : state.nested };
}

/** Objects created while isolating (Add, Paste, Duplicate, Import, a new sketch) join the target, so work never vanishes. Needs a target: with none, everything is visible anyway. */
export function addCreated(state: ViewIsolationState, created: readonly string[]): ViewIsolationState {
  if (!state.enabled || state.paused || created.length === 0 || (state.target.length === 0 && !state.nested)) return state;
  return { ...state, target: unique([...state.target, ...created]) };
}

/**
 * The decision for ONE document commit, from the ids before and after and the selection the command acted on and left. Pure and conservative:
 *  - nothing of the target disappeared: objects that are new join the target;
 *  - target objects disappeared and the command is the classic replacement (everything that disappeared was selected, everything new is exactly the selection afterwards): the target follows it;
 *  - otherwise (delete, or anything ambiguous): the vanished ids leave the target; nothing new joins (restoring normal visibility is better than isolating an unrelated object).
 */
export function afterCommit(state: ViewIsolationState, change: { before: ReadonlySet<string>; after: ReadonlySet<string>; selectionBefore: readonly string[]; selectionAfter: readonly string[] }): ViewIsolationState {
  if (!state.enabled || state.paused) return state;
  const removed = [...change.before].filter((id) => !change.after.has(id));
  const added = [...change.after].filter((id) => !change.before.has(id));
  const targetHit = state.nested ? removed.includes(state.nested.rootId) : state.target.some((id) => removed.includes(id));
  if (!targetHit) return added.length ? addCreated(state, added) : state;
  const before = new Set(change.selectionBefore);
  const selectedAfter = new Set(change.selectionAfter);
  const replacement = added.length > 0 && removed.every((id) => before.has(id)) && added.length === selectedAfter.size && added.every((id) => selectedAfter.has(id));
  if (replacement) return followReplacement(state, { from: removed, to: added });
  return forgetIds(state, change.after);
}

/** Records the target in force at a history state (its entry fingerprint). */
export function recordHistoryTarget(state: ViewIsolationState, fingerprint: string): ViewIsolationState {
  if (!fingerprint) return state;
  const known = state.lineage[fingerprint];
  if (known && sameIds(known.target, state.target) && known.nested === state.nested) return state;
  const lineage = { ...state.lineage, [fingerprint]: { target: [...state.target], nested: state.nested } };
  const keys = Object.keys(lineage);
  if (keys.length > MAX_LINEAGE) for (const key of keys.slice(0, keys.length - MAX_LINEAGE)) delete lineage[key];
  return { ...state, lineage };
}
/** After Undo or Redo reached the state `fingerprint`: the recorded target when all its objects exist there; otherwise the current target filtered to the live ids (never an unrelated object). */
export function restoreFromHistory(state: ViewIsolationState, fingerprint: string, live: ReadonlySet<string>): ViewIsolationState {
  const record = state.lineage[fingerprint];
  if (record) {
    const alive = record.nested ? live.has(record.nested.rootId) : record.target.length > 0 && record.target.every((id) => live.has(id));
    if (alive && (record.nested !== state.nested || !sameIds(record.target, state.target))) return { ...state, target: [...record.target], nested: record.nested };
    if (alive) return state;
  }
  return forgetIds(state, live);
}

/**
 * A Group Editing session begins: the mode yields completely (paused) and, when it is on, the session's Surroundings START from this mode's settings (the seed), so entering from a viewed group looks the same.
 * Null seed: a normal entry (the session starts at 0 %, references on, exactly as before).
 */
export function beginGroupEditing(state: ViewIsolationState): { state: ViewIsolationState; seed: IsolationSettings | null } {
  return { state: state.paused ? state : { ...state, paused: true }, seed: state.enabled ? { opacity: state.settings.opacity, references: state.settings.references } : null };
}
/** The whole session ended: the mode resumes with its previous target and settings; ids that no longer exist drop (a target is never guessed). */
export function endGroupEditing(state: ViewIsolationState, live: ReadonlySet<string>): ViewIsolationState {
  return forgetIds(state.paused ? { ...state, paused: false } : state, live);
}
