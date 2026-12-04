/** Only the two stores are mocked (they own the IPC seam and a live poll); `./usageFormat` is pure
 * and real, so assertions are on the string a user reads. AGY defaults to "not installed", the
 * one-agent footer; fixture times avoid bucket boundaries. */

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppStore } from "../../app/store";
import { describeUsageError, NO_AGENT_CLI } from "./usageFormat";
import type { UsageFooterStyle } from "./usageFooterStyle";
import type { UsageErrorCode, UsageSnapshot, UsageWindow } from "./usageTypes";
import { UsageLimits } from "./UsageLimits";

/* ── the store double ─────────────────────────────────────────────────────── */

interface FakeState {
  snapshot: UsageSnapshot | null;
  error: UsageErrorCode | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const mocks = vi.hoisted(() => {
  const stop = vi.fn();
  const refresh = vi.fn(() => Promise.resolve());
  const startUsagePolling = vi.fn(() => stop);
  return { stop, refresh, startUsagePolling, state: {} as FakeState };
});

vi.mock("./usageStore", () => ({
  USAGE_POLL_MS: 5000,
  // Selector semantics only — the component never needs reactivity from the
  // store itself (the fixtures are set before render).
  useUsageStore: (select: (s: FakeState) => unknown) => select(mocks.state),
  startUsagePolling: mocks.startUsagePolling,
}));

const agy = vi.hoisted(() => {
  const stop = vi.fn();
  const refresh = vi.fn(() => Promise.resolve());
  const startAgyUsagePolling = vi.fn(() => stop);
  return { stop, refresh, startAgyUsagePolling, state: {} as FakeState };
});

vi.mock("./agyUsageStore", () => ({
  useAgyUsageStore: (select: (s: FakeState) => unknown) => select(agy.state),
  startAgyUsagePolling: agy.startAgyUsagePolling,
}));

/* ── fixtures ─────────────────────────────────────────────────────────────── */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** A window with sane defaults; override only what a test is about. */
function win(over: Partial<UsageWindow> = {}): UsageWindow {
  return { key: "five_hour", label: "Current session", usedPct: 24, resetsAtMs: null, ...over };
}

function snap(windows: UsageWindow[], fetchedAtMs = Date.now()): UsageSnapshot {
  return { windows, fetchedAtMs };
}

/** The three windows a real account reports, in Rust's order. Reset times carry a +30 s cushion
 * (load-bearing): the countdown truncates, so a time exactly on a boundary flakes. */
function threeWindows(now = Date.now()): UsageWindow[] {
  return [
    win({ key: "five_hour", label: "Current session", usedPct: 24, resetsAtMs: now + 4 * HOUR + 34 * MINUTE + 30_000 }),
    win({ key: "seven_day", label: "All models", usedPct: 63, resetsAtMs: now + 3 * HOUR + 30_000 }),
    win({ key: "seven_day_fable", label: "Fable", usedPct: 96, resetsAtMs: null }),
  ];
}

const chips = () => screen.getAllByTestId("usage-chip");
const rows = () => screen.getAllByTestId("usage-row");
const labelsInOrder = () => rows().map((r) => r.querySelector(".usage__label")?.textContent);
const refreshButton = () => screen.getByRole("button", { name: "Refresh usage limits" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = { snapshot: null, error: null, loading: false, refresh: mocks.refresh };
  agy.state = { snapshot: null, error: "cli-missing", loading: false, refresh: agy.refresh };
  setStyle("summary");
});

function setStyle(style: UsageFooterStyle): void {
  useAppStore.setState((s) => {
    s.usageFooterStyle = style;
  });
}

// Only the clock tests install fake timers; this makes leaking them impossible.
afterEach(() => {
  vi.useRealTimers();
});

/* ── polling lifecycle ────────────────────────────────────────────────────── */

describe("UsageLimits — auto-refresh lifecycle", () => {
  it("starts the store's polling on mount and stops it on unmount", () => {
    const { unmount } = render(<UsageLimits />);
    expect(mocks.startUsagePolling).toHaveBeenCalledTimes(1);
    expect(mocks.stop).not.toHaveBeenCalled();

    unmount();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    // Mount does not re-arm the poller behind the store's back.
    expect(mocks.startUsagePolling).toHaveBeenCalledTimes(1);
  });

  it("owns no FETCH timer of its own — only the display clock", () => {
    vi.useFakeTimers();
    mocks.state.snapshot = snap(threeWindows());
    const { unmount } = render(<UsageLimits />);

    // Exactly one: the 30s clock tick. The data cadence belongs to the (mocked)
    // store, so if this ever becomes 2 the component has grown its own poller.
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("advances its display clock, so the relative times stay true on screen", () => {
    vi.useFakeTimers();
    const now = Date.now();
    mocks.state.snapshot = snap(threeWindows(now), now);
    render(<UsageLimits />);

    // Focus (not hover — userEvent and fake timers do not mix) opens the tooltip.
    act(() => chips()[0].focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 4 hr 34 min");
    expect(screen.getByTestId("usage-updated")).toHaveTextContent("Updated just now");

    // One tick later both strings have moved, without any new snapshot arriving.
    act(() => void vi.advanceTimersByTime(30_000));
    expect(screen.getByTestId("usage-updated")).toHaveTextContent("Updated 30s ago");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 4 hr 34 min");

    // …and the countdown itself ticks down once a whole minute has passed.
    act(() => void vi.advanceTimersByTime(2 * MINUTE));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 4 hr 32 min");
    expect(screen.getByTestId("usage-updated")).toHaveTextContent("Updated 2 min ago");
  });
});

/* ── rows ─────────────────────────────────────────────────────────────────── */

describe("UsageLimits — rows", () => {
  it("renders one row per window, in the order given, with the labels from the data", () => {
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    expect(rows()).toHaveLength(3);
    expect(labelsInOrder()).toEqual(["Current session", "All models", "Fable"]);
    expect(rows().map((r) => r.getAttribute("data-usage-key"))).toEqual([
      "five_hour",
      "seven_day",
      "seven_day_fable",
    ]);
    // "%" alone: the footer is narrow, and the chip's accessible name keeps "used".
    expect(chips().map((c) => c.textContent)).toEqual(["24%", "63%", "96%"]);
  });

  it("renders whatever windows arrive — not three, and not a known key set", () => {
    mocks.state.snapshot = snap([
      win({ key: "seven_day_sonnet_9", label: "Sonnet 9", usedPct: 7, resetsAtMs: null }),
      win({ key: "five_hour", label: "Current session", usedPct: 12, resetsAtMs: null }),
    ]);
    render(<UsageLimits />);

    // Two rows, weekly-first because that is the order the data came in.
    expect(rows()).toHaveLength(2);
    expect(labelsInOrder()).toEqual(["Sonnet 9", "Current session"]);
    expect(screen.getByText("7%")).toBeInTheDocument();
  });
});

/* ── tone bands ───────────────────────────────────────────────────────────── */

describe("UsageLimits — tone bands (thresholds: <60 ok, 60+ warn, 90+ danger)", () => {
  it.each([
    [0, "ok"],
    [24, "ok"],
    [59.9, "ok"],
    [60, "warn"],
    [75, "warn"],
    [89.9, "warn"],
    [90, "danger"],
    [100, "danger"],
  ])("paints %s%% as %s", (usedPct, tone) => {
    mocks.state.snapshot = snap([win({ usedPct })]);
    render(<UsageLimits />);
    expect(chips()[0]).toHaveAttribute("data-tone", tone);
  });

  it("takes the tone from the exact value, not the rounded label", () => {
    // 89.9 rounds to "90% used" for the eye, but has NOT crossed the 90 line —
    // so it stays amber. Pinned deliberately: the colour must follow the real
    // number, and this is the one place the two can visibly disagree.
    mocks.state.snapshot = snap([win({ usedPct: 89.9 })]);
    render(<UsageLimits />);
    expect(chips()[0]).toHaveTextContent("90%");
    expect(chips()[0]).toHaveAttribute("data-tone", "warn");
  });

  it("gives each band its own chip, so three windows can differ at once", () => {
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);
    expect(chips().map((c) => c.getAttribute("data-tone"))).toEqual(["ok", "warn", "danger"]);
  });

  it("renders no progress bar unless the Bars style is chosen", () => {
    mocks.state.snapshot = snap(threeWindows());
    const { container } = render(<UsageLimits />);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(container.querySelector("progress")).toBeNull();
    expect(container.querySelector('[class*="bar"]')).toBeNull();
  });
});

/* ── the refresh button ───────────────────────────────────────────────────── */

describe("UsageLimits — refresh button", () => {
  it("calls the store's refresh() on click", async () => {
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    expect(refreshButton()).toBeEnabled();
    await userEvent.setup().click(refreshButton());
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("is disabled and spinning while a fetch is in flight, and recovers after", () => {
    mocks.state.loading = true;
    const { rerender } = render(<UsageLimits />);

    const busy = refreshButton();
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy.className).toContain("usage__refresh--busy");

    mocks.state.loading = false;
    rerender(<UsageLimits />);
    expect(refreshButton()).toBeEnabled();
    expect(refreshButton()).toHaveAttribute("aria-busy", "false");
    expect(refreshButton().className).not.toContain("usage__refresh--busy");
  });

  it("is reachable by its accessible name in every state (including the error state)", () => {
    mocks.state.error = "cli-failed";
    render(<UsageLimits />);
    expect(refreshButton()).toBeInTheDocument();
  });
});

/* ── the four states ──────────────────────────────────────────────────────── */

describe("UsageLimits — states", () => {
  it("no snapshot yet: a placeholder, never a zero", () => {
    mocks.state.loading = true;
    render(<UsageLimits />);

    expect(screen.getByTestId("usage-placeholder")).toHaveTextContent("Reading usage…");
    expect(screen.queryAllByTestId("usage-row")).toEqual([]);
    expect(screen.queryByText(/0% used/)).toBeNull();
    expect(screen.queryByTestId("usage-updated")).toBeNull();
    expect(screen.queryByTestId("usage-stale")).toBeNull();
  });

  // Routing, not wording: expected and actual share a source, so this pins only that the panel
  // renders the code it was given; the sentences are pinned as literals in `usageFormat.test.ts`.
  it("no snapshot + error: the actionable sentence for that code, and no numbers", () => {
    mocks.state.error = "not-signed-in";
    render(<UsageLimits />);

    expect(screen.getByTestId("usage-error")).toHaveTextContent(describeUsageError("not-signed-in"));
    // Not a generic string — the sentence names the CLI and the exact command that
    // fixes it, which is the whole next move (the IDE cannot sign anyone in).
    expect(screen.getByRole("status")).toHaveTextContent(/claude CLI/);
    expect(screen.getByRole("status")).toHaveTextContent(/claude auth login/);
    expect(screen.queryAllByTestId("usage-row")).toEqual([]);
    expect(screen.queryByTestId("usage-placeholder")).toBeNull();
  });

  it("passes the store's code through, so a different failure reads differently", () => {
    mocks.state.error = "timeout";
    const { rerender } = render(<UsageLimits />);
    const timedOut = screen.getByTestId("usage-error").textContent;
    expect(timedOut).toBe(describeUsageError("timeout"));

    mocks.state.error = "cli-failed";
    rerender(<UsageLimits />);
    expect(screen.getByTestId("usage-error").textContent).toBe(describeUsageError("cli-failed"));
    expect(screen.getByTestId("usage-error").textContent).not.toBe(timedOut);
  });

  it("snapshot + error: keeps the numbers AND marks them stale", () => {
    mocks.state.snapshot = snap(threeWindows());
    mocks.state.error = "cli-failed";
    render(<UsageLimits />);

    // The numbers survive a failed refresh.
    expect(rows()).toHaveLength(3);
    expect(screen.getByText("24%")).toBeInTheDocument();

    // …but they are not passed off as live.
    const stale = screen.getByTestId("usage-stale");
    expect(stale).toHaveTextContent("stale");
    expect(screen.getByLabelText("Last refresh failed — showing the last good reading")).toBe(stale);
    expect(screen.getByTestId("usage-panel").className).toContain("usage--stale");
    expect(screen.queryByTestId("usage-updated")).toBeNull();
    // And it is a marker, not an error state — the error sentence stays away.
    expect(screen.queryByTestId("usage-error")).toBeNull();
  });

  it("snapshot only: shows the freshness of the reading, no stale marker", () => {
    mocks.state.snapshot = snap(threeWindows(), Date.now() - 3 * MINUTE);
    render(<UsageLimits />);

    expect(screen.getByTestId("usage-updated")).toHaveTextContent("Updated 3 min ago");
    expect(screen.queryByTestId("usage-stale")).toBeNull();
    expect(screen.getByTestId("usage-panel").className).not.toContain("usage--stale");
  });

  it("a just-taken reading reads as fresh", () => {
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);
    expect(screen.getByTestId("usage-updated")).toHaveTextContent("Updated just now");
  });
});

/* ── the reset tooltip ────────────────────────────────────────────────────── */

describe("UsageLimits — reset time on hover/focus", () => {
  it("reveals the reset time on hover and hides it again on leave", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    expect(screen.queryByRole("tooltip")).toBeNull();

    await user.hover(chips()[0]);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Resets in 4 hr 34 min");
    // Linked, so a screen reader gets it as the chip's description.
    expect(chips()[0]).toHaveAttribute("aria-describedby", tip.id);

    await user.unhover(chips()[0]);
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(chips()[0]).not.toHaveAttribute("aria-describedby");
  });

  it("shows only one tooltip at a time when the pointer moves between chips", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    await user.hover(chips()[0]);
    await user.hover(chips()[1]);
    const open = screen.getAllByRole("tooltip");
    expect(open).toHaveLength(1);
    expect(open[0]).toHaveTextContent("Resets in 3 hr");
  });

  it("is keyboard reachable: Tab focuses a chip and reveals its reset time", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    await user.tab(); // the refresh button
    expect(refreshButton()).toHaveFocus();
    await user.tab(); // the first chip
    expect(chips()[0]).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 4 hr 34 min");
  });

  it("hides the tooltip on blur", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    await user.tab();
    await user.tab();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 4 hr 34 min");

    await user.tab(); // on to the next chip — the first one blurs
    expect(chips()[1]).toHaveFocus();
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 3 hr");
  });

  it("dismisses the tooltip with Escape without losing focus", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    await user.tab();
    await user.tab();
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(chips()[0]).toHaveFocus();
  });

  it("leaves the tooltip open for any other key", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    await user.tab();
    await user.tab();
    await user.keyboard("a");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 4 hr 34 min");
  });

  it("a window with no reset time gets no tooltip and no tab stop", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap([win({ key: "seven_day", label: "All models", usedPct: 63, resetsAtMs: null })]);
    render(<UsageLimits />);

    const chip = chips()[0];
    // Nothing to reveal → no focus stop that would reveal nothing.
    expect(chip).not.toHaveAttribute("tabindex");
    expect(chip).not.toHaveAttribute("aria-describedby");

    await user.hover(chip);
    expect(screen.queryByRole("tooltip")).toBeNull();
    // The number itself is unaffected.
    expect(chip).toHaveTextContent("63%");

    await user.tab();
    expect(refreshButton()).toHaveFocus();
    await user.tab();
    expect(chip).not.toHaveFocus();
  });
});

/* ── accessible names ─────────────────────────────────────────────────────── */

describe("UsageLimits — accessible names", () => {
  it("names the panel, each chip (with its window) and the button", () => {
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);

    expect(screen.getByRole("region", { name: "Usage limits" })).toBe(screen.getByTestId("usage-panel"));
    // The chip carries its window's name, so tabbing straight to it still says
    // WHICH limit the number belongs to.
    expect(screen.getByLabelText("Current session: 24% used")).toBe(chips()[0]);
    expect(screen.getByLabelText("All models: 63% used")).toBe(chips()[1]);
    expect(screen.getByLabelText("Fable: 96% used")).toBe(chips()[2]);
    expect(refreshButton()).toHaveAttribute("aria-label", "Refresh usage limits");
  });

  it("keeps the visible chip text short — the aria-label carries the context", () => {
    mocks.state.snapshot = snap(threeWindows());
    render(<UsageLimits />);
    expect(chips()[0].textContent).toBe("24%");
  });
});

/* ── Claude + AGY ─────────────────────────────────────────────────────────── */

function claudeWindows(): UsageWindow[] {
  return [
    win({ key: "current-session", label: "Current session", usedPct: 22, resetsAtMs: null }),
    win({ key: "current-week-all-models", label: "All models", usedPct: 20, resetsAtMs: null }),
    win({ key: "current-week-fable", label: "Fable", usedPct: 0, resetsAtMs: null }),
  ];
}

function agyWindows(now = Date.now()): UsageWindow[] {
  return [
    win({ key: "gemini-5h", label: "Gemini · 5h", usedPct: 100, resetsAtMs: now + HOUR + 7 * MINUTE + 30_000 }),
    win({ key: "gemini-week", label: "Gemini · week", usedPct: 36, resetsAtMs: now + 50 * HOUR }),
    win({ key: "claude-gpt-5h", label: "Claude/GPT · 5h", usedPct: 0, resetsAtMs: null }),
    win({ key: "claude-gpt-week", label: "Claude/GPT · week", usedPct: 0, resetsAtMs: null }),
  ];
}

function bothDetected(): void {
  mocks.state.snapshot = snap(claudeWindows());
  agy.state.error = null;
  agy.state.snapshot = snap(agyWindows());
}

const panel = () => screen.getByTestId("usage-panel");
const providers = () => screen.queryAllByTestId("usage-provider");
const rowsOf = (provider: string) =>
  rows().filter((r) => r.getAttribute("data-provider") === provider);

describe("UsageLimits — which agents show (auto-detected)", () => {
  it("polls both CLIs on mount and stops both on unmount", () => {
    const { unmount } = render(<UsageLimits />);
    expect(mocks.startUsagePolling).toHaveBeenCalledTimes(1);
    expect(agy.startAgyUsagePolling).toHaveBeenCalledTimes(1);
    unmount();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    expect(agy.stop).toHaveBeenCalledTimes(1);
  });

  it.each(["cli-missing", "not-signed-in"] as const)(
    "AGY %s: hidden, and the footer is the one-agent list",
    (code) => {
      mocks.state.snapshot = snap(claudeWindows());
      agy.state.error = code;
      render(<UsageLimits />);

      expect(panel()).toHaveAttribute("data-layout", "single");
      expect(providers()).toEqual([]);
      expect(rows()).toHaveLength(3);
      expect(screen.queryByText(/AGY|agy/)).toBeNull();
    },
  );

  it("Claude not installed, AGY signed in: AGY alone, as the one-agent list", () => {
    mocks.state.error = "cli-missing";
    agy.state.error = null;
    agy.state.snapshot = snap(agyWindows());
    render(<UsageLimits />);

    expect(panel()).toHaveAttribute("data-layout", "single");
    expect(labelsInOrder()).toEqual([
      "Gemini · 5h",
      "Gemini · week",
      "Claude/GPT · 5h",
      "Claude/GPT · week",
    ]);
    expect(screen.queryByTestId("usage-error")).toBeNull();
  });

  it.each(["cli-missing", "not-signed-in"] as const)(
    "AGY %s after a reading: hidden, not left on screen as stale numbers",
    (code) => {
      bothDetected();
      agy.state.error = code;
      render(<UsageLimits />);
      expect(panel()).toHaveAttribute("data-layout", "single");
      expect(rowsOf("agy")).toEqual([]);
      expect(screen.queryByTestId("usage-stale")).toBeNull();
    },
  );

  it("neither CLI found: one sentence naming both", () => {
    mocks.state.error = "cli-missing";
    render(<UsageLimits />);
    expect(screen.getByTestId("usage-error")).toHaveTextContent(NO_AGENT_CLI);
  });

  it("a signed-out AGY with no Claude says how to sign in to AGY", () => {
    mocks.state.error = "cli-missing";
    agy.state.error = "not-signed-in";
    render(<UsageLimits />);
    expect(screen.getByTestId("usage-error")).toHaveTextContent(
      describeUsageError("not-signed-in", "agy"),
    );
  });

  it("still asking AGY while Claude is not installed: the placeholder, not an error", () => {
    mocks.state.error = "cli-missing";
    agy.state.error = null;
    render(<UsageLimits />);
    expect(screen.getByTestId("usage-placeholder")).toBeInTheDocument();
    expect(screen.queryByTestId("usage-error")).toBeNull();
  });

  it("an installed AGY that fails is shown with its own sentence, beside Claude's numbers", () => {
    mocks.state.snapshot = snap(claudeWindows());
    agy.state.error = "timeout";
    setStyle("stacked");
    render(<UsageLimits />);

    expect(panel()).toHaveAttribute("data-layout", "stacked");
    expect(providers().map((p) => p.getAttribute("data-provider"))).toEqual(["claude", "agy"]);
    expect(screen.getByTestId("usage-error")).toHaveTextContent(describeUsageError("timeout", "agy"));
    expect(rowsOf("claude")).toHaveLength(3);
  });

  it("the refresh button refreshes both agents", async () => {
    bothDetected();
    render(<UsageLimits />);
    await userEvent.setup().click(refreshButton());
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(agy.refresh).toHaveBeenCalledTimes(1);
  });

  it("is busy while either agent is being read", () => {
    bothDetected();
    agy.state.loading = true;
    render(<UsageLimits />);
    expect(refreshButton()).toBeDisabled();
  });

  it("'Updated' is the OLDER of the two readings, so it is true of every number shown", () => {
    bothDetected();
    mocks.state.snapshot = snap(claudeWindows(), Date.now());
    agy.state.snapshot = snap(agyWindows(), Date.now() - 4 * MINUTE);
    render(<UsageLimits />);
    expect(screen.getByTestId("usage-updated")).toHaveTextContent("Updated 4 min ago");
  });

  it("a failed AGY refresh marks only AGY's numbers stale", () => {
    bothDetected();
    agy.state.error = "cli-failed";
    setStyle("stacked");
    render(<UsageLimits />);

    expect(screen.getByTestId("usage-stale")).toBeInTheDocument();
    const [claude, agyGroup] = providers();
    expect(claude.className).not.toContain("usage__group--stale");
    expect(agyGroup.className).toContain("usage__group--stale");
    expect(panel().className).not.toContain("usage--stale");
  });
});

describe("UsageLimits — Summary (the default)", () => {
  const summaries = () => screen.getAllByTestId("usage-summary");

  it("a reading with no limits in it stays closed, with no period chips", () => {
    bothDetected();
    mocks.state.snapshot = snap([]);
    render(<UsageLimits />);
    expect(summaries()[0]).toHaveAttribute("aria-expanded", "false");
    expect(summaries()[0].querySelectorAll('[data-testid="usage-period-chip"]')).toHaveLength(0);
  });

  it("is the layout when both agents are detected and no style was chosen", () => {
    bothDetected();
    render(<UsageLimits />);
    expect(panel()).toHaveAttribute("data-layout", "summary");
    expect(summaries()).toHaveLength(2);
  });

  it("one line per agent with its 5h and week peaks", () => {
    bothDetected();
    render(<UsageLimits />);
    const [claude, agyLine] = summaries();
    expect(claude).toHaveAccessibleName("Claude usage: 5h 22% used, week 20% used");
    expect(agyLine).toHaveAccessibleName("AGY usage: 5h 100% used, week 36% used");
    const periodChips = screen.getAllByTestId("usage-period-chip");
    expect(periodChips.map((c) => c.textContent)).toEqual(["5h22%", "wk20%", "5h100%", "wk36%"]);
    expect(periodChips.map((c) => c.getAttribute("data-tone"))).toEqual([
      "ok",
      "ok",
      "danger",
      "ok",
    ]);
  });

  it("opens by itself for an agent with a limit at 90% or more, and stays shut otherwise", () => {
    bothDetected();
    render(<UsageLimits />);
    const [claude, agyLine] = summaries();
    expect(claude).toHaveAttribute("aria-expanded", "false");
    expect(agyLine).toHaveAttribute("aria-expanded", "true");
    expect(rowsOf("claude")).toEqual([]);
    expect(rowsOf("agy")).toHaveLength(4);
  });

  it("a click toggles either line, over the automatic choice too", async () => {
    const user = userEvent.setup();
    bothDetected();
    render(<UsageLimits />);

    await user.click(summaries()[0]);
    expect(summaries()[0]).toHaveAttribute("aria-expanded", "true");
    expect(rowsOf("claude")).toHaveLength(3);

    await user.click(summaries()[1]);
    expect(summaries()[1]).toHaveAttribute("aria-expanded", "false");
    expect(rowsOf("agy")).toEqual([]);
  });

  it("an open line's button controls the list it opened", () => {
    bothDetected();
    render(<UsageLimits />);
    const agyLine = summaries()[1];
    const list = document.getElementById(agyLine.getAttribute("aria-controls") ?? "");
    expect(list).not.toBeNull();
    expect(list?.querySelectorAll('[data-testid="usage-row"]')).toHaveLength(4);
  });

  it("an agent whose keys name no period gets one peak chip", () => {
    bothDetected();
    agy.state.snapshot = snap([win({ key: "extra", label: "Extra", usedPct: 12 })]);
    render(<UsageLimits />);
    const chipsOfAgy = providers()[1].querySelectorAll('[data-testid="usage-period-chip"]');
    expect([...chipsOfAgy].map((c) => c.textContent)).toEqual(["12%"]);
  });
});

describe("UsageLimits — Stacked", () => {
  it("a headed section per agent with every limit, named for screen readers", () => {
    bothDetected();
    setStyle("stacked");
    render(<UsageLimits />);

    expect(screen.getByRole("group", { name: "Claude" })).toBe(providers()[0]);
    expect(screen.getByRole("group", { name: "AGY" })).toBe(providers()[1]);
    expect(rowsOf("claude")).toHaveLength(3);
    expect(rowsOf("agy")).toHaveLength(4);
    expect(screen.getByLabelText("AGY Gemini · 5h: 100% used")).toHaveTextContent("100%");
    expect(screen.getByLabelText("Claude Current session: 22% used")).toHaveTextContent("22%");
  });

  it("shows when a full limit comes back, beside it and only there", () => {
    bothDetected();
    setStyle("stacked");
    render(<UsageLimits />);
    const resets = screen.getAllByTestId("usage-resets");
    expect(resets).toHaveLength(1);
    expect(resets[0]).toHaveTextContent("resets 1h 7m");
    expect(resets[0].closest('[data-testid="usage-row"]')).toHaveAttribute(
      "data-usage-key",
      "gemini-5h",
    );
  });

  it("keeps tooltips apart across agents: one open at a time", async () => {
    const user = userEvent.setup();
    bothDetected();
    setStyle("stacked");
    render(<UsageLimits />);
    await user.hover(screen.getByLabelText("AGY Gemini · 5h: 100% used"));
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resets in 1 hr 7 min");
    await user.hover(screen.getByLabelText("AGY Gemini · week: 36% used"));
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^Resets /);
  });
});

describe("UsageLimits — Tabs", () => {
  const tabs = () => screen.getAllByRole("tab");

  it("one tab per agent showing its peak; Claude first and selected", () => {
    bothDetected();
    setStyle("tabs");
    render(<UsageLimits />);

    expect(screen.getByRole("tablist", { name: "Usage by agent" })).toBeInTheDocument();
    expect(tabs().map((t) => t.textContent)).toEqual(["Claude22%", "AGY100%"]);
    expect(tabs()[1].querySelector(".usage__tab-peak")).toHaveAttribute("data-tone", "danger");
    expect(tabs()[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs()[0]).toHaveAttribute("tabindex", "0");
    expect(tabs()[1]).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("Claude22%");
    expect(rowsOf("claude")).toHaveLength(3);
    expect(rowsOf("agy")).toEqual([]);
  });

  it("a click switches the panel to that agent", async () => {
    const user = userEvent.setup();
    bothDetected();
    setStyle("tabs");
    render(<UsageLimits />);
    await user.click(tabs()[1]);
    expect(tabs()[1]).toHaveAttribute("aria-selected", "true");
    expect(rowsOf("agy")).toHaveLength(4);
    expect(rowsOf("claude")).toEqual([]);
  });

  it("arrow keys move the selection and the focus, wrapping around", async () => {
    const user = userEvent.setup();
    bothDetected();
    setStyle("tabs");
    render(<UsageLimits />);
    tabs()[0].focus();

    await user.keyboard("{ArrowRight}");
    expect(tabs()[1]).toHaveFocus();
    expect(tabs()[1]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowRight}");
    expect(tabs()[0]).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(tabs()[1]).toHaveFocus();
  });

  it("other keys leave the selection where it is", async () => {
    const user = userEvent.setup();
    bothDetected();
    setStyle("tabs");
    render(<UsageLimits />);
    tabs()[0].focus();
    await user.keyboard("{ArrowDown}{End}");
    expect(tabs()[0]).toHaveFocus();
    expect(tabs()[0]).toHaveAttribute("aria-selected", "true");
  });

  it("an agent with no reading yet: its tab shows no peak, its panel says why", async () => {
    const user = userEvent.setup();
    mocks.state.snapshot = snap(claudeWindows());
    agy.state.error = "timeout";
    setStyle("tabs");
    render(<UsageLimits />);
    expect(tabs().map((t) => t.textContent)).toEqual(["Claude22%", "AGY"]);
    await user.click(tabs()[1]);
    expect(screen.getByTestId("usage-error")).toHaveTextContent(describeUsageError("timeout", "agy"));
  });
});

describe("UsageLimits — Bars", () => {
  it("a bar per limit, as wide as its use, in its tone", () => {
    bothDetected();
    setStyle("bars");
    render(<UsageLimits />);

    const bars = screen.getAllByTestId("usage-bar");
    expect(bars).toHaveLength(7);
    const fills = bars.map((b) => b.querySelector<HTMLElement>(".usage__bar-fill"));
    expect(fills.map((f) => f?.style.width)).toEqual(["22%", "20%", "0%", "100%", "36%", "0%", "0%"]);
    expect(fills[3]).toHaveAttribute("data-tone", "danger");
    expect(bars.every((b) => b.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("keeps its bars with one agent; the other styles fall back to the plain list", () => {
    mocks.state.snapshot = snap(claudeWindows());
    setStyle("bars");
    const { unmount } = render(<UsageLimits />);
    expect(screen.getAllByTestId("usage-bar")).toHaveLength(3);
    unmount();

    for (const style of ["summary", "stacked", "tabs"] as const) {
      setStyle(style);
      const view = render(<UsageLimits />);
      expect(screen.queryByRole("tablist")).toBeNull();
      expect(screen.queryAllByTestId("usage-summary")).toEqual([]);
      expect(screen.queryAllByTestId("usage-bar")).toEqual([]);
      expect(rows()).toHaveLength(3);
      view.unmount();
    }
  });
});
