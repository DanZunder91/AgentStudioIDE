/** The triggers alone, on fake timers and a stubbed visibility. That a rebuild really brings
 * blanked glyphs back is `glyphRecovery.browser.test.tsx`, on real xterm and real WebGL. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installGlyphRecovery,
  REBUILD_DELAY_MS,
  WAKE_GAP_MS,
  WAKE_TICK_MS,
  type GlyphRecovery,
  type RecoveryReason,
} from "./glyphRecovery";

let visibility: DocumentVisibilityState = "visible";

function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

/** The machine sleeps for `ms`: the wall clock jumps and no timer runs meanwhile. */
function sleepFor(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

describe("installGlyphRecovery", () => {
  let rebuild: ReturnType<typeof vi.fn<(reasons: RecoveryReason[]) => void>>;
  let recovery: GlyphRecovery | null;

  const install = (): GlyphRecovery => (recovery = installGlyphRecovery(rebuild));

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    rebuild = vi.fn<(reasons: RecoveryReason[]) => void>();
    recovery = null;
  });

  afterEach(() => {
    recovery?.dispose();
    // Drops the own-property stub so jsdom's prototype getter is back for other files.
    delete (document as { visibilityState?: unknown }).visibilityState;
    vi.useRealTimers();
  });

  it("an awake minute of on-time ticks rebuilds nothing", () => {
    install();
    vi.advanceTimersByTime(60_000);
    expect(rebuild).not.toHaveBeenCalled();
  });

  it("a sleep is seen on the first tick after it, and rebuilds once after the settle delay", () => {
    install();
    vi.advanceTimersByTime(WAKE_TICK_MS);
    sleepFor(50 * 60_000);
    vi.advanceTimersByTime(WAKE_TICK_MS);
    expect(rebuild, "not before the GPU has had its settle delay").not.toHaveBeenCalled();
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith(["wake"]);
    vi.advanceTimersByTime(60_000);
    expect(rebuild, "the ticks after the wake are on time again").toHaveBeenCalledTimes(1);
  });

  it("a tick late by just under the gap is not a wake; late by the gap is", () => {
    install();
    sleepFor(WAKE_GAP_MS - 1);
    vi.advanceTimersByTime(WAKE_TICK_MS + REBUILD_DELAY_MS);
    expect(rebuild).not.toHaveBeenCalled();
    sleepFor(WAKE_GAP_MS);
    vi.advanceTimersByTime(WAKE_TICK_MS + REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledWith(["wake"]);
  });

  it("hidden → visible rebuilds; staying visible or going hidden does not", () => {
    install();
    setVisibility("visible");
    setVisibility("hidden");
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).not.toHaveBeenCalled();
    setVisibility("visible");
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith(["visible"]);
  });

  it("a page that starts hidden rebuilds when it is first shown", () => {
    visibility = "hidden";
    install();
    setVisibility("visible");
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledWith(["visible"]);
  });

  it("a wake seen while hidden waits for the page to be shown, then rebuilds once", () => {
    install();
    setVisibility("hidden");
    sleepFor(50 * 60_000);
    vi.advanceTimersByTime(WAKE_TICK_MS + REBUILD_DELAY_MS);
    expect(rebuild, "a hidden webview's throttled timers fake gaps: no rebuild while hidden").not.toHaveBeenCalled();
    setVisibility("visible");
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith(["visible"]);
  });

  it("a wake and a show inside the settle delay are one rebuild with both reasons", () => {
    visibility = "hidden";
    install();
    vi.advanceTimersByTime(WAKE_TICK_MS - 100);
    sleepFor(50 * 60_000);
    setVisibility("visible");
    vi.advanceTimersByTime(100); // the tick that sees the sleep, inside the show's settle delay
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect([...rebuild.mock.calls[0][0]].sort()).toEqual(["visible", "wake"]);
  });

  it("request() rebuilds for a signal from outside, e.g. a restored GL context", () => {
    const r = install();
    r.request("context-restored");
    r.request("context-restored");
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith(["context-restored"]);
  });

  it("coming back to the window after leaving it rebuilds; a focus with no blur before it does not", () => {
    install();
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild, "leaving the window is not a trigger").not.toHaveBeenCalled();
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith(["focus"]);
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(REBUILD_DELAY_MS);
    expect(rebuild, "a second focus without a blur between is not a return").toHaveBeenCalledTimes(1);
  });

  it("after dispose nothing rebuilds: not a queued request, a wake, a show or a new request", () => {
    const r = install();
    r.request("context-restored");
    r.dispose();
    recovery = null;
    sleepFor(50 * 60_000);
    setVisibility("hidden");
    setVisibility("visible");
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    r.request("context-restored");
    vi.advanceTimersByTime(60_000);
    expect(rebuild).not.toHaveBeenCalled();
  });
});
