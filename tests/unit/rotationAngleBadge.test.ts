import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ANGLE_BADGE_ARROW_GAP, ANGLE_BADGE_GAP, ROTATE_ARROW_REACH, angleBadgePlacement } from "@/components/workplane/transformOverlayTypes";

const handles = [{ x: 100, y: 300 }, { x: 200, y: 340 }, { x: 150, y: 320 }];

describe("where the rotation summary stands (0.5.4)", () => {
  it("is centred under the selection and 30 px below the lowest handle when no rotation arrow hangs lower", () => {
    const place = angleBadgePlacement(handles, [{ x: 120, y: 250 }, { x: 180, y: 260 }])!;
    expect(place.x).toBe(150);
    expect(place.y).toBe(340 + ANGLE_BADGE_GAP);
  });

  it("with no rotation arrows at all, as before", () => {
    expect(angleBadgePlacement(handles, [])).toEqual({ x: 150, y: 340 + ANGLE_BADGE_GAP });
  });

  it("goes below a rotation arrow that hangs lower than every other handle, so the Z tag stays readable", () => {
    const lowArrow = { x: 150, y: 400 };
    const place = angleBadgePlacement(handles, [{ x: 120, y: 250 }, lowArrow])!;
    expect(place.y).toBe(400 + ROTATE_ARROW_REACH + ANGLE_BADGE_ARROW_GAP);
    expect(place.y).toBeGreaterThan(lowArrow.y + ROTATE_ARROW_REACH);
    expect(place.x).toBe(150);
  });

  it("has nothing to place under a selection with no handles", () => {
    expect(angleBadgePlacement([], [{ x: 1, y: 1 }])).toBeNull();
  });
});

describe("draw order", () => {
  const css = readFileSync(fileURLToPath(new URL("../../apps/web/src/app/globals.css", import.meta.url)), "utf8");
  const zOf = (selector: string) => {
    // The last rule that sets a z-index wins, as in the cascade (the arrows' own block follows the one they share with the other handles).
    const blocks = [...css.matchAll(new RegExp(`(?:^|\\n)${selector.replace(/\./g, "\\.")} \\{([^}]*)\\}`, "g"))].map((match) => /z-index:\s*(\d+)/.exec(match[1])?.[1]).filter(Boolean);
    return Number(blocks.at(-1));
  };
  it("the rotation summary is drawn under the rotation arrows and their tags, never over them", () => {
    expect(zOf(".rotation-angle-badge")).toBeLessThan(zOf(".rotate-handle"));
  });
});
