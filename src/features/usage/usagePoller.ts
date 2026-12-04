/** One polled usage source (Claude's `/usage`, AGY's `agy usage`): a zustand store plus a
 * reference-counted, visibility-aware poll. A failure never blanks the last snapshot; fetches are
 * single-flight (at most one response exists, so none is stale); failures back off. */

import { create, type StoreApi, type UseBoundStore } from "zustand";

import { parseUsageError } from "./usageFormat";
import type { UsageErrorCode, UsageSnapshot } from "./usageTypes";

export interface UsageStoreState {
  /** Last SUCCESSFUL reading, kept across failures (stale-but-true beats blank); `null` at
   * first. */
  snapshot: UsageSnapshot | null;
  /** Code of the most recent failure; cleared on the next success. */
  error: UsageErrorCode | null;
  /** True while a fetch is in flight — drives the refresh button's spinner. */
  loading: boolean;
  /** Fetch NOW, ignoring backoff (only the automatic cadence is throttled). Never throws: failures
   * land in {@link error}. Resolves once the numbers are fresh (joins an outstanding fetch). */
  refresh: () => Promise<void>;
}

export interface UsagePollerOptions {
  /** One reading; rejects with a `<code>[: detail]` string. Called lazily, so a test mock is
   * read at fetch time. */
  fetch: () => Promise<UsageSnapshot>;
  /** Delay before the next AUTOMATIC attempt by consecutive failures, held at the last rung;
   * index 0 is the happy-path cadence. A manual `refresh()` ignores it. */
  backoffMs: readonly number[];
}

export interface UsagePoller {
  useStore: UseBoundStore<StoreApi<UsageStoreState>>;
  /** Start polling; returns an idempotent stopper (StrictMode double-invokes cleanups). N starts
   * share one timer and request; a restart mid-backoff fetches at once but keeps the streak. */
  start: () => () => void;
}

export function createUsagePoller({ fetch, backoffMs }: UsagePollerOptions): UsagePoller {
  /** The outstanding fetch, or `null`: the single-flight gate AND the ordering guarantee. */
  let inFlight: Promise<void> | null = null;
  /** How many live `start()` callers there are. Zero ⇒ nothing runs. */
  let consumers = 0;
  /** True from the first start to the last stop, except while hidden. Not `timer !== null`:
   * between a fetch starting and the next timer arming we poll with no handle. */
  let ticking = false;
  /** Next automatic attempt; `null` while idle, paused, or while the fetch that will arm it runs. */
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Consecutive failed fetches (index into `backoffMs`), manual or automatic alike. */
  let failures = 0;
  /** Undo for the `visibilitychange` subscription; `null` without a DOM. */
  let unbindVisibility: (() => void) | null = null;

  const useStore = create<UsageStoreState>()(() => ({
    snapshot: null,
    error: null,
    loading: false,
    // A stable function identity, so a consumer can put it in a `useEffect` dep array.
    refresh: refreshNow,
  }));

  /** Fetch once and fold the outcome into the store. Never rejects (errors become a code). */
  async function fetchOnce(): Promise<void> {
    try {
      const snapshot = await fetch();
      failures = 0;
      useStore.setState({ snapshot, error: null, loading: false });
    } catch (reason) {
      failures = Math.min(failures + 1, backoffMs.length - 1);
      // `snapshot` is absent on purpose: a failure LEAVES the last good reading. The raw rejection
      // goes to `parseUsageError` verbatim; its detail is never rendered or logged (CLI output).
      useStore.setState({ error: parseUsageError(reason), loading: false });
    }
  }

  /** Start a fetch or join the running one. `inFlight` is assigned synchronously, before this
   * returns, so no caller can see `null` while a request is outstanding. */
  function refreshNow(): Promise<void> {
    if (inFlight) return inFlight;
    useStore.setState({ loading: true });
    const pending = fetchOnce().finally(() => {
      inFlight = null;
      // Re-arm relative to the fetch that just FINISHED: one rescheduling point for manual and
      // automatic fetches, so a click never leaves a stale timer and slow responses never pile up.
      rearmAutoTimer();
    });
    inFlight = pending;
    return pending;
  }

  function clearTimer(): void {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
  }

  /** Arm the next automatic attempt unless stopped or paused (then the settled fetch was manual,
   * or the last before a pause, and arming would resurrect polling). */
  function rearmAutoTimer(): void {
    if (!ticking) return;
    clearTimer();
    timer = setTimeout(() => void refreshNow(), backoffMs[failures]);
  }

  /** Idempotent (browsers fire redundant `visibilitychange`). The first attempt is IMMEDIATE;
   * `refreshNow`'s `finally` arms the next, so a slow response delays the cadence, never races. */
  function startTicking(): void {
    if (ticking) return;
    ticking = true;
    void refreshNow();
  }

  function stopTicking(): void {
    if (!ticking) return;
    ticking = false;
    clearTimer();
  }

  function attachPolling(): void {
    const doc = usageDocument();
    if (doc) {
      const handler = (): void => {
        if (isHidden()) stopTicking();
        else startTicking();
      };
      doc.addEventListener("visibilitychange", handler);
      unbindVisibility = () => doc.removeEventListener("visibilitychange", handler);
    }
    if (!isHidden()) startTicking();
  }

  function detachPolling(): void {
    stopTicking();
    unbindVisibility?.();
    unbindVisibility = null;
  }

  function start(): () => void {
    consumers += 1;
    if (consumers === 1) attachPolling();

    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      consumers -= 1;
      if (consumers === 0) detachPolling();
    };
  }

  return { useStore, start };
}

/** `document`, or `null` for non-DOM consumers (node tests); no document reads as always visible
 * (refusing to poll would be worse). */
function usageDocument(): Document | null {
  return typeof document === "undefined" ? null : document;
}

function isHidden(): boolean {
  return usageDocument()?.visibilityState === "hidden";
}
