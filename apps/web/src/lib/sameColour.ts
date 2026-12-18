import { contributedColours } from "@/lib/groupColors";
import type { WorkplaneShape } from "@/types/layerling";

/**
 * Select All Same Colour (053). Selection is view state: nothing here changes the document.
 *
 * A shape counts by ONE colour: its own, or for a group the one colour all its visible solid parts share (`contributedColours`, the 0.5.2 rule). A Multicolour group (two or more
 * colours), a hole and a hidden shape have no single colour: they are neither a reference nor a match. Colours are compared as the stored hex text (case folded), nothing fuzzier.
 */
export function singleColourOf(shape: WorkplaneShape): string | null {
  // A Linked Smart Object shows its source's colours unless the person switched that off (`multicolor === false`: the instance's own colour): one body colour, or several bodies that agree, is one colour.
  if (shape.kind === "linked" && shape.linked && shape.multicolor !== false) {
    if (shape.hole || shape.hidden) return null;
    const colours = new Set(shape.linked.version.bodies.filter((body) => body.vertexCount > 0).map((body) => body.color.toLowerCase()));
    return colours.size === 1 ? [...colours][0] : null;
  }
  const colours = new Set(contributedColours(shape));
  return colours.size === 1 ? [...colours][0] : null;
}

export type SameColourPick = {
  /** The colours the current selection stands for (empty: the command is not available). */
  colours: string[];
  /** The new selection: the original one, then every match in document order. */
  ids: string[];
};

/**
 * `pool` is what Select All may reach (the editing context, already without hidden shapes, reference images and shapes isolated away); a locked shape (Lock Object) is a match only with
 * `includeLocked`. A locked shape that is already selected stays selected either way. Returns null when no selected shape has a single colour.
 */
export function pickSameColour(selected: readonly WorkplaneShape[], pool: readonly WorkplaneShape[], includeLocked: boolean): SameColourPick | null {
  const colours = new Set<string>();
  for (const shape of selected) {
    const colour = singleColourOf(shape);
    if (colour) colours.add(colour);
  }
  if (colours.size === 0) return null;
  const ids = selected.map((shape) => shape.id);
  const have = new Set(ids);
  for (const shape of pool) {
    if (have.has(shape.id) || (shape.locked && !includeLocked)) continue;
    const colour = singleColourOf(shape);
    if (colour && colours.has(colour)) { ids.push(shape.id); have.add(shape.id); }
  }
  return { colours: [...colours], ids };
}
