/** How the usage footer lays out Claude and AGY together (Settings → Interface → Usage).
 * Persisted in `layout-prefs.json`; an unknown value reads as the default. With only one agent
 * detected every style drops its headers, tabs and summary line (Bars keeps its bars). */

export const USAGE_FOOTER_STYLES = ["summary", "stacked", "tabs", "bars"] as const;

export type UsageFooterStyle = (typeof USAGE_FOOTER_STYLES)[number];

export const DEFAULT_USAGE_FOOTER_STYLE: UsageFooterStyle = "summary";

export interface UsageFooterStyleOption {
  value: UsageFooterStyle;
  label: string;
  hint: string;
}

/** The choices Settings → Interface → Usage offers, in the order it lists them. */
export const USAGE_FOOTER_STYLE_OPTIONS: readonly UsageFooterStyleOption[] = [
  {
    value: "summary",
    label: "Summary",
    hint: "One line per agent; opens when a limit runs low.",
  },
  {
    value: "stacked",
    label: "Stacked",
    hint: "A section per agent, one row per limit.",
  },
  {
    value: "tabs",
    label: "Tabs",
    hint: "Switch between agents; each tab shows its peak.",
  },
  {
    value: "bars",
    label: "Bars",
    hint: "A thin bar under each limit.",
  },
];

/** A persisted value as this build understands it: a known style, else the default. */
export function parseUsageFooterStyle(value: unknown): UsageFooterStyle {
  return (USAGE_FOOTER_STYLES as readonly unknown[]).includes(value)
    ? (value as UsageFooterStyle)
    : DEFAULT_USAGE_FOOTER_STYLE;
}

/** The label Settings shows for a style (the options list every style, in the same order). */
export function usageFooterStyleLabel(style: UsageFooterStyle): string {
  return USAGE_FOOTER_STYLE_OPTIONS[USAGE_FOOTER_STYLES.indexOf(style)].label;
}
