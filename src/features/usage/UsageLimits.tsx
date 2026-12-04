/** Live usage-limits footer for Claude and AGY. A provider shows once its CLI answers with a
 * reading or a real error; not installed or signed out hides it. One shown: a plain list. Two: the
 * Settings style. Never renders a number it lacks; "now" is ticked state, never read in render. */

import { useEffect, useId, useState } from "react";

import { useAppStore } from "../../app/store";
import { startAgyUsagePolling, useAgyUsageStore } from "./agyUsageStore";
import type { UsageFooterStyle } from "./usageFooterStyle";
import {
  describeUsageError,
  formatFetchedAt,
  formatPct,
  formatResetsAt,
  formatResetsShort,
  formatUsedPct,
  isExhausted,
  NO_AGENT_CLI,
  peakPct,
  usageTone,
  type UsageCli,
} from "./usageFormat";
import { startUsagePolling, useUsageStore } from "./usageStore";
import type { UsageErrorCode, UsageSnapshot, UsageWindow } from "./usageTypes";
import "./usage.css";

/** A circular-arrow refresh glyph; `src/components/icons.tsx` has none. */
function RefreshIcon(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M13.25 8a5.25 5.25 0 1 1-1.54-3.71"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M13.4 2.4v3.1h-3.1"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CaretIcon(): React.JSX.Element {
  return (
    <svg className="usage__caret" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
      <path
        d="M3.5 2l3 3-3 3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The accessible sentence behind the stale marker — asserted verbatim in tests. */
const STALE_LABEL = "Last refresh failed — showing the last good reading";

/** 30s: the coarsest tick that never leaves a stale minute on screen. Independent of the poll
 * cadences, so the display keeps ticking while fetches fail and the stores back off. */
const CLOCK_TICK_MS = 30_000;

/** A Summary line opens by itself from this use on: the danger band, where the detail matters. */
const AUTO_OPEN_PCT = 90;

type ProviderId = UsageCli;

interface Provider {
  id: ProviderId;
  name: string;
  snapshot: UsageSnapshot | null;
  error: UsageErrorCode | null;
}

/** Errors that mean "this agent is not set up here": its section is hidden, never shown broken,
 * even over an older reading (it was uninstalled or signed out since). */
const ABSENT: readonly UsageErrorCode[] = ["cli-missing", "not-signed-in"];

/** A provider on screen: it has a reading, or (none yet) the error that explains why. */
type ShownProvider = Omit<Provider, "snapshot" | "error"> &
  (
    | { snapshot: UsageSnapshot; error: UsageErrorCode | null }
    | { snapshot: null; error: UsageErrorCode }
  );

function isShown(p: Provider): p is ShownProvider {
  if (p.error !== null && ABSENT.includes(p.error)) return false;
  return p.snapshot !== null || p.error !== null;
}

function isPending(p: Provider): boolean {
  return p.snapshot === null && p.error === null;
}

function isStale(p: Provider): boolean {
  return p.snapshot !== null && p.error !== null;
}

/** With nothing to show: a signed-out CLI's sentence (it is installed, so that is the fix), else
 * "neither CLI was found". */
function nothingShownSentence(providers: readonly Provider[]): string {
  const signedOut = providers.find((p) => p.error === "not-signed-in");
  return signedOut ? describeUsageError("not-signed-in", signedOut.id) : NO_AGENT_CLI;
}

/** The open reset tooltip as `<provider>:<window key>`, so two can never be open at once. */
interface TipState {
  openKey: string | null;
  setOpenKey: (key: string | null) => void;
}

interface RowProps extends TipState {
  provider: Provider;
  window: UsageWindow;
  nowMs: number;
  /** Bars layout: a thin fill under the row. */
  bar: boolean;
  /** Name the provider in the chip's accessible name (two providers on screen). */
  named: boolean;
}

function WindowRow({ provider, window: w, nowMs, bar, named, openKey, setOpenKey }: RowProps) {
  const tipKey = `${provider.id}:${w.key}`;
  const used = formatUsedPct(w.usedPct);
  const tone = usageTone(w.usedPct);
  // "" when the CLI gave no reset time: then the chip gets no tooltip AND no tab stop.
  const resetText = formatResetsAt(w.resetsAtMs, nowMs);
  const tipId = `usage-reset-${provider.id}-${w.key}`;
  const tipOpen = resetText !== "" && openKey === tipKey;
  const shortReset = isExhausted(w.usedPct) ? formatResetsShort(w.resetsAtMs, nowMs) : "";

  return (
    <li
      className={bar ? "usage__row usage__row--bar" : "usage__row"}
      data-testid="usage-row"
      data-usage-key={w.key}
      data-provider={provider.id}
    >
      <span className="usage__label">{w.label}</span>
      {shortReset !== "" ? (
        <span className="usage__resets" data-testid="usage-resets">
          {shortReset}
        </span>
      ) : null}
      <span
        className="usage__chip"
        data-tone={tone}
        data-testid="usage-chip"
        // The chip shows only "22%"; its name keeps "used", which a bare number lacks.
        aria-label={`${named ? `${provider.name} ` : ""}${w.label}: ${used}`}
        aria-describedby={tipOpen ? tipId : undefined}
        tabIndex={resetText === "" ? undefined : 0}
        onMouseEnter={() => setOpenKey(tipKey)}
        onMouseLeave={() => setOpenKey(null)}
        onFocus={() => setOpenKey(tipKey)}
        onBlur={() => setOpenKey(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpenKey(null);
        }}
      >
        {formatPct(w.usedPct)}
      </span>
      {bar ? (
        <span className="usage__bar" aria-hidden="true" data-testid="usage-bar">
          <span
            className="usage__bar-fill"
            data-tone={tone}
            style={{ width: formatPct(w.usedPct) }}
          />
        </span>
      ) : null}
      {tipOpen ? (
        <span className="usage__tip" id={tipId} role="tooltip" data-testid="usage-tip">
          {resetText}
        </span>
      ) : null}
    </li>
  );
}

interface BodyProps extends TipState {
  provider: ShownProvider;
  nowMs: number;
  bar: boolean;
  named: boolean;
  /** Extra class for the list (the nested Summary detail). */
  listClass?: string;
  listId?: string;
}

/** One provider's rows, or its error sentence when it has no reading yet. */
function ProviderBody({ provider, listClass, listId, ...rest }: BodyProps): React.JSX.Element {
  if (provider.snapshot === null) {
    // `role="status"` so a fetch that fails after mount is announced once, politely.
    return (
      <p className="usage__error" role="status" data-testid="usage-error">
        {describeUsageError(provider.error, provider.id)}
      </p>
    );
  }
  return (
    <ul className={listClass ? `usage__rows ${listClass}` : "usage__rows"} id={listId}>
      {provider.snapshot.windows.map((w) => (
        <WindowRow key={w.key} provider={provider} window={w} {...rest} />
      ))}
    </ul>
  );
}

function ProviderDot({ id }: { id: ProviderId }): React.JSX.Element {
  return <span className="usage__dot" data-provider={id} aria-hidden="true" />;
}

function groupClass(p: Provider): string {
  return isStale(p) ? "usage__group usage__group--stale" : "usage__group";
}

interface LayoutProps extends TipState {
  shown: readonly ShownProvider[];
  nowMs: number;
}

/** Stacked and Bars: a headed section per provider. */
function GroupsLayout({ shown, bar, ...rest }: LayoutProps & { bar: boolean }) {
  return (
    <>
      {shown.map((p) => (
        <div
          key={p.id}
          className={groupClass(p)}
          role="group"
          aria-label={p.name}
          data-testid="usage-provider"
          data-provider={p.id}
        >
          <div className="usage__group-head">
            <ProviderDot id={p.id} />
            {p.name}
          </div>
          <ProviderBody provider={p} bar={bar} named {...rest} />
        </div>
      ))}
    </>
  );
}

/** Tabs: one provider at a time; each tab shows its provider's peak, so a full limit on the other
 * tab stays visible. Arrow keys move between tabs (the WAI-ARIA tabs pattern). */
function TabsLayout({ shown, ...rest }: LayoutProps) {
  const baseId = useId();
  const [picked, setPicked] = useState<ProviderId>(shown[0].id);
  const selected = shown[Math.max(0, shown.findIndex((p) => p.id === picked))];
  const tabId = (id: ProviderId) => `${baseId}-tab-${id}`;
  const panelId = `${baseId}-panel`;

  const select = (id: ProviderId, focus: boolean) => {
    setPicked(id);
    if (focus) document.getElementById(tabId(id))?.focus();
  };

  return (
    <>
      <div className="usage__tabs" role="tablist" aria-label="Usage by agent">
        {shown.map((p, i) => {
          const peak = p.snapshot ? peakPct(p.snapshot.windows) : null;
          const on = p.id === selected.id;
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              id={tabId(p.id)}
              className="usage__tab"
              aria-selected={on}
              aria-controls={panelId}
              tabIndex={on ? 0 : -1}
              data-testid="usage-tab"
              data-provider={p.id}
              onClick={() => select(p.id, false)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const step = e.key === "ArrowRight" ? 1 : -1;
                select(shown[(i + step + shown.length) % shown.length].id, true);
              }}
            >
              <ProviderDot id={p.id} />
              <span className="usage__tab-name">{p.name}</span>
              {peak === null ? null : (
                <span className="usage__tab-peak" data-tone={usageTone(peak)}>
                  {formatPct(peak)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={panelId}
        aria-labelledby={tabId(selected.id)}
        className={groupClass(selected)}
        data-testid="usage-provider"
        data-provider={selected.id}
      >
        <ProviderBody provider={selected} bar={false} named {...rest} />
      </div>
    </>
  );
}

/** "5h 22%" and "wk 20%": each period's peak. A provider whose keys name neither period gets one
 * chip with its overall peak. */
function periodChips(windows: readonly UsageWindow[]): { label: string; pct: number }[] {
  const chips: { label: string; pct: number }[] = [];
  const fiveHour = peakPct(windows, "5h");
  const week = peakPct(windows, "week");
  if (fiveHour !== null) chips.push({ label: "5h", pct: fiveHour });
  if (week !== null) chips.push({ label: "wk", pct: week });
  const overall = peakPct(windows);
  if (chips.length === 0 && overall !== null) chips.push({ label: "", pct: overall });
  return chips;
}

/** Summary (the default): one line per provider that opens to its rows. A provider with a limit
 * in the danger band opens by itself, until the user toggles it. */
function SummaryLayout({ shown, ...rest }: LayoutProps) {
  const baseId = useId();
  const [toggled, setToggled] = useState<Partial<Record<ProviderId, boolean>>>({});

  return (
    <>
      {shown.map((p) => {
        if (p.snapshot === null) {
          return (
            <div key={p.id} className={groupClass(p)} data-testid="usage-provider" data-provider={p.id}>
              <div className="usage__group-head">
                <ProviderDot id={p.id} />
                {p.name}
              </div>
              <ProviderBody provider={p} bar={false} named {...rest} />
            </div>
          );
        }
        const windows = p.snapshot.windows;
        const open = toggled[p.id] ?? (peakPct(windows) ?? 0) >= AUTO_OPEN_PCT;
        const chips = periodChips(windows);
        const listId = `${baseId}-${p.id}`;
        const spoken = chips
          .map((c) => `${c.label === "wk" ? "week" : c.label} ${formatUsedPct(c.pct)}`.trim())
          .join(", ");
        return (
          <div key={p.id} className={groupClass(p)} data-testid="usage-provider" data-provider={p.id}>
            <button
              type="button"
              className="usage__summary"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              aria-label={`${p.name} usage: ${spoken}`}
              data-testid="usage-summary"
              onClick={() => setToggled((t) => ({ ...t, [p.id]: !open }))}
            >
              <CaretIcon />
              <ProviderDot id={p.id} />
              <span className="usage__summary-name">{p.name}</span>
              {chips.map((c) => (
                <span
                  key={c.label}
                  className="usage__chip usage__chip--period"
                  data-tone={usageTone(c.pct)}
                  data-testid="usage-period-chip"
                >
                  {c.label === "" ? null : <span className="usage__period">{c.label}</span>}
                  {formatPct(c.pct)}
                </span>
              ))}
            </button>
            {open ? (
              <ProviderBody
                provider={p}
                bar={false}
                named
                listClass="usage__rows--nested"
                listId={listId}
                {...rest}
              />
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function BothLayout({ style, ...props }: LayoutProps & { style: UsageFooterStyle }) {
  switch (style) {
    case "stacked":
      return <GroupsLayout {...props} bar={false} />;
    case "bars":
      return <GroupsLayout {...props} bar />;
    case "tabs":
      return <TabsLayout {...props} />;
    case "summary":
      return <SummaryLayout {...props} />;
  }
}

export function UsageLimits(): React.JSX.Element {
  const claudeSnapshot = useUsageStore((s) => s.snapshot);
  const claudeError = useUsageStore((s) => s.error);
  const claudeLoading = useUsageStore((s) => s.loading);
  const refreshClaude = useUsageStore((s) => s.refresh);
  const agySnapshot = useAgyUsageStore((s) => s.snapshot);
  const agyError = useAgyUsageStore((s) => s.error);
  const agyLoading = useAgyUsageStore((s) => s.loading);
  const refreshAgy = useAgyUsageStore((s) => s.refresh);
  const style = useAppStore((s) => s.usageFooterStyle);

  const [openKey, setOpenKey] = useState<string | null>(null);

  /** One shared "now" so rows never disagree: set at mount and by the tick, never in render. */
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Mount starts both data polls, unmount stops them; no fetch timer lives here.
  useEffect(() => startUsagePolling(), []);
  useEffect(() => startAgyUsagePolling(), []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  const providers: Provider[] = [
    { id: "claude", name: "Claude", snapshot: claudeSnapshot, error: claudeError },
    { id: "agy", name: "AGY", snapshot: agySnapshot, error: agyError },
  ];
  const shown = providers.filter(isShown);
  const single = shown.length === 1 ? shown[0] : null;
  const stale = shown.some(isStale);
  const loading = claudeLoading || agyLoading;
  // The oldest reading on screen: "Updated just now" must be true of every number shown.
  const fetchedAt = shown.reduce<number | null>((oldest, p) => {
    if (p.snapshot === null) return oldest;
    return oldest === null ? p.snapshot.fetchedAtMs : Math.min(oldest, p.snapshot.fetchedAtMs);
  }, null);
  const tip = { openKey, setOpenKey };

  let body: React.JSX.Element;
  if (shown.length === 0) {
    body = providers.some(isPending) ? (
      <p className="usage__placeholder" data-testid="usage-placeholder">
        Reading usage…
      </p>
    ) : (
      <p className="usage__error" role="status" data-testid="usage-error">
        {nothingShownSentence(providers)}
      </p>
    );
  } else if (single) {
    body = (
      <ProviderBody provider={single} nowMs={nowMs} bar={style === "bars"} named={false} {...tip} />
    );
  } else {
    body = <BothLayout style={style} shown={shown} nowMs={nowMs} {...tip} />;
  }

  return (
    <section
      className={single && stale ? "usage usage--stale" : "usage"}
      aria-label="Usage limits"
      data-testid="usage-panel"
      data-layout={shown.length > 1 ? style : "single"}
    >
      <div className="usage__header">
        <span className="usage__title">Usage</span>

        {fetchedAt === null ? null : stale ? (
          // role="img" + aria-label: the reliable way to give a text span a name
          // AT will actually announce (a bare aria-label on a generic role is not).
          <span
            className="usage__stale"
            role="img"
            aria-label={STALE_LABEL}
            data-testid="usage-stale"
          >
            stale
          </span>
        ) : (
          <span className="usage__updated" data-testid="usage-updated">
            {formatFetchedAt(fetchedAt, nowMs)}
          </span>
        )}

        <button
          type="button"
          className={loading ? "usage__refresh usage__refresh--busy" : "usage__refresh"}
          aria-label="Refresh usage limits"
          aria-busy={loading}
          disabled={loading}
          title="Refresh usage limits"
          data-testid="usage-refresh"
          onClick={() => {
            void refreshClaude();
            void refreshAgy();
          }}
        >
          <RefreshIcon />
        </button>
      </div>

      {body}
    </section>
  );
}
