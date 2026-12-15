/// <reference lib="webworker" />

/**
 * Compiles one document's publication off the page (lib/lso/publicationWorker.ts), then is thrown away. It runs the
 * viewport's own object builder, so a body comes out as the view draws it; if any step stalls, the page terminates the
 * whole worker, which nothing running on the page could be made to do.
 */
import { publicationBuilder } from "@/components/workplane/viewportShapeObjects";
import { buildMessage } from "@/lib/buildStamp";
import { getManifoldRuntime, setManifoldAssetBase } from "@/lib/editorMeshCore";
import { unpackValue } from "@/lib/geometryTransfer";
import { setLanguage } from "@/lib/i18n";
import { compilePublication } from "@/lib/lso/compile";
import { reviveVersions, shapeTexts, type PublicationRequest, type PublicationResponse } from "@/lib/lso/publicationMessages";
import { loadGlyphsForText, loadTextFonts, registerCustomFont } from "@/lib/textFonts";
import type { WorkplaneShape } from "@/types/layerling";

const post = (message: PublicationResponse, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

// The first thing the page hears: which build this worker is from (lib/buildStamp.ts).
self.postMessage(buildMessage());

self.onmessage = async (event: MessageEvent<PublicationRequest>) => {
  const request = event.data;
  try {
    setManifoldAssetBase(request.assetBase);
    await setLanguage(request.language, false);
    await loadTextFonts();
    for (const { complete, ...typeface } of request.fonts) registerCustomFont(typeface, complete);
    // Colours of a cut body are worked out here and now, so the kernel has to be in before the first body.
    await getManifoldRuntime().catch(() => undefined);
    const shapes = reviveVersions(unpackValue(request.shapes, request.buffers) as WorkplaneShape[]);
    await loadGlyphsForText(shapeTexts(shapes));
    if (request.seeds?.length) publicationBuilder.plant?.(shapes, request.seeds);
    let lastReport = 0;
    const version = await compilePublication({ ...request.input, shapes }, publicationBuilder, request.wantsProgress ? (done, total) => {
      const now = Date.now();
      if (now - lastReport < 250) return;
      lastReport = now;
      post({ type: "progress", done, total });
    } : undefined);
    const { positions, normals } = version.geometry;
    post(
      { type: "done", record: version.record(), positions, normals, appearance: version.appearance },
      [positions.buffer as ArrayBuffer, normals.buffer as ArrayBuffer, version.appearance.buffer as ArrayBuffer],
    );
  } catch (error) {
    post({ type: "failed", message: error instanceof Error ? error.message : String(error) });
  }
};
