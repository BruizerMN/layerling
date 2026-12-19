"use client";

import { useEffect, useSyncExternalStore } from "react";
import { dismissThermalBanner, getThermalBanner, subscribeThermal } from "@/lib/host/nativeThermal";

/**
 * 053 (`thermal.v1`): the thermal warning, drawn by the page in the viewport (between the Objects Sidebar and the Inspector), under the Context Bar when there is one. Display only: it shows exactly
 * what the host last sent in `thermal.banner` (level and line) and has one control, Dismiss, which asks the host (`thermalBannerDismiss`); dismissal, escalation and Presentation Mode are the host's policy.
 */
export function ThermalBanner() {
  const banner = useSyncExternalStore(subscribeThermal, getThermalBanner, () => null);
  useEffect(() => {
    const root = document.documentElement;
    if (banner) root.dataset.thermalBanner = "on"; else delete root.dataset.thermalBanner;
    return () => { delete root.dataset.thermalBanner; };
  }, [banner]);
  if (!banner) return null;
  return (
    <div className="thermal-banner" data-level={banner.level} role="region" aria-label="Thermal warning" data-thermal-warning="">
      <span className="thermal-banner-text" title={banner.text}>{banner.text}</span>
      <button type="button" className="thermal-banner-button" onClick={() => dismissThermalBanner()}>Dismiss</button>
    </div>
  );
}
