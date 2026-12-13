import { strFromU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { exportLylProject, importLylProject } from "@/lib/lylProject";
import { dedupeProjectAssets, projectAssetFromBytes } from "@/lib/projectAssets";
import { generalRows } from "@/lib/inspector/generalRows";
import { canMakeGroup, multiModel } from "@/lib/inspector/surface";
import { loadTextFonts } from "@/lib/textFonts";
import { make } from "./helpers/inspectorFakeEditor";

beforeAll(async () => { await loadTextFonts(); });

const palette = ["#d41721"];
const lists = { recent: [], kept: [] };

describe("Stage 5A: the Group button", () => {
  const box = (id: string, extra: Record<string, unknown> = {}) => ({ ...make("box", id), ...extra });
  const openRow = (shape: ReturnType<typeof make>) => generalRows(shape, () => {}, { canOpenGroup: Boolean(shape.groupedShapes), onOpenGroup: () => {} })
    .find((row) => row.config.id === "openGroup")!.config as { label: string; disabled?: boolean };

  it("one ordinary object: Make Group, disabled", () => {
    expect(openRow(box("a"))).toMatchObject({ label: "Make Group", disabled: true });
  });

  it("one editable group: Edit Group, enabled", () => {
    const group = box("g", { groupedShapes: [box("a"), box("b")] });
    expect(openRow(group).label.startsWith("Edit")).toBe(true);
    expect(openRow(group).disabled).toBeFalsy();
  });

  it("several: enabled for groupable objects, not when one is locked", () => {
    expect(multiModel([box("a"), box("b")], palette, lists, true, true).group).toMatchObject({ edit: "Make Group", editEnabled: true });
    expect(canMakeGroup([box("a"), box("b", { locked: true })])).toBe(false);
    expect(canMakeGroup([box("a")])).toBe(false);
  });
});

describe("an embedded source file survives importing the same file again into a reopened design", () => {
  const meta = { projectName: "t", createdAt: 0, modifiedAt: 0, identity: "hundchen" as const };
  const sources = async (bytes: Uint8Array) => {
    const document = JSON.parse(strFromU8(unzipSync(bytes)["project.json"])) as { assets: { kind: string }[] };
    return document.assets.filter((asset) => asset.kind === "source").length;
  };

  it("keeps one asset identity across save and reopen", async () => {
    const stl = new TextEncoder().encode("solid t\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 1 0 0\n   vertex 0 1 0\n  endloop\n endfacet\nendsolid t\n");
    const asset = await projectAssetFromBytes("t.stl", "stl", stl);
    const shape = { ...make("box", "m1"), kind: "mesh" as const, importedMesh: { sourceFormat: "stl" as const, assetId: asset.id, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], baseWidth: 1, baseDepth: 1, baseHeight: 1, triangleCount: 1 } };
    const first = await exportLylProject({ ...meta, shapes: [shape], history: [], historyIndex: 0, assets: [asset] } as never);
    expect(await sources(first)).toBe(1);
    const reopened = await importLylProject(first);
    expect(reopened.assets.map((a) => a.id)).toEqual([asset.id]);
    // The same file imported again, the first object then deleted: the second still has its source.
    const again = { ...shape, id: "m2", importedMesh: { ...shape.importedMesh, assetId: asset.id } };
    const assets = dedupeProjectAssets([...reopened.assets, asset]);
    const second = await exportLylProject({ ...meta, shapes: [again], history: [], historyIndex: 0, assets } as never);
    expect(await sources(second)).toBe(1);
  });
});
