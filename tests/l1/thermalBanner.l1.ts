// @vitest-environment jsdom
/*
 * 053: the thermal warning banner is drawn by the page, in the viewport, exactly as the host sends it (thermal.banner); Dismiss asks the host (thermalBannerDismiss); null removes it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { App, box } from "./harness";
import { resetThermalForTests } from "@/lib/host/nativeThermal";

let app: App;
let style: HTMLStyleElement | null = null;
afterEach(() => { app?.close(); resetThermalForTests(); style?.remove(); style = null; delete document.documentElement.dataset.inspector; });

const banner = () => document.querySelector<HTMLElement>("[data-thermal-warning]");
const actions = (name: string) => app.posts.filter((post) => post.type === "ui.action" && (post.payload as { action: string }).action === name);

async function open() {
  app = await App.open([box("A")]);
  await app.settle(500);
}

describe("the thermal banner", () => {
  it("shows what the host sent, in the level's colour, and goes when the host sends null", async () => {
    await open();
    expect(banner()).toBeNull();
    app.send("thermal.banner", { level: "serious", text: "Your Mac is running hot." });
    await app.settle(300);
    expect(banner()?.textContent).toContain("Your Mac is running hot.");
    expect(banner()?.dataset.level).toBe("serious");
    expect(document.documentElement.dataset.thermalBanner).toBe("on");
    app.send("thermal.banner", { level: "critical", text: "Your Mac is critically hot." });
    await app.settle(300);
    expect(banner()?.dataset.level).toBe("critical");
    expect(banner()?.textContent).toContain("critically hot");
    app.send("thermal.banner", { level: null, text: "" });
    await app.settle(300);
    expect(banner()).toBeNull();
    expect(document.documentElement.dataset.thermalBanner).toBeUndefined();
  });

  it("Dismiss, and nothing else, sends thermalBannerDismiss; the page keeps no policy (the banner stays until the host says)", async () => {
    await open();
    app.send("thermal.banner", { level: "serious", text: "Hot." });
    await app.settle(300);
    expect(actions("thermalBannerDismiss")).toHaveLength(0);
    banner()!.querySelector("button")!.click();
    await app.settle(200);
    expect(actions("thermalBannerDismiss")).toHaveLength(1);
    expect(banner()).not.toBeNull();
  });

  it("an unknown level reads as no banner; the footer icon's click is still thermalBannerShow", async () => {
    await open();
    app.send("thermal.banner", { level: "scorching", text: "x" });
    await app.settle(300);
    expect(banner()).toBeNull();
    app.send("thermal.state", { state: "serious" });
    await app.settle(300);
    document.querySelector<HTMLButtonElement>("button[data-status='thermal']")!.click();
    await app.settle(200);
    expect(actions("thermalBannerShow")).toHaveLength(1);
    expect(actions("thermalBannerDismiss")).toHaveLength(0);
  });

  it("follows the viewport's width: the Inspector's column is left out when it is shown, and the banner is always topmost and the Context Bar sits below it", async () => {
    await open();
    style = document.createElement("style");
    style.textContent = readFileSync(path.join(__dirname, "../../apps/web/src/app/groupEditingBar.css"), "utf8");
    document.head.append(style);
    app.send("thermal.banner", { level: "serious", text: "Hot." });
    await app.settle(300);
    delete document.documentElement.dataset.inspector;
    expect(getComputedStyle(banner()!).right).toBe("0px");
    document.documentElement.dataset.inspector = "on";
    expect(getComputedStyle(banner()!).right).toBe("296px");
    expect(getComputedStyle(banner()!).position).toBe("fixed");
    // Always the topmost bar: its offset is the toolbar's alone, with or without a Context Bar (entering or leaving Group Editing / Isolation never moves it).
    expect(getComputedStyle(banner()!).top).toBe("var(--editor-toolbar-height)");
    document.documentElement.dataset.contextBar = "on";
    expect(getComputedStyle(banner()!).top).toBe("var(--editor-toolbar-height)");
    // The Context Bar sits below the banner while it shows, and back up when it does not.
    const bar = document.createElement("div");
    bar.className = "group-editing-context-bar";
    document.body.append(bar);
    expect(getComputedStyle(bar).top).toContain("--thermal-banner-height");
    app.send("thermal.banner", { level: null, text: "" });
    await app.settle(300);
    expect(getComputedStyle(bar).top).toBe("var(--editor-toolbar-height)");
    bar.remove();
    delete document.documentElement.dataset.contextBar;
  });
});
