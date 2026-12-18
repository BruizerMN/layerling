/**
 * An exported picture must show the design as it looks (0.4.2, P50). Multicolour colours are worked out behind the view, so a cut group on show may
 * not have them yet: the export waits for them, can be given up, never takes a picture of another state than the one asked for, and says so when
 * colours cannot be worked out.
 */
export type PictureColours = { pending: number; failed: number };

export type PictureWaitResult = { outcome: "ready" } | { outcome: "cancelled" } | { outcome: "changed" } | { outcome: "failed"; count: number } | { outcome: "timeout" };

export async function waitForPictureColours(options: {
  /** The colours of the view as it is now; null where there is no view to ask. */
  colours: () => PictureColours | null;
  /** Whether the design is no longer the one the picture was asked of. */
  changed: () => boolean;
  cancelled: () => boolean;
  progress: (state: { done: number; total: number }) => void;
  pause?: () => Promise<void>;
  /** 053: Save Picture bounds the wait (the browser export waits as long as it takes) and also waits for the geometry worker to finish what it was asked. */
  timeoutMs?: number;
  geometryBusy?: () => boolean;
  now?: () => number;
}): Promise<PictureWaitResult> {
  const now = options.now ?? (() => Date.now());
  const deadline = options.timeoutMs === undefined ? Infinity : now() + options.timeoutMs;
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
  let total = 0;
  for (;;) {
    if (options.cancelled()) return { outcome: "cancelled" };
    if (options.changed()) return { outcome: "changed" };
    const colours = options.colours();
    // Ready or failed is judged with nothing awaited afterwards: the caller takes the picture of exactly what was asked about.
    const geometryBusy = options.geometryBusy?.() ?? false;
    if ((!colours || colours.pending === 0) && !geometryBusy) return colours && colours.failed > 0 ? { outcome: "failed", count: colours.failed } : { outcome: "ready" };
    if (now() >= deadline) return { outcome: "timeout" };
    total = Math.max(total, colours?.pending ?? 0);
    options.progress({ done: total - (colours?.pending ?? 0), total });
    await pause();
  }
}
