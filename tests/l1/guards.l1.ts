// @vitest-environment node
/*
 * Two source checks in the baseline unit suite fail today, so what else they assert guards nothing while L1 changes the code
 * they read. The still-valid assertions are repeated here, where they pass or fail on their own. The old tests are untouched.
 * See docs/BUILD-L1-1.md, "Baseline failures".
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const components = path.resolve(__dirname, "../../apps/web/src/components");
const editor = readFileSync(path.join(components, "LayerlingEditor.tsx"), "utf8");
const slice = (from: string, to: string) => {
  const a = editor.indexOf(from);
  expect(a, `missing: ${from}`).toBeGreaterThan(-1);
  return editor.slice(a, editor.indexOf(to, a));
};

describe("masked by doneFidelity1Wiring (stale caller count since Build 0147)", () => {
  const open = slice("const openGroupForEditing = useCallback", "// A click on a part in the object list opens its group");
  it("opening a group checks the lock before anything opens", () => {
    expect(open.indexOf("groupHeld(group)")).toBeGreaterThan(-1);
    expect(open.indexOf("groupHeld(group)")).toBeLessThan(open.indexOf("beginGroupSession()"));
    expect(open.indexOf("groupHeld(group)")).toBeLessThan(open.indexOf("commitOpenGroupTransition("));
    expect(open).toContain('t("status.groupShapeLocked"');
    expect(open).toContain('t("status.objectLocked")');
  });
  it("there are exactly five ways in: part click, selected group, MCP, the Sidebar path walker, the native Inspector", () => {
    expect((editor.match(/openGroupForEditing\(/g) ?? []).length).toBe(5);
  });
});

describe("masked by i18n (one known untranslated sentence since Build 0071)", () => {
  it("no OTHER English sentence goes into a message or commit call", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? files(full) : /\.tsx?$/.test(name) ? [full] : [];
    });
    // The scan of tests/unit/i18n.test.ts, plus `transact(`, the write call L1 introduces.
    const call = /\b(setNotice|commitSketchProfile|commitShapes|onUpdate|onUpdateImage|insertSketchCopy|transact)\(/g;
    const sentence = /[`"]([A-Z][a-z]+ [a-z${][^"`]*)[`"]/g;
    const found: string[] = [];
    for (const file of files(components)) {
      const text = readFileSync(file, "utf8").replace(/\/\/.*$/gm, "");
      for (const match of text.matchAll(call)) {
        let depth = 1;
        let end = match.index! + match[0].length;
        let quote: string | null = null;
        for (; end < text.length && depth > 0; end += 1) {
          const c = text[end];
          if (quote) {
            if (c === "\\") end += 1;
            else if (c === quote) quote = null;
          } else if (c === '"' || c === "'" || c === "`") quote = c;
          else if (c === "(") depth += 1;
          else if (c === ")") depth -= 1;
        }
        for (const literal of text.slice(match.index! + match[0].length, end).matchAll(sentence)) found.push(`${path.basename(file)}: ${literal[1].slice(0, 60)}`);
      }
    }
    expect(found).toEqual(["LayerlingEditor.tsx: The import result could not be reported to the application ("]);
  });
});
