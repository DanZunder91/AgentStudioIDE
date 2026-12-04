/** Usage strip FOOTER geometry in real pixels (testing-strategy §1): pinned to the rail bottom
 * (`margin-top:auto`), no horizontal overflow of the ~260px rail (`.rail` is `overflow-x: hidden`),
 * real numbers coloured per band. Document order is pinned in `LeftRail.test.tsx`. */

import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import App from "../App";
import { useAppStore } from "../app/store";
import { USAGE_FOOTER_STYLES } from "../features/usage/usageFooterStyle";
import {
  CANNED_AGY_USAGE,
  CANNED_USAGE,
  installE2EHarness,
  resetE2E,
  settle,
  teardownE2E,
  type E2EHarness,
} from "./harness";

describe("usage strip — real browser geometry", () => {
  let h: E2EHarness;

  beforeEach(() => {
    resetE2E();
    h = installE2EHarness();
  });
  afterEach(() => {
    teardownE2E(h.ipc);
  });

  it("is pinned to the BOTTOM of the left rail, not stacked under the agents list", async () => {
    render(<App />);
    await screen.findByTestId("app-shell");
    await settle();

    const rail = screen.getByTestId("left-rail");
    const panel = await screen.findByTestId("usage-panel");

    const railBox = rail.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();

    // Sanity: with a real layout engine these are non-degenerate. Without this,
    // every comparison below would pass trivially on a 0×0 box.
    expect(railBox.height).toBeGreaterThan(100);
    expect(panelBox.height).toBeGreaterThan(0);

    // THE assertion: the strip's bottom edge is flush with the rail's bottom
    // (1px of tolerance for sub-pixel rounding), which can only be true if
    // `margin-top:auto` pushed it down past the empty agents area.
    expect(Math.abs(railBox.bottom - panelBox.bottom)).toBeLessThanOrEqual(1);

    // And it is genuinely in the LOWER half — the failure mode we are guarding
    // against (a top placement) would put it at railBox.top.
    expect(panelBox.top).toBeGreaterThan(railBox.top + railBox.height / 2);
  });

  it("never overflows the rail horizontally (the rail-clipping regression)", async () => {
    render(<App />);
    await screen.findByTestId("app-shell");
    await settle();

    const rail = screen.getByTestId("left-rail");
    const panel = await screen.findByTestId("usage-panel");

    // The rail itself must not gain a horizontal scroll…
    expect(rail.scrollWidth).toBeLessThanOrEqual(rail.clientWidth);
    // …and neither may the strip, whose rows are a label + a right-aligned chip
    // (exactly the two-column shape that broke the Vault panel at this width).
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);

    // Every row stays inside the rail's content box.
    const railBox = rail.getBoundingClientRect();
    for (const row of screen.getAllByTestId("usage-row")) {
      const box = row.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(railBox.left - 1);
      expect(box.right).toBeLessThanOrEqual(railBox.right + 1);
    }
  });

  it("renders the command's real numbers, one row per window, coloured by band", async () => {
    render(<App />);
    await screen.findByTestId("app-shell");
    await settle();

    const rows = await screen.findAllByTestId("usage-row");
    expect(rows).toHaveLength(CANNED_USAGE.windows.length);

    // Labels + percentages come from the command, in its order.
    for (const [i, w] of CANNED_USAGE.windows.entries()) {
      expect(rows[i]).toHaveTextContent(w.label);
      expect(rows[i]).toHaveTextContent(`${w.usedPct}%`);
    }

    // The fixture straddles all three bands (41 / 62 / 96), so this proves the
    // tone plumbing survives the real CSS as well as the unit tests.
    const tones = screen.getAllByTestId("usage-chip").map((c) => c.getAttribute("data-tone"));
    expect(tones).toEqual(["ok", "warn", "danger"]);

    // And the three tones are visually DISTINCT once the real stylesheet is
    // applied — a colour that failed to load would collapse them to one value.
    const colours = screen
      .getAllByTestId("usage-chip")
      .map((c) => getComputedStyle(c).color);
    expect(new Set(colours).size).toBe(3);
  });

  it("with AGY not installed, the footer is the one-agent list", async () => {
    render(<App />);
    await screen.findByTestId("app-shell");
    await settle();
    expect(await screen.findByTestId("usage-panel")).toHaveAttribute("data-layout", "single");
    expect(screen.queryAllByTestId("usage-provider")).toEqual([]);
  });

  describe.each(USAGE_FOOTER_STYLES)("Claude + AGY, %s layout", (style) => {
    async function mountBoth(): Promise<{ rail: HTMLElement; panel: HTMLElement }> {
      h.ipc.handle("agy_usage", () => CANNED_AGY_USAGE);
      useAppStore.setState((s) => {
        s.usageFooterStyle = style;
      });
      render(<App />);
      await screen.findByTestId("app-shell");
      await settle();
      const panel = await screen.findByTestId("usage-panel");
      await expect.poll(() => panel.getAttribute("data-layout")).toBe(style);
      return { rail: screen.getByTestId("left-rail"), panel };
    }

    it("stays pinned to the rail bottom and never overflows it sideways", async () => {
      const { rail, panel } = await mountBoth();
      const railBox = rail.getBoundingClientRect();
      const panelBox = panel.getBoundingClientRect();
      expect(Math.abs(railBox.bottom - panelBox.bottom)).toBeLessThanOrEqual(1);
      expect(rail.scrollWidth).toBeLessThanOrEqual(rail.clientWidth);
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth + 1);

      const boxes = [
        ...screen.queryAllByTestId("usage-row"),
        ...screen.queryAllByTestId("usage-summary"),
        ...screen.queryAllByTestId("usage-tab"),
        ...screen.queryAllByTestId("usage-chip"),
      ];
      expect(boxes.length).toBeGreaterThan(0);
      for (const el of boxes) {
        const box = el.getBoundingClientRect();
        expect(box.left).toBeGreaterThanOrEqual(railBox.left - 1);
        expect(box.right).toBeLessThanOrEqual(railBox.right + 1);
      }
    });

    it("shows both agents, each in its own runtime colour", async () => {
      await mountBoth();
      const dots = [...document.querySelectorAll<HTMLElement>(".usage__dot")];
      const byProvider = new Map(dots.map((d) => [d.dataset.provider, getComputedStyle(d).backgroundColor]));
      expect([...byProvider.keys()].sort()).toEqual(["agy", "claude"]);
      expect(byProvider.get("agy")).not.toBe(byProvider.get("claude"));
    });
  });

  it("Bars: each fill is as wide as its use, measured in real pixels", async () => {
    h.ipc.handle("agy_usage", () => CANNED_AGY_USAGE);
    useAppStore.setState((s) => {
      s.usageFooterStyle = "bars";
    });
    render(<App />);
    await screen.findByTestId("app-shell");
    await settle();
    await expect.poll(() => screen.queryAllByTestId("usage-bar").length).toBe(7);

    const bars = screen.getAllByTestId("usage-bar");
    const ratios = bars.map((b) => {
      const fill = b.querySelector(".usage__bar-fill") as HTMLElement;
      return fill.getBoundingClientRect().width / b.getBoundingClientRect().width;
    });
    const expected = [...CANNED_USAGE.windows, ...CANNED_AGY_USAGE.windows].map((w) => w.usedPct / 100);
    ratios.forEach((r, i) => expect(r).toBeCloseTo(expected[i], 1));
  });
});
