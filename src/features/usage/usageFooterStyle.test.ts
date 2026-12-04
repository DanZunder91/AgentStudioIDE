import { describe, expect, it } from "vitest";

import {
  DEFAULT_USAGE_FOOTER_STYLE,
  parseUsageFooterStyle,
  USAGE_FOOTER_STYLE_OPTIONS,
  USAGE_FOOTER_STYLES,
  usageFooterStyleLabel,
} from "./usageFooterStyle";

describe("usageFooterStyle", () => {
  it("defaults to Summary", () => {
    expect(DEFAULT_USAGE_FOOTER_STYLE).toBe("summary");
    expect(usageFooterStyleLabel(DEFAULT_USAGE_FOOTER_STYLE)).toBe("Summary");
  });

  it("offers every style exactly once, in the order Settings lists them", () => {
    expect(USAGE_FOOTER_STYLE_OPTIONS.map((o) => o.value)).toEqual([...USAGE_FOOTER_STYLES]);
    expect(USAGE_FOOTER_STYLE_OPTIONS.map((o) => o.label)).toEqual([
      "Summary",
      "Stacked",
      "Tabs",
      "Bars",
    ]);
    for (const option of USAGE_FOOTER_STYLE_OPTIONS) {
      expect(option.hint.length).toBeGreaterThan(0);
      expect(usageFooterStyleLabel(option.value)).toBe(option.label);
    }
  });

  it("parses each known style as itself", () => {
    for (const style of USAGE_FOOTER_STYLES) expect(parseUsageFooterStyle(style)).toBe(style);
  });

  it("parses anything else as the default", () => {
    for (const value of [undefined, null, "", "SUMMARY", "matrix", 3, {}, ["tabs"]]) {
      expect(parseUsageFooterStyle(value), JSON.stringify(value)).toBe("summary");
    }
  });
});
