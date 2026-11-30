"use client";

import { WorkspaceContextBar } from "@/components/workplane/WorkspaceContextBar";
import type { SurroundingsState } from "@/lib/surroundings";

/**
 * Build 0138: the Workspace Context Bar of Workspace View Isolation (a viewing mode; page-owned like the Group Editing bar and sharing its shell and Surroundings controls). Same place, size, spacing and layout; a muted yellow
 * instead of the accent colour, with a dark foreground. LEFT the Surroundings controls (0% by default: invisible and not references; the checkbox follows the Group Editing conventions), CENTRE "View Isolation" (and, when there
 * is something to say, a short status: the target is hidden, or cannot be shown exactly), RIGHT Exit (ends the mode and restores normal visibility). Visible whenever the mode is on and no Group Editing session is open, with the
 * Objects Sidebar hidden too. The state is the page's isolation state (never saved, never in history, never dirty).
 */
export type ViewIsolationContextBarProps = {
  state: SurroundingsState;
  /** Why nothing (or something else) is shown; null when all is as expected. */
  status: string | null;
  dark?: boolean;
  onOpacity: (value: number) => void;
  onReferences: (value: boolean) => void;
  onExit: () => void;
};

export function ViewIsolationContextBar({ state, status, dark, onOpacity, onReferences, onExit }: ViewIsolationContextBarProps) {
  return (
    <WorkspaceContextBar
      tone="isolation"
      label="Workspace view isolation"
      dark={dark}
      state={state}
      onOpacity={onOpacity}
      onReferences={onReferences}
      surroundingsTitle="Opacity of everything outside the isolated objects"
      centre={(
        <div className="context-bar-centre" title={status ? `View Isolation: ${status}` : "View Isolation: only the selected objects are shown"}>
          <span className="context-bar-title">View Isolation</span>
          {status ? <span className="context-bar-status">{status}</span> : null}
        </div>
      )}
      right={(
        <div className="context-bar-right">
          <button type="button" className="context-bar-button primary" title="End Isolation and show everything again" onClick={onExit}>Exit</button>
        </div>
      )}
    />
  );
}
