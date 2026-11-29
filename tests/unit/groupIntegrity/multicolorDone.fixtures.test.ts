import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildGroupedShapeFromSelection, restoreGroupedChildren } from "@/lib/editorBooleans";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { DEFAULT_SNAP_GRID, DEFAULT_WORKPLANE_WORKSPACE } from "@/lib/workplaneSettings";
import { rebuildGroupFromParts } from "@/lib/groupReconstruction";
import type { WorkplaneShape } from "@/types/layerling";
import * as THREE from "three";
import { buildPartColoredMeshGeometry } from "@/components/workplane/viewportShapeObjects";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import { assertKernelLive, fixturePath, flatLeaves, loadFixture, maxVertexDeviation, startKernel, TRIANGLE_LIMIT } from "./support";

beforeAll(async () => { const rt = await startKernel(); kernel.runtime = Promise.resolve(rt); rememberManifoldRuntime(rt as never); await assertKernelLive(); });

/* Build 0134, real document (LAYERLING_INTEGRITY_FIXTURES, saud-fresh.lyl = Bill's fresh SAUD Waiting Room copy): the Tracks assembly, Multicolor switched on for every constituent group, through the PRODUCTION strict Done. */
const base = (shapes: WorkplaneShape[]) => ({ projectId: "p", projectName: "t", createdAt: 1, modifiedAt: 2, shapes, history: [editorHistoryEntry(shapes, [])], historyIndex: 0, assets: [], workspace: DEFAULT_WORKPLANE_WORKSPACE, snapGrid: DEFAULT_SNAP_GRID, placementElevation: 0 });
const verts = (g: WorkplaneShape) => flatLeaves(g).flatMap((l) => l.verts);
const count = (g: WorkplaneShape): number => 1 + (g.groupedShapes ?? []).reduce((n, c) => n + count(c), 0);
const groupsIn = (g: WorkplaneShape): WorkplaneShape[] => (g.groupedShapes ?? []).flatMap((c) => (c.groupedShapes?.length ? [c, ...groupsIn(c)] : []));

describe.skipIf(!fixturePath("saud-fresh.lyl"))("saud-fresh.lyl: Tracks, Multicolor on constituent groups", () => {
  for (const multicolor of [true, false]) {
    it(`Multicolor ${multicolor} on every constituent group of Tracks: Done keeps them all; save/reopen`, async () => {
      const project = await loadFixture(fixturePath("saud-fresh.lyl")!);
      const tracks = project.shapes.find((s) => s.name === "Tracks" && s.groupedShapes?.length)!;
      expect(tracks).toBeTruthy();
      const opened = restoreGroupedChildren(tracks, undefined, { keepPartVisibility: true }).map((p) => ({ ...p, locked: false }));
      const nestedBefore = opened.filter((p) => p.groupedShapes?.length);
      expect(nestedBefore.length).toBeGreaterThan(0);
      const parts = opened.map((p) => (p.groupedShapes?.length && !p.hole ? { ...p, multicolor } : p));
      const r = await rebuildGroupFromParts(tracks, parts, { triangleLimit: TRIANGLE_LIMIT, strict: true, opened });
      if (!r.group) throw new Error(`refused: ${"failure" in r ? r.failure : ""}`);
      const after = r.group;
      console.log(`TRACKS multicolor=${multicolor}: constituents ${tracks.groupedShapes!.length} -> ${after.groupedShapes!.length}; nodes ${count(tracks)} -> ${count(after)}; nested groups ${groupsIn(tracks).length} -> ${groupsIn(after).length}`);
      expect(after.groupedShapes!.length).toBe(tracks.groupedShapes!.length);
      expect(groupsIn(after).length).toBe(groupsIn(tracks).length);
      expect(count(after)).toBe(count(tracks));
      expect(after.groupedShapes!.map((c) => c.name)).toEqual(tracks.groupedShapes!.map((c) => c.name));
      expect(maxVertexDeviation(verts(tracks), verts(after))).toBeLessThan(1e-2);
      const reopened = await importLylProject(await exportLylProject(base([after]) as never));
      const again = reopened.shapes[0];
      expect(count(again)).toBe(count(after));
      expect(again.groupedShapes!.map((c) => `${c.name}:${c.multicolor}`)).toEqual(after.groupedShapes!.map((c) => `${c.name}:${c.multicolor}`));
    }, 120000);
  }
  for (const multicolor of [false, true]) {
    it(`Bill's workflow: group each track's Group + Box into a new group, name it, Multicolor ${multicolor}, one session: Done keeps every new group`, async () => {
      const project = await loadFixture(fixturePath("saud-fresh.lyl")!);
      const tracks = project.shapes.find((s) => s.name === "Tracks" && s.groupedShapes?.length)!;
      const opened = restoreGroupedChildren(tracks, undefined, { keepPartVisibility: true }).map((p) => ({ ...p, locked: false }));
      const pairs: [WorkplaneShape, WorkplaneShape][] = [];
      for (let i = 0; i + 1 < opened.length; i += 1) if (opened[i].groupedShapes?.length && opened[i].name === "Group" && opened[i + 1].name === "Box") { pairs.push([opened[i], opened[i + 1]]); i += 1; }
      expect(pairs.length).toBeGreaterThanOrEqual(3);
      const replaced = new Map<string, WorkplaneShape>(); const dropped = new Set<string>(); const names: string[] = [];
      for (const [k, [a, b]] of pairs.entries()) {
        const built = await buildGroupedShapeFromSelection([a, b], TRIANGLE_LIMIT);
        expect(built.group, "the session's Group command works").toBeTruthy();
        const g = { ...built.group!, name: `Track base ${k + 1}`, multicolor } as WorkplaneShape;
        replaced.set(a.id, g); dropped.add(b.id); names.push(g.name!);
      }
      const parts = opened.flatMap((p) => (replaced.has(p.id) ? [replaced.get(p.id)!] : dropped.has(p.id) ? [] : [p]));
      const r = await rebuildGroupFromParts(tracks, parts, { triangleLimit: TRIANGLE_LIMIT, strict: true, opened });
      if (!r.group) throw new Error(`refused: ${"failure" in r ? r.failure : ""}`);
      const after = r.group;
      console.log(`WORKFLOW multicolor=${multicolor}: ${pairs.length} new groups; Tracks constituents ${tracks.groupedShapes!.length} -> ${after.groupedShapes!.length}; kept: ${names.filter((n) => after.groupedShapes!.some((c) => c.name === n && c.groupedShapes?.length === 2)).length}`);
      for (const n of names) expect(after.groupedShapes!.find((c) => c.name === n)?.groupedShapes?.length, `${n} must survive Done as a two-part group`).toBe(2);
      expect(after.groupedShapes!.length).toBe(tracks.groupedShapes!.length - pairs.length);
      expect(maxVertexDeviation(verts(tracks), verts(after))).toBeLessThan(1e-2);
      const reopened = await importLylProject(await exportLylProject(base([after]) as never));
      for (const n of names) expect(reopened.shapes[0].groupedShapes!.find((c) => c.name === n)?.groupedShapes?.length).toBe(2);
    }, 300000);
  }
  it("Build 0135: SURFACE colours of Tracks after Bill's workflow match the original (renderer data, share of triangles per colour)", async () => {
    const project = await loadFixture(fixturePath("saud-fresh.lyl")!);
    const tracks = project.shapes.find((s) => s.name === "Tracks" && s.groupedShapes?.length)!;
    const share = (g: WorkplaneShape) => {
      const geo = buildPartColoredMeshGeometry(g.importedMesh!, g.groupedShapes!);
      expect(geo, "the renderer builds part colours for Tracks").toBeTruthy();
      const col = geo!.getAttribute("color"); const out = new Map<string, number>();
      for (let i = 0; i < col.count; i += 3) { const h = new THREE.Color(col.getX(i), col.getY(i), col.getZ(i)).getHexString(); out.set(h, (out.get(h) ?? 0) + 1); }
      const total = [...out.values()].reduce((a, b) => a + b, 0);
      return new Map([...out].map(([h, n]) => [h, n / total]));
    };
    const before = share(tracks);
    const opened = restoreGroupedChildren(tracks, undefined, { keepPartVisibility: true }).map((p) => ({ ...p, locked: false }));
    const pairs: [WorkplaneShape, WorkplaneShape][] = [];
    for (let i = 0; i + 1 < opened.length; i += 1) if (opened[i].groupedShapes?.length && opened[i].name === "Group" && opened[i + 1].name === "Box") { pairs.push([opened[i], opened[i + 1]]); i += 1; }
    const replaced = new Map<string, WorkplaneShape>(); const dropped = new Set<string>();
    for (const [k, [a, b]] of pairs.entries()) { const built = await buildGroupedShapeFromSelection([a, b], TRIANGLE_LIMIT); replaced.set(a.id, { ...built.group!, name: `Track base ${k + 1}`, multicolor: true } as WorkplaneShape); dropped.add(b.id); }
    const parts = opened.flatMap((p) => (replaced.has(p.id) ? [replaced.get(p.id)!] : dropped.has(p.id) ? [] : [p]));
    const r = await rebuildGroupFromParts(tracks, parts, { triangleLimit: TRIANGLE_LIMIT, strict: true, opened });
    if (!r.group) throw new Error(`refused: ${"failure" in r ? r.failure : ""}`);
    const after = share(r.group);
    console.log("COLOURS before", JSON.stringify([...before].map(([h, v]) => [h, +v.toFixed(3)])), "after", JSON.stringify([...after].map(([h, v]) => [h, +v.toFixed(3)])));
    expect(after.get("ffffff") ?? 0).toBeLessThan((before.get("ffffff") ?? 0) + 0.01);
    for (const [h, v] of before) expect(Math.abs((after.get(h) ?? 0) - v), `colour ${h}`).toBeLessThan(0.03);
    const reopened = await importLylProject(await exportLylProject(base([r.group]) as never));
    const again = share(reopened.shapes[0]);
    for (const [h, v] of after) expect(Math.abs((again.get(h) ?? 0) - v), `reopened ${h}`).toBeLessThan(1e-6);
  }, 300000);
});
