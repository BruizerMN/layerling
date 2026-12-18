import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildGroupedShapeFromSelection, restoreGroupedChildren } from "@/lib/editorBooleans";
import { replaceAtFirst } from "@/lib/openGroupParts";
import { finishChain, type ChainLevel } from "@/lib/groupFinishChain";
import { rebuildGroupFromParts } from "@/lib/groupReconstruction";
import { groupShowsPartColors } from "@/lib/groupColors";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, flatLeaves, maxVertexDeviation, primitive, startKernel, TRIANGLE_LIMIT } from "./support";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/*
 * Build 0134: Multicolor on a constituent group during Group Editing. Root cause (upstream #418, lib/editorBooleans.ts `withMulticolorGroupsOpened`): the group builder opens a group that shows
 * parts in 2+ colours into its parts when it is brought into another group. Done's reconstruction runs through that builder, so a constituent with Multicolor on was dissolved into its parts.
 * These tests use the PRODUCTION strict reconstruction (as native Done runs it) and the production transactional chain.
 */
const rebuild = (original: WorkplaneShape, parts: WorkplaneShape[], opened?: readonly WorkplaneShape[]) => rebuildGroupFromParts(original, parts, { triangleLimit: TRIANGLE_LIMIT, strict: true, opened });
const box = (id: string, color: string, x: number) => primitive(id, "box", { color, x, width: 20, depth: 20, height: 20 });
const build = async (parts: WorkplaneShape[]) => { const r = await buildGroupedShapeFromSelection(parts, TRIANGLE_LIMIT); if (!r.group) throw new Error("no group"); return r.group; };
const named = (g: WorkplaneShape, name: string) => ({ ...g, name });

/** Parent "P" = a plain box + constituent group "C" (red and blue boxes), C saved with the given Multicolor value. */
async function fixture(cMulticolor: boolean | undefined) {
  const c = named(await build([box("a", "#ff0000", 0), box("b", "#0000ff", 30)]), "C");
  const cc = { ...c, multicolor: cMulticolor } as WorkplaneShape;
  const p = named(await build([box("x", "#00ff00", 80), c]), "P");
  const withC = { ...p, groupedShapes: p.groupedShapes!.map((g) => (g.name === "C" ? { ...g, multicolor: cMulticolor } : g)) } as WorkplaneShape;
  void cc;
  return withC;
}
const open = (g: WorkplaneShape) => restoreGroupedChildren(g, undefined, { keepPartVisibility: true }).map((p) => ({ ...p, locked: false }));
const edit = (parts: WorkplaneShape[], name: string, patch: Partial<WorkplaneShape>) => parts.map((p) => (p.name === name ? { ...p, ...patch } : p));
const child = (g: WorkplaneShape, name: string) => g.groupedShapes!.find((c) => c.name === name);
const leafVerts = (g: WorkplaneShape) => flatLeaves(g).flatMap((l) => l.verts);
async function done(P: WorkplaneShape, change: (parts: WorkplaneShape[]) => WorkplaneShape[], opened: WorkplaneShape[] = open(P)) {
  const r = await rebuild(P, change(opened), opened);
  if (!r.group) throw new Error(`refused: ${"failure" in r ? r.failure : ""}`);
  return r.group;
}
function expectKept(before: WorkplaneShape, after: WorkplaneShape, name: string, constituents = 2, geometryMoved = 0) {
  const g = child(after, name);
  expect(g, `${name} must survive Done as a group`).toBeTruthy();
  expect(g!.groupedShapes?.length).toBe(constituents);
  expect(g!.id).toBeTruthy();
  expect(after.groupedShapes!.length).toBe(before.groupedShapes!.length);                 // unrelated membership unchanged
  expect(maxVertexDeviation(leafVerts(before), leafVerts(after))).toBeCloseTo(geometryMoved, 3);      // geometry unchanged (except the one move a test makes)
  expect(flatLeaves(after).map((l) => l.shape.color).sort()).toEqual(flatLeaves(before).map((l) => l.shape.color).sort());   // intended constituent colours
}

describe("Multicolor on constituent groups survives Done (production strict reconstruction)", () => {
  it("1. control: an existing constituent group, Multicolor untouched (off), is kept", async () => {
    const P = await fixture(false);
    expectKept(P, await done(P, (p) => edit(p, "x", { x: 82 })), "C", 2, 2);
  });
  it("2. a NEW group made in the session, Multicolor off (control) and ON, is kept", async () => {
    const P = await fixture(false);
    for (const multicolor of [false, true]) {
      const after = await done(P, (parts) => {
        const [x, c] = [parts.find((p) => p.name === "x")!, parts.find((p) => p.name === "C")!];
        return [{ ...named({ ...c, id: "n1", multicolor }, "Fresh") }, x, c];
      });
      expect(child(after, "Fresh")?.groupedShapes?.length).toBe(2);
      expect(child(after, "C")?.groupedShapes?.length).toBe(2);
    }
  });
  it("3. Multicolor switched ON for an existing constituent group: kept, identity, name, geometry, colours", async () => {
    const P = await fixture(false);
    const opened = open(P);
    const cOpened = opened.find((p) => p.name === "C")!;   // opening gives the constituent its session id; Done must give the same one back
    const after = await done(P, (p) => edit(p, "C", { multicolor: true }), opened);
    expectKept(P, after, "C");
    const cAfter = child(after, "C")!;
    expect(cAfter.multicolor).toBe(true);
    expect(groupShowsPartColors(cAfter)).toBe(true);
    const base = (id: string) => id.replace(/-(?:ungroup|group-child)-.*$/, "");   // every rebuild re-suffixes constituent ids (baseline for ALL constituents); the base identity is what stays
    expect(base(cAfter.id)).toBe(base(cOpened.id));
    expect(base(cAfter.id)).toBe(base(child(P, "C")!.id));
    expect(cAfter.name).toBe("C");
  });
  it("3b. also with Multicolor left undefined (legacy group that shows its parts' colours)", async () => {
    const P = await fixture(undefined);
    expectKept(P, await done(P, (p) => edit(p, "x", { x: 82 })), "C", 2, 2);
  });
  it("4. an existing Multicolor group switched OFF: kept", async () => {
    const P = await fixture(true);
    const after = await done(P, (p) => edit(p, "C", { multicolor: false }));
    expectKept(P, after, "C");
    expect(child(after, "C")!.multicolor).toBe(false);
  });
  it("5. Multicolor ON then OFF in the same session ends as it began", async () => {
    const P = await fixture(false);
    const after = await done(P, (p) => edit(edit(p, "C", { multicolor: true }), "C", { multicolor: false }));
    expectKept(P, after, "C");
    expect(child(after, "C")!.multicolor).toBe(false);
  });
  it("6. mixed: rename, several constituents, one Multicolor, an unrelated move, in one session", async () => {
    const P = await fixture(false);
    const after = await done(P, (p) => edit(edit(edit(p, "C", { multicolor: true, name: "Renamed" }), "x", { x: 90 }), "x", { name: "Base" }));
    const g = child(after, "Renamed");
    expect(g?.groupedShapes?.length).toBe(2);
    expect(child(after, "Base")).toBeTruthy();
    expect(after.groupedShapes!.length).toBe(2);
    const worldY = (g: WorkplaneShape, name: string) => flatLeaves(g).find((l) => l.shape.name === name)!.verts;
    expect(maxVertexDeviation(worldY(P, "x"), worldY(after, "Base"))).toBeCloseTo(10, 3);   // the unrelated move (80 to 90) is kept too
  });
  it("7. nested whole-session Done (three levels) keeps a Multicolor group at every level", async () => {
    const P = await fixture(false);
    const top = named(await build([primitive("y", "box", { color: "#ffff00", x: 200, width: 20, depth: 20, height: 20 }), { ...P, multicolor: false }]), "Top");
    const topOpen = open(top);
    const pIndex = topOpen.findIndex((s) => s.name === "P");
    const pParts = open(topOpen[pIndex]);
    const levels: ChainLevel[] = [
      { original: top, childIds: topOpen.map((s) => s.id), openedParts: topOpen },
      { original: topOpen[pIndex], childIds: pParts.map((s) => s.id), openedParts: pParts },
    ];
    const editedP = edit(pParts, "C", { multicolor: true });
    const scene = replaceAtFirst(replaceAtFirst([top], [top.id], topOpen), [topOpen[pIndex].id], editedP);
    const result = await finishChain(scene, levels, 0, (original, parts, opened) => rebuild(original, parts, opened));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const topAfter = result.shapes.find((s) => s.name === "Top")!;
    const pAfter = child(topAfter, "P")!;
    expect(child(pAfter, "C")?.groupedShapes?.length).toBe(2);
    expect(child(pAfter, "C")!.multicolor).toBe(true);
    expect(maxVertexDeviation(leafVerts(top), leafVerts(topAfter))).toBeLessThan(1e-3);
  });
  it("9. unrelated siblings keep their properties exactly", async () => {
    const P = await fixture(false);
    const after = await done(P, (p) => edit(p, "C", { multicolor: true }));
    const x0 = child(P, "x")!, x1 = child(after, "x")!;
    expect([x1.color, x1.width, x1.depth, x1.height]).toEqual([x0.color, x0.width, x0.depth, x0.height]);
  });
});

describe("wiring", () => {
  const src = (f: string) => readFileSync(path.resolve(__dirname, "../../../apps/web/src/lib", f), "utf8");
  it("every rebuild of a group from its parts, and the Group commands, keep nested groups (052 G3); only builders that pass no option still open a Multicolour group (#418)", () => {
    expect(src("groupReconstruction.ts")).toContain("keepNestedGroups: true");
    expect(src("groupReconstruction.ts")).not.toContain("keepNestedGroups: Boolean(context.strict)");
    expect(src("editorBooleans.ts")).toContain("options.keepNestedGroups ? selected : withMulticolorGroupsOpened(selected)");
    const editor = readFileSync(path.resolve(__dirname, "../../../apps/web/src/components/LayerlingEditor.tsx"), "utf8");
    expect(editor.match(/geometryAbortRef\.current\?\.signal, \{ keepNestedGroups: true \}\)/g)?.length).toBeGreaterThanOrEqual(2);   // Group and MCP group_objects
  });
});
