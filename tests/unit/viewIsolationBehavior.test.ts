import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { groupedShape } from "@/lib/editorBooleans";
import { resolveIsolationView, type DisplayStatus } from "@/lib/isolationView";
import { dimmingOf, referenceShapesOf } from "@/lib/surroundings";
import {
  afterCommit, applySidebarFocus, applySidebarSelection, beginGroupEditing, createViewIsolation, endGroupEditing, setEnabled, setIsolationOpacity, setIsolationReferences,
} from "@/lib/viewIsolation";
import { DimmingRegistry } from "@/components/workplane/viewportDimming";
import { groupDisplayStatus } from "@/components/workplane/viewportShapeObjects";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * Build 0138: focused behaviour coverage of Workspace View Isolation (agreed decisions, docs/WORKSPACE-VIEW-ISOLATION.md): rapid retargeting and stale display results, independent document windows, persistent visibility, reference
 * eligibility, replacement targets, the transitions between the two isolation modes, and nested geometry (the exactness gate has its own file).
 */
const shape = (id: string, o: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id, name: id, kind: "box", color: "#2f80ed", x: 0, z: 0, elevation: 0, rotation: 0, width: 20, depth: 20, height: 20, size: 20, ...o });
const on = (...ids: string[]) => applySidebarSelection(setEnabled(createViewIsolation(), true), ids);
const ids = (...v: string[]) => new Set(v);

describe("rapid retargeting and stale display results", () => {
  // A nested group that needs a display mesh: the mesh for the FIRST target arrives late. The view is always derived from the CURRENT target, so a late answer cannot override a newer one.
  const mid = (id: string) => ({ ...groupedShape([shape(id + "1", { x: 0 }), shape(id + "2", { x: 30 })])!, id });
  const roots = [{ ...groupedShape([mid("n1"), mid("n2")])!, id: "root" }];
  const stateFor = (index: number) => applySidebarFocus(setEnabled(createViewIsolation(), true), { rootId: "root", indices: [index] });
  const placedIdOf = (view: ReturnType<typeof resolveIsolationView>["view"]) => view?.extras?.[0]?.id.split(":")[0];
  it("pending: the previous view stays (nothing unmerged is drawn); ready: it changes in one step", () => {
    const first = resolveIsolationView({ state: stateFor(0), shapes: roots, displayStatus: () => "ready", previous: null });
    expect(first.pending).toBe(false); expect(first.view?.extras).toHaveLength(1);
    const pending = resolveIsolationView({ state: stateFor(1), shapes: roots, displayStatus: () => "pending", previous: first.view });
    expect(pending.pending).toBe(true); expect(pending.view).toBe(first.view);                       // retained, not replaced by parts
    const ready = resolveIsolationView({ state: stateFor(1), shapes: roots, displayStatus: () => "ready", previous: pending.view });
    expect(ready.view).not.toBe(first.view); expect(ready.view?.extras).toHaveLength(1);
  });
  it("with no previous view a pending target leaves everything normally visible (no partial view)", () => {
    expect(resolveIsolationView({ state: stateFor(0), shapes: roots, displayStatus: () => "pending", previous: null })).toEqual({ view: null, pending: true });
  });
  it("a late result for an earlier target cannot override a newer one: the answer is asked for the current target only", () => {
    const asked: string[] = [];
    const status = (s: WorkplaneShape): DisplayStatus => { asked.push(s.name); return s.name === "Group" && asked.length === 1 ? "pending" : "ready"; };
    let view = resolveIsolationView({ state: stateFor(0), shapes: roots, displayStatus: status, previous: null });
    expect(view.pending).toBe(true);
    view = resolveIsolationView({ state: stateFor(1), shapes: roots, displayStatus: () => "ready", previous: view.view });     // retargeted before the first finished
    expect(view.pending).toBe(false);
    const current = view.view;
    // the first target's mesh "arrives": nothing asks about it any more, and the current view is unchanged
    const later = resolveIsolationView({ state: stateFor(1), shapes: roots, displayStatus: (s) => (s.id.startsWith("n1") ? "ready" : "ready"), previous: current });
    expect(later.view?.extras?.[0]?.id).toBe(current?.extras?.[0]?.id);
  });
  it("a display that cannot be made: isolation says it is unavailable and shows nothing in its place", () => {
    const r = resolveIsolationView({ state: stateFor(0), shapes: roots, displayStatus: () => "unavailable", previous: null });
    expect(r.view?.extras).toBeNull(); expect(r.view?.status).toMatch(/^unavailable/); expect(r.view?.shown.size).toBe(0); expect(r.view?.away.has("root")).toBe(true);
  });
  it("a refused (sheared) nested target says so and shows nothing", () => {
    const turned = groupedShape([shape("a", { rotation: 37 }), shape("b", { x: 30 })])!;
    const stretched = { ...turned, id: "g", width: turned.width * 2.2, depth: turned.depth * 0.7 };
    const r = resolveIsolationView({ state: applySidebarFocus(setEnabled(createViewIsolation(), true), { rootId: "g", indices: [0] }), shapes: [stretched], displayStatus: () => "ready", previous: null });
    expect(r.view?.status).toMatch(/inexact/); expect(r.view?.extras).toBeNull();
  });
  it("stored geometry and parts-drawn groups are never pending (no kernel); a plain group without a runtime is not drawn as parts", () => {
    expect(groupDisplayStatus({ ...shape("m"), groupedShapes: [shape("p"), shape("q")], importedMesh: { vertices: [], faces: [] } as never })).toBe("ready");
    expect(groupDisplayStatus({ ...shape("b"), groupedShapes: [shape("p"), shape("q")], groupOperation: "bundle" })).toBe("ready");
    expect(["pending", "unavailable"]).toContain(groupDisplayStatus({ ...shape("g"), groupedShapes: [shape("p"), shape("q")] }));
  });
});

describe("persistent visibility is respected", () => {
  const shapes = [shape("a"), shape("h", { hidden: true }), shape("b")];
  it("hidden objects are never shown, and a hidden target shows nothing with a reason", () => {
    const r = resolveIsolationView({ state: on("a", "h"), shapes, displayStatus: () => "ready", previous: null });
    expect([...r.view!.shown]).toEqual(["a"]); expect(r.view!.status).toBeNull();
    const only = resolveIsolationView({ state: on("h"), shapes, displayStatus: () => "ready", previous: null });
    expect(only.view!.shown.size).toBe(0); expect(only.view!.status).toMatch(/hidden/);
  });
  it("isolation never writes the persistent flags: the shapes it was given are untouched", () => {
    const frozen = shapes.map((s) => Object.freeze({ ...s }));
    expect(() => resolveIsolationView({ state: on("a"), shapes: frozen, displayStatus: () => "ready", previous: null })).not.toThrow();
  });
});

describe("reference eligibility is separate from selection (and from document-wide operations)", () => {
  const all = [shape("a"), shape("b"), shape("c")];
  const view = resolveIsolationView({ state: on("a"), shapes: all, displayStatus: () => "ready", previous: null }).view!;
  it("at 0% the isolated-away objects are not references; above 0% with the checkbox on they are; with it off they are not", () => {
    let s = on("a");
    expect(referenceShapesOf(all, view.away, dimmingOf(s.settings)).map((x) => x.id)).toEqual(["a"]);
    s = setIsolationOpacity(s, 0.25);
    expect(referenceShapesOf(all, view.away, dimmingOf(s.settings))).toHaveLength(3);
    s = setIsolationReferences(s, false);
    expect(referenceShapesOf(all, view.away, dimmingOf(s.settings)).map((x) => x.id)).toEqual(["a"]);
  });
  it("whatever the references setting, the away set is the same: they stay unavailable for Workspace selection", () => {
    const again = resolveIsolationView({ state: setIsolationOpacity(on("a"), 0.9), shapes: all, displayStatus: () => "ready", previous: null }).view!;
    expect([...again.away].sort()).toEqual([...view.away].sort());
  });
  it("0% hides the roots and removes their rays; the original raycast comes back exactly on release (the 0131 registry, reused unchanged)", () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    const original = mesh.raycast;
    const group = new THREE.Group(); group.add(mesh);
    const registry = new DimmingRegistry();
    registry.sync([group], { opacity: 0, references: false });
    expect(group.visible).toBe(false);
    const hits: THREE.Intersection[] = []; mesh.raycast(new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1)), hits);
    expect(hits).toHaveLength(0);
    registry.release();
    expect(group.visible).toBe(true); expect(mesh.raycast).toBe(original);
  });
});

describe("replacement targets (agreed rules; unambiguous only)", () => {
  const change = (before: string[], after: string[], selectionBefore: string[], selectionAfter: string[]) => ({ before: ids(...before), after: ids(...after), selectionBefore, selectionAfter });
  it("Group: the grouped targets become the group; the part of the target that was not grouped stays", () => {
    expect(afterCommit(on("a", "b"), change(["a", "b", "c"], ["g", "c"], ["a", "b"], ["g"])).target).toEqual(["g"]);
    expect(afterCommit(on("a", "b", "c"), change(["a", "b", "c"], ["g", "c"], ["a", "b"], ["g"])).target.sort()).toEqual(["c", "g"]);
  });
  it("Ungroup and Boolean follow the result", () => {
    expect(afterCommit(on("g"), change(["g"], ["p", "q"], ["g"], ["p", "q"])).target.sort()).toEqual(["p", "q"]);
    expect(afterCommit(on("a", "b"), change(["a", "b"], ["r"], ["a", "b"], ["r"])).target).toEqual(["r"]);
  });
  it("Add, Paste, Duplicate, Import and a new sketch (new objects, nothing of the target removed) join the target", () => {
    expect(afterCommit(on("a"), change(["a"], ["a", "n"], ["a"], ["n"])).target.sort()).toEqual(["a", "n"]);
    expect(afterCommit(on("a"), change(["a"], ["a", "n1", "n2"], [], ["n1", "n2"])).target.sort()).toEqual(["a", "n1", "n2"]);
  });
  it("with no target nothing is added (everything is visible anyway)", () => {
    expect(afterCommit(setEnabled(createViewIsolation(), true), change(["a"], ["a", "n"], [], ["n"])).target).toEqual([]);
  });
  it("Delete removes the deleted target; deleting the last one leaves the mode on with normal visibility", () => {
    const after = afterCommit(on("a", "b"), change(["a", "b", "c"], ["b", "c"], ["a"], []));
    expect(after.target).toEqual(["b"]);
    const last = afterCommit(on("a"), change(["a", "c"], ["c"], ["a"], []));
    expect(last.enabled).toBe(true); expect(last.target).toEqual([]);
  });
  it("ambiguous: something that was not selected also disappeared, so nothing new is adopted and the vanished ids just leave", () => {
    const r = afterCommit(on("a"), change(["a", "x"], ["g"], ["a"], ["g"]));
    expect(r.target).toEqual([]);
  });
  it("ambiguous: the new objects are not exactly the selection left behind", () => {
    expect(afterCommit(on("a"), change(["a"], ["p", "q"], ["a"], ["p"])).target).toEqual([]);
  });
  it("a nested target follows nothing but is dropped when its root disappears", () => {
    const nested = applySidebarFocus(setEnabled(createViewIsolation(), true), { rootId: "root", indices: [0] });
    expect(afterCommit(nested, change(["root"], ["other"], ["root"], [])).nested).toBeNull();
    expect(afterCommit(nested, change(["root", "z"], ["root"], [], [])).nested).not.toBeNull();
  });
  it("no change at all (rename, move, rotate, resize keep ids) keeps the very same state", () => {
    const s = on("a");
    expect(afterCommit(s, change(["a", "b"], ["a", "b"], ["a"], ["a"]))).toBe(s);
  });
});

describe("the transitions between the two isolation modes", () => {
  it("a session entered from a viewed group starts from isolation's settings; isolation yields completely and resumes after", () => {
    let s = setIsolationOpacity(on("wallA"), 0.25);
    s = setIsolationReferences(s, false);
    const begun = beginGroupEditing(s);
    expect(begun.seed).toEqual({ opacity: 0.25, references: false });
    // while the session runs: no retarget, nothing recorded, nothing followed
    expect(applySidebarSelection(begun.state, ["x"]).target).toEqual(["wallA"]);
    expect(afterCommit(begun.state, { before: ids("wallA"), after: ids("p", "q"), selectionBefore: [], selectionAfter: ["p"] })).toBe(begun.state);
    const ended = endGroupEditing(begun.state, ids("wallA", "other"));
    expect(ended).toMatchObject({ paused: false, target: ["wallA"], settings: { opacity: 0.25, references: false } });
  });
  it("a normal entry (the mode off) is unchanged: no seed", () => {
    expect(beginGroupEditing(createViewIsolation()).seed).toBeNull();
  });
  it("the session's end drops a target that no longer exists, never replacing it by a guess", () => {
    const ended = endGroupEditing(beginGroupEditing(on("gone")).state, ids("other"));
    expect(ended.target).toEqual([]); expect(ended.enabled).toBe(true);
  });
});

describe("independent document windows, and nothing persisted", () => {
  it("two windows hold separate states: a change in one never reaches the other", () => {
    const a = createViewIsolation(); const b = createViewIsolation();
    const a2 = applySidebarSelection(setEnabled(a, true), ["x"]);
    expect(b.enabled).toBe(false); expect(a2.target).toEqual(["x"]); expect(createViewIsolation().target).toEqual([]);
  });
  it("the modules hold no module-level mutable state (everything is per editor instance), save nothing and touch no history", () => {
    for (const file of ["apps/web/src/lib/viewIsolation.ts", "apps/web/src/lib/isolationView.ts", "apps/web/src/lib/nestedIsolation.ts"]) {
      const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
      expect(source, file).not.toMatch(/^let |^var /m);
      expect(source, file).not.toMatch(/localStorage|sessionStorage|importLyl|exportLyl|appendEditorHistory|commitShapes/);
    }
  });
  it("the editor never serializes the isolation state: it appears in no document, export or history writer", () => {
    const editor = readFileSync(new URL("../../apps/web/src/components/LayerlingEditor.tsx", import.meta.url), "utf8");
    expect(editor).not.toMatch(/viewIsolation[^\n]*(serialize|exportLyl|JSON\.stringify|lylProject)/);
    expect(editor).not.toMatch(/historyRef\.current[^\n]*viewIsolation/);
  });
});

describe("a change elsewhere does not redo or redraw an isolated constituent", () => {
  it("the placed shape and its extras keep their identity while its root group is the same object", () => {
    const root = { ...groupedShape([shape("a"), shape("b", { x: 30 })])!, id: "root" };
    const state = applySidebarFocus(setEnabled(createViewIsolation(), true), { rootId: "root", indices: [1] });
    const one = resolveIsolationView({ state, shapes: [root, shape("other")], displayStatus: () => "ready", previous: null }).view!;
    const two = resolveIsolationView({ state, shapes: [root, shape("other", { x: 5 }), shape("added")], displayStatus: () => "ready", previous: one }).view!;
    expect(two.extras).toBe(one.extras);
    const edited = resolveIsolationView({ state, shapes: [{ ...root, x: 9 }], displayStatus: () => "ready", previous: two }).view!;
    expect(edited.extras).not.toBe(one.extras);        // the root changed: placed again
    expect(one.extras![0].id).toBe("isolated:root:1");  // a stable id, so the display-mesh cache can find its merge
  });
});
