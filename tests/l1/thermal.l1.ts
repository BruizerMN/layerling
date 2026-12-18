// @vitest-environment jsdom
/*
 * 053: the footer's thermal icon (thermal.v1): absent until the host says, drawn for all four states in one fixed box, the tooltip and label name the state, and a click asks the host to show its banner
 * again only at Serious and Critical.
 */
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { resetThermalForTests } from "@/lib/host/nativeThermal";
import { NATIVE_THERMAL_LABELS } from "@/lib/host/nativeStrings";

let app: App;
afterEach(() => { app?.close(); resetThermalForTests(); });

const icon = () => document.querySelector<HTMLButtonElement>("button[data-status='thermal']");
const actions = () => app.posts.filter((post) => post.type === "ui.action" && (post.payload as { action: string }).action === "thermalBannerShow");

async function open() {
  app = await App.open([box("A")]);
  await app.settle(500);
}

describe("the thermal icon", () => {
  it("is absent until the host sends a state", async () => {
    await open();
    expect(icon()).toBeNull();
  });

  it.each(["nominal", "fair", "serious", "critical"] as const)("%s: drawn, named in the tooltip and the label, same box", async (state) => {
    await open();
    app.send("thermal.state", { state });
    await app.settle(300);
    const button = icon()!;
    expect(button).not.toBeNull();
    expect(button.title).toBe(NATIVE_THERMAL_LABELS[state]);
    expect(button.getAttribute("aria-label")).toBe(NATIVE_THERMAL_LABELS[state]);
    expect(button.dataset.thermal).toBe(state);
    expect(button.querySelector("svg")?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(button.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(Boolean(button.querySelector("path[d='M18.5 5v6']"))).toBe(state === "critical");
  });

  it("a click asks for the banner at Serious and Critical only; an unknown state reads as nominal", async () => {
    await open();
    app.send("thermal.state", { state: "fair" });
    await app.settle(300);
    icon()!.click();
    await app.settle(200);
    expect(actions()).toHaveLength(0);
    expect(icon()!.getAttribute("aria-disabled")).toBe("true");
    app.send("thermal.state", { state: "serious" });
    await app.settle(300);
    expect(icon()!.getAttribute("aria-disabled")).toBeNull();
    icon()!.click();
    await app.settle(200);
    expect(actions()).toHaveLength(1);
    app.send("thermal.state", { state: "scorching" });
    await app.settle(300);
    expect(icon()!.dataset.thermal).toBe("nominal");
  });
});
