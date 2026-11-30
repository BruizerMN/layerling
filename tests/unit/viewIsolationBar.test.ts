import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GroupEditingContextBar } from "@/components/workplane/GroupEditingContextBar";
import { ViewIsolationContextBar } from "@/components/workplane/ViewIsolationContextBar";
import { parseObjectsInvoke } from "@/lib/host/nativeObjects";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const css = read("apps/web/src/app/groupEditingBar.css");
const noop = () => undefined;

describe("Build 0138: the Workspace View Isolation Context Bar (markup)", () => {
  const html = renderToString(createElement(ViewIsolationContextBar, { state: { opacity: 0.25, references: true }, status: null, onOpacity: noop, onReferences: noop, onExit: noop }));
  it("LEFT Surroundings slider, percentage, Use as references; CENTRE View Isolation; RIGHT Exit", () => {
    const at = (needle: string) => html.indexOf(needle);
    expect(at("Surroundings")).toBeGreaterThan(-1);
    expect(at("Surroundings")).toBeLessThan(at("25"));
    expect(at("25")).toBeLessThan(at("Use as references"));
    expect(at("Use as references")).toBeLessThan(at("View Isolation"));
    expect(at("View Isolation")).toBeLessThan(at(">Exit<"));
    expect(html).not.toMatch(/Cancel|Done|Editing Group/);
  });
  it("the Surroundings controls are the SAME markup as in the Group Editing bar (one shared implementation)", () => {
    const editing = renderToString(createElement(GroupEditingContextBar, { name: "x", state: { opacity: 0.25, references: true }, busy: false, onOpacity: noop, onReferences: noop, onDone: noop, onCancel: noop }));
    const controls = (markup: string) => markup.slice(markup.indexOf('<label class="context-bar-slider"'), markup.indexOf('<div class="context-bar-centre"'));
    expect(controls(html).replace("everything outside the isolated objects", "X")).toBe(controls(editing).replace("everything outside the group being edited", "X"));
    const shell = read("apps/web/src/components/workplane/WorkspaceContextBar.tsx");
    expect(shell).toContain("export function SurroundingsControls");
    for (const file of ["GroupEditingContextBar", "ViewIsolationContextBar"]) expect(read(`apps/web/src/components/workplane/${file}.tsx`)).not.toContain('type="range"');   // no second copy
  });
  it("the checkbox follows the Group Editing convention: disabled yet checked at 0%", () => {
    const zero = renderToString(createElement(ViewIsolationContextBar, { state: { opacity: 0, references: true }, status: null, onOpacity: noop, onReferences: noop, onExit: noop }));
    expect(zero).toMatch(/type="checkbox"[^>]*checked/); expect(zero).toMatch(/type="checkbox"[^>]*disabled/);
  });
  it("a status (hidden target, unavailable nested target) is shown beside the title and in its tooltip", () => {
    const withStatus = renderToString(createElement(ViewIsolationContextBar, { state: { opacity: 0, references: true }, status: "nothing to show: the isolated objects are hidden", onOpacity: noop, onReferences: noop, onExit: noop }));
    expect(withStatus).toContain("nothing to show"); expect(withStatus).toContain('title="View Isolation: nothing to show');
  });
  it("Exit is the only action button; the bar is a region of its own", () => {
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('aria-label="Workspace view isolation"'); expect(html).toContain("view-isolation-context-bar");
  });
});

describe("Build 0138: the bar's place and colours (CSS)", () => {
  it("it reuses the Group Editing bar's geometry class (same place, size, spacing, Inspector offset, Presentation Mode hiding) and only changes colours", () => {
    const root = renderToString(createElement(ViewIsolationContextBar, { state: { opacity: 0, references: true }, status: null, onOpacity: noop, onReferences: noop, onExit: noop }));
    expect(root).toMatch(/class="group-editing-context-bar view-isolation-context-bar"/);
    expect(css).toMatch(/\.view-isolation-context-bar \{ --bar-bg: #C5B66E; --bar-fg: #17140a; \}/);
    expect(css).toMatch(/\.view-isolation-context-bar\.is-dark \{ --bar-bg: #A89A3E; \}/);
    expect(css).not.toMatch(/\.view-isolation-context-bar[^{]*\{[^}]*[{;]\s*(position|height|top|left|right|grid-template[a-z-]*)\s*:/);     // no second layout
  });
  it("the muted yellows keep dark text readable (WCAG contrast of the foreground on each background, at least 4.5:1)", () => {
    const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const bg of ["#C5B66E", "#A89A3E"]) expect(ratio(bg, "#17140a"), bg).toBeGreaterThanOrEqual(4.5);
  });
});

describe("Build 0138: the bridge request for the toggle", () => {
  it("accepts a boolean `enabled` and nothing else", () => {
    expect(parseObjectsInvoke("isolation", { enabled: true })).toEqual({ op: "isolation", enabled: true });
    expect(parseObjectsInvoke("isolation", { enabled: false })).toEqual({ op: "isolation", enabled: false });
    expect(parseObjectsInvoke("isolation", { enabled: "yes" })).toBeNull();
    expect(parseObjectsInvoke("isolation", {})).toBeNull();
  });
});
