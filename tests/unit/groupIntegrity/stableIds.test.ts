import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildGroupedShapeFromSelection, restoreGroupedChildren } from "@/lib/editorBooleans";
import { withStoredIds } from "@/lib/groupReconstruction";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, primitive, reconstructStrict, startKernel, TRIANGLE_LIMIT } from "./support";
import { posedFrom } from "./poseLab";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/* 052 B2: a part keeps the id it is stored with across Open and Done (a row or a selection held by id survives), changed or not; a collision falls back to the derived id and is put right at Done. */
const storedIds = (g: WorkplaneShape) => (g.groupedShapes ?? []).map((c) => c.id);
describe("stable ids across Open and Done", () => {
  let outer: WorkplaneShape;
  beforeAll(async () => {
    const inner = (await buildGroupedShapeFromSelection([primitive("a", "box"), primitive("b", "box", { x: 30 })], TRIANGLE_LIMIT)).group!;
    outer = { ...(await buildGroupedShapeFromSelection([{ ...inner, id: "INNER" }, primitive("c", "box", { x: 80 })], TRIANGLE_LIMIT, { keepNestedGroups: true })).group!, id: "OUT" };
  });
  const open = (G: WorkplaneShape, document: WorkplaneShape[] = []) => withStoredIds(G, restoreGroupedChildren(G).map((p) => ({ ...p, locked: false })), document);
  it("opening gives the stored ids", () => {
    expect(open(outer).map((p) => p.id)).toEqual(storedIds(outer));
  });
  it.each([["plain", () => outer], ["turned", () => ({ ...posedFrom(outer, {}), rotation: 30 }) as WorkplaneShape]])("Done after an edit keeps every id (%s group)", async (_label, make) => {
    const G = make();
    const opened = open(G);
    const parts = opened.map((p, i) => (i === 0 ? { ...p, x: p.x + 5 } : p));
    const result = await reconstructStrict(G, parts, opened);
    expect(result.group, String(result.failure)).toBeTruthy();
    expect(storedIds(result.group!)).toEqual(storedIds(G));
    expect(result.group!.id).toBe(G.id);
  });
  it("a part that comes in keeps its own id; the others keep theirs", async () => {
    const opened = open(outer);
    const incoming = { ...primitive("fresh-id", "box", { x: 120 }), locked: false } as WorkplaneShape;
    const result = await reconstructStrict(outer, [...opened, incoming], opened);
    expect(result.group).toBeTruthy();
    expect(new Set(storedIds(result.group!))).toEqual(new Set([...storedIds(outer), "fresh-id"]));
  });
  it("a stored id that another object in the document already has is not taken on open, and Done puts the stored id back", async () => {
    const taken = [primitive(storedIds(outer)[1], "box")];
    const opened = open(outer, taken);
    expect(opened[1].id).not.toBe(storedIds(outer)[1]);
    expect(opened[0].id).toBe(storedIds(outer)[0]);
    const result = await reconstructStrict(outer, opened.map((p, i) => (i === 1 ? { ...p, x: p.x + 4 } : p)), opened);
    expect(result.group).toBeTruthy();
    expect(storedIds(result.group!)).toEqual(storedIds(outer));
  });
  it("a group whose parts repeat an id (a copy) opens with distinct ids", () => {
    const dup = { ...outer, groupedShapes: outer.groupedShapes!.map((c) => ({ ...c, id: "same" })) } as WorkplaneShape;
    const ids = open(dup).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain("same");
  });
});
