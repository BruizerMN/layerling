/**
 * Texts of the native document window. English only in this step: the host app's own windows, menus and alerts are English too, and a
 * translated native UI comes with the native localization work, not through the browser catalogs (messages.*.ts).
 */
export const NATIVE_SAVE_UNAVAILABLE = "This document cannot be saved yet. Saving arrives in a later version of HundchenLayerling; until then, changes live only in this window.";

/** 053: the status notice after Select All Same Colour (the page's own catalogues do not carry it: native-only, English like the rest of this file). */
export const nativeSelectedSameColour = (count: number) => (count === 1 ? "Selected 1 shape" : `Selected ${count} shapes of the same colour`);
