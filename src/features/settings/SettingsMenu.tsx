/** Titlebar gear popover with local open state (a lightweight menu, not a store overlay); owns its
 * keyboard and click-away. "Interface" is a page of sub-pages (Project groups, Usage), so the menu
 * stays short as appearance options are added. */

import { useEffect, useRef, useState } from "react";

import { useAppStore } from "../../app/store";
import {
  DEFAULT_RAIL_GROUP_STYLE,
  RAIL_GROUP_STYLE_OPTIONS,
  railGroupStyleLabel,
  type RailGroupStyle,
} from "../fleet/railGroupStyle";
import { RuntimeIcon } from "../fleet/RuntimeIcon";
import { AGENT_RUNTIMES, runtimeLabel } from "../fleet/runtimes";
import {
  DEFAULT_USAGE_FOOTER_STYLE,
  USAGE_FOOTER_STYLE_OPTIONS,
  usageFooterStyleLabel,
} from "../usage/usageFooterStyle";
import { ClaudeMcpItem } from "./ClaudeMcpItem";
import { ResetConnectionsItem } from "./ResetConnectionsItem";
import { UsageFooterPreview } from "./UsageFooterPreview";
import "./settings.css";

type Page = "main" | "interface" | "groups" | "usage";

/** Where focus lands after a page change: the new page's Back button going in, the item that
 * opened the page coming back out. */
type FocusTarget = "back" | "interface" | "groups" | "usage";

/** A sub-page's heading: Back (to `backLabel`) and the page title. */
function PageHead({
  title,
  backLabel,
  buttonRef,
  onBack,
}: {
  title: string;
  backLabel: string;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  onBack: () => void;
}): React.JSX.Element {
  return (
    <div className="settings-menu__page-head">
      <button
        type="button"
        ref={buttonRef}
        className="settings-menu__back"
        aria-label={backLabel}
        data-testid="settings-back"
        onClick={onBack}
      >
        <span aria-hidden="true">‹</span>
      </button>
      <span className="settings-menu__title">{title}</span>
    </div>
  );
}

/** A drawing of each project style, so the choice is made by eye; `currentColor` strokes. */
function RailGroupPreview({ style }: { style: RailGroupStyle }): React.JSX.Element {
  const line = (y: number, x = 9) => (
    <rect x={x} y={y} width={30 - x} height="2" rx="1" fill="currentColor" opacity="0.45" />
  );
  return (
    <svg
      className="settings-menu__preview"
      width="36"
      height="28"
      viewBox="0 0 36 28"
      aria-hidden="true"
    >
      {style === "card" && (
        <>
          <rect x="2.5" y="2.5" width="31" height="23" rx="4" fill="none" stroke="currentColor" opacity="0.7" />
          <path d="M3 9.5h30" stroke="currentColor" opacity="0.35" />
          <rect x="6" y="5" width="12" height="2" rx="1" fill="currentColor" />
          {line(14, 7)}
          {line(19, 7)}
        </>
      )}
      {style === "well" && (
        <>
          <rect x="3" y="3" width="12" height="2" rx="1" fill="currentColor" />
          <rect x="2" y="8" width="32" height="18" rx="4" fill="currentColor" opacity="0.18" />
          {line(13, 6)}
          {line(19, 6)}
        </>
      )}
      {style === "divider" && (
        <>
          <rect x="2" y="3" width="10" height="2" rx="1" fill="currentColor" />
          <path d="M14 4h20" stroke="currentColor" opacity="0.5" />
          {line(11, 6)}
          {line(17, 6)}
          {line(23, 6)}
        </>
      )}
      {style === "pinned" && (
        <>
          <rect x="2" y="2" width="32" height="8" rx="2.5" fill="currentColor" opacity="0.35" />
          <rect x="5" y="5" width="12" height="2" rx="1" fill="currentColor" />
          {line(15, 7)}
          {line(21, 7)}
        </>
      )}
    </svg>
  );
}

/** A small gear icon (inherits `currentColor`), sized to match the titlebar cluster. */
function GearIcon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.55 1.55M17.55 17.55l1.55 1.55M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.55-1.55M17.55 6.45l1.55-1.55"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SettingsMenu(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>("main");
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Focus follows the page change, so a keyboard user lands on the page they opened
  // (its Back button) and back on the item they came from.
  const backRef = useRef<HTMLButtonElement | null>(null);
  const interfaceItemRef = useRef<HTMLButtonElement | null>(null);
  const groupsItemRef = useRef<HTMLButtonElement | null>(null);
  const usageItemRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);

  const focusFollowsAgent = useAppStore((s) => s.focusFollowsAgent);
  const defaultAgentRuntime = useAppStore((s) => s.defaultAgentRuntime);
  // Config bundles: the two store actions in this menu. Selected narrowly (not the whole actions object)
  // so a change elsewhere in the portability slice cannot re-render the titlebar.
  const openPortabilityDialog = useAppStore((s) => s.portabilityActions.openPortabilityDialog);
  const setFocusFollowsAgent = useAppStore(
    (s) => s.workspaceActions.setFocusFollowsAgent,
  );
  const focusFollowsFilesOnly = useAppStore((s) => s.focusFollowsFilesOnly);
  const setFocusFollowsFilesOnly = useAppStore(
    (s) => s.workspaceActions.setFocusFollowsFilesOnly,
  );
  const newViewPerFolder = useAppStore((s) => s.newViewPerFolder);
  const setNewViewPerFolder = useAppStore((s) => s.workspaceActions.setNewViewPerFolder);
  const setDefaultAgentRuntime = useAppStore(
    (s) => s.workspaceActions.setDefaultAgentRuntime,
  );
  const alwaysUseDefaultAgent = useAppStore((s) => s.alwaysUseDefaultAgent);
  const setAlwaysUseDefaultAgent = useAppStore(
    (s) => s.workspaceActions.setAlwaysUseDefaultAgent,
  );
  const railGroupStyle = useAppStore((s) => s.railGroupStyle);
  const setRailGroupStyle = useAppStore((s) => s.workspaceActions.setRailGroupStyle);
  const usageFooterStyle = useAppStore((s) => s.usageFooterStyle);
  const setUsageFooterStyle = useAppStore((s) => s.workspaceActions.setUsageFooterStyle);

  const goTo = (next: Page, focus: FocusTarget) => {
    pendingFocus.current = focus;
    setPage(next);
  };
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const ref = {
      back: backRef,
      interface: interfaceItemRef,
      groups: groupsItemRef,
      usage: usageItemRef,
    }[target];
    ref.current?.focus();
  }, [page]);

  // Close on Esc or a click outside the menu. Installed only while open, so a
  // closed menu adds no listeners.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  return (
    <div className="settings-menu" ref={rootRef}>
      <button
        type="button"
        className="titlebar__icon-btn settings-menu__trigger"
        aria-label="Settings"
        title="Settings"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          // Every opening starts on the first page.
          setPage("main");
        }}
      >
        <GearIcon />
      </button>

      {open && page === "interface" && (
        <div
          className="settings-menu__popover"
          role="menu"
          aria-label="Interface settings"
          data-testid="settings-popover"
        >
          <PageHead
            title="Interface"
            backLabel="Back to settings"
            buttonRef={backRef}
            onBack={() => goTo("main", "interface")}
          />
          <div className="settings-menu__section">
            <button
              type="button"
              ref={groupsItemRef}
              role="menuitem"
              aria-haspopup="true"
              className="settings-menu__item settings-menu__item--nav"
              data-testid="settings-project-groups"
              onClick={() => goTo("groups", "back")}
            >
              <span className="settings-menu__label-text">Project groups</span>
              <span className="settings-menu__hint">{railGroupStyleLabel(railGroupStyle)}</span>
              <span className="settings-menu__chevron" aria-hidden="true">
                ›
              </span>
            </button>
            <button
              type="button"
              ref={usageItemRef}
              role="menuitem"
              aria-haspopup="true"
              className="settings-menu__item settings-menu__item--nav"
              data-testid="settings-usage"
              onClick={() => goTo("usage", "back")}
            >
              <span className="settings-menu__label-text">Usage</span>
              <span className="settings-menu__hint">{usageFooterStyleLabel(usageFooterStyle)}</span>
              <span className="settings-menu__chevron" aria-hidden="true">
                ›
              </span>
            </button>
          </div>
        </div>
      )}

      {open && page === "groups" && (
        <div
          className="settings-menu__popover"
          role="menu"
          aria-label="Project groups settings"
          data-testid="settings-popover"
        >
          <PageHead
            title="Project groups"
            backLabel="Back to Interface"
            buttonRef={backRef}
            onBack={() => goTo("interface", "groups")}
          />

          <div
            className="settings-menu__section"
            role="group"
            aria-labelledby="settings-rail-groups-label"
          >
            <span className="settings-menu__section-label" id="settings-rail-groups-label">
              Project groups in the agent rail
            </span>
            {RAIL_GROUP_STYLE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={railGroupStyle === option.value}
                className="settings-menu__choice"
                data-testid={`rail-group-style-${option.value}`}
                onClick={() => setRailGroupStyle(option.value)}
              >
                <RailGroupPreview style={option.value} />
                <span className="settings-menu__choice-text">
                  <span className="settings-menu__label-text">
                    {option.label}
                    {option.value === DEFAULT_RAIL_GROUP_STYLE && (
                      <span className="settings-menu__default"> · default</span>
                    )}
                  </span>
                  <span className="settings-menu__hint">{option.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {open && page === "usage" && (
        <div
          className="settings-menu__popover"
          role="menu"
          aria-label="Usage settings"
          data-testid="settings-popover"
        >
          <PageHead
            title="Usage"
            backLabel="Back to Interface"
            buttonRef={backRef}
            onBack={() => goTo("interface", "usage")}
          />

          <div
            className="settings-menu__section"
            role="group"
            aria-labelledby="settings-usage-footer-label"
          >
            <span className="settings-menu__section-label" id="settings-usage-footer-label">
              Usage footer · Claude + AGY
            </span>
            {USAGE_FOOTER_STYLE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={usageFooterStyle === option.value}
                className="settings-menu__choice"
                data-testid={`usage-footer-style-${option.value}`}
                onClick={() => setUsageFooterStyle(option.value)}
              >
                <UsageFooterPreview style={option.value} />
                <span className="settings-menu__choice-text">
                  <span className="settings-menu__label-text">
                    {option.label}
                    {option.value === DEFAULT_USAGE_FOOTER_STYLE && (
                      <span className="settings-menu__default"> · default</span>
                    )}
                  </span>
                  <span className="settings-menu__hint">{option.hint}</span>
                </span>
              </button>
            ))}
            <span className="settings-menu__hint settings-menu__footnote">
              One agent installed: no headers, tabs or summary line.
            </span>
          </div>
        </div>
      )}

      {open && page === "main" && (
        <div
          className="settings-menu__popover"
          role="menu"
          aria-label="Settings menu"
          data-testid="settings-popover"
        >
          <button
            type="button"
            ref={interfaceItemRef}
            role="menuitem"
            aria-haspopup="true"
            className="settings-menu__item settings-menu__item--nav"
            data-testid="settings-interface"
            onClick={() => goTo("interface", "back")}
          >
            <span className="settings-menu__label-text">Interface</span>
            <span className="settings-menu__hint">
              <span className="settings-menu__hint-line">
                Project groups: {railGroupStyleLabel(railGroupStyle)}
              </span>
              <span className="settings-menu__hint-line">
                Usage: {usageFooterStyleLabel(usageFooterStyle)}
              </span>
            </span>
            <span className="settings-menu__chevron" aria-hidden="true">
              ›
            </span>
          </button>
          <div className="settings-menu__separator" role="separator" />

          <div className="settings-menu__row">
            <label className="settings-menu__label" htmlFor="focus-follows-agent">
              <span className="settings-menu__label-text">Focus follows agent</span>
              <span className="settings-menu__hint">
                Selecting an agent collapses other folders and reveals its own.
              </span>
            </label>
            <button
              type="button"
              id="focus-follows-agent"
              role="switch"
              aria-checked={focusFollowsAgent}
              className="settings-menu__switch"
              onClick={() => setFocusFollowsAgent(!focusFollowsAgent)}
            >
              <span className="settings-menu__switch-knob" aria-hidden="true" />
            </button>
          </div>
          {/* Always rendered, so turning the follow on or off never moves the rows below it;
              while the follow is off it is disabled and dimmed. */}
          <div
            className={`settings-menu__row settings-menu__row--sub${
              focusFollowsAgent ? "" : " settings-menu__row--disabled"
            }`}
          >
            <label className="settings-menu__label" htmlFor="focus-follows-files-only">
              <span className="settings-menu__label-text">Don&rsquo;t collapse other agents</span>
              <span className="settings-menu__hint">
                Only the Files tree collapses other folders and follows the agent&rsquo;s.
              </span>
            </label>
            <button
              type="button"
              id="focus-follows-files-only"
              role="switch"
              aria-checked={focusFollowsFilesOnly}
              disabled={!focusFollowsAgent}
              className="settings-menu__switch"
              data-testid="settings-focus-follows-files-only"
              onClick={() => setFocusFollowsFilesOnly(!focusFollowsFilesOnly)}
            >
              <span className="settings-menu__switch-knob" aria-hidden="true" />
            </button>
          </div>

          <div className="settings-menu__separator" role="separator" />
          <div className="settings-menu__row">
            <label className="settings-menu__label" htmlFor="new-view-per-folder">
              <span className="settings-menu__label-text">New view for each imported folder</span>
              <span className="settings-menu__hint">
                Opening a project folder gives it its own view, named after the folder.
              </span>
            </label>
            <button
              type="button"
              id="new-view-per-folder"
              role="switch"
              aria-checked={newViewPerFolder}
              className="settings-menu__switch"
              data-testid="settings-new-view-per-folder"
              onClick={() => setNewViewPerFolder(!newViewPerFolder)}
            >
              <span className="settings-menu__switch-knob" aria-hidden="true" />
            </button>
          </div>

          <div className="settings-menu__separator" role="separator" />
          <div className="settings-menu__group">
            <span className="settings-menu__label-text">Default agent</span>
            <span className="settings-menu__hint">Used by quick-launch (⚡).</span>
            <div
              className="settings-menu__segmented"
              role="radiogroup"
              aria-label="Default agent"
              data-testid="settings-default-runtime"
            >
              {AGENT_RUNTIMES.map((rt) => (
                <button
                  key={rt.id}
                  type="button"
                  role="radio"
                  aria-checked={defaultAgentRuntime === rt.id}
                  className="settings-menu__segment"
                  data-runtime={rt.id}
                  onClick={() => setDefaultAgentRuntime(rt.id)}
                >
                  <RuntimeIcon runtime={rt.id} size={13} />
                  <span>{rt.label}</span>
                </button>
              ))}
            </div>
            <div className="settings-menu__row settings-menu__row--sub">
              <label className="settings-menu__label" htmlFor="always-use-default-agent">
                <span className="settings-menu__label-text">
                  Don&rsquo;t ask, always use {runtimeLabel(defaultAgentRuntime)}
                </span>
                <span className="settings-menu__hint">
                  The + buttons skip the Claude / AGY menu.
                </span>
              </label>
              <button
                type="button"
                id="always-use-default-agent"
                role="switch"
                aria-checked={alwaysUseDefaultAgent}
                className="settings-menu__switch"
                data-testid="settings-always-default-agent"
                onClick={() => setAlwaysUseDefaultAgent(!alwaysUseDefaultAgent)}
              >
                <span className="settings-menu__switch-knob" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Share-a-config: the titlebar is full and `menu.rs` is macOS-only. A click closes the
              popover on purpose: both open a modal, and a menu behind one fights for focus. */}
          <div className="settings-menu__separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="settings-menu__item"
            data-testid="settings-export-config"
            onClick={() => {
              setOpen(false);
              openPortabilityDialog("export");
            }}
          >
            <span className="settings-menu__label-text">Export configuration…</span>
            <span className="settings-menu__hint">
              Share your database connections and API requests as a JSON file.
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="settings-menu__item"
            data-testid="settings-import-config"
            onClick={() => {
              setOpen(false);
              openPortabilityDialog("import");
            }}
          >
            <span className="settings-menu__label-text">Import configuration…</span>
            <span className="settings-menu__hint">
              Review a colleague&rsquo;s file before anything is added.
            </span>
          </button>

          <div className="settings-menu__separator" role="separator" />
          <ResetConnectionsItem />

          {/* ── Agent Studio's tools in Claude Code ─────────────────────────────
              The menu's way to `agent-studio mcp install|uninstall`. It asks Claude Code
              for the status when it mounts, i.e. when this popover opens. */}
          <div className="settings-menu__separator" role="separator" />
          <ClaudeMcpItem />
        </div>
      )}
    </div>
  );
}
