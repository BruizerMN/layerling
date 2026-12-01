/**
 * Build 0141: a value typed into an Inspector field and not yet committed (no Return, no Tab) belongs to the object it was typed for.
 * Anything about to change the selection first asks the field to leave, which commits the draft through the field's own blur handler, while the
 * Inspector still shows the original object. Without this a Workspace click kept the focus in the field (several tools take the pointer press, and
 * with it the browser takes back the focus change) and the draft was lost or committed to the NEXT object; a click in the native Objects Sidebar
 * committed the draft but the selection it asked for was undone by that commit.
 *
 * Only fields of the docked Inspector (the native app); the browser edition's panel is untouched. Returns whether a field was asked to leave.
 */
export function commitPendingInspectorEdit(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return false;
  if (!active.closest(".native-inspector-dock")) return false;
  active.blur();
  return true;
}
