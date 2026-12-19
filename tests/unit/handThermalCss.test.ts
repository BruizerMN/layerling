import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = (file: string) => readFileSync(path.join(__dirname, "../../apps/web/src/app", file), "utf8");

describe("053 stylesheet rules that jsdom cannot compute", () => {
  it("the Hand shows grab, and grabbing while the button is down, on the viewport", () => {
    const all = css("globals.css");
    expect(all).toMatch(/html\[data-hand="on"\] \.three-workplane-host[^{]*\{ cursor: grab; \}/);
    expect(all).toMatch(/html\[data-hand="on"\] \.three-workplane-host:active[^{]*\{ cursor: grabbing; \}/);
  });
  it("the thermal icon is painted per state, amber and red in both themes, and stays in Presentation Mode", () => {
    const bar = css("nativeStatusBar.css");
    for (const rule of [/data-thermal="nominal"\] \{ color: inherit; opacity: 0\.55/, /data-thermal="fair"\] \{ color: inherit/, /data-thermal="serious"\] \{ color: #b36b00/, /data-thermal="critical"\] \{ color: #d93025/,
      /data-theme="dark"\] \.native-thermal\[data-thermal="serious"\] \{ color: #f5a524/, /data-theme="dark"\] \.native-thermal\[data-thermal="critical"\] \{ color: #ff6961/, /:not\(\.native-thermal\)/]) expect(bar).toMatch(rule);
  });
});
