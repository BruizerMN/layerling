/**
 * L1-5 (P18): THE DEPENDENCY TICKET of an asynchronous command. Taken BEFORE the wait (a worker, the kernel, a file, a timer, a native question), judged at
 * the command's final write, inside the command boundary, against the document as it is then.
 *
 * What a ticket depends on (P17, P18: the operation's ACTUAL dependencies, not merely that its operands still exist):
 *  - the DOCUMENT: the same store, not replaced since (open, revert, recovery, history restore, load: `DocumentStore.replacements`);
 *  - the EDITING CONTEXT: the same activation (a group editing session entered, left, or left and entered again counts as changed);
 *  - each OPERAND, as it was when the result was computed (its `base`), and how the command uses it:
 *      "input"   it was read; the result goes elsewhere (a new object, another object). Every field it depends on must be as it was.
 *      "rebuild" the result REPLACES it under the same id. Three-way, field by field: a field the person changed during the wait is KEPT, unless the result
 *                writes that field too or the result depends on it (then the command refuses; it never overwrites a newer accepted edit with stale state).
 *      "consume" it is taken away or replaced by other objects. ANY change of it during the wait refuses: what the person changed would be lost with it.
 *    What an operand's result does NOT depend on is said by the command, per operand (`compatible`): fields whose change cannot make the result wrong. The
 *    always-compatible fields are what no geometry depends on (name, colour, visibility, see-through, the locks: a lock is judged by the boundary itself).
 *    L1-5 part 2 (P19): what the computation READS is not the same as what its result WRITES. A command that copies an operand's name or colour into what it
 *    makes (a hole named after the punch, a body in the source's colour) READS those fields: it names them (`reads`), and they leave the compatible set,
 *    so a change of them during the wait refuses instead of being merged (a three-way merge alone would keep the new name on the operand and the old one in
 *    the copy). Every field that is neither compatible nor written is a dependency by default: a command must say what it does NOT read, never the reverse.
 *  - the document SETTINGS the computation read (`settings`: e.g. the triangle limit of a Boolean, the printer a plate is split for): any change refuses.
 *
 * The ticket never retargets: it names its operands by id, and a missing operand refuses. Selection changes are not dependencies (the command acts on what it
 * captured). Superseding requests stay the command's own (a latest-request token), the ticket adds the document, context and operand protections to them.
 */
import type { WorkplaneShape } from "@/types/layerling";

export type DocumentIdentity = { readonly store: object; readonly replacements: number };
export type OperandUse = "input" | "rebuild" | "consume";
export type TicketOperand = { readonly id: string; readonly base: WorkplaneShape; readonly use: OperandUse; readonly compatible: ReadonlySet<string> };
export type AsyncTicket = {
  readonly label: string;
  readonly document: DocumentIdentity;
  readonly context: number;
  readonly operands: readonly TicketOperand[];
  /** Document settings the computation read, with the values it read (L1-5 part 2). */
  readonly settings: Readonly<Record<string, unknown>>;
};

/** Fields no asynchronous result depends on: what an object is called, its colour, whether it is shown or see-through, and its locks (judged by the boundary). */
export const ALWAYS_COMPATIBLE: readonly string[] = ["name", "color", "hidden", "transparent", "locked", "shapeLocked"];
/** The display fields a command COPIES when it copies an operand into what it makes (L1-5 part 2: `reads` for such an operand). */
export const COPIED_DISPLAY_FIELDS: readonly string[] = ["name", "color", "hidden", "transparent"];
/** Where an object stands: compatible for a result built in the object's own frame (a QR code, a board, an icon) and placed by the object's own fields. */
export const PLACEMENT_FIELDS: readonly string[] = ["x", "z", "elevation", "rotation", "rotationX", "rotationZ"];

export type TicketRefusal =
  | { reason: "document" }
  | { reason: "context" }
  | { reason: "settings"; keys: string[] }
  | { reason: "gone"; id: string }
  | { reason: "changed"; id: string; fields: string[] }
  | { reason: "conflict"; id: string; fields: string[] };

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** The fields in which two versions of an object differ (absent and undefined are the same). */
export function changedFields(a: WorkplaneShape, b: WorkplaneShape): string[] {
  if (a === b) return [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((key) => !same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

export function takeTicket(
  label: string,
  document: DocumentIdentity,
  context: number,
  operands: ReadonlyArray<{ base: WorkplaneShape; use: OperandUse; compatible?: readonly string[]; reads?: readonly string[] }>,
  settings: Readonly<Record<string, unknown>> = {},
): AsyncTicket {
  return {
    label,
    document,
    context,
    operands: operands.map((operand) => {
      const read = new Set(operand.reads ?? []);
      const compatible = operand.use === "consume" ? [] : [...ALWAYS_COMPATIBLE, ...(operand.compatible ?? [])].filter((field) => !read.has(field));
      return { id: operand.base.id, base: operand.base, use: operand.use, compatible: new Set(compatible) };
    }),
    settings: { ...settings },
  };
}

/**
 * Judges the ticket against the document as it is now. Null: every dependency holds (a "rebuild" operand may have compatible changes, which `rebuilt` keeps).
 */
export function judgeTicket(
  ticket: AsyncTicket,
  now: { document: DocumentIdentity; context: number; shapes: readonly WorkplaneShape[]; settings?: Readonly<Record<string, unknown>> },
): TicketRefusal | null {
  if (now.document.store !== ticket.document.store || now.document.replacements !== ticket.document.replacements) return { reason: "document" };
  if (now.context !== ticket.context) return { reason: "context" };
  const settingKeys = Object.keys(ticket.settings);
  if (settingKeys.length) {
    // A ticket that read settings is judged against them; a judge that cannot say what they are now refuses (never assumed unchanged).
    const changed = settingKeys.filter((key) => !now.settings || !same(now.settings[key], ticket.settings[key]));
    if (changed.length) return { reason: "settings", keys: changed };
  }
  const byId = new Map(now.shapes.map((shape) => [shape.id, shape]));
  for (const operand of ticket.operands) {
    const current = byId.get(operand.id);
    if (!current) return { reason: "gone", id: operand.id };
    const changed = changedFields(operand.base, current).filter((field) => !operand.compatible.has(field));
    if (changed.length) return { reason: "changed", id: operand.id, fields: changed };
  }
  return null;
}

/**
 * A "rebuild" operand's result, written onto the object AS IT IS NOW: the fields the result changed (against the base it was built from) are taken from the
 * result; every other field is the current one, so a compatible edit made during the wait (a rename, a colour, a move where placement is compatible) is kept.
 * A field both the person and the result changed is a conflict: refused (never the stale value over the newer one, never silently the newer one under a
 * result that wanted another).
 */
export function rebuilt(operand: TicketOperand, current: WorkplaneShape, result: WorkplaneShape): WorkplaneShape | { conflict: string[] } {
  const written = changedFields(operand.base, result);
  const edited = new Set(changedFields(operand.base, current));
  const conflict = written.filter((field) => edited.has(field));
  if (conflict.length) return { conflict };
  if (edited.size === 0) return result;
  const merged: Record<string, unknown> = { ...current };
  for (const field of written) {
    if (field in result && (result as Record<string, unknown>)[field] !== undefined) merged[field] = (result as Record<string, unknown>)[field];
    else Reflect.deleteProperty(merged, field);
  }
  return merged as WorkplaneShape;
}

/**
 * Whether the final write of an asynchronous command may move the selection (U3). A late result must not take the person
 * away from what they have deliberately selected since asking for it.
 *
 * `planned` is what the write would select, `asked` what was selected when the ticket was taken, `now` what is selected at
 * the write, `operands` the objects the command worked on. It may move only if the selection is as it was, and it
 * re-selects an object it worked on only while that object is still selected (the ticket may have been taken after the
 * person had moved on: an edit that waited its turn).
 */
export function mayMoveSelection(planned: readonly string[], asked: readonly string[], now: readonly string[], operands: readonly string[]): boolean {
  if (asked.length !== now.length || !asked.every((id) => now.includes(id))) return false;
  return planned.every((id) => !operands.includes(id) || now.includes(id));
}

/**
 * The same rule for a write that has no ticket but was made after a wait (U3): what to select, given what was selected when
 * it was asked for and what is selected now. A later selection is kept, less what the write removes; when nothing of it
 * survives (parts of a group that the write closes), the write's own selection stands.
 */
export function selectionAfterWait(planned: readonly string[], asked: readonly string[], now: readonly string[], remaining: readonly { id: string }[]): string[] {
  if (asked.length === now.length && asked.every((id) => now.includes(id))) return [...planned];
  const left = new Set(remaining.map((shape) => shape.id));
  const kept = now.filter((id) => left.has(id));
  return now.length > 0 && kept.length === 0 ? [...planned] : kept;
}
