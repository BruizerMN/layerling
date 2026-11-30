"use client";

import type { ReactNode } from "react";
import { referencesCheckboxDisabled, type SurroundingsState } from "@/lib/surroundings";

/**
 * Build 0138: the SHARED part of the Workspace Context Bars (Group Editing, Build 0132; Workspace View Isolation, Build 0138). One implementation of the layout shell and of the Surroundings controls (Build 0131: opacity slider,
 * percentage, "Use as references", disabled at 0% yet keeping its state), so the two modes feel like parts of one feature and cannot drift apart. Everything mode-specific stays in the two bars and in the editor: THE STATE
 * (two independent values of the same pure type, lib/surroundings.ts), the title, the buttons and what the controls do. The root keeps the geometry class `group-editing-context-bar` (the stylesheet's position, size and
 * Inspector offset, pinned by tests since 0132); the isolation bar adds `view-isolation-context-bar`, which only changes the colours.
 */
export type SurroundingsControlsProps = {
  state: SurroundingsState;
  onOpacity: (value: number) => void;
  onReferences: (value: boolean) => void;
  /** The slider's tooltip: what the surroundings are in this mode. */
  surroundingsTitle: string;
};

export function SurroundingsControls({ state, onOpacity, onReferences, surroundingsTitle }: SurroundingsControlsProps) {
  const percent = Math.round(state.opacity * 100);
  const disabled = referencesCheckboxDisabled(state);
  return (
    <>
      <label className="context-bar-slider" title={surroundingsTitle}>
        <span>Surroundings</span>
        <input type="range" min={0} max={100} step={1} value={percent} aria-label="Surroundings opacity" aria-valuetext={`${percent} percent`} onChange={(event) => onOpacity(Number(event.target.value) / 100)} />
        <span className="context-bar-percent">{percent}%</span>
      </label>
      <label className="context-bar-check" data-disabled={disabled ? "" : undefined} title={disabled ? "Available when the surroundings are visible" : "Let the visible surroundings serve as geometric references"}>
        <input type="checkbox" checked={state.references} disabled={disabled} onChange={(event) => onReferences(event.target.checked)} />
        <span>Use as references</span>
      </label>
    </>
  );
}

export type WorkspaceContextBarProps = SurroundingsControlsProps & {
  /** `editing`: the system accent colour (Group Editing). `isolation`: the muted yellow (Workspace View Isolation). */
  tone: "editing" | "isolation";
  label: string;
  dark?: boolean;
  /** The centre cell and the right cell, each a complete element (`.context-bar-centre`, `.context-bar-right`). */
  centre: ReactNode;
  right: ReactNode;
};

export function WorkspaceContextBar({ tone, label, dark, state, onOpacity, onReferences, surroundingsTitle, centre, right }: WorkspaceContextBarProps) {
  return (
    <div className={tone === "isolation" ? `group-editing-context-bar view-isolation-context-bar${dark ? " is-dark" : ""}` : "group-editing-context-bar"} data-context-bar="" role="region" aria-label={label}>
      <div className="context-bar-left">
        <SurroundingsControls state={state} onOpacity={onOpacity} onReferences={onReferences} surroundingsTitle={surroundingsTitle} />
      </div>
      {centre}
      {right}
    </div>
  );
}
