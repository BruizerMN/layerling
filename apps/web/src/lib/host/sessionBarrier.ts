/**
 * Which host events are operations of their own, as against part of what the person is holding (L1-3). Such an event
 * completes the editing session before it is delivered (lib/document/editSessions.ts).
 *
 * Not among them: `inspector.invoke` (the native Inspector's gesture IS an interaction; its other edits end a session
 * where they are applied), watching and settings events, view commands, and the Save family (a save does not edit).
 */
import type { HostEvent } from "@/lib/host/hostProtocol";

const EDITING_COMMAND = /^(edit\.|mode\.|file\.import$|repair\.|meshRepair\.|view\.(hideSelected|unhideAll|hideOthers|visualGroupsOnly)$)/;

export const isEditingCommand = (command: string) => EDITING_COMMAND.test(command);

export function endsEditingSession(event: HostEvent): boolean {
  switch (event.type) {
    case "ui.command":
      return EDITING_COMMAND.test(event.payload.command);
    case "ribbon.invoke":
    case "objects.invoke":
    case "visualGroups.invoke":
    case "inspector.act":
    case "designInsert.insert":
    case "linked.apply":
      return true;
    default:
      return false;
  }
}
