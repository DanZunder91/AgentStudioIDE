/** The AGY poller is the shared `createUsagePoller` (pinned in `usageStore.test.ts`) with its own
 * cadence; these pin what differs: the slower clock, the long backoff that keeps a machine without
 * AGY cheap, and that its state is its own. Fresh modules per test, fake timers throughout. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UsageSnapshot } from "./usageTypes";

const { mockAgy, mockClaude } = vi.hoisted(() => ({
  mockAgy: vi.fn<() => Promise<UsageSnapshot>>(),
  mockClaude: vi.fn<() => Promise<UsageSnapshot>>(),
}));

vi.mock("./usageIpc", () => ({ agyUsage: mockAgy, claudeUsage: mockClaude }));

const SNAPSHOT: UsageSnapshot = {
  windows: [{ key: "gemini-5h", label: "Gemini · 5h", usedPct: 100, resetsAtMs: null }],
  fetchedAtMs: 1_796_360_000_000,
};

async function load() {
  vi.resetModules();
  return import("./agyUsageStore");
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

const stoppers: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers();
  mockAgy.mockReset();
  mockClaude.mockReset();
});

afterEach(() => {
  while (stoppers.length) stoppers.pop()?.();
  vi.useRealTimers();
});

describe("agyUsageStore", () => {
  it("reads at once, then every 30 s — not at Claude's 5 s", async () => {
    mockAgy.mockResolvedValue(SNAPSHOT);
    const { startAgyUsagePolling, useAgyUsageStore, AGY_USAGE_POLL_MS } = await load();
    expect(AGY_USAGE_POLL_MS).toBe(30_000);

    stoppers.push(startAgyUsagePolling());
    await advance(0);
    expect(mockAgy).toHaveBeenCalledTimes(1);
    expect(useAgyUsageStore.getState().snapshot).toEqual(SNAPSHOT);

    await advance(5_000);
    expect(mockAgy).toHaveBeenCalledTimes(1);
    await advance(25_000);
    expect(mockAgy).toHaveBeenCalledTimes(2);
  });

  it("without AGY installed, backs off to one lookup every 5 minutes", async () => {
    mockAgy.mockRejectedValue("cli-missing: the agy CLI could not be found");
    const { startAgyUsagePolling, useAgyUsageStore, AGY_USAGE_BACKOFF_MS } = await load();
    expect(AGY_USAGE_BACKOFF_MS).toEqual([30_000, 60_000, 120_000, 300_000]);

    stoppers.push(startAgyUsagePolling());
    await advance(0);
    expect(useAgyUsageStore.getState().error).toBe("cli-missing");

    // 1 failure → 60 s, 2 → 120 s, then 300 s from there on.
    for (const [delay, calls] of [
      [60_000, 2],
      [120_000, 3],
      [300_000, 4],
      [300_000, 5],
    ] as const) {
      await advance(delay - 1);
      expect(mockAgy).toHaveBeenCalledTimes(calls - 1);
      await advance(1);
      expect(mockAgy).toHaveBeenCalledTimes(calls);
    }
  });

  it("keeps its own state: an AGY reading never reaches the Claude store", async () => {
    mockAgy.mockResolvedValue(SNAPSHOT);
    const { startAgyUsagePolling, useAgyUsageStore } = await load();
    const { useUsageStore } = await import("./usageStore");

    stoppers.push(startAgyUsagePolling());
    await advance(0);
    expect(useAgyUsageStore.getState().snapshot).toEqual(SNAPSHOT);
    expect(useUsageStore.getState().snapshot).toBeNull();
    expect(mockClaude).not.toHaveBeenCalled();
  });
});
