/**
 * The Mac app's colour picker for a colour control that lives in the page (the Paint panel). The page asks the host to show the picker at the control; the host calls
 * `window.layerlingColourPicker.chosen` with each colour the person picks. Null outside the Mac app, where the control keeps the browser's own colour input.
 * This sets a tool's setting only; nothing here writes to the document.
 */
interface Handler {
  postMessage(message: unknown): Promise<unknown>;
}

type PickerWindow = Window & {
  webkit?: { messageHandlers?: Record<string, Handler | undefined> };
  layerlingColourPicker?: { chosen(color: string): void };
};

export function nativeColourPicker(onChosen: (color: string) => void): { open(color: string, anchor: DOMRect): void; close(): void } | null {
  const page = window as PickerWindow;
  const handler = page.webkit?.messageHandlers?.layerlingColourPicker;
  if (!handler) return null;
  const receiver = {
    chosen(color: string) {
      if (/^#[0-9a-f]{6}$/i.test(color)) onChosen(color.toLowerCase());
    },
  };
  return {
    open(color, anchor) {
      page.layerlingColourPicker = receiver;
      void handler.postMessage({ type: "open", color, x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height });
    },
    close() {
      if (page.layerlingColourPicker !== receiver) return;
      delete page.layerlingColourPicker;
      void handler.postMessage({ type: "close" });
    },
  };
}
