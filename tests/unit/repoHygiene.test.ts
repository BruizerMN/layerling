import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Repository hygiene (P19 decision 5). Build 0161's family 6b commit tracked `apps/web/node_modules`: a test worktree's symlink to an absolute path on the
 * development VM (`.gitignore` said `node_modules/`, which matches a directory, not a link). A fresh checkout then held a link to nowhere, and the VM's own
 * checkout a link to itself. The ignore rule now matches a link too; this test keeps it from happening again in any form: nothing the index tracks may be a
 * symbolic link, or lie in a dependency or build directory.
 */
const ROOT = path.resolve(__dirname, "../..");
const GENERATED = ["node_modules", ".next", ".turbo", ".vercel", "coverage", "test-results", "playwright-report"];

function tracked(): Array<{ mode: string; file: string }> {
  const out = execFileSync("git", ["ls-files", "-s", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\0").filter(Boolean).map((entry) => {
    const [meta, file] = entry.split("\t");
    return { mode: meta.split(" ")[0], file };
  });
}

describe("repository hygiene", () => {
  const entries = tracked();
  it("the index lists the repository (control: the check reads what git tracks)", () => {
    expect(entries.some((entry) => entry.file === "package.json")).toBe(true);
    expect(entries.length).toBeGreaterThan(1000);
  });
  it("tracks no symbolic link (a link to a path on one machine is broken on every other)", () => {
    expect(entries.filter((entry) => entry.mode === "120000").map((entry) => entry.file)).toEqual([]);
  });
  it("tracks nothing inside a dependency or build directory", () => {
    expect(entries.filter((entry) => entry.file.split("/").some((part) => GENERATED.includes(part))).map((entry) => entry.file)).toEqual([]);
  });
  it("ignores node_modules as a file or a link, not only as a directory (the rule that let the link in)", () => {
    const ignored = (name: string) => {
      try {
        execFileSync("git", ["check-ignore", "-q", "--no-index", name], { cwd: ROOT });
        return true;
      } catch {
        return false;
      }
    };
    expect(ignored("apps/web/node_modules")).toBe(true);
    expect(ignored("node_modules")).toBe(true);
  });
});
