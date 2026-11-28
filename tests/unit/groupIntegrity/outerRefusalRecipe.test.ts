import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));
import { restoreGroupedChildren } from "@/lib/editorBooleans";
import { finishChain, type ChainLevel } from "@/lib/groupFinishChain";
import { rebuildGroupFromParts } from "@/lib/groupReconstruction";
import { replaceAtFirst } from "@/lib/openGroupParts";
import type { WorkplaneShape } from "@/types/layerling";
import { assertKernelLive, makeGroup, primitive, startKernel, TRIANGLE_LIMIT } from "./support";
import { posedFrom } from "./poseLab";

beforeAll(async () => { kernel.runtime = Promise.resolve(await startKernel()); await assertKernelLive(); });

/*
 * Build 0133 verification of Bill's INTERACTIVE RECIPE for an outer-level refusal after a successful inner level (docs/BUILD-0133.md): the middle group is resized in X only, one of its parts is turned 25 degrees, and the
 * innermost group is edited; completing the session (or navigating to the outermost crumb) must refuse at the MIDDLE level with the "turned at an angle" message, atomically. The same edits on an unstretched middle group succeed.
 */
const rebuild = (o: WorkplaneShape, p: WorkplaneShape[], opened: readonly WorkplaneShape[] | undefined) => rebuildGroupFromParts(o, p, { triangleLimit: TRIANGLE_LIMIT, strict: true, opened });
const deepFreeze = <T,>(v: T): T => { if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v as Record<string, unknown>).forEach(deepFreeze); } return v; };

async function scenario(stretchMiddle: boolean) {
  const [a, b, c, d] = ["A", "B", "C", "D"].map((n, i) => primitive(n, "box", { name: n, x: i * 25, width: 10, depth: 10, height: 10 }));
  const inner = { ...(await makeGroup([a, b])), name: "Inner" } as WorkplaneShape;
  const middleBase = { ...(await makeGroup([inner, c])), name: "Middle" } as WorkplaneShape;
  const middle = stretchMiddle ? posedFrom(middleBase, { stretch: [2, 1, 1] }) : middleBase;             // Inspector: Width x2, Depth unchanged
  const outer = { ...(await makeGroup([middle, d])), name: "Outer" } as WorkplaneShape;
  // open Outer > Middle > Inner (Edit Group on each)
  let cur: WorkplaneShape[] = [primitive("elsewhere", "box", { x: 300 }), outer]; const levels: ChainLevel[] = []; let id = outer.id;
  for (const index of [0, 0, undefined]) {
    const g = cur.find((s) => s.id === id)!;
    const parts = restoreGroupedChildren(g, undefined, { keepPartVisibility: true });
    levels.push({ original: g, childIds: parts.map((p) => p.id), openedParts: parts });
    cur = replaceAtFirst(cur, [g.id], parts);
    if (index !== undefined) id = parts[index].id;
  }
  const [lOuter, lMiddle, lInner] = levels;
  // in the Middle context: turn C 25 degrees (Inspector Rotation); then Edit Inner and move A
  const cId = lMiddle.openedParts.find((p) => !p.groupedShapes?.length)!.id;
  const aId = lInner.openedParts[0].id;
  const edited = cur.map((s) => (s.id === cId ? { ...s, rotation: 25 } : s.id === aId ? { ...s, x: s.x + 5 } : s));
  return { edited, levels: [lOuter, lMiddle, lInner], doc: cur };
}

describe("the interactive recipe for an outer-level refusal (Build 0133 checklist)", () => {
  it("stretched Middle: Done (whole session) refuses at the MIDDLE level after the Inner level succeeded, and changes nothing", async () => {
    const { edited, levels } = await scenario(true);
    const frozen = deepFreeze([...edited]);
    const r = await finishChain(frozen, levels, 0, rebuild);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.level).toBe(1); expect(r.message).toMatch(/Cannot finish “[^”]+”: “C” is turned at an angle inside a group that has been resized unevenly/);
    // (the test helper names the posed group "Posed"; in the app it is "Middle")
    expect(r.message).toContain("Your changes are still in place and Group Editing remains open."); }
  });
  it("the same refusal through the OUTERMOST breadcrumb (completes Middle and Inner), atomically; the Middle breadcrumb (completes only Inner) succeeds", async () => {
    const { edited, levels } = await scenario(true);
    const toOuter = await finishChain(deepFreeze([...edited]), levels, 1, rebuild);
    expect(toOuter.ok).toBe(false);
    if (!toOuter.ok) expect(toOuter.level).toBe(1);
    const toMiddle = await finishChain(edited, levels, 2, rebuild);                       // click the "Middle" crumb: only Inner completes
    expect(toMiddle.ok).toBe(true);
  });
  it("control: the identical edits with an UNSTRETCHED Middle complete fine (the resize is the only cause)", async () => {
    const { edited, levels } = await scenario(false);
    expect((await finishChain(edited, levels, 0, rebuild)).ok).toBe(true);
  });
});
