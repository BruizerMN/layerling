/**
 * Texts of the native document window. English only in this step: the host app's own windows, menus and alerts are English too, and a
 * translated native UI comes with the native localization work, not through the browser catalogs (messages.*.ts).
 */
export const NATIVE_SAVE_UNAVAILABLE = "This document cannot be saved yet. Saving arrives in a later version of HundchenLayerling; until then, changes live only in this window.";

/** 053: the status notice after Select All Same Colour (the page's own catalogues do not carry it: native-only, English like the rest of this file). */
export const nativeSelectedSameColour = (count: number) => (count === 1 ? "Selected 1 shape" : `Selected ${count} shapes of the same colour`);

/** 053: the footer's thermal icon: its tooltip and accessibility label always name the current state (wording by the product owner, en-CA). */
export const NATIVE_THERMAL_LABELS = {
  nominal: "Thermal state: Nominal. Your Mac is running cool.",
  fair: "Thermal state: Fair. Your Mac is running warm.",
  serious: "Thermal state: Serious. Your Mac is hot and may be slowing Hundchen Layers down.",
  critical: "Thermal state: Critical. Your Mac is very hot and Hundchen Layers may be much slower.",
} as const;

/** 0.5.4: the notices after Set as Home View / Reset Home View (native chrome, English like the rest of this file). */
export const NATIVE_HOME_VIEW_SET = "Home View set for this design";
export const NATIVE_HOME_VIEW_RESET = "Home View reset";
