import { NativePictureError, NativeSaveError, sha256Hex, uploadPackage, type NativeSaveApi, type PictureFailureCode } from "@/lib/host/nativeSave";
import type { HostBridge } from "@/lib/host/hostBridge";

/**
 * 053 (`picture.v1`): the host asked for a picture of the current view. Renders it (the editor's own clean capture), uploads the PNG bytes to the host's upload endpoint like a save, then says what it
 * made (`picture.captured`: size, the scale actually used, byte length and SHA-256 so the host verifies what it received) or why it could not (`picture.failed`). Never touches the document.
 */
export async function runNativePicture(
  bridge: HostBridge,
  payload: { documentId: string; requestId: string; transparent: boolean; uploadToken: string },
  api: NativeSaveApi | null,
  controller: AbortController,
): Promise<void> {
  const { documentId, requestId } = payload;
  try {
    if (!api) throw new NativePictureError("not-ready", "The editor is not ready to take a picture.");
    const shot = await api.capturePicture({ transparent: payload.transparent, signal: controller.signal });
    await uploadPackage(shot.bytes, { token: payload.uploadToken, signal: controller.signal });
    const sha256 = await sha256Hex(shot.bytes);
    await bridge.sendUi("picture.captured", { documentId, requestId, width: shot.width, height: shot.height, scale: shot.scale, length: shot.bytes.byteLength, sha256 });
  } catch (error) {
    const code: PictureFailureCode = error instanceof NativePictureError ? error.code : error instanceof NativeSaveError ? (error.code === "cancelled" ? "cancelled" : "upload-failed") : "capture-failed";
    const message = error instanceof Error ? error.message : "The picture could not be made.";
    await bridge.sendUi("picture.failed", { documentId, requestId, code, message });
  }
}
