/** AGY's polled usage store. `agy usage` asks the AGY service and takes ~4 s, so it polls far
 * less often than Claude's local `/usage`. Without AGY installed it fails fast (`cli-missing`)
 * and backs off to one cheap lookup every 5 minutes. */

import { agyUsage } from "./usageIpc";
import { createUsagePoller } from "./usagePoller";

/** Happy-path cadence, ms. */
export const AGY_USAGE_POLL_MS = 30_000;

/** Automatic retry delays by consecutive failures, held at the last rung. */
export const AGY_USAGE_BACKOFF_MS: readonly number[] = [
  AGY_USAGE_POLL_MS,
  60_000,
  120_000,
  300_000,
];

const agy = createUsagePoller({ fetch: () => agyUsage(), backoffMs: AGY_USAGE_BACKOFF_MS });

export const useAgyUsageStore = agy.useStore;

export const startAgyUsagePolling = agy.start;
