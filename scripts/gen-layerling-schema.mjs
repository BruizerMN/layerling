// Writes apps/web/src/lib/layerlingBaseSchema.json: the shape of a Layerling package and of everything inside it, read from the
// TypeScript types of this tree. Used for strict import of newer Layerling files and as the whitelist of the Layerling export.
// Run from the web repository root:  node scripts/gen-layerling-schema.mjs [--check]
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const web = path.join(root, "apps/web");
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(web, "tsconfig.json"), ts.sys.readFile).config, ts.sys, web);
const program = ts.createProgram([path.join(web, "src/lib/lylProject.ts"), path.join(web, "src/types/layerling.ts")], { ...config.options, noEmit: true });
const checker = program.getTypeChecker();

function declared(file, name) {
  const sf = program.getSourceFile(path.join(web, "src", file));
  let found;
  ts.forEachChild(sf, (node) => { if ((ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name.text === name) found = node; });
  if (!found) throw new Error(`type ${name} not found in ${file}`);
  return checker.getTypeAtLocation(found.name);
}

const defs = {};
const ids = new Map();

function schema(type, depth = 0) {
  if (depth > 40) return { k: "any" };
  const f = type.flags;
  if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return { k: "any" };
  if (f & ts.TypeFlags.StringLiteral) return { k: "lit", v: [type.value] };
  if (f & ts.TypeFlags.NumberLiteral) return { k: "lit", v: [type.value] };
  if (f & ts.TypeFlags.BooleanLiteral) return { k: "boolean" };
  if (f & ts.TypeFlags.TemplateLiteral || f & ts.TypeFlags.String) return { k: "string" };
  if (f & ts.TypeFlags.Number) return { k: "number" };
  if (f & ts.TypeFlags.Boolean) return { k: "boolean" };
  if (f & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never | ts.TypeFlags.Void)) return null;
  if (type.isUnion()) {
    const parts = type.types.map((t) => schema(t, depth + 1)).filter(Boolean);
    const lits = parts.filter((p) => p.k === "lit").flatMap((p) => p.v);
    const rest = parts.filter((p) => p.k !== "lit");
    const merged = [...(lits.length ? [{ k: "lit", v: [...new Set(lits)].sort() }] : []), ...rest];
    const unique = [...new Map(merged.map((p) => [JSON.stringify(p), p])).values()];
    return unique.length === 1 ? unique[0] : { k: "union", of: unique };
  }
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const args = checker.getTypeArguments(type);
    const item = args.length === 1 ? schema(args[0], depth + 1) : { k: "union", of: args.map((a) => schema(a, depth + 1)).filter(Boolean) };
    return { k: "array", of: item ?? { k: "any" } };
  }
  const symbolName = type.symbol?.name;
  if (symbolName === "Uint8Array" || symbolName === "Float32Array" || symbolName === "Float64Array" || symbolName === "Uint32Array" || symbolName === "ArrayBuffer") return { k: "any" };
  if (type.getCallSignatures().length) return { k: "any" };
  if (ids.has(type)) return { k: "ref", id: ids.get(type) };
  const id = `t${ids.size}`;
  ids.set(type, id);
  const props = {};
  for (const prop of checker.getPropertiesOfType(type)) {
    const decl = prop.valueDeclaration ?? prop.declarations?.[0];
    const t = decl ? checker.getTypeOfSymbolAtLocation(prop, decl) : checker.getTypeOfSymbol(prop);
    props[prop.name] = schema(t, depth + 1) ?? { k: "any" };
  }
  const index = checker.getIndexTypeOfType(type, ts.IndexKind.String) ?? checker.getIndexTypeOfType(type, ts.IndexKind.Number);
  defs[id] = { props, ...(index ? { rest: schema(index, depth + 1) ?? { k: "any" } } : {}), ...(!index && Object.keys(props).length === 0 ? { rest: { k: "any" } } : {}) };
  return { k: "ref", id };
}

const roots = {
  document: schema(declared("lib/lylProject.ts", "LylProjectDocumentV1")),
  shape: schema(declared("types/layerling.ts", "WorkplaneShape")),
  note: schema(declared("types/layerling.ts", "WorkplaneNote")),
};

// Stable ids: number the definitions in the order a walk from the roots meets them.
const order = new Map();
const out = {};
const renumber = (node) => {
  if (!node || typeof node !== "object") return node;
  if (node.k === "ref") {
    if (!order.has(node.id)) {
      const next = `d${order.size}`;
      order.set(node.id, next);
      const def = defs[node.id];
      out[next] = { props: Object.fromEntries(Object.keys(def.props).sort().map((key) => [key, renumber(def.props[key])])), ...(def.rest ? { rest: renumber(def.rest) } : {}) };
    }
    return { k: "ref", id: order.get(node.id) };
  }
  return { ...node, ...(node.of ? { of: Array.isArray(node.of) ? node.of.map(renumber) : renumber(node.of) } : {}) };
};
const result = { roots: Object.fromEntries(Object.entries(roots).map(([k, v]) => [k, renumber(v)])), defs: out };
const text = JSON.stringify(result) + "\n";
const target = path.join(web, "src/lib/layerlingBaseSchema.json");
const out_ = process.argv.includes("--stdout");
if (out_) process.stdout.write(text);
else if (process.argv.includes("--check")) {
  if (fs.readFileSync(target, "utf8") !== text) { console.error("layerlingBaseSchema.json differs from the types"); process.exit(1); }
  console.log("schema matches the types");
} else {
  fs.writeFileSync(target, text);
  console.log(`wrote ${target}: ${Object.keys(out).length} object types, ${Object.keys(result.defs[result.roots.shape.id].props).length} shape fields`);
}
