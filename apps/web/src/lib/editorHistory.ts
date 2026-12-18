import type { HistoryGroupsChange } from "@/lib/visualGroups";
import type { WorkplaneNote, WorkplaneShape } from "@/types/layerling";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import { canonicalizeChanged } from "@/lib/document/canonicalOnce";
import { changedFields } from "@/lib/document/asyncTicket";
import { normalizeNotes, notesSignature } from "@/lib/workplaneNotes";
import {
  normalizePlacementWorkplane,
  placementWorkplaneFingerprint,
  placementWorkplaneIsBase,
  type PlacementWorkplane,
} from "@/lib/placementWorkplane";

export const MAX_EDITOR_HISTORY_ENTRIES = 5000;
export type EditorHistoryExportLimit = "unlimited" | number;

export type EditorHistoryEntry = {
  shapes: WorkplaneShape[];
  selectedIds: string[];
  /**
   * Die Notizen dieses Standes. Sie liegen im selben Eintrag wie die Koerper,
   * damit Rueckgaengig sie mitnimmt und jeder Weg, der schon einen Verlauf
   * traegt - Projektspeicher, Paketformat -, sie ohne Zutun mittraegt.
   */
  notes?: WorkplaneNote[];
  /**
   * Die Arbeitsebene dieses Standes, damit auch das Setzen oder Zuruecksetzen
   * einer Arbeitsebene rueckgaengig gemacht werden kann.
   */
  placementWorkplane?: PlacementWorkplane;
  /**
   * Wann dieser Stand entstanden ist, in Millisekunden seit 1970. Neue Staende
   * bekommen die Zeit beim Anlegen; aeltere Projekte tragen sie nicht, und der
   * Verlaufsblick zeigt dann nur die Nummer des Standes.
   */
  at?: number;
  /**
   * The plate layout this state was made with (L1-4, P18): the plates' names and their size. A plate operation (add, rename, reorder, remove, another
   * size, a command that adds plates) is ONE step with its bodies, so Undo and Redo bring back the plates with them. Held for the session only: a saved
   * file does not carry it (the package writes its history field by field, `lylProject.ts`), so a state read from a file has none, and restoring such a
   * state leaves the plates as they are (as before P18). Not part of the fingerprint, which a saved file is checked against.
   */
  plateLayout?: PlateLayout;
  /**
   * Which objects the open Group Editing levels held when this step was made (052 C6): `membershipSignature` of the chain. Session-only and not part of the fingerprint, like `plateLayout`: a part
   * moved from one level to another changes no shape (the parts of an open group are loose objects), so without this the step would be taken for no step, and two steps with the same shapes but
   * other members would share one record of the open levels. Absent outside a session; a saved file does not carry it.
   */
  membership?: string;
  fingerprint: string;
  estimatedBytes: number;
};

/** The plates' names (`""` for an unnamed one, one entry per plate) and the plates' width (which decides where each plate lies), as a history state recorded them. */
export type PlateLayout = { readonly plates: readonly string[]; readonly width: number };

function plateLayoutsEqual(a: PlateLayout | undefined, b: PlateLayout | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.width === b.width && a.plates.length === b.plates.length && a.plates.every((name, index) => name === b.plates[index]);
}

/**
 * Whether two states have the same plate layout, as far as a step is concerned: the same plates (names, order); with more than one plate also the same
 * width, which then decides where each plate lies. With one plate its size is a setting like any other (it moves nothing) and makes no step. A state
 * without a layout (read from a file) is not told apart.
 */
export function samePlateLayout(a: PlateLayout | undefined, b: PlateLayout | undefined): boolean {
  if (!a || !b || a === b) return true;
  if (a.plates.length !== b.plates.length || a.plates.some((name, index) => name !== b.plates[index])) return false;
  return a.plates.length <= 1 || a.width === b.width;
}

/** The members of every open level, as one short string; empty when no group is open. Ids only: no shape is read. */
export function membershipSignature(levels: readonly { readonly original: { readonly id: string }; readonly childIds: readonly string[] }[]): string {
  if (!levels.length) return "";
  let hashA = 0x811c9dc5, hashB = 0x01000193;
  const mix = (text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      hashA = Math.imul(hashA ^ code, 0x01000193);
      hashB = Math.imul(hashB + code, 0x85ebca6b) ^ (hashB >>> 13);
    }
  };
  levels.forEach((level) => { mix(`<${level.original.id}`); [...level.childIds].sort().forEach((id) => mix(`,${id}`)); mix(">"); });
  return `${levels.length}:${hashA >>> 0}:${hashB >>> 0}`;
}

/** Whether two steps record the same members for the open levels (`undefined` and "" are both "no group open"). */
export const sameMembership = (a: string | undefined, b: string | undefined): boolean => (a ?? "") === (b ?? "");

/** `entry` with the members signature `signature` (none when empty), the same entry when it already has exactly that one. */
export function withMembership(entry: EditorHistoryEntry, signature: string): EditorHistoryEntry {
  if (sameMembership(entry.membership, signature)) return entry;
  const { membership: _previous, ...rest } = entry;
  const next: EditorHistoryEntry = signature ? { ...rest, membership: signature } : rest;
  const built = builtEntries.get(entry);
  if (built) builtEntries.set(next, built);
  return next;
}

/** What identifies a step in the record of the open levels (`openGroupHistoryRef`): its state and, inside a session, its members. The ONE key; nothing reads that record by fingerprint. */
export const stepKey = (entry: EditorHistoryEntry): string => (entry.membership ? `${entry.fingerprint}|${entry.membership}` : entry.fingerprint);

/** `entry` with the plate layout `layout`, the same entry when it already has exactly that one. The result is canonical as `entry` was. */
export function withPlateLayout(entry: EditorHistoryEntry, layout: PlateLayout | undefined): EditorHistoryEntry {
  if (plateLayoutsEqual(entry.plateLayout, layout)) return entry;
  const { plateLayout: _previous, ...rest } = entry;
  const next: EditorHistoryEntry = layout ? { ...rest, plateLayout: layout } : rest;
  const built = builtEntries.get(entry);
  if (built) builtEntries.set(next, { ...built, plateLayout: next.plateLayout });
  return next;
}

export type EditorHistoryState = {
  entries: EditorHistoryEntry[];
  index: number;
};

type ResourceSignature = {
  fingerprint: string;
  estimatedBytes: number;
};

const resourceSignatureCache = new WeakMap<object, ResourceSignature>();
const stringSignatureCache = new Map<string, ResourceSignature>();
const MAX_CACHED_STRING_SIGNATURES = 64;
const STREAMED_NUMERIC_ARRAY_LENGTH = 10_000;
const STREAMED_NUMERIC_ARRAY_MARKER = "$layerlingFloat64Array";
const COMPACT_RESOURCE_KEYS = new Set([
  "cadDisplayEdges",
  "edgeTreatmentHistory",
  "imagePlate",
  "importedMesh",
  "sketchProfile",
]);
const COMPACT_STRING_KEYS = new Set(["cadBrep"]);

function signatureFromSerialized(serialized: string): ResourceSignature {
  let hashA = 2166136261;
  let hashB = 5381;
  for (let index = 0; index < serialized.length; index += 1) {
    const code = serialized.charCodeAt(index);
    hashA = Math.imul(hashA ^ code, 16777619);
    hashB = Math.imul(hashB, 33) ^ code;
  }
  return {
    fingerprint: `${serialized.length}:${hashA >>> 0}:${hashB >>> 0}`,
    estimatedBytes: serialized.length * 2,
  };
}

type StreamingHashState = {
  hashA: number;
  hashB: number;
  units: number;
  estimatedBytes: number;
};

function streamingHashState(): StreamingHashState {
  return { hashA: 2166136261, hashB: 5381, units: 0, estimatedBytes: 0 };
}

function appendHashUnit(state: StreamingHashState, unit: number) {
  state.hashA = Math.imul(state.hashA ^ unit, 16777619);
  state.hashB = Math.imul(state.hashB, 33) ^ unit;
  state.units += 1;
}

function appendHashText(state: StreamingHashState, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    appendHashUnit(state, value.charCodeAt(index));
  }
  state.estimatedBytes += value.length * 2;
}

function appendHashNumber(state: StreamingHashState, value: number, view: DataView) {
  view.setFloat64(0, value, true);
  appendHashUnit(state, view.getUint32(0, true));
  appendHashUnit(state, view.getUint32(4, true));
  state.estimatedBytes += 8;
}

function signatureFromStreamingState(state: StreamingHashState, prefix: string): ResourceSignature {
  return {
    fingerprint: `${prefix}:${state.units}:${state.hashA >>> 0}:${state.hashB >>> 0}`,
    estimatedBytes: state.estimatedBytes,
  };
}

function largeNumericArraySignature(value: unknown) {
  if (!Array.isArray(value) || value.length <= STREAMED_NUMERIC_ARRAY_LENGTH) return null;
  const state = streamingHashState();
  const view = new DataView(new ArrayBuffer(8));
  appendHashText(state, `float64-array:${value.length}:`);
  for (let index = 0; index < value.length; index += 1) {
    const number = value[index];
    if (typeof number !== "number") return null;
    appendHashNumber(state, number, view);
  }
  return signatureFromStreamingState(state, "float64-v1");
}

function signatureFromStreamedValue(resource: object) {
  const state = streamingHashState();
  const view = new DataView(new ArrayBuffer(8));
  const active = new WeakSet<object>();

  const appendValue = (value: unknown, arrayValue = false): void => {
    if (value === null || (arrayValue && (value === undefined || typeof value === "function" || typeof value === "symbol"))) {
      appendHashText(state, "null;");
      return;
    }
    if (typeof value === "string") {
      appendHashText(state, `string:${value.length}:`);
      appendHashText(state, value);
      return;
    }
    if (typeof value === "number") {
      appendHashText(state, "number:");
      appendHashNumber(state, value, view);
      return;
    }
    if (typeof value === "boolean") {
      appendHashText(state, value ? "true;" : "false;");
      return;
    }
    if (typeof value === "bigint") {
      throw new TypeError("Cannot serialize a BigInt resource");
    }
    if (value === undefined || typeof value === "function" || typeof value === "symbol") {
      appendHashText(state, "undefined;");
      return;
    }

    if (active.has(value)) throw new TypeError("Cannot fingerprint a circular resource");
    active.add(value);
    if (Array.isArray(value)) {
      appendHashText(state, `array:${value.length}:`);
      for (let index = 0; index < value.length; index += 1) appendValue(value[index], true);
    } else {
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).filter((key) => {
        const item = record[key];
        return item !== undefined && typeof item !== "function" && typeof item !== "symbol";
      });
      appendHashText(state, `object:${keys.length}:`);
      for (const key of keys) {
        appendHashText(state, `key:${key.length}:`);
        appendHashText(state, key);
        appendValue(record[key]);
      }
    }
    active.delete(value);
  };

  appendValue(resource);
  return signatureFromStreamingState(state, "stream-v1");
}

function signatureWithStreamedNumericArrays(resource: object) {
  let streamedBytes = 0;
  const serialized = JSON.stringify(resource, (_key, value: unknown) => {
    const signature = largeNumericArraySignature(value);
    if (!signature) return value;
    streamedBytes += signature.estimatedBytes;
    return { [STREAMED_NUMERIC_ARRAY_MARKER]: signature.fingerprint };
  });
  const signature = signatureFromSerialized(serialized);
  return { ...signature, estimatedBytes: signature.estimatedBytes + streamedBytes };
}

function objectResourceSignature(resource: object) {
  const cached = resourceSignatureCache.get(resource);
  if (cached) return cached;
  let signature: ResourceSignature;
  try {
    signature = signatureWithStreamedNumericArrays(resource);
  } catch (error) {
    if (!(error instanceof RangeError) || !/string length/i.test(error.message)) throw error;
    signature = signatureFromStreamedValue(resource);
  }
  resourceSignatureCache.set(resource, signature);
  return signature;
}

export function immutableResourceFingerprint(resource: object) {
  return objectResourceSignature(resource).fingerprint;
}

function stringResourceSignature(resource: string) {
  const cached = stringSignatureCache.get(resource);
  if (cached) {
    stringSignatureCache.delete(resource);
    stringSignatureCache.set(resource, cached);
    return cached;
  }
  const signature = signatureFromSerialized(resource);
  stringSignatureCache.set(resource, signature);
  while (stringSignatureCache.size > MAX_CACHED_STRING_SIGNATURES) {
    const oldest = stringSignatureCache.keys().next().value;
    if (oldest === undefined) break;
    stringSignatureCache.delete(oldest);
  }
  return signature;
}

export function serializedSceneSignature(shapes: WorkplaneShape[]) {
  const countedObjects = new Set<object>();
  const countedStrings = new Set<string>();
  let resourceBytes = 0;
  const serialized = JSON.stringify(shapes.map(canonicalizeShape), (key, value: unknown) => {
    if (COMPACT_RESOURCE_KEYS.has(key) && value !== null && typeof value === "object") {
      const signature = objectResourceSignature(value);
      if (!countedObjects.has(value)) {
        countedObjects.add(value);
        resourceBytes += signature.estimatedBytes;
      }
      return { $resource: key, fingerprint: signature.fingerprint };
    }
    if (COMPACT_STRING_KEYS.has(key) && typeof value === "string" && value.length > 0) {
      const signature = stringResourceSignature(value);
      if (!countedStrings.has(value)) {
        countedStrings.add(value);
        resourceBytes += signature.estimatedBytes;
      }
      return { $resource: key, fingerprint: signature.fingerprint };
    }
    return value;
  });
  const signature = signatureFromSerialized(serialized);
  return {
    fingerprint: signature.fingerprint,
    estimatedBytes: signature.estimatedBytes + resourceBytes,
  };
}

/**
 * What a state of the history holds, as the stored design keeps it: the scene itself, written once per state, and the
 * large parts (meshes, exact bodies, sketch profiles, picture plates) that are stored once however many states share
 * them, each under its fingerprint with its estimated size. The History view counts with it what deleting a step
 * would free (memory 14.11.2026, after #1728).
 */
export function historyEntryResources(shapes: WorkplaneShape[]): { sceneBytes: number; resources: Map<string, number> } {
  const resources = new Map<string, number>();
  const serialized = JSON.stringify(shapes.map(canonicalizeShape), (key, value: unknown) => {
    if (COMPACT_RESOURCE_KEYS.has(key) && value !== null && typeof value === "object") {
      const signature = objectResourceSignature(value);
      resources.set(`${key}:${signature.fingerprint}`, signature.estimatedBytes);
      return { $resource: key, fingerprint: signature.fingerprint };
    }
    if (COMPACT_STRING_KEYS.has(key) && typeof value === "string" && value.length > 0) {
      const signature = stringResourceSignature(value);
      resources.set(`${key}:${signature.fingerprint}`, signature.estimatedBytes);
      return { $resource: key, fingerprint: signature.fingerprint };
    }
    return value;
  });
  return { sceneBytes: serialized.length * 2, resources };
}

export function projectShapesFingerprint(shapes: WorkplaneShape[]) {
  return serializedSceneSignature(shapes).fingerprint;
}

/** Koerper, Notizen und Arbeitsebene in einem Fingerabdruck - ein Stand ist alles zusammen. */
function sceneFingerprint(shapeFingerprint: string, notes: WorkplaneNote[], workplane?: PlacementWorkplane) {
  const text = notesSignature(notes);
  const base = text ? `${shapeFingerprint}#${signatureFromSerialized(text).fingerprint}` : shapeFingerprint;
  if (!workplane || placementWorkplaneIsBase(workplane)) {
    return base;
  }
  return `${base}@${placementWorkplaneFingerprint(workplane)}`;
}

/**
 * Der Fingerabdruck dessen, was in einem Entwurf steht. Wer nur wissen will, ob
 * sich die Koerper geaendert haben, nimmt `projectShapesFingerprint`; wer
 * entscheidet, **ob gespeichert werden muss**, nimmt diesen hier - eine getippte
 * Notiz oder gewechselte Arbeitsebene ist eine Aenderung.
 */
export function projectSceneFingerprint(shapes: WorkplaneShape[], notes: WorkplaneNote[] = [], workplane?: PlacementWorkplane) {
  return sceneFingerprint(
    projectShapesFingerprint(shapes),
    normalizeNotes(notes),
    workplane ? normalizePlacementWorkplane(workplane) : undefined,
  );
}

/**
 * The entries `editorHistoryEntry` built, with the fields they were built with. An entry that comes back to `hydrateEditorHistoryState`
 * unchanged (the editor hands it the result of an earlier hydration) is canonical already: building it again would serialise the
 * whole scene a second time, for nothing. Opening a large design did that about 37 times (step 4B memory investigation).
 */
const builtEntries = new WeakMap<object, {
  shapes: WorkplaneShape[];
  selectedIds: string[];
  notes: WorkplaneNote[] | undefined;
  placementWorkplane: PlacementWorkplane | undefined;
  at: number | undefined;
  plateLayout?: PlateLayout | undefined;
}>();

export function editorHistoryEntry(
  shapes: WorkplaneShape[],
  selectedIds: string[],
  notes: WorkplaneNote[] = [],
  workplane?: PlacementWorkplane,
  at?: number,
): EditorHistoryEntry {
  // L1-6a (P20, the A2 identity invariant): an entry holds the document's own canonical objects, not copies of them, so Undo and Redo bring back the very
  // objects of the step (its groups, their parts arrays at every depth, their meshes). A shape not yet canonical is canonicalized here, once, and is canonical
  // from then on (`canonicalizeChanged`); canonicalizing a canonical shape again would give an equal copy, and the same fingerprint.
  const canonicalShapes = shapes.map(canonicalizeChanged);
  const validSelection = selectedIds.filter((id, index) => selectedIds.indexOf(id) === index && canonicalShapes.some((shape) => shape.id === id));
  const canonicalNotes = normalizeNotes(notes);
  const normalizedWorkplane = workplane ? normalizePlacementWorkplane(workplane) : undefined;
  const signature = serializedSceneSignature(canonicalShapes);
  // Die Notizen gehen in den Fingerabdruck ein, sonst haelt das Paketformat
  // zwei Staende, die sich nur in einer Notiz unterscheiden, fuer denselben und
  // legt sie zusammen - die Notiz waere dann beim naechsten Oeffnen weg.
  const noteText = notesSignature(canonicalNotes);
  const entry: EditorHistoryEntry = {
    shapes: canonicalShapes,
    selectedIds: validSelection,
    fingerprint: sceneFingerprint(signature.fingerprint, canonicalNotes, normalizedWorkplane),
    estimatedBytes: signature.estimatedBytes + noteText.length * 2 + (normalizedWorkplane ? 96 : 0),
  };
  if (canonicalNotes.length > 0) entry.notes = canonicalNotes;
  if (normalizedWorkplane && !placementWorkplaneIsBase(normalizedWorkplane)) {
    entry.placementWorkplane = normalizedWorkplane;
  }
  if (typeof at === "number" && Number.isFinite(at)) entry.at = at;
  builtEntries.set(entry, { shapes: entry.shapes, selectedIds: entry.selectedIds, notes: entry.notes, placementWorkplane: entry.placementWorkplane, at: entry.at });
  return entry;
}

/**
 * Ein Stand des Verlaufs, so wie der Editor ihn braucht: Koerper, Auswahl,
 * Notizen, Arbeitsebene und die Hoehe, die zu ihr gehoert. Rueckgaengig,
 * Wiederherstellen und der Verlaufsblick lesen alle denselben Eintrag so.
 */
export type ResolvedHistoryState = {
  entry: EditorHistoryEntry;
  index: number;
  shapes: WorkplaneShape[];
  selectedIds: string[];
  notes: WorkplaneNote[];
  placementWorkplane: PlacementWorkplane;
  placementElevation: number;
};

export function historyStateAt(entries: EditorHistoryEntry[], requestedIndex: number): ResolvedHistoryState | null {
  if (entries.length === 0) return null;
  const index = Math.min(Math.max(0, Math.round(requestedIndex)), entries.length - 1);
  const entry = entries[index];
  const shapes = (entry?.shapes ?? []).map(canonicalizeShape);
  const selectedIds = (entry?.selectedIds ?? []).filter((id) => shapes.some((shape) => shape.id === id));
  const placementWorkplane = normalizePlacementWorkplane(entry?.placementWorkplane);
  const horizontal = Math.abs(placementWorkplane.normal.x) < 1e-6
    && Math.abs(placementWorkplane.normal.y - 1) < 1e-6
    && Math.abs(placementWorkplane.normal.z) < 1e-6;
  return {
    entry,
    index,
    shapes,
    selectedIds,
    notes: normalizeNotes(entry?.notes),
    placementWorkplane,
    placementElevation: horizontal ? placementWorkplane.origin.y : 0,
  };
}

/**
 * Der Verlauf eines Projekts, das aus einem frueheren Stand hervorgeht: alles
 * bis zu diesem Stand, nichts danach. Was hinter ihm lag, waere im neuen
 * Projekt ein Wiederherstellen in eine Zukunft, die es dort nie gab.
 */
export function editorHistoryBranch(
  entries: EditorHistoryEntry[],
  requestedIndex: number,
  limit: EditorHistoryExportLimit = "unlimited",
): EditorHistoryState {
  if (entries.length === 0) return { entries: [], index: 0 };
  const index = Math.min(Math.max(0, requestedIndex), entries.length - 1);
  return editorHistoryForExport(entries.slice(0, index + 1), index, limit);
}

/**
 * Die Notizen des Standes, auf den ein Verlauf gerade zeigt. Sie sind die
 * Antwort auf „welche Notizen gehoeren zu diesen Koerpern" - ein gespeicherter
 * Verlauf traegt sie, und wer ihn wieder aufsetzt, muss sie mitgeben, sonst
 * haelt `hydrateEditorHistoryState` den Stand fuer einen anderen und wirft den
 * ganzen Verlauf weg.
 */
export function notesForHistoryIndex(entries: EditorHistoryEntry[] | undefined, index: number | undefined): WorkplaneNote[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const bounded = Number.isInteger(index) ? Math.min(Math.max(0, index as number), entries.length - 1) : entries.length - 1;
  return normalizeNotes(entries[bounded]?.notes);
}

/**
 * Die Arbeitsebene des Standes, auf den ein Verlauf gerade zeigt.
 */
export function workplaneForHistoryIndex(
  entries: EditorHistoryEntry[] | undefined,
  index: number | undefined,
  fallback?: PlacementWorkplane,
): PlacementWorkplane | undefined {
  if (!Array.isArray(entries) || entries.length === 0) return fallback;
  const bounded = Number.isInteger(index) ? Math.min(Math.max(0, index as number), entries.length - 1) : entries.length - 1;
  const found = entries[bounded]?.placementWorkplane;
  return found ? normalizePlacementWorkplane(found) : fallback;
}

export function boundedEditorHistory(entries: EditorHistoryEntry[], limit: EditorHistoryExportLimit = "unlimited") {
  return boundedEditorHistoryState(entries, entries.length - 1, limit).entries;
}

export function boundedEditorHistoryState(
  entries: EditorHistoryEntry[],
  requestedIndex: number,
  limit: EditorHistoryExportLimit = "unlimited",
): EditorHistoryState {
  if (entries.length === 0) return { entries: [], index: 0 };
  const index = Math.min(Math.max(0, requestedIndex), entries.length - 1);
  const retainedActions = limit === "unlimited"
    ? MAX_EDITOR_HISTORY_ENTRIES - 1
    : Math.min(MAX_EDITOR_HISTORY_ENTRIES - 1, Math.max(1, Math.round(limit)));
  const maxEntries = retainedActions + 1;
  if (entries.length <= maxEntries) return { entries, index };
  let start = Math.max(0, index - retainedActions);
  const end = Math.min(entries.length, start + maxEntries);
  if (end - start < maxEntries) start = Math.max(0, end - maxEntries);
  const bounded = entries.slice(start, end);
  return { entries: bounded, index: index - start };
}

/** How long a pause between two arrow-key presses may be and still count as one run (#370). */
export const KEY_RUN_GAP_MS = 1500;

/**
 * The last step an arrow key made: what it moved, when, and the history entry it left (#370).
 * A press that comes soon after, on the same thing, and while that entry is still the newest,
 * replaces the entry instead of adding one, so a run of presses is one step of the history.
 */
export type KeyRun = { key: string; at: number; entry: unknown };

export function continuesKeyRun(run: KeyRun | null, key: string, now: number, currentEntry: unknown, currentIsNewest: boolean) {
  return run !== null && run.key === key && currentIsNewest && currentEntry !== undefined && run.entry === currentEntry && now - run.at <= KEY_RUN_GAP_MS;
}

/**
 * L1-6a (P20): A STEP OF THE HISTORY AS AN AMENDMENT NAMES IT. A command that FINISHES the step it made, after a wait (the keep-parts rebuild, the thread
 * recut, Add to group after Take out), marks that step when it starts and amends it only if it is still THE step: the current one, the newest one, and the
 * same step (made at the same time, with the same content). A step added after it, an Undo, a Redo to another step, a branch, another history (a group
 * editing session's, a document opened in its place) all end it. A rewrite that is not a new step (the selection it records, a plate layout stamped on it)
 * does not. The mark says nothing about the document: the command's ticket and the boundary's checks judge that, every time; this only says whether amending
 * is still the appropriate way to write.
 */
export type HistoryStepMark = { readonly index: number; readonly length: number; readonly at: number | undefined; readonly fingerprint: string };

export function markHistoryStep(entries: readonly EditorHistoryEntry[], index: number): HistoryStepMark | null {
  const entry = entries[index];
  return entry ? { index, length: entries.length, at: entry.at, fingerprint: entry.fingerprint } : null;
}

/** Whether the step `mark` names may be FINISHED now: it is the current step, the newest one, and the same step (see `HistoryStepMark`). */
export function finishesHistoryStep(mark: HistoryStepMark | null, entries: readonly EditorHistoryEntry[], index: number): boolean {
  if (!mark || mark.index !== mark.length - 1) return false;
  const entry = entries[index];
  return Boolean(entry) && index === mark.index && entries.length === mark.length && entry.at === mark.at && entry.fingerprint === mark.fingerprint;
}

/** Whether `entry` records `shape` exactly as it is (by id, every field). */
export function entryRecords(entry: EditorHistoryEntry | undefined, shape: WorkplaneShape): boolean {
  const recorded = entry?.shapes.find((candidate) => candidate.id === shape.id);
  return Boolean(recorded) && (recorded === shape || changedFields(recorded!, shape).length === 0);
}

/**
 * L1-6a: THE CURRENT STEP NORMALIZED IN PLACE (the hollowed-body rebuild). A hollowed body that was resized is hollowed again in the background; its result
 * is what the step should have held all along, so it replaces the body IN the current step (wherever that step stands: after an Undo to it, the Redo after
 * it stays as it was) instead of adding a step (Undo could never keep the stale body: the rebuild would run again). Only if the current step records the body
 * exactly as the rebuild read it (`base`); null otherwise (nothing is written). The replacement keeps when the step was made and its plate layout: before,
 * the rewrite dropped the plate layout, and Undo or Redo to that step then left the plates as they were (L1-V90). Every other entry is the same object.
 */
export function amendCurrentEntry(
  entries: readonly EditorHistoryEntry[],
  index: number,
  base: WorkplaneShape,
  rebuild: (entry: EditorHistoryEntry) => EditorHistoryEntry,
): EditorHistoryEntry[] | null {
  const current = entries[index];
  if (!current || !entryRecords(current, base)) return null;
  const made = rebuild(current);
  const timed: EditorHistoryEntry = typeof current.at === "number" ? { ...made, at: current.at } : made;
  const amended = withMembership(withPlateLayout(timed, current.plateLayout), current.membership ?? "");
  return entries.map((entry, at) => (at === index ? amended : entry));
}

/**
 * L1-6a (P20): WHAT UNDO AND REDO WRITE, from the entry alone, for both directions (one function; before, Undo and Redo each restored every part by hand).
 * The shapes are the entry's own objects (A2: restored historical objects, not equal copies); the selection keeps only objects the entry holds; the
 * elevation follows the workplane (a face workplane has none); the plate layout is the entry's (none for a state read from a file: the plates stay as they
 * are); the Visual Groups membership changes to take back (Undo) or bring again (Redo) are those of the step crossed.
 */
export type HistoryRestoration = {
  index: number;
  entry: EditorHistoryEntry;
  shapes: WorkplaneShape[];
  selectedIds: string[];
  notes: WorkplaneNote[];
  placementWorkplane: PlacementWorkplane;
  placementElevation: number;
  plateLayout: PlateLayout | undefined;
  /** null: no Visual Groups change goes with this restoration (the end of a group editing session takes back its own, L1-6b). */
  membership: { entry: EditorHistoryEntry; direction: "undo" | "redo" } | null;
};

export function restorationOf(entries: readonly EditorHistoryEntry[], from: number, to: number): HistoryRestoration {
  const entry = entries[to];
  const shapes = (entry?.shapes ?? []).map(canonicalizeChanged);
  const selectedIds = (entry?.selectedIds ?? []).filter((id) => shapes.some((shape) => shape.id === id));
  const placementWorkplane = normalizePlacementWorkplane(entry?.placementWorkplane);
  const horizontal = Math.abs(placementWorkplane.normal.x) < 1e-6 && Math.abs(placementWorkplane.normal.y - 1) < 1e-6 && Math.abs(placementWorkplane.normal.z) < 1e-6;
  const direction = to < from ? "undo" : "redo";
  return {
    index: to,
    entry,
    shapes,
    selectedIds,
    notes: normalizeNotes(entry?.notes),
    placementWorkplane,
    placementElevation: horizontal ? placementWorkplane.origin.y : 0,
    plateLayout: entry?.plateLayout,
    membership: { entry: direction === "undo" ? entries[from] : entry, direction },
  };
}

/*
 * The Visual Group changes a step made (lib/visualGroups.ts), kept beside its history entry (entries are sealed). Whoever makes a copy of a step's entry
 * must hand them on to the copy: a change of selection alone rewrites the entry, and without this Undo left imported groups behind (Build 0186).
 */
const groupChanges = new WeakMap<EditorHistoryEntry, HistoryGroupsChange[]>();

export function groupChangesOfStep(step: EditorHistoryEntry | undefined): HistoryGroupsChange[] | undefined {
  return step ? groupChanges.get(step) : undefined;
}

export function setGroupChangesOfStep(step: EditorHistoryEntry, changes: HistoryGroupsChange[]): void {
  groupChanges.set(step, changes);
}

/** The same step with another selection. */
export function reselected(step: EditorHistoryEntry, selectedIds: EditorHistoryEntry["selectedIds"]): EditorHistoryEntry {
  const copy = { ...step, selectedIds };
  const changes = groupChanges.get(step);
  if (changes) groupChanges.set(copy, changes);
  return copy;
}

/**
 * Puts a new state into the history after the current one. With `replaceCurrent` the newest entry
 * is replaced instead, for a run of arrow-key presses (#370); a run that ends where it started
 * leaves no entry at all.
 */
export function appendEditorHistorySnapshot(
  entries: EditorHistoryEntry[],
  requestedIndex: number,
  entry: EditorHistoryEntry,
  limit: EditorHistoryExportLimit = "unlimited",
  now: number = Date.now(),
  replaceCurrent = false,
) {
  const index = Math.min(Math.max(0, requestedIndex), Math.max(0, entries.length - 1));
  const current = entries[index];
  if (current?.fingerprint === entry.fingerprint && samePlateLayout(current.plateLayout, entry.plateLayout) && sameMembership(current.membership, entry.membership)) {
    const selectionChanged = current.selectedIds.join("\0") !== entry.selectedIds.join("\0");
    return {
      entries: selectionChanged ? entries.map((candidate, candidateIndex) => candidateIndex === index ? reselected(candidate, entry.selectedIds) : candidate) : entries,
      index,
      changed: false,
    };
  }

  // Ein neuer Stand bekommt seine Zeit hier, wo er in den Verlauf kommt - und
  // nur hier, damit ein Eintrag, der bloss verglichen wird, keine traegt.
  const stamped: EditorHistoryEntry = typeof entry.at === "number" && Number.isFinite(entry.at) ? entry : { ...entry, at: now };
  if (replaceCurrent && index > 0 && index === entries.length - 1) {
    const before = entries[index - 1];
    const nextEntries = before.fingerprint === entry.fingerprint && samePlateLayout(before.plateLayout, entry.plateLayout) && sameMembership(before.membership, entry.membership)
      ? entries.slice(0, index)
      : [...entries.slice(0, index), stamped];
    return { entries: nextEntries, index: nextEntries.length - 1, changed: true };
  }
  const nextEntries = boundedEditorHistory([...entries.slice(0, index + 1), stamped], limit);
  return { entries: nextEntries, index: nextEntries.length - 1, changed: true };
}

/**
 * Every save and every project snapshot runs the whole history through
 * `hydrateEditorHistoryState`, and rebuilding an entry means serializing and
 * hashing all of its shapes. A design with a long history and many bodies spent
 * over half a second on that for states that had not changed since the last
 * save. An entry that is the same object, with the same parts, comes out the
 * same - so the result is remembered on the entry itself.
 */
const hydratedEntryCache = new WeakMap<object, {
  shapes: unknown;
  selectedIds: unknown;
  notes: unknown;
  placementWorkplane: unknown;
  at: unknown;
  plateLayout: unknown;
  /** Only matters for an entry without a workplane of its own, which takes the current one. */
  inheritedWorkplane: string | null;
  result: EditorHistoryEntry;
}>();

export function hydrateEditorHistoryState(
  currentShapes: WorkplaneShape[],
  storedEntries: EditorHistoryEntry[] | undefined,
  requestedIndex: number | undefined,
  limit: EditorHistoryExportLimit = "unlimited",
  currentNotes: WorkplaneNote[] = [],
  currentWorkplane?: PlacementWorkplane,
): EditorHistoryState {
  const fallback = editorHistoryEntry(currentShapes, [], currentNotes, currentWorkplane);
  if (!Array.isArray(storedEntries) || storedEntries.length === 0) {
    return { entries: [fallback], index: 0 };
  }

  try {
    const inheritedWorkplane = currentWorkplane ? placementWorkplaneFingerprint(currentWorkplane) : "";
    const normalized = storedEntries.map((entry) => {
      const cacheable = entry !== null && typeof entry === "object";
      // Built by editorHistoryEntry and not touched since: rebuilding gives the same entry, unless a workplane would be inherited from
      // `currentWorkplane` (an entry without one takes the current one when that is not the base plate).
      const built = cacheable ? builtEntries.get(entry) : undefined;
      if (
        built
        && built.shapes === entry.shapes
        && built.selectedIds === entry.selectedIds
        && built.notes === entry.notes
        && built.placementWorkplane === entry.placementWorkplane
        && built.at === entry.at
        && built.plateLayout === entry.plateLayout
        && (entry.placementWorkplane !== undefined || currentWorkplane === undefined || placementWorkplaneIsBase(currentWorkplane))
      ) {
        return entry;
      }
      const cached = cacheable ? hydratedEntryCache.get(entry) : undefined;
      const inherited = entry?.placementWorkplane ? null : inheritedWorkplane;
      if (
        cached
        && cached.shapes === entry.shapes
        && cached.selectedIds === entry.selectedIds
        && cached.notes === entry.notes
        && cached.placementWorkplane === entry.placementWorkplane
        && cached.at === entry.at
        && cached.plateLayout === entry.plateLayout
        && cached.inheritedWorkplane === inherited
      ) {
        return cached.result;
      }
      const result = withPlateLayout(editorHistoryEntry(
        Array.isArray(entry?.shapes) ? entry.shapes : [],
        Array.isArray(entry?.selectedIds) ? entry.selectedIds.filter((id): id is string => typeof id === "string") : [],
        normalizeNotes(entry?.notes),
        entry?.placementWorkplane ?? currentWorkplane,
        typeof entry?.at === "number" && Number.isFinite(entry.at) ? entry.at : undefined,
      ), entry?.plateLayout);
      if (cacheable) {
        hydratedEntryCache.set(entry, {
          shapes: entry.shapes,
          selectedIds: entry.selectedIds,
          notes: entry.notes,
          placementWorkplane: entry.placementWorkplane,
          at: entry.at,
          plateLayout: entry.plateLayout,
          inheritedWorkplane: inherited,
          result,
        });
      }
      return result;
    });
    const index = Number.isInteger(requestedIndex)
      ? Math.min(Math.max(0, requestedIndex as number), normalized.length - 1)
      : normalized.length - 1;
    // A caller that knows no workplane (the start page building its cache from a loaded design) takes the one
    // the entry itself was recorded on; comparing it to the base plate threw away the whole history of any
    // design whose last step was made on a face workplane (#390).
    const stored = normalized[index];
    const expected = currentWorkplane === undefined && stored?.placementWorkplane
      ? editorHistoryEntry(currentShapes, [], currentNotes, stored.placementWorkplane)
      : fallback;
    if (stored?.fingerprint !== expected.fingerprint) {
      return { entries: [fallback], index: 0 };
    }

    return boundedEditorHistoryState(normalized, index, limit);
  } catch {
    return { entries: [fallback], index: 0 };
  }
}

export function editorHistoryForExport(
  entries: EditorHistoryEntry[],
  requestedIndex: number,
  limit: EditorHistoryExportLimit,
): EditorHistoryState {
  if (entries.length === 0) return { entries: [], index: 0 };
  const index = Math.min(Math.max(0, requestedIndex), entries.length - 1);
  if (limit === "unlimited") return { entries, index };
  const start = Math.max(0, index - limit);
  return {
    entries: entries.slice(start, index + 1),
    index: index - start,
  };
}
