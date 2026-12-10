// @vitest-environment jsdom
/*
 * L1-6a (P20): the A2 IDENTITY INVARIANT (Build 0151, A2; the Multicolor research handoff `A2-IDENTITY-INVARIANT-HANDOFF.md`) through the REAL L1 commit funnel:
 * the editor as the native app runs it, its document store (frozen in tests), its history, its editing sessions and its asynchronous tickets.
 *
 * A Multicolor group is coloured by a probe cached by the IDENTITY of its mesh and its parts array, and the view rebuilds a group when that identity changes.
 * An operation that does not change a group's content must leave the group's parts array (`groupedShapes`), at every depth, and its mesh the very same
 * objects; a change is a new object, never an in-place mutation. If that breaks, colours stay right and only time is lost (seconds per step on SAUD), so no
 * functional test would notice: these tests ask the arrays and the view directly.
 *
 * Legitimate new identity (not asserted against): what an operation changes (a moved, renamed, locked object is a new object), copies, and Done after a change
 * (only the rebuilt chain). Restored historical objects are distinguished from new ones: Undo and Redo bring back the step's own arrays.
 *
 * Negative control: the pre-A2 history copied every parts array on each step (`{ ...s, groupedShapes: [...s.groupedShapes] }`). The same checks applied to
 * a state passed through that copy must report every group, and the view must rebuild them: the checks detect the regression they guard.
 */
import manifoldModule from "manifold-3d";
import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App, box } from "./harness";
import { getPartColoredMeshGeometry, partColoredGeometryCache, rebuildShapes } from "@/components/workplane/viewportShapeObjects";
import type { ThreeState } from "@/components/workplane/ViewportOverlays";
import { buildGroupedShapeFromSelection } from "@/lib/editorBooleans";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { DocumentState } from "@/lib/document/store";
import type { WorkplaneShape } from "@/types/layerling";

const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null, open: null as (() => void) | null }));
vi.mock("@/lib/geometryWorker", async (original) => {
  const actual = await original<typeof import("@/lib/geometryWorker")>();
  return {
    ...actual,
    buildGroupedShapeOffThread: async (...args: Parameters<typeof actual.buildGroupedShapeOffThread>) => {
      if (gate.wait) await gate.wait;
      return actual.buildGroupedShapeOffThread(...args);
    },
  };
});

let app: App;
afterEach(() => { gate.open?.(); gate.wait = null; app?.close(); });
beforeAll(async () => {
  const runtime = await manifoldModule();
  runtime.setup();
  rememberManifoldRuntime(runtime);
});

const h = () => (window as any).__layerlingViewportHandlers.current;
const state = (): DocumentState => h().documentState();
const objects = (op: string, args: Record<string, unknown> = {}) => app.send("objects.invoke", { op, args });
const ribbon = (toolId: string) => app.send("ribbon.invoke", { toolId });
const GEOMETRY = 2500;
const byName = (name: string, shapes = state().shapes) => shapes.find((shape) => shape.name === name)!;

function part(id: string, x: number, z: number, kind: string, color: string, more: Partial<WorkplaneShape> = {}): WorkplaneShape {
  return { id, name: id, kind, color, x, z, elevation: 0, size: 12, width: 12, depth: 12, height: 10, rotation: 0, ...more } as unknown as WorkplaneShape;
}
/** Two solids of different colours with a hole through them, grouped, shown in its parts' colours. */
async function cutGroup(name: string, x: number, z: number, multicolor = true) {
  const built = await buildGroupedShapeFromSelection([
    part(`${name}-box`, x, z, "box", "#d41721"),
    part(`${name}-cyl`, x + 8, z, "cylinder", "#0098c7", { sides: 32 }),
    part(`${name}-hole`, x + 4, z, "cylinder", "#888888", { hole: true, size: 4, width: 4, depth: 4, height: 30 }),
  ], 100_000);
  return { ...built.group!, id: name, name, multicolor };
}
/** A Multicolor chain three deep: B holds B2 holds B3, each a group in its parts' colours. */
async function nestedChain() {
  const b3 = await cutGroup("B3", 0, 60);
  const b2 = await buildGroupedShapeFromSelection([b3, part("B2-box", 14, 60, "box", "#78b96b")], 100_000, { keepNestedGroups: true });
  const mid = { ...b2.group!, id: "B2", name: "B2", multicolor: true };
  const b1 = await buildGroupedShapeFromSelection([mid, part("B-box", 28, 60, "box", "#f2cf10")], 100_000, { keepNestedGroups: true });
  return { ...b1.group!, id: "B", name: "B", multicolor: true };
}

/** For every group at every depth: its path, the node, its parts array and its mesh. */
type Node = { path: string; root: string; node: WorkplaneShape; parts: readonly WorkplaneShape[]; mesh: unknown };
function identities(shapes: readonly WorkplaneShape[]): Map<string, Node> {
  const out = new Map<string, Node>();
  const walk = (node: WorkplaneShape, path: string, root: string) => {
    if (!node.groupedShapes?.length) return;
    out.set(path, { path, root, node, parts: node.groupedShapes, mesh: node.importedMesh });
    node.groupedShapes.forEach((child, index) => walk(child, `${path}/${index}`, root));
  };
  for (const shape of shapes) walk(shape, String(shape.name), shape.id);
  return out;
}
/**
 * What changed identity although its root was not changed: the parts array or the mesh of a group at any depth (`level: "arrays"`), and, for "objects",
 * the group objects themselves (top level included). Roots in `except` are what the step legitimately changed.
 */
function violations(before: Map<string, Node>, after: Map<string, Node>, except: readonly string[] = [], level: "arrays" | "objects" = "arrays"): string[] {
  const found: string[] = [];
  for (const [path, was] of before) {
    if (except.includes(was.root)) continue;
    const now = after.get(path);
    if (!now) { found.push(`${path}: gone`); continue; }
    if (now.parts !== was.parts) found.push(`${path}: parts array`);
    if (now.mesh !== was.mesh) found.push(`${path}: mesh`);
    if (level === "objects" && now.node !== was.node) found.push(`${path}: object`);
  }
  return found;
}
/** The pre-A2 history: every step a new parts array for every group (the negative control). */
const preA2 = (shapes: readonly WorkplaneShape[]) => shapes.map((shape) => (shape.groupedShapes ? { ...shape, groupedShapes: [...shape.groupedShapes] } : shape));

function viewState() {
  return { scene: new THREE.Scene(), shapeLayer: new THREE.Group(), helperLayer: new THREE.Group(), shapeRecords: new Map(), sectionPlane: null, officialShapeLayerActive: false, needsRender: false } as unknown as ThreeState;
}
/** The ids of the bodies the view takes down and builds again for `shapes`, after it drew `view`'s last state. */
function rebuiltBy(view: ThreeState, shapes: readonly WorkplaneShape[]): string[] {
  const before = new Map([...view.shapeRecords].map(([id, record]: [string, any]) => [id, record.object]));
  rebuildShapes(view, shapes as WorkplaneShape[], []);
  return [...view.shapeRecords].filter(([id, record]: [string, any]) => before.has(id) && before.get(id) !== record.object).map(([id]) => id as string);
}

/** Groups A (Multicolor cut), B (Multicolor chain three deep), C (one colour cut), D (a bundle holding a Multicolor group), E (hidden Multicolor), boxes X, Y. */
async function design() {
  const shapes = [
    await cutGroup("A", 0, 0), await nestedChain(), await cutGroup("C", 0, 120, false), await cutGroup("DM", 60, 0), part("DB", 80, 0, "box", "#6e2786"),
    { ...await cutGroup("E", 0, 180), hidden: true }, box("X", { x: 200 }), box("Y", { x: 240 }),
  ];
  app = await App.open(shapes as WorkplaneShape[]);
  app.send("ribbon.native", { enabled: true });
  app.inspectorShown();
  await app.settle(600);
  app.select(byName("DM").id, byName("DB").id);
  await app.settle(300);
  ribbon("bundle");
  await app.settle(GEOMETRY);
  const bundle = state().shapes.find((shape) => shape.groupOperation === "bundle");
  expect(bundle).toBeTruthy();
  objects("rename", { id: bundle!.id, name: "D" });
  await app.settle(300);
  app.select();
  await app.settle(300);
}
const MULTICOLOR = ["A", "B", "D", "E"];

describe("A2: ordinary commits leave every unchanged group, at every depth, the same objects", () => {
  it("move, rename, hide, lock of X: only X changes; the view builds nothing else again and the coloured meshes are the cached ones", async () => {
    await design();
    const view = viewState();
    rebuildShapes(view, state().shapes, []);
    const coloured = new Map(MULTICOLOR.map((name) => [name, getPartColoredMeshGeometry(byName(name))]));
    // What the per-object colour cache is keyed by: each group's own mesh and parts array.
    const keys = new Map(MULTICOLOR.map((name) => [name, [byName(name).importedMesh, byName(name).groupedShapes] as const]));
    const x = byName("X").id;
    const act = [
      () => app.inspector(x, "positionX", "setValue", { text: "210" }),
      () => app.rename(x, "X2"),
      () => app.setHidden(x, true),
      () => app.setLocked(x, true),
    ];
    for (const step of act) {
      const before = identities(state().shapes);
      const objectsBefore = state().shapes;
      step();
      await app.settle(400);
      expect(violations(before, identities(state().shapes), [x], "objects")).toEqual([]);
      // Every other top-level object is the same one (an ordinary commit copies nothing it did not change).
      expect(state().shapes.filter((shape) => shape.id !== x).every((shape) => objectsBefore.includes(shape))).toBe(true);
      expect(rebuiltBy(view, state().shapes).filter((id) => id !== x)).toEqual([]);
    }
    // The same colours, and by the same keys. The keys are asked for by themselves because the content cache under the
    // per-object one would give a copy the same colours too.
    for (const name of MULTICOLOR) {
      expect(byName(name).importedMesh, name).toBe(keys.get(name)![0]);
      expect(byName(name).groupedShapes, name).toBe(keys.get(name)![1]);
      expect(getPartColoredMeshGeometry(byName(name)), name).toBe(coloured.get(name));
    }
  });

  it("Lock and Unlock of everything (each group a new object) keep every parts array and mesh", async () => {
    await design();
    const before = identities(state().shapes);
    for (const shape of state().shapes) app.setLocked(shape.id, true);
    await app.settle(600);
    for (const shape of state().shapes) app.setLocked(shape.id, false);
    await app.settle(600);
    expect(violations(before, identities(state().shapes))).toEqual([]);
  });

  it("negative control: the pre-A2 copy is reported for every group, and the view rebuilds every one of them", async () => {
    await design();
    const before = identities(state().shapes);
    const view = viewState();
    rebuildShapes(view, state().shapes, []);
    const copied = preA2(state().shapes);
    // The per-object cache knows the originals and nothing of a copied parts array. Asked before the view is built from the
    // copies. (The content cache under it may well give them the same colours back.)
    const known = (shape: WorkplaneShape) => partColoredGeometryCache.get(shape.importedMesh!)?.has(shape.groupedShapes!) ?? false;
    for (const name of ["A", "B"]) {
      expect(known(byName(name)), name).toBe(true);
      expect(known(copied.find((shape) => shape.name === name)!), name).toBe(false);
    }
    const reported = violations(before, identities(copied));
    for (const name of ["A", "B", "C", "D", "E"]) expect(reported, name).toContain(`${name}: parts array`);
    // The view builds what is shown: E is hidden (its arrays are still reported above).
    expect(rebuiltBy(view, copied).sort()).toEqual(expect.arrayContaining(["A", "B", "D"].map((name) => byName(name).id)));
    // The groups the view colours by a probe (a bundle is drawn by its parts and has none): the originals checked above are among them.
    const probed = MULTICOLOR.filter((name) => getPartColoredMeshGeometry(byName(name)) !== null);
    expect(probed).toEqual(expect.arrayContaining(["A", "B"]));
  });
});

describe("A2: Undo and Redo bring back the step's own objects", () => {
  it("parts arrays and meshes after every Undo and Redo of a chain of steps on X", async () => {
    await design();
    const x = byName("X").id;
    const states = [identities(state().shapes)];
    for (const step of [() => app.inspector(x, "positionX", "setValue", { text: "220" }), () => app.rename(x, "X3"), () => app.setLocked(x, true)]) {
      step();
      await app.settle(400);
      states.push(identities(state().shapes));
    }
    for (let index = states.length - 2; index >= 0; index -= 1) {
      await app.undo();
      expect(violations(states[index], identities(state().shapes)), `Undo to ${index}`).toEqual([]);
    }
    for (let index = 1; index < states.length; index += 1) {
      await app.redo();
      expect(violations(states[index], identities(state().shapes)), `Redo to ${index}`).toEqual([]);
    }
  });

  it("the group objects themselves too (restored historical objects, not equal copies)", async () => {
    await design();
    const x = byName("X").id;
    const before = identities(state().shapes);
    app.inspector(x, "positionX", "setValue", { text: "230" });
    await app.settle(400);
    const after = identities(state().shapes);
    await app.undo();
    expect(violations(before, identities(state().shapes), [], "objects")).toEqual([]);
    await app.redo();
    expect(violations(after, identities(state().shapes), [], "objects")).toEqual([]);
  });
});

describe("A2: Group Editing sessions", () => {
  async function open(name: string) {
    objects("openGroup", { rootId: byName(name).id, indices: [] });
    await app.settle(GEOMETRY);
  }
  const session = async (end: "cancelGroup" | "finishGroup") => {
    await design();
    const before = identities(state().shapes);
    await open("A");
    objects(end);
    await app.settle(GEOMETRY);
    return { before, after: identities(state().shapes) };
  };
  it("Cancel of an unchanged session keeps every parts array and mesh, A's included", async () => {
    const { before, after } = await session("cancelGroup");
    expect(violations(before, after)).toEqual([]);
  });
  it("an unchanged Done keeps every parts array and mesh, A's included", async () => {
    const { before, after } = await session("finishGroup");
    expect(violations(before, after)).toEqual([]);
  });
  // L1-6b COMPLETION CRITERION (P20, P21: "the original immutable objects restored by Cancel and unchanged Done"). Measured on 0163 and 0164: the arrays were
  // kept (above), but Cancel and an unchanged Done handed back NEW top-level objects for every object of the document; pinned there as expected failures.
  // L1-6b (Build 0165): the end of a session restores the document's own history entry through the restoration boundary, so these are ordinary tests now.
  it("L1-6b: Cancel restores every object as the same object", async () => {
    const { before, after } = await session("cancelGroup");
    expect(violations(before, after, [], "objects")).toEqual([]);
  });
  it("L1-6b: an unchanged Done restores every object as the same object", async () => {
    const { before, after } = await session("finishGroup");
    expect(violations(before, after, [], "objects")).toEqual([]);
  });

  it("Done after a change: only A's chain is new; B, C, D, E stay the same objects; Undo and Redo bring back each step's own arrays", async () => {
    await design();
    const before = identities(state().shapes);
    const a = byName("A").id;
    await open("A");
    const constituent = state().shapes.find((shape) => shape.name === "A-box")!;
    app.inspector(constituent.id, "positionX", "setValue", { text: String(constituent.x + 3) });
    await app.settle(400);
    objects("finishGroup");
    await app.settle(GEOMETRY);
    const done = identities(state().shapes);
    // Positive control: A really is new (the check is not vacuous).
    expect(violations(before, done).filter((entry) => entry.startsWith("A"))).toContain("A: parts array");
    expect(violations(before, done, [a], "objects")).toEqual([]);
    await app.undo();
    expect(violations(before, identities(state().shapes))).toEqual([]);
    await app.redo();
    expect(violations(done, identities(state().shapes))).toEqual([]);
  });
});

describe("A2: asynchronous tickets rebuild only their operands", () => {
  it("Group of X and Y with a rename of B during the wait: B keeps its arrays; A, C, D, E are untouched", async () => {
    await design();
    const before = identities(state().shapes);
    app.select(byName("X").id, byName("Y").id);
    await app.settle(300);
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    ribbon("group");
    await app.settle(300);
    app.rename(byName("B").id, "B-renamed");
    await app.settle(300);
    gate.open!(); gate.wait = null;
    await app.settle(GEOMETRY);
    expect(state().shapes.some((shape) => shape.name === "B-renamed")).toBe(true);
    const after = identities(state().shapes.map((shape) => (shape.name === "B-renamed" ? { ...shape, name: "B" } : shape)));
    expect(violations(before, after)).toEqual([]);
    expect(violations(before, after, [byName("B-renamed").id], "objects")).toEqual([]);
  });

  it("a refused asynchronous write changes nothing (X moved during the wait)", async () => {
    await design();
    app.select(byName("X").id, byName("Y").id);
    await app.settle(300);
    gate.wait = new Promise<void>((resolve) => { gate.open = resolve; });
    ribbon("group");
    await app.settle(300);
    app.inspector(byName("X").id, "positionX", "setValue", { text: "205" });
    await app.settle(400);
    const before = identities(state().shapes);
    const shapesBefore = state().shapes;
    gate.open!(); gate.wait = null;
    await app.settle(GEOMETRY);
    expect(state().shapes).toBe(shapesBefore);
    expect(violations(before, identities(state().shapes), [], "objects")).toEqual([]);
  });

  it("saving reads only: identities unchanged", async () => {
    await design();
    const before = identities(state().shapes);
    await app.save();
    expect(violations(before, identities(state().shapes), [], "objects")).toEqual([]);
  });
});
