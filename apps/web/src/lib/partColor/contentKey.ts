/**
 * What a group's colours depend on, written out exactly: two inputs have the same key text only when the colouring
 * would give the same result for both.
 *
 * The rule is inclusion by default. Every field of the merged mesh and of every part, at every depth, goes in, except
 * the few shown not to reach the colouring. Taking in too much only costs a second computation; leaving something out
 * would show one object's colours on another.
 *
 * Beyond the shapes, three things outside them change what a source looks like, and all are part of the key:
 * the geometry kernel arriving (filled and outlined texts, bins with labels or compartments, painted bodies), fonts
 * and their letters arriving, and whether a plain group among the sources has its merged display body yet.
 */
import { groupDisplayMergeable } from "@/lib/groupColors";
import { manifoldRevision } from "@/lib/manifoldHandle";
import type { ArrayContents, ArrayRecord } from "@/lib/partColor/arrayContents";
import { PART_COLOUR_ALGORITHM } from "@/lib/partColor/ownership";
import { customFontRevision, textFontsLoaded } from "@/lib/textFonts";
import { canonicalizeShape } from "@/lib/workplaneShapes";
import type { WorkplaneShape } from "@/types/layerling";

/** Fields of a part that the colouring never reads. `locked` reaches it only through the display merge, which the key states itself. */
const UNREAD_PART_FIELDS: ReadonlySet<string> = new Set(["id", "name", "locked", "previewOnly", "storageResourceId"]);
/** Where a mesh is stored, not what it is. */
const UNREAD_MESH_FIELDS: ReadonlySet<string> = new Set(["assetId", "storageResourceId"]);
/** Shorter number lists are written into the text; longer ones are identified by their content. */
const INLINE_NUMBERS = 32;

export type PartColorEnvironment = {
  /** How the viewport draws ruler lengths. */
  rulerInch: unknown;
  /** Whether this group would be drawn from its merged display body now (and not from its separate parts). */
  displayMeshReady: (group: WorkplaneShape) => boolean;
};

export type PartColorKey = { text: string; arrays: ArrayRecord[] };

type Mesh = NonNullable<WorkplaneShape["importedMesh"]>;

export function partColorKey(mesh: Mesh, parts: WorkplaneShape[], contents: ArrayContents, environment: PartColorEnvironment): PartColorKey {
  const arrays: ArrayRecord[] = [];
  const fonts = new Set<string>();
  const merged: boolean[] = [];

  const write = (value: unknown): string => {
    if (typeof value === "number") return String(value); // writes -0 as "0": one value here, as in arrayContents.ts
    if (typeof value === "string") return JSON.stringify(value);
    if (value === null || typeof value !== "object") return String(value);
    if (ArrayBuffer.isView(value) || (Array.isArray(value) && value.length > INLINE_NUMBERS && value.every((entry) => typeof entry === "number"))) {
      const record = contents.intern(value as unknown as ArrayLike<number>);
      arrays.push(record);
      return `#${record.serial}`;
    }
    if (Array.isArray(value)) return `[${value.map(write).join(",")}]`;
    return writeObject(value as Record<string, unknown>);
  };
  const writeObject = (object: Record<string, unknown>, unread?: ReadonlySet<string>): string => {
    const fields: string[] = [];
    for (const name of Object.keys(object).sort()) {
      const value = object[name];
      if (value === undefined || typeof value === "function" || unread?.has(name)) continue;
      if (name === "importedMesh" && value) fields.push(`${name}:${writeObject(value as Record<string, unknown>, UNREAD_MESH_FIELDS)}`);
      else if (name === "groupedShapes" && Array.isArray(value)) fields.push(`${name}:[${(value as WorkplaneShape[]).map(writePart).join(",")}]`);
      else fields.push(`${name}:${write(value)}`);
    }
    return `{${fields.join(",")}}`;
  };
  const writePart = (part: WorkplaneShape): string => {
    for (const font of [part.font, part.gridfinityLabelFont]) if (font) fonts.add(font);
    return writeObject(part as unknown as Record<string, unknown>, UNREAD_PART_FIELDS);
  };

  // Asked of the objects as they are, which is what the colouring draws, not of their canonical form.
  const askMerges = (list: WorkplaneShape[]) => {
    for (const part of list) {
      if (groupDisplayMergeable(part)) merged.push(environment.displayMeshReady(part));
      if (part.groupedShapes) askMerges(part.groupedShapes);
    }
  };
  askMerges(parts);

  // Over the canonical form: the same content written two ways (a rotation of 0 or none) is one input.
  const body = `${writeObject(mesh as unknown as Record<string, unknown>, UNREAD_MESH_FIELDS)}|[${parts.map((part) => writePart(canonicalizeShape(part))).join(",")}]`;
  const outside = write({
    algorithm: PART_COLOUR_ALGORITHM,
    kernel: manifoldRevision(),
    fontsLoaded: textFontsLoaded(),
    lentLetters: customFontRevision(undefined),
    fonts: [...fonts].sort().map((font) => [font, customFontRevision(font)]),
    rulerInch: environment.rulerInch,
    merged,
  });
  return { text: `${outside}|${body}`, arrays };
}
