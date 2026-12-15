/**
 * An exported picture must show the design as it looks (0.4.2, P50). Multicolour colours are worked out behind the view, so a cut group on show may
 * not have them yet: the export waits for them, can be given up, never takes a picture of another state than the one asked for, and says so when
 * colours cannot be worked out.
 */
export type PictureColours = { pending: number; failed: number };

export type PictureWaitResult = { outcome: "ready" } | { outcome: "cancelled" } | { outcome: "changed" } | { outcome: "failed"; count: number };

export async function waitForPictureColours(options: {
  /** The colours of the view as it is now; null where there is no view to ask. */
  colours: () => PictureColours | null;
  /** Whether the design is no longer the one the picture was asked of. */
  changed: () => boolean;
  cancelled: () => boolean;
  progress: (state: { done: number; total: number }) => void;
  pause?: () => Promise<void>;
}): Promise<PictureWaitResult> {
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
  let total = 0;
  for (;;) {
    if (options.cancelled()) return { outcome: "cancelled" };
    if (options.changed()) return { outcome: "changed" };
    const now = options.colours();
    // Ready or failed is judged with nothing awaited afterwards: the caller takes the picture of exactly what was asked about.
    if (!now || now.pending === 0) return now && now.failed > 0 ? { outcome: "failed", count: now.failed } : { outcome: "ready" };
    total = Math.max(total, now.pending);
    options.progress({ done: total - now.pending, total });
    await pause();
  }
}
