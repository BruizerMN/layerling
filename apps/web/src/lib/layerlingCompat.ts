// Build 0152: the boundary between Hundchen documents and Layerling files.
//
// `layerlingBaseSchema.json` is the shape of a Layerling package and of everything inside it as of the Layerling version this
// engine was forked from (generated from the types by scripts/gen-layerling-schema.mjs, and frozen: a field Hundchen adds is
// NOT a Layerling field). Two things use it:
//   * importing a file saved by a NEWER Layerling: anything it holds that is not in the schema is refused, because ignoring it
//     can silently change the geometry (a half cylinder opened as a whole one). A few named kinds of non-geometric information
//     are left out instead, and said so.
//   * exporting to Layerling: the written package may hold nothing outside the schema.
import schema from "@/lib/layerlingBaseSchema.json";

type Node =
  | { k: "any" | "string" | "number" | "boolean" }
  | { k: "lit"; v: Array<string | number> }
  | { k: "array"; of: Node }
  | { k: "union"; of: Node[] }
  | { k: "ref"; id: string };
type Definition = { props: Record<string, Node>; rest?: Node };

const defs = schema.defs as unknown as Record<string, Definition>;
const roots = schema.roots as unknown as { document: Node; shape: Node; note: Node };

export type CompatProblem = { path: string; detail: string };

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The definition behind a node when it is (or may be) an object type. */
function definitions(node: Node): Definition[] {
  if (node.k === "ref") return [defs[node.id]];
  if (node.k === "union") return node.of.flatMap(definitions);
  return [];
}

function property(node: Node, key: string): Node {
  for (const definition of definitions(node)) {
    const found = definition.props[key];
    if (found) return found;
  }
  return { k: "any" };
}

function item(node: Node): Node {
  if (node.k === "array") return node.of;
  if (node.k === "union") {
    const arrays = node.of.filter((part): part is Extract<Node, { k: "array" }> => part.k === "array");
    if (arrays.length === 1) return arrays[0].of;
    if (arrays.length > 1) return { k: "union", of: arrays.map((part) => part.of) };
  }
  return { k: "any" };
}

/** Where `value` holds something `node` does not know. `extra` names keys the package adds in a place the types do not. */
function check(value: unknown, node: Node, path: string, extra: ReadonlyMap<string, readonly string[]>, shapePath: string, out: CompatProblem[]) {
  if (value === null || value === undefined || out.length >= 20) return;
  switch (node.k) {
    case "any":
      return;
    case "string":
    case "number":
    case "boolean":
      if (typeof value !== node.k) out.push({ path, detail: `is not a ${node.k}` });
      return;
    case "lit":
      if (!node.v.includes(value as string | number)) out.push({ path, detail: `has the value ${JSON.stringify(value).slice(0, 40)}, which is not known` });
      return;
    case "array":
      if (!Array.isArray(value)) out.push({ path, detail: "is not a list" });
      else value.forEach((entry, index) => check(entry, node.of, `${path}[${index}]`, extra, `${shapePath}[]`, out));
      return;
    case "union": {
      // Accepted when any alternative accepts it; otherwise the closest alternative's complaints are reported.
      let best: CompatProblem[] | null = null;
      for (const part of node.of) {
        const found: CompatProblem[] = [];
        check(value, part, path, extra, shapePath, found);
        if (found.length === 0) return;
        if (!best || found.length < best.length) best = found;
      }
      out.push(...(best ?? []));
      return;
    }
    case "ref": {
      if (!object(value)) {
        out.push({ path, detail: "is not what this version expects" });
        return;
      }
      const definition = defs[node.id];
      for (const [key, entry] of Object.entries(value)) {
        const known = definition.props[key] ?? definition.rest;
        if (known) check(entry, known, path ? `${path}.${key}` : key, extra, shapePath ? `${shapePath}.${key}` : key, out);
        else if (!extra.get(shapePath)?.includes(key)) out.push({ path: path ? `${path}.${key}` : key, detail: "is not known" });
      }
    }
  }
}

// A package keeps pictures as files and names them where the editor holds their data.
const SHAPE_EXTRAS = new Map<string, readonly string[]>([
  ["imagePlate", ["assetId"]],
  ["sketchProfile.images[]", ["assetId"]],
]);

const historyEntry = item(property(roots.shape, "edgeTreatmentHistory"));

/** Everything a package's project.json holds that the base Layerling schema does not know. */
export function layerlingSchemaProblems(raw: unknown): CompatProblem[] {
  const out: CompatProblem[] = [];
  if (!object(raw)) return [{ path: "project.json", detail: "is not an object" }];
  const top = definitions(roots.document)[0];
  for (const [key, value] of Object.entries(raw)) {
    const node = top.props[key];
    if (!node) {
      out.push({ path: key, detail: "is not known" });
      continue;
    }
    // The two literal fields that name the format are judged by the reader's version rules, not here.
    if (key === "schema" || key === "formatVersion" || key === "states") continue;
    check(value, node, key, new Map(), key, out);
  }
  const stateNode = item(property(roots.document, "states"));
  const nodeNode = item(property(stateNode, "nodes"));
  for (const [stateIndex, state] of (Array.isArray(raw.states) ? raw.states : []).entries()) {
    if (!object(state)) continue;
    for (const [key, value] of Object.entries(state)) {
      if (key === "nodes") continue;
      if (key === "notes") check(value, { k: "array", of: roots.note }, `states[${stateIndex}].notes`, new Map(), "notes", out);
      else check(value, property(stateNode, key), `states[${stateIndex}].${key}`, new Map(), key, out);
    }
    for (const node of Array.isArray(state.nodes) ? state.nodes : []) {
      if (!object(node)) continue;
      const definition = object(node.definition) ? node.definition : {};
      const name = String(definition.name || definition.kind || node.objectId || "an object");
      const found: CompatProblem[] = [];
      const nodeTop = definitions(nodeNode)[0];
      for (const [key, value] of Object.entries(node)) {
        if (!nodeTop.props[key]) found.push({ path: key, detail: "is not known" });
        else if (key === "definition") check(value, roots.shape, "", SHAPE_EXTRAS, "", found);
        else if (key === "edgeTreatmentHistory") {
          for (const entry of Array.isArray(value) ? value : []) {
            if (!object(entry)) continue;
            check(entry.feature, property(historyEntry, "feature"), "feature", SHAPE_EXTRAS, "feature", found);
            check(entry.appliedFrame, property(historyEntry, "appliedFrame"), "appliedFrame", new Map(), "appliedFrame", found);
          }
        } else check(value, nodeTop.props[key], key, new Map(), key, found);
      }
      out.push(...found.map((problem) => ({ path: `“${name}” ${problem.path}`, detail: problem.detail })));
      if (out.length >= 20) return out.slice(0, 20);
    }
  }
  return out;
}

/** The kinds of non-geometric information a newer file may carry that are left out on import, with disclosure. Nothing else is. */
export const OMITTABLE = {
  description: "the design description",
  selectionSets: "named selections",
  drawingInfo: "drawing title-block information",
  finish: "material looks (the objects keep their colors)",
  preferences: "newer view and workspace settings",
} as const;

function dropUnknown(target: unknown, node: Node): boolean {
  if (!object(target)) return false;
  const definition = definitions(node)[0];
  if (!definition || definition.rest) return false;
  let dropped = false;
  for (const key of Object.keys(target)) {
    if (!definition.props[key]) {
      delete target[key];
      dropped = true;
    }
  }
  return dropped;
}

/** Takes the omittable information out of a newer file's project.json (in place) and says which kinds were there. */
export function omitNonGeometric(raw: unknown): string[] {
  const left = new Set<string>();
  if (!object(raw)) return [];
  if (object(raw.metadata) && "description" in raw.metadata) {
    delete raw.metadata.description;
    left.add(OMITTABLE.description);
  }
  for (const key of ["selectionSets", "drawingInfo"] as const) {
    if (key in raw) {
      delete raw[key];
      left.add(OMITTABLE[key]);
    }
  }
  if (object(raw.editor)) {
    const editorNode = property(roots.document, "editor");
    if (dropUnknown(raw.editor, editorNode)) left.add(OMITTABLE.preferences);
    if (dropUnknown(raw.editor.workspace, property(editorNode, "workspace"))) left.add(OMITTABLE.preferences);
  }
  for (const state of Array.isArray(raw.states) ? raw.states : []) {
    for (const node of object(state) && Array.isArray(state.nodes) ? state.nodes : []) {
      if (object(node) && object(node.definition) && "finish" in node.definition) {
        delete node.definition.finish;
        left.add(OMITTABLE.finish);
      }
    }
  }
  return [...left];
}
