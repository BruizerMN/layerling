// @vitest-environment jsdom
/*
 * The reader fixtures shared with the app's Quick Look reader (native Tests/Fixtures/readers, byte-identical: the app's scripts/check-reader-fixtures.sh).
 * Both readers must accept format 1 and 2 and refuse a newer format or an unknown required feature.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importLylProject } from "@/lib/lylProject";

const read = (name: string) => importLylProject(readFileSync(path.resolve(__dirname, "../fixtures/hly-readers", name)), { accept: "native" });

describe("shared reader fixtures", () => {
  it.each(["format1.hly", "format2.hly"])("%s opens", async (name) => {
    expect((await read(name)).shapes.map((shape) => shape.name)).toEqual(["A"]);
  });
  it.each(["format3.hly", "unknown-feature.hly"])("%s is refused", async (name) => {
    await expect(read(name)).rejects.toThrow(/newer Hundchen Layers/);
  });
});
