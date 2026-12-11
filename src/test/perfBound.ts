/** Frame-cost bounds for the browser tier. On CI (2 cores, no GPU) every bound is 5x looser:
 * a real regression is 10x and still fails; locally the bound is the one written. */

import { inject } from "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    ci: boolean;
  }
}

/** The slack on CI runners. */
export const CI_PERF_SLACK = 5;

/** `ms` as written locally, `CI_PERF_SLACK` times it on CI. */
export function perfBound(ms: number): number {
  return inject("ci") ? ms * CI_PERF_SLACK : ms;
}
