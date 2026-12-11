/**
 * Native app: messages are shown by the host (Build 0019). The page sends each to the host's `layerlingErrors` message handler (injected by the host into
 * document pages only) and shows nothing itself. The host decides the presentation by the kind: an unexpected exception and a failure that must be
 * acknowledged ("failure": a file not written, a design not saved) are sheets; a refusal ("error") and a result ("done") are banners over the Workspace; an instruction stays up while an operation waits for the person. In a browser, or without the
 * handler, nothing is sent and the editor's own notice stays what it was.
 */
interface ErrorHandler {
  postMessage(message: unknown): void;
}

function handler(): ErrorHandler | null {
  if (typeof window === "undefined") return null;
  const handlers = (window as unknown as { webkit?: { messageHandlers?: Record<string, ErrorHandler | undefined> } }).webkit?.messageHandlers;
  return handlers?.layerlingErrors ?? null;
}

/** An operation is waiting for the person: the host keeps the instruction up until `endNativeInstruction`, with a Cancel button that calls `cancel`. */
export function showNativeInstruction(message: string, cancel: () => void): boolean {
  const target = handler();
  if (!target) return false;
  (window as unknown as { layerlingCancelInstruction?: () => void }).layerlingCancelInstruction = cancel;
  try {
    target.postMessage({ type: "instruction", message });
    return true;
  } catch {
    return false;
  }
}

/** The operation advanced past its last instruction, completed or was cancelled. */
export function endNativeInstruction(): void {
  const target = handler();
  if (!target) return;
  delete (window as unknown as { layerlingCancelInstruction?: () => void }).layerlingCancelInstruction;
  try {
    target.postMessage({ type: "instruction.end" });
  } catch {
    /* the window is going away */
  }
}

/** Hands a message to the host; false when there is no host to show it (the caller then shows it itself). */
export function reportNativeError(message: string, kind: "error" | "exception" | "done" | "failure" = "error"): boolean {
  const target = handler();
  if (!target || !message.trim()) return false;
  try {
    target.postMessage({ type: "error", kind, message: message.trim().slice(0, 2000) });
    return true;
  } catch {
    return false;
  }
}

/** What an unexpected exception is not worth telling anyone about: the page's own housekeeping, cancellations and blocked network requests (the app is offline). */
const IGNORED = /ResizeObserver|Script error|AbortError|cancell?ed|aborted|NetworkError|Failed to fetch|Load failed|fetch|Importing a module script failed|ChunkLoadError|Loading chunk/i;

function describe(reason: unknown): string | null {
  if (reason instanceof Error) return IGNORED.test(`${reason.name} ${reason.message}`) ? null : reason.message || reason.name;
  if (typeof reason === "string" && reason.length > 0 && !IGNORED.test(reason)) return reason;
  return null;
}

/** Unexpected exceptions must not disappear silently: they are reported like any error. Returns the remover. */
export function startNativeErrorForwarding(): () => void {
  if (typeof window === "undefined") return () => undefined;
  let last = "";
  let lastAt = 0;
  const forward = (text: string | null) => {
    if (!text) return;
    const now = Date.now();
    if (text === last && now - lastAt < 2000) return;
    last = text;
    lastAt = now;
    reportNativeError(text, "exception");
  };
  const onError = (event: ErrorEvent) => forward(describe(event.error) ?? (event.error ? null : describe(event.message)));
  const onRejection = (event: PromiseRejectionEvent) => forward(describe(event.reason));
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
