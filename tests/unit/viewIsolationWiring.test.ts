import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
 * Build 0138 Step 1 (failing first): source census of the wiring decisions (docs/WORKSPACE-VIEW-ISOLATION.md). In the style of the 0130/0131 census tests: cheap, and they fail loudly when someone breaks a decision.
 */
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const editor = read("apps/web/src/components/LayerlingEditor.tsx");
const viewport = read("apps/web/src/components/WorkplaneViewport.tsx");
const ISOLATION = /viewIsolat|ViewIsolation|isolatedAway|IsolatedAway/;
const block = (src: string, start: string, length = 1800) => { const i = src.indexOf(start); expect(i, `missing: ${start}`).toBeGreaterThan(-1); return src.slice(i, i + length); };

describe("the viewing-only filter is separate from the Group Editing membership guard", () => {
  it("the viewport receives the isolated-away ids as its own prop, next to (not instead of) selectableIds", () => {
    expect(viewport).toMatch(/viewIsolatedAwayIds\??:/);
    expect(viewport).toMatch(/selectableIds\??:/);
  });
  it("click picking, marquee, click stack and note attachment consult it", () => {
    expect(block(viewport, "const shapesInMarquee")).toMatch(/viewIsolatedAway/);
    expect(block(viewport, "const pickableShapes", 600)).toMatch(/viewIsolatedAway/);
    expect(block(viewport, "if (selectableIdsRef.current && !selectableIdsRef.current.has(shapeId)) return false;", 400)).toMatch(/viewIsolatedAway/);
  });
  it("Select All, Invert and the Select All shortcut stay inside the shown objects", () => {
    expect(block(editor, "const selectAllVisible", 500)).toMatch(/isolat/i);
    expect(block(editor, "const invertSelection", 800)).toMatch(/isolat/i);
    expect(block(editor, 'if (shortcut && key === "a")', 400)).toMatch(/isolat/i);
  });
  it("the Group Editing membership guard and the central selection funnel never read isolation", () => {
    expect(block(editor, "const gateSelectionIds", 400)).not.toMatch(ISOLATION);
    expect(block(editor, "const contextMembers", 500)).not.toMatch(ISOLATION);
    const guard = readFileSync(new URL("../../apps/web/src/lib/editingContext.ts", import.meta.url), "utf8");
    expect(guard).not.toMatch(ISOLATION);
  });
  it("sidebar selection is NOT restricted by it: the sidebar invoke handlers retarget instead", () => {
    expect(block(editor, 'if (command.op === "select") {', 700)).toMatch(/applySidebarSelection|viewIsolation/);
    expect(block(editor, 'case "select": {\n        const chosen', 500)).toMatch(/applySidebarSelection/);       // the Visual Groups tab
  });
});

describe("the target follows the sidebar, never the engine", () => {
  it("no effect on selectedIds feeds the isolation target", () => {
    expect(editor).not.toMatch(/useEffect\([^]{0,400}applySidebarSelection\([^]{0,200}\[[^\]]*selectedIds/);
  });
  it("document-wide operations keep their whole-design scope (visibleExportShapes and the print check read the persistent flags only)", () => {
    const exportHelper = read("apps/web/src/lib/editorBooleans.ts");
    expect(block(exportHelper, "export function visibleExportShapes", 600)).not.toMatch(ISOLATION);
  });
});

describe("one Context Bar at a time, one shared layout", () => {
  it("a shared shell and shared surroundings controls exist, used by both bars", () => {
    const shell = read("apps/web/src/components/workplane/WorkspaceContextBar.tsx");
    expect(shell).toMatch(/SurroundingsControls/);
    expect(read("apps/web/src/components/workplane/GroupEditingContextBar.tsx")).toMatch(/WorkspaceContextBar/);
    expect(read("apps/web/src/components/workplane/ViewIsolationContextBar.tsx")).toMatch(/WorkspaceContextBar/);
  });
  it("only one bar is shown: isolation's bar is not rendered while a group is being edited", () => {
    expect(editor).toMatch(/viewIsolationBarShown\s*=[^;]*!contextBarShown|viewIsolationBarShown\s*=[^;]*openGroups\.length\s*===\s*0/);
  });
  it("a Group Editing session entered from isolation is seeded from its settings; the normal entry is unchanged", () => {
    expect(block(editor, "beginSurroundingsSession()", 300)).toBeTruthy();
    expect(editor).toMatch(/beginIsolationGroupEditing\(/);
    expect(read("apps/web/src/lib/surroundings.ts")).toMatch(/export const beginSurroundingsSession = \(\): SurroundingsState => \(\{ opacity: 0, references: true \}\)/);
  });
});

describe("nested constituents are drawn in the scene only (presentation)", () => {
  const objects = read("apps/web/src/components/workplane/viewportShapeObjects.ts");
  it("rebuildShapes appends the scene's presentation shapes; the viewport keeps them on the scene state, never in shapesRef", () => {
    expect(block(objects, "export function rebuildShapes", 900)).toMatch(/state\.presentationShapes/);
    expect(block(viewport, "const isolationShapesRef", 900)).toMatch(/state\.presentationShapes = next/);
    expect(viewport).not.toMatch(/shapesRef\.current = \[[^\]]*isolationShapes/);
  });
  it("the editor hands them over as a prop only: never into shapes, history, selection or export", () => {
    expect(editor).toMatch(/isolationShapes=\{isolationView\?\.extras \?\? null\}/);
    expect(editor).not.toMatch(/setShapes\([^)]*extras|commitShapes\([^)]*extras/);
  });
  it("the display result is derived from the CURRENT target on every render (a stale merge cannot override it) and polled while pending", () => {
    expect(editor).toMatch(/resolveIsolationView\(\{ state: \{ \.\.\.viewIsolation, paused: false \}, shapes, displayStatus: groupDisplayStatus, previous: isolationHoldRef\.current \}\)/);
    expect(editor).toMatch(/isolationPendingRef\.current[\s\S]{0,200}setIsolationTick/);
  });
  it("Undo and Redo only record and restore the target (effects keyed on the history fingerprint); neither writes history", () => {
    const fn = block(editor, "const isolationFingerprint", 1500);
    expect(fn).toMatch(/recordHistoryTarget\(restoreFromHistory\(/);
    expect(fn).not.toMatch(/setHistory|commitShapes|historyRef\.current =/);
  });
});
