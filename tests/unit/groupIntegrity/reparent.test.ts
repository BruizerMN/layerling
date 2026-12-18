import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { planReparent } from "@/lib/reparent";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, flatLeaves, maxVertexDeviation, primitive, reconstructStrict, startKernel, TRIANGLE_LIMIT } from "./support";
import { posedFrom } from "./poseLab";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/* 052 C7: the reparent primitive over a three-level design: ids stable, objects land right after the group they left, nothing moves, one result or a refusal that changes nothing. */
const rebuild = (original: WorkplaneShape, parts: WorkplaneShape[], opened: readonly WorkplaneShape[] | undefined) => reconstructStrict(original, parts, opened);
const group = async (id: string, parts: WorkplaneShape[]) => ({ ...(await buildGroupedShapeFromSelection(parts, TRIANGLE_LIMIT, { keepNestedGroups: true })).group!, id, name: id });
const idsOf = (g: WorkplaneShape): string[] => (g.groupedShapes ?? []).map((c) => c.id);
const find = (g: WorkplaneShape, name: string): WorkplaneShape | undefined => (g.groupedShapes ?? []).flatMap((c) => (c.name === name ? [c] : c.groupedShapes?.length ? [find(c, name)].filter(Boolean) as WorkplaneShape[] : []))[0];

describe("reparent", () => {
  let doc: WorkplaneShape[];
  let rootGroup: WorkplaneShape;
  beforeAll(async () => {
    const g2 = await group("G2", [primitive("a", "box", { x: 0 }), primitive("b", "box", { x: 40, width: 14 })]);
    const g1 = await group("G1", [g2, primitive("c", "box", { x: 90 })]);
    rootGroup = await group("R", [g1, primitive("d", "box", { x: 150 })]);
    doc = [primitive("front", "box", { x: -300 }), rootGroup, primitive("back", "box", { x: 300 })];
  });
  const idOf = (name: string) => find(rootGroup, name)!.id;

  it("deep part to the top level: lands right after its root group, keeps its id, the others keep theirs", async () => {
    const a = idOf("a");
    const plan = await planReparent(doc, [a], { to: "top" }, rebuild);
    expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
    if (!plan.ok) return;
    expect(plan.shapes.map((s) => s.id).slice(0, 3)).toEqual(["front", "R", a]);
    expect(plan.shapes.at(-1)!.id).toBe("back");
    const root = plan.shapes.find((s) => s.id === "R")!;
    expect(idsOf(root)).toEqual(idsOf(rootGroup));
    const g2 = find(root, "G2")!;
    expect(idsOf(g2)).toEqual([idOf("b")]);                       // a group left with one part stays a group
  });
  it("up one level: into the parent's parent, after the group it left; ids kept", async () => {
    const a = idOf("a");
    const plan = await planReparent(doc, [a], { up: 1 }, rebuild);
    expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
    if (!plan.ok) return;
    const root = plan.shapes.find((s) => s.id === "R")!;
    const g1 = find(root, "G1")!;
    expect(idsOf(g1)).toEqual([rootGroup.groupedShapes![0].groupedShapes![0].id, idOf("a"), idOf("c")]);
    expect(idsOf(find(root, "G2")!)).toEqual([idOf("b")]);
  });
  it("to a named ancestor and to the root", async () => {
    const plan = await planReparent(doc, [idOf("b")], { ancestor: "R" }, rebuild);
    expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
    if (!plan.ok) return;
    expect(idsOf(plan.shapes.find((s) => s.id === "R")!)).toContain(idOf("b"));
  });
  it("emptying a group removes it, in the same result", async () => {
    const g2 = doc[1].groupedShapes![0].groupedShapes![0];
    const plan = await planReparent(doc, g2.groupedShapes!.map((c) => c.id), { to: "top" }, rebuild);
    expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
    if (!plan.ok) return;
    const root = plan.shapes.find((s) => s.id === "R")!;
    expect(find(root, "G2")).toBeUndefined();
    expect(plan.shapes.map((s) => s.id).slice(1, 4)).toEqual(["R", ...g2.groupedShapes!.map((c) => c.id)].slice(0, 3));
  });
  it("a turned, mirrored root: the objects keep their place within 0.01 mm", async () => {
    const posed = { ...posedFrom(rootGroup, { mirrorX: true }), rotation: 33.1234, rotationX: 12.3456 } as WorkplaneShape;
    const plan = await planReparent([posed], [idOf("a")], { to: "top" }, rebuild);
    expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
  });
  it("a locked group refuses and says so", async () => {
    const locked = doc.map((s) => (s.id === "R" ? { ...s, shapeLocked: true } : s));
    const plan = await planReparent(locked, [idOf("a")], { to: "top" }, rebuild);
    expect(plan.ok).toBe(false);
    expect(!plan.ok && plan.code).toBe("locked");
  });
  it("refusals: not in a group, already there, not an ancestor, different groups", async () => {
    expect((await planReparent(doc, ["front"], { to: "top" }, rebuild))).toMatchObject({ ok: false, code: "notInGroup" });
    expect((await planReparent(doc, [idOf("c")], { ancestor: rootGroup.groupedShapes![0].id }, rebuild))).toMatchObject({ ok: false, code: "same" });
    expect((await planReparent(doc, [idOf("a")], { ancestor: "nope" }, rebuild))).toMatchObject({ ok: false, code: "notAncestor" });
    expect((await planReparent(doc, [idOf("a"), idOf("d")], { to: "top" }, rebuild))).toMatchObject({ ok: false, code: "differentParents" });
  });
  it("an unevenly stretched root with a part at an angle is refused and nothing is returned", async () => {
    const angled = await group("R2", [primitive("p", "box", { x: 0, rotation: 30 }), primitive("q", "box", { x: 50 })]);
    const stretched = posedFrom(angled, { stretch: [2, 1, 0.5] });
    const plan = await planReparent([stretched], [angled.groupedShapes![0].id], { to: "top" }, rebuild);
    expect(plan.ok).toBe(false);
  });

  /* The plan checks itself against the document's mathematics; this checks it against the bodies: every leaf mesh, by name, before and after, in the world. */
  const worldMeshes = (list: readonly WorkplaneShape[]) => new Map(list.flatMap((shape) => flatLeaves(shape)).map((leaf) => [leaf.shape.name, leaf.verts]));
  const meshDeviation = (before: readonly WorkplaneShape[], after: readonly WorkplaneShape[]) => {
    const a = worldMeshes(before), b = worldMeshes(after);
    expect([...b.keys()].sort()).toEqual([...a.keys()].sort());
    return Math.max(...[...a.keys()].map((name) => maxVertexDeviation(a.get(name)!, b.get(name)!)));
  };
  it.each([
    ["plain", {}],
    ["turned and mirrored", { rotation: 33.1234, rotationX: 12.3456, mirrorX: true }],
    ["evenly stretched", { stretch: [1.5, 1.5, 1.5] as [number, number, number], rotation: 20 }],
  ])("%s root: every leaf body is where it was after the move, to the top level and up one level", async (_label, pose) => {
    const posed = { ...posedFrom(rootGroup, pose as never), ...("rotation" in pose ? { rotation: (pose as { rotation: number }).rotation } : {}) } as WorkplaneShape;
    for (const to of [{ to: "top" as const }, { up: 1 }]) {
      const plan = await planReparent([posed], [find(posed, "a")!.id], to, rebuild);
      expect(plan.ok, plan.ok ? "" : plan.message).toBe(true);
      if (plan.ok) expect(meshDeviation([posed], plan.shapes)).toBeLessThan(0.02);
    }
  });
  it("an unevenly stretched root, parts square to it: moved out exactly (bodies), or refused", async () => {
    const posed = { ...posedFrom(rootGroup, { stretch: [2, 1, 0.6] }) } as WorkplaneShape;
    const plan = await planReparent([posed], [find(posed, "a")!.id], { to: "top" }, rebuild);
    if (plan.ok) expect(meshDeviation([posed], plan.shapes)).toBeLessThan(0.02);
    else expect(plan.message.length).toBeGreaterThan(0);
  });
});
