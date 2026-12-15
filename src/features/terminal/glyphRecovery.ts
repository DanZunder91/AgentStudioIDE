/** When WebKit's GPU process restarts (a wake, or a crash while the app runs) xterm's shared glyph
 * atlas comes back blank and every terminal loses its text at once (LESSONS §140). This watches
 * for the moments that damage can appear, or be noticed, and asks for one coalesced rebuild. */

import type { IDisposable } from "@xterm/xterm";

/** How often the wake detector ticks. Timers stop while the machine sleeps. */
export const WAKE_TICK_MS = 2_000;
/** A tick this much later than due means the machine slept (or the webview was frozen). */
export const WAKE_GAP_MS = 15_000;
/** Lets the GPU finish waking, and folds a wake plus a visibility change into one rebuild. */
export const REBUILD_DELAY_MS = 300;

export type RecoveryReason = "wake" | "visible" | "focus" | "context-restored";

export interface GlyphRecovery extends IDisposable {
  /** For a signal this module cannot see itself, e.g. a terminal canvas's `webglcontextrestored`. */
  request(reason: RecoveryReason): void;
}

/** `rebuild` gets the reasons since the last rebuild. A hidden page defers a wake: becoming
 * visible again is itself a trigger, and a hidden webview's timers are throttled into false gaps. */
export function installGlyphRecovery(rebuild: (reasons: RecoveryReason[]) => void): GlyphRecovery {
  const pending = new Set<RecoveryReason>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const request = (reason: RecoveryReason): void => {
    if (disposed) return;
    pending.add(reason);
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      const reasons = [...pending];
      pending.clear();
      rebuild(reasons);
    }, REBUILD_DELAY_MS);
  };

  let lastTick = Date.now();
  const wakeTimer = setInterval(() => {
    const now = Date.now();
    const late = now - lastTick - WAKE_TICK_MS;
    lastTick = now;
    if (late >= WAKE_GAP_MS && document.visibilityState === "visible") request("wake");
  }, WAKE_TICK_MS);

  let wasHidden = document.visibilityState === "hidden";
  const onVisibility = (): void => {
    const hidden = document.visibilityState === "hidden";
    if (wasHidden && !hidden) request("visible");
    wasHidden = hidden;
  };
  document.addEventListener("visibilitychange", onVisibility);

  // Returning to the window is when damage done in the background gets seen: rebuild then, so no
  // terminal stays blank for want of an event this module could not observe.
  let blurred = false;
  const onBlur = (): void => {
    blurred = true;
  };
  const onFocus = (): void => {
    if (blurred) request("focus");
    blurred = false;
  };
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);

  return {
    request,
    dispose(): void {
      disposed = true;
      clearInterval(wakeTimer);
      clearTimeout(timer);
      timer = undefined;
      pending.clear();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    },
  };
}
