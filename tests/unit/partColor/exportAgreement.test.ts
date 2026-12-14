/**
 * DIAGNOSTIC. The screen and the colour export decide ownership by two separate algorithms. This reports, for each
 * case, how the surface area per colour compares. It does not require them to agree and changes neither.
 * PART_COLOR_CORPUS adds the Multicolor groups of real designs.
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";
const kernel = vi.hoisted(() => ({ runtime: null as Promise<unknown> | null }));
vi.mock("@/lib/editorMeshCore", async (original) => ({ ...(await original<typeof import("@/lib/editorMeshCore")>()), getManifoldRuntime: () => kernel.runtime }));

import { buildPartColoredMeshGeometry, PART_COLOR_TRIANGLE_LIMIT } from "@/components/workplane/viewportShapeObjects";
import { exportFaceColors, multicolorExportSolids } from "@/lib/editorBooleans";
import { meshForShape } from "@/lib/editorMeshCore";
import { groupShowsPartColors } from "@/lib/groupColors";
import { importLylProject } from "@/lib/lylProject";
import { rememberManifoldRuntime } from "@/lib/manifoldHandle";
import type { WorkplaneShape } from "@/types/layerling";
import { startKernel } from "../groupIntegrity/support";
import { adversarial, randomGroup } from "./harness";

const hex = (color: string) => `#${new THREE.Color(color).getHexString()}`;
const triangle = new THREE.Triangle();

function screenShares(group: WorkplaneShape) {
  const geometry = buildPartColoredMeshGeometry(group.importedMesh!, group.groupedShapes!);
  if (!geometry) return null;
  const position = geometry.getAttribute("position");
  const color = geometry.getAttribute("color");
  const areas = new Map<string, number>();
  for (let index = 0; index < position.count; index += 3) {
    triangle.a.fromBufferAttribute(position, index);
    triangle.b.fromBufferAttribute(position, index + 1);
    triangle.c.fromBufferAttribute(position, index + 2);
    const name = `#${new THREE.Color(color.getX(index), color.getY(index), color.getZ(index)).getHexString()}`;
    areas.set(name, (areas.get(name) ?? 0) + triangle.getArea());
  }
  return areas;
}

function exportShares(group: WorkplaneShape) {
  const solids = multicolorExportSolids(group);
  if (!solids) return null;
  const mesh = meshForShape(group);
  const colours = exportFaceColors(mesh, solids, group.color);
  const areas = new Map<string, number>();
  mesh.faces.forEach(([a, b, c], face) => {
    triangle.a.fromArray(mesh.vertices[a]);
    triangle.b.fromArray(mesh.vertices[b]);
    triangle.c.fromArray(mesh.vertices[c]);
    const name = hex(colours[face]);
    areas.set(name, (areas.get(name) ?? 0) + triangle.getArea());
  });
  return areas;
}

/** The share of the surface whose colour would have to change for the two to have the same area per colour. */
function disagreement(group: WorkplaneShape): number | null {
  const screen = screenShares(group);
  const exported = exportShares(group);
  if (!screen || !exported) return null;
  const total = (areas: Map<string, number>) => [...areas.values()].reduce((sum, area) => sum + area, 0);
  const [s, e] = [total(screen), total(exported)];
  return [...new Set([...screen.keys(), ...exported.keys()])].reduce((sum, name) => sum + Math.abs((screen.get(name) ?? 0) / s - (exported.get(name) ?? 0) / e), 0) / 2;
}

function report(title: string, rows: { name: string; share: number | null }[]) {
  const compared = rows.filter((row) => row.share !== null) as { name: string; share: number }[];
  const differing = compared.filter((row) => row.share > 0.001).sort((a, b) => b.share - a.share);
  console.info(`[screen/export] ${title}: ${compared.length} compared of ${rows.length}, ${differing.length} differ by more than 0.1% of area` + differing.slice(0, 8).map((row) => `\n    ${row.name}: ${(100 * row.share).toFixed(1)}%`).join(""));
  return compared.length;
}

beforeAll(async () => {
  const runtime = await startKernel();
  kernel.runtime = Promise.resolve(runtime);
  rememberManifoldRuntime(runtime as never);
}, 300_000);

describe("screen and export colours (diagnostic)", () => {
  it("synthetic cases", async () => {
    const groups = await adversarial();
    for (let index = 0; index < 24; index += 1) groups.push({ name: `random ${index}`, group: await randomGroup(20261208 + index) });
    expect(report("synthetic", groups.map(({ name, group }) => ({ name, share: disagreement(group) })))).toBeGreaterThan(0);
  }, 600_000);

  const files = (process.env.PART_COLOR_CORPUS ?? "").split(",").filter(Boolean);
  it.skipIf(!files.length)("real designs", async () => {
    for (const [index, file] of files.entries()) {
      const read = readFileSync(file);
      const project = await importLylProject(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
      const visit = (shapes: WorkplaneShape[]): WorkplaneShape[] => shapes.flatMap((shape) => [
        ...(shape.importedMesh && shape.groupedShapes?.length && !shape.hole && groupShowsPartColors(shape) && shape.importedMesh.triangleCount <= PART_COLOR_TRIANGLE_LIMIT ? [shape] : []),
        ...(shape.groupedShapes ? visit(shape.groupedShapes) : []),
      ]);
      report(`design ${index}`, visit(project.shapes).map((group) => ({ name: group.name, share: disagreement(group) })));
    }
  }, 3_600_000);
});
