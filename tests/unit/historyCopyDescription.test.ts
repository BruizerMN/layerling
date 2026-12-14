import { describe, expect, it } from "vitest";
import { editorHistoryEntry } from "@/lib/editorHistory";
import { describeHistoryStep } from "@/lib/historyStepDescription";
import type { WorkplaneShape } from "@/types/layerling";

/*
 * The descriptions of the steps that reach the copy comparison, written down against the string comparison it replaced
 * (docs/UNDO-OF-COPY-ASSESSMENT.md, section 5.2): every one must stay as it was.
 */

const mesh = (last = 9) => ({ positions: [0, 0, 0, 1, 0, 0, 0, 1, last], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], baseWidth: 1, baseDepth: 1, baseHeight: 1, triangleCount: 1, sourceFormat: "stl" as const });
const box = (id: string, extra: Partial<WorkplaneShape> = {}): WorkplaneShape => ({ id, name: id, kind: "box", color: "#d41721", x: 0, z: 0, elevation: 0, size: 20, width: 20, depth: 20, height: 20, rotation: 0, ...extra });
const body = (id: string, extra: Partial<WorkplaneShape> = {}) => box(id, { kind: "mesh", importedMesh: mesh(), ...extra });
const step = (before: WorkplaneShape[], after: WorkplaneShape[]) => describeHistoryStep(editorHistoryEntry(before, []), editorHistoryEntry(after, []));

const source = body("Wall");
const other = box("Box");
const group = box("Group", { kind: "mesh", groupedShapes: [body("p1"), box("p2", { x: 4 })] });

describe("descriptions of copy steps", () => {
  it.each<[string, WorkplaneShape[], WorkplaneShape[], unknown]>([
    ["a duplicate sharing the mesh", [source], [source, { ...source, id: "c", x: 30 }], { key: "historyStep.duplicatedOne", values: { name: "Wall" } }],
    ["a paste with a mesh parsed anew", [source], [source, structuredClone({ ...source, id: "c", z: 30, elevation: 5 })], { key: "historyStep.duplicatedOne", values: { name: "Wall" } }],
    ["a pattern", [source], [source, { ...source, id: "c1", x: 30 }, { ...source, id: "c2", x: 60 }], { key: "historyStep.copiesOf", values: { count: 2, name: "Wall" } }],
    ["copies of two objects", [source, other], [source, other, { ...source, id: "c1" }, { ...other, id: "c2" }], { key: "historyStep.duplicatedMany", values: { count: 2 } }],
    ["a copy of a group whose parts have new ids and places", [group], [group, { ...group, id: "c", groupedShapes: group.groupedShapes!.map((part) => ({ ...structuredClone(part), id: `${part.id}-c`, x: part.x + 7 })) }], { key: "historyStep.duplicatedOne", values: { name: "Group" } }],
    ["a same-size body whose mesh differs in one number", [source], [source, body("New", { importedMesh: mesh(8) })], { key: "historyStep.addedOne", values: { name: "New" } }],
    ["a same-size body of another colour", [source], [source, { ...source, id: "c", name: "New", color: "#000000" }], { key: "historyStep.addedOne", values: { name: "New" } }],
    ["a copy beside an object that is new", [source], [source, { ...source, id: "c" }, box("Fresh")], { key: "historyStep.addedMany", values: { count: 2 } }],
    ["a deleted copy", [source, { ...source, id: "c" }], [source], { key: "historyStep.deletedOne", values: { name: "Wall" } }],
  ])("%s", (_label, before, after, expected) => {
    expect(step(before, after)).toEqual(expected);
  });
});
