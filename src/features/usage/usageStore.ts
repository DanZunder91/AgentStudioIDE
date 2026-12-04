/** Claude's polled usage store. Each poll spawns a `claude` process, so polling pauses while
 * hidden and backs off on failure; the machinery is shared with AGY in `usagePoller.ts`. */

import { claudeUsage } from "./usageIpc";
import { createUsagePoller } from "./usagePoller";

export type { UsageStoreState } from "./usagePoller";

/** Happy-path auto-refresh cadence, ms; tests advance the clock by exactly this. */
export const USAGE_POLL_MS = 5000;

/** Delay before the next AUTOMATIC attempt by consecutive failures: 5s, 15s, 30s, 60s, held at
 * 60s. A manual `refresh()` ignores it. */
export const USAGE_BACKOFF_MS: readonly number[] = [
  USAGE_POLL_MS,
  15_000,
  30_000,
  60_000,
];

const claude = createUsagePoller({ fetch: () => claudeUsage(), backoffMs: USAGE_BACKOFF_MS });

export const useUsageStore = claude.useStore;

/** Start polling; returns an idempotent stopper. Ref-counted: N starts share one timer. */
export const startUsagePolling = claude.start;
