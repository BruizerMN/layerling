// @vitest-environment jsdom
/*
 * The reader fixtures shared with the app's Quick Look reader (native Tests/Fixtures/readers, byte-identical: the app's scripts/check-reader-fixtures.sh).
 * Both readers must accept format 1 and 2 and refuse a newer format or an unknown required feature.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importLylProject } from "@/lib/lylProject";

const read = (name: string) => importLylProject(readFileSync(path.resolve(__dirname, "../fixtures/hly-readers", name)), { accept: "native" });

const HASHES = {
  "format1.hly": "56bc384370ad95996d72c80749d3b56f0c0985b51c054ca8fd5538cd1a2747b2",
  "format2.hly": "1c512497403ea176c01986b1682c3b1746b6ce9376dc281bfec0e9b8aa8df28d",
  "format3.hly": "601d5e39dc6ef2c23b3b88377ea3e0bb8ecb958ec3d301d0af63dca8331c4a5e",
  "unknown-feature.hly": "b35c519566f7c23ffebb2bd6d166d7178f22ab8183bbf6ec3e4e5e0f52a25ab9",
};

describe("shared reader fixtures", () => {
  it("are the bytes the app's reader is tested with", () => {
    for (const [name, hash] of Object.entries(HASHES)) expect(createHash("sha256").update(readFileSync(path.resolve(__dirname, "../fixtures/hly-readers", name))).digest("hex")).toBe(hash);
  });
  it.each(["format1.hly", "format2.hly"])("%s opens", async (name) => {
    expect((await read(name)).shapes.map((shape) => shape.name)).toEqual(["A"]);
  });
  it.each(["format3.hly", "unknown-feature.hly"])("%s is refused", async (name) => {
    await expect(read(name)).rejects.toThrow(/newer Hundchen Layers/);
  });
});
