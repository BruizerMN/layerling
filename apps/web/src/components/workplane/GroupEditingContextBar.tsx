"use client";

import { WorkspaceContextBar } from "@/components/workplane/WorkspaceContextBar";
import type { SurroundingsState } from "@/lib/surroundings";

/**
 * Build 0132: the permanent Workspace Context Bar (native Group Editing). Page-owned, so it needs no host traffic: it spans exactly the Workspace column (CSS, like the Inspector dock), in the system accent colour with the host's
 * contrasting foreground (--accent-live, --accent-live-fg), in one row: LEFT the Surroundings controls (Build 0131: opacity slider, percentage, "Use as references", disabled at 0% yet keeping its state), CENTRE
 * "Editing Group {name}" (the innermost context, centred on the Workspace, truncated before any control is hidden), RIGHT Cancel then Done (the primary action). Done and Cancel always apply to the ENTIRE session,
 * whatever the nesting depth; the individual levels are resolved in the Objects Sidebar. The state is the page's session state (never saved, never in history, never dirty).
 * Build 0138: the layout shell and the Surroundings controls are shared with the Workspace View Isolation bar (WorkspaceContextBar.tsx); this file keeps what is specific to Group Editing: the title and Cancel/Done.
 */
export type GroupEditingContextBarProps = {
  name: string;
  state: SurroundingsState;
  busy: boolean;
  /** How many levels are open: with more than one the buttons read "Cancel All" and "Done All" (they always applied to the whole session). Default 1. */
  levels?: number;
  /** A warning that belongs to the group being edited (edge treatments that the rebuild loses): the tooltip of the title; the layout does not change. */
  note?: string;
  onOpacity: (value: number) => void;
  onReferences: (value: boolean) => void;
  onDone: () => void;
  onCancel: () => void;
};

export function GroupEditingContextBar({ name, state, busy, levels = 1, note, onOpacity, onReferences, onDone, onCancel }: GroupEditingContextBarProps) {
  return (
    <WorkspaceContextBar
      tone="editing"
      label="Group editing"
      state={state}
      onOpacity={onOpacity}
      onReferences={onReferences}
      surroundingsTitle="Opacity of everything outside the group being edited"
      centre={(
        <div className="context-bar-centre" title={note ? `Editing Group ${name}. ${note}` : `Editing Group ${name}`}>
          <span className="context-bar-title">Editing Group {name}</span>
        </div>
      )}
      right={(
        <div className="context-bar-right">
          <button type="button" className="context-bar-button" disabled={busy} title="Cancel the entire editing session" onClick={onCancel}>{levels > 1 ? "Cancel All" : "Cancel"}</button>
          <button type="button" className="context-bar-button primary" disabled={busy} title="Finish the entire editing session" onClick={onDone}>{levels > 1 ? "Done All" : "Done"}</button>
        </div>
      )}
    />
  );
}
