/**
 * What a group's colours depend on, written out exactly: two inputs have the same key text only when the colouring
 * would give the same result for both.
 *
 * The rule is inclusion by default. Every field of the merged mesh and of every part, at every depth, goes in, except
 * the few shown not to reach the colouring. Taking in too much only costs a second computation; leaving something out
 * would show one object's colours on another.
 *
 * Beyond the shapes, two things outside them change what a source looks like, and both are part of the key: the
 * geometry kernel arriving, and fonts and their letters arriving. What the view happens to have ready does not (a
 * plain group among the sources is always probed as the union of its parts).
 */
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
};

export type PartColorKey = { text: string; arrays: ArrayRecord[]; /** What the shapes alone say (no kernel, fonts or serials of this page): the same in another realm for the same content. */ content?: string };

/**
 * The shapes' part of a key with each array's serial (this page's own) replaced by the hash of its content, so that the
 * same content gives the same text in a worker. A cross-check for colours handed over, not an identity: the hash only
 * picks records to compare with.
 */
export function portableContent(key: PartColorKey): string {
  let at = 0;
  return (key.content ?? "").replace(/#\d+/g, () => `#${key.arrays[at++]?.hash ?? "?"}`);
}

type Mesh = NonNullable<WorkplaneShape["importedMesh"]>;

/**
 * What the fonts were when colours were worked out: whether the built-in faces are there, the letters that arrived since
 * (the Japanese and Chinese packs, the level-2 kanji), and the revision of every font the parts name, at any depth. The
 * same numbers as the key reads, without the key's long text: for the views that keep a colouring by the identity of its
 * objects and must know when it was made under other fonts.
 */
export function partFontStamp(parts: readonly WorkplaneShape[]): string {
  const fonts = new Set<string>();
  const walk = (list: readonly WorkplaneShape[]) => {
    for (const part of list) {
      for (const font of [part.font, part.gridfinityLabelFont]) if (font) fonts.add(font);
      if (part.groupedShapes?.length) walk(part.groupedShapes);
    }
  };
  walk(parts);
  return JSON.stringify([textFontsLoaded(), customFontRevision(undefined), [...fonts].sort().map((font) => [font, customFontRevision(font)])]);
}

/** The part of a key that the shapes alone decide. */
type Body = { text: string; arrays: ArrayRecord[]; fonts: string[] };
/**
 * Remembered per merged mesh and parts array, which are never changed in place: a key is asked for several times over
 * one colouring (to look up, to queue, to start, to publish). What lies outside the shapes is read afresh every time.
 */
const bodies = new WeakMap<ArrayContents, WeakMap<object, WeakMap<object, Body>>>();

export function partColorKey(mesh: Mesh, parts: WorkplaneShape[], contents: ArrayContents, environment: PartColorEnvironment): PartColorKey {
  let byMesh = bodies.get(contents);
  if (!byMesh) bodies.set(contents, (byMesh = new WeakMap()));
  let byParts = byMesh.get(mesh);
  if (!byParts) byMesh.set(mesh, (byParts = new WeakMap()));
  let body = byParts.get(parts);
  if (!body || !body.arrays.every((record) => contents.has(record))) byParts.set(parts, (body = writeBody(mesh, parts, contents)));
  const outside = [
    PART_COLOUR_ALGORITHM,
    manifoldRevision(),
    textFontsLoaded(),
    customFontRevision(undefined),
    body.fonts.map((font) => [font, customFontRevision(font)]),
    environment.rulerInch,
  ];
  return { text: `${JSON.stringify(outside)}|${body.text}`, arrays: body.arrays, content: body.text };
}

function writeBody(mesh: Mesh, parts: WorkplaneShape[], contents: ArrayContents): Body {
  const arrays: ArrayRecord[] = [];
  const fonts = new Set<string>();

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

  // Over the canonical form: the same content written two ways (a rotation of 0 or none) is one input.
  const text = `${writeObject(mesh as unknown as Record<string, unknown>, UNREAD_MESH_FIELDS)}|[${parts.map((part) => writePart(canonicalizeShape(part))).join(",")}]`;
  return { text, arrays, fonts: [...fonts].sort() };
}
