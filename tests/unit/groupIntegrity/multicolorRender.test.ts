import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import { buildGroupedShapeFromSelection, restoreGroupedChildren } from "@/lib/editorBooleans";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { rebuildGroupFromParts } from "@/lib/groupReconstruction";
import { groupShowsPartColors } from "@/lib/groupColors";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, primitive, startKernel, TRIANGLE_LIMIT } from "./support";

beforeAll(async () => { const rt = await startKernel(); kernel.runtime = Promise.resolve(rt); rememberManifoldRuntime(rt as never); await assertKernelLive(); });

/*
 * Build 0135: SURFACE COLOURS (what the renderer consumes), not stored properties. The parent's part-coloured mesh (`buildPartColoredMeshGeometry`, the vertex colours the viewport draws) must carry the colours
 * of a nested Multicolor group's own parts. Before: the nested group was probed as ONE body whose material colour is white (a vertex-coloured material), so its surfaces rendered white.
 */
const RED = "#ff0000", BLUE = "#0000ff", GREEN = "#00aa00", YELLOW = "#ffee00", ORANGE = "#ff8800", PURPLE = "#8800ff";
const hex = (c: string) => new THREE.Color(c).getHexString();
/** An imported-mesh LEAF like the SAUD Tracks pieces (a mesh with no parts): made from a cut box, so it carries its own closed mesh. */
const leaf = async (id: string, color: string, x: number, z = 0): Promise<WorkplaneShape> => {
  const cut = await buildGroupedShapeFromSelection([primitive(`${id}-b`, "box", { color, x, z, width: 20, depth: 20, height: 20 }), primitive(`${id}-h`, "box", { x: x + 8, z, width: 12, depth: 8, height: 8, elevation: 12, hole: true })], TRIANGLE_LIMIT);
  if (!cut.group?.importedMesh) throw new Error("no mesh leaf");
  return { ...cut.group, id, name: id, color, groupedShapes: undefined, groupOperation: undefined, multicolor: undefined } as WorkplaneShape;
};
const build = async (parts: WorkplaneShape[], keep = true) => { const r = await buildGroupedShapeFromSelection(parts, TRIANGLE_LIMIT, { keepNestedGroups: keep }); if (!r.group) throw new Error("no group"); return r.group; };
const colours = (g: WorkplaneShape) => {
  const mesh = g.importedMesh!;                                              // a computed group draws its own mesh (case "mesh" in createShapeObject) with these part colours
  expect(mesh, "the group carries its mesh").toBeTruthy();
  const geo = buildPartColoredMeshGeometry(mesh, g.groupedShapes!)!;
  expect(geo, "the renderer builds part colours").toBeTruthy();
  const col = geo.getAttribute("color"); const out = new Map<string, number>();
  for (let i = 0; i < col.count; i += 1) { const h = new THREE.Color(col.getX(i), col.getY(i), col.getZ(i)).getHexString(); out.set(h, (out.get(h) ?? 0) + 1); }
  return out;
};
const expectColours = (g: WorkplaneShape, wanted: string[]) => {
  const got = colours(g);
  for (const w of wanted) expect(got.has(hex(w)), `${w} must be on the surface; got ${[...got.keys()].join(",")}`).toBe(true);
  expect(got.has("ffffff"), "no white surface").toBe(false);
};
const open = (g: WorkplaneShape) => restoreGroupedChildren(g, undefined, { keepPartVisibility: true }).map((p) => ({ ...p, locked: false }));
const done = async (P: WorkplaneShape, change: (parts: WorkplaneShape[]) => WorkplaneShape[]) => {
  const opened = open(P);
  const r = await rebuildGroupFromParts(P, change(opened), { triangleLimit: TRIANGLE_LIMIT, strict: true, opened });
  if (!r.group) throw new Error(`refused: ${"failure" in r ? r.failure : ""}`);
  return r.group;
};
const edit = (parts: WorkplaneShape[], name: string, patch: Partial<WorkplaneShape>) => parts.map((p) => (p.name === name ? { ...p, ...patch } : p));
const child = (g: WorkplaneShape, name: string) => g.groupedShapes!.find((c) => c.name === name)!;
/** A saved parent "P" (Multicolor on) holding plain box "x" and constituent group "C" (red + blue). */
async function parent(cMulticolor: boolean | undefined, pMulticolor: boolean | undefined = true) {
  const c = { ...(await build([await leaf("a", RED, 0), await leaf("b", BLUE, 30)])), name: "C", multicolor: cMulticolor } as WorkplaneShape;
  const p = await build([await leaf("x", GREEN, 80), { ...c, multicolor: false }]);
  return { ...p, name: "P", multicolor: pMulticolor, groupedShapes: p.groupedShapes!.map((g) => (g.name === "C" ? { ...g, multicolor: cMulticolor } : g)) } as WorkplaneShape;
}

describe("surface colours of a Multicolor parent with nested groups (renderer data)", () => {
  it("1. Multicolor parent, constituent switched to Multicolor in the session (Done): constituent colours on the surface", async () => {
    const P = await parent(false);
    const after = await done(P, (p) => edit(p, "C", { multicolor: true }));
    expectColours(after, [GREEN, RED, BLUE]);
  });
  it("2. single-colour and Multicolor constituents together", async () => {
    const P = await parent(false);
    const single = { ...(await leaf("s", YELLOW, 140)), name: "S" };
    const after = await done(P, (p) => [...edit(p, "C", { multicolor: true }), single]);
    expectColours(after, [GREEN, RED, BLUE, YELLOW]);
  });
  it("3. toggled off and back on across separate sessions", async () => {
    let P = await parent(true);
    expectColours(await done(P, (p) => edit(p, "x", { x: 82 })), [GREEN, RED, BLUE]);
    P = await done(P, (p) => edit(p, "C", { multicolor: false }));
    const off = colours(P);                                                  // C is one colour now (its own); the parent still shows part colours
    expect(off.has("ffffff")).toBe(false);
    P = await done(P, (p) => edit(p, "C", { multicolor: true }));
    expectColours(P, [GREEN, RED, BLUE]);
  });
  it("4. three levels of nesting", async () => {
    const P = await parent(true);
    const other = { ...(await leaf("y", YELLOW, 200)), name: "Y" };
    const Top = { ...(await build([other, { ...P, multicolor: false }])), name: "Top", multicolor: true } as WorkplaneShape;
    const T = { ...Top, groupedShapes: Top.groupedShapes!.map((g) => (g.name === "P" ? { ...g, multicolor: true } : g)) } as WorkplaneShape;
    const after = await done(T, (p) => edit(p, "Y", { x: 205 }));
    expectColours(after, [GREEN, RED, BLUE, YELLOW]);
  });
  it("5. outer parent with Multicolor off: structure kept, the parent shows one colour by design", async () => {
    const P = await parent(false, false);
    const after = await done(P, (p) => edit(p, "C", { multicolor: true }));
    expect(groupShowsPartColors(after)).toBe(false);
    expect(child(after, "C").multicolor).toBe(true);
    expect(child(after, "C").groupedShapes!.length).toBe(2);
  });
  it("6. legacy nested group (Multicolor never chosen): no white", async () => {
    const P = await parent(undefined);
    const after = await done(P, (p) => edit(p, "x", { x: 82 }));
    const got = colours(after);
    expect(got.has("ffffff")).toBe(false);
    expect(got.has(hex(GREEN))).toBe(true);
  });
  it("7. save and reopen keep the surface colours, hierarchy and geometry", async () => {
    const P = await parent(false);
    const after = await done(P, (p) => edit(p, "C", { multicolor: true }));
    const shapes = [after];
    const reopened = await importLylProject(await exportLylProject({ projectId: "p", projectName: "t", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 } as never));
    const again = reopened.shapes[0];
    expect(child(again, "C").groupedShapes!.length).toBe(2);
    expect(child(again, "C").multicolor).toBe(true);
    expectColours(again, [GREEN, RED, BLUE]);
  });
});
