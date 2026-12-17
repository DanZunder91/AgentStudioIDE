/** `layoutPrefsIpc` is mocked so clicking the switch never reaches Tauri. */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const layoutPrefsIpc = vi.hoisted(() => ({
  loadLayoutPrefs: vi.fn().mockResolvedValue({
    folderOrder: [],
    collapsedFolders: [],
    collapsedRoots: [],
    focusFollowsAgent: false,
  }),
  saveLayoutPrefs: vi.fn().mockResolvedValue(undefined),
  EMPTY_LAYOUT_PREFS: {
    folderOrder: [],
    collapsedFolders: [],
    collapsedRoots: [],
    focusFollowsAgent: false,
  },
}));
vi.mock("../../app/layoutPrefsIpc", () => layoutPrefsIpc);

// "Add Agent Studio to Claude Code" asks Claude Code for its status when the popover opens. Left
// pending here so no test in this file reaches Tauri; ClaudeMcpItem.test.tsx covers the answers.
const claudeMcpIpc = vi.hoisted(() => ({
  claudeMcpStatus: vi.fn(),
  claudeMcpInstall: vi.fn(),
  claudeMcpUninstall: vi.fn(),
}));
vi.mock("./claudeMcpIpc", () => claudeMcpIpc);

import { useAppStore } from "../../app/store";
import { resetStore } from "../../test/store-harness";
import { forgetClaudeMcpRuns } from "./claudeMcpRuns";
import { SettingsMenu } from "./SettingsMenu";

const popover = () => screen.queryByTestId("settings-popover");
const trigger = () => screen.getByLabelText("Settings");
const switchEl = () => screen.getByRole("switch", { name: /Focus follows agent/ });
const alwaysSwitch = () => screen.getByTestId("settings-always-default-agent");
const filesOnlySwitch = () => screen.getByTestId("settings-focus-follows-files-only");
const newViewSwitch = () => screen.getByTestId("settings-new-view-per-folder");

beforeEach(() => {
  resetStore();
  useAppStore.setState((s) => {
    s.focusFollowsAgent = false;
    s.focusFollowsFilesOnly = false;
    s.newViewPerFolder = false;
    s.railGroupStyle = "card";
  });
  layoutPrefsIpc.saveLayoutPrefs.mockClear();
  forgetClaudeMcpRuns();
  claudeMcpIpc.claudeMcpStatus.mockReset().mockReturnValue(new Promise(() => {}));
});
afterEach(cleanup);

describe("SettingsMenu", () => {
  it("renders the gear closed by default", () => {
    render(<SettingsMenu />);
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(popover()).toBeNull();
  });

  it("opens on click and closes on a second click (toggle)", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(popover()).toBeInTheDocument();
    expect(trigger()).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(trigger());
    expect(popover()).toBeNull();
  });

  it("offers Reset network connections on the first page", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(screen.getByRole("menuitem", { name: /^Reset network connections/ })).toBeEnabled();
  });

  it("closes on Escape", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(popover()).toBeNull();
  });

  it("ignores non-Escape keys while open", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    fireEvent.keyDown(window, { key: "a" });
    expect(popover()).toBeInTheDocument(); // still open
  });

  it("closes on an outside click", () => {
    render(
      <div>
        <span data-testid="outside">elsewhere</span>
        <SettingsMenu />
      </div>,
    );
    fireEvent.click(trigger());
    expect(popover()).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId("outside"));
    expect(popover()).toBeNull();
  });

  it("stays open on a click INSIDE the popover", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    fireEvent.mouseDown(screen.getByText("Focus follows agent"));
    expect(popover()).toBeInTheDocument();
  });

  it("reflects the store's focusFollowsAgent (off → aria-checked=false)", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(switchEl()).toHaveAttribute("aria-checked", "false");
  });

  it("reflects the store's focusFollowsAgent (on → aria-checked=true)", () => {
    useAppStore.setState((s) => {
      s.focusFollowsAgent = true;
    });
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(switchEl()).toHaveAttribute("aria-checked", "true");
  });

  it("clicking the switch flips the store on, then off", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    fireEvent.click(switchEl());
    expect(useAppStore.getState().focusFollowsAgent).toBe(true);
    expect(switchEl()).toHaveAttribute("aria-checked", "true");

    fireEvent.click(switchEl());
    expect(useAppStore.getState().focusFollowsAgent).toBe(false);
    expect(switchEl()).toHaveAttribute("aria-checked", "false");
  });

  it("shows the one-line helper description", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(
      screen.getByText(/collapses other folders and reveals its own/i),
    ).toBeInTheDocument();
  });

  /* ── Focus follows agent → "Don't collapse other agents" ──────────────────── */

  it("renders 'Don't collapse other agents' under the follow, its aria-checked tracking the store both ways", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    expect(filesOnlySwitch()).toHaveAttribute("role", "switch");
    expect(screen.getByText("Don’t collapse other agents")).toBeInTheDocument();
    expect(
      screen.getByText("Only the Files tree collapses other folders and follows the agent’s."),
    ).toBeInTheDocument();
    expect(filesOnlySwitch()).toHaveAttribute("aria-checked", "false");

    act(() => {
      useAppStore.setState((s) => {
        s.focusFollowsFilesOnly = true;
      });
    });
    expect(filesOnlySwitch()).toHaveAttribute("aria-checked", "true");

    act(() => {
      useAppStore.setState((s) => {
        s.focusFollowsFilesOnly = false;
      });
    });
    expect(filesOnlySwitch()).toHaveAttribute("aria-checked", "false");
  });

  it("is disabled and dimmed while the follow is off, and a click there changes nothing", () => {
    useAppStore.setState((s) => {
      s.focusFollowsFilesOnly = true;
    });
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    expect(filesOnlySwitch()).toBeDisabled();
    expect(filesOnlySwitch().closest(".settings-menu__row")).toHaveClass("settings-menu__row--disabled");

    fireEvent.click(filesOnlySwitch());
    fireEvent.click(screen.getByText("Don’t collapse other agents"));

    expect(useAppStore.getState().focusFollowsFilesOnly).toBe(true);
    expect(filesOnlySwitch()).toHaveAttribute("aria-checked", "true");
    expect(layoutPrefsIpc.saveLayoutPrefs).not.toHaveBeenCalled();
  });

  it("🔴 with the follow on it is enabled, and a click turns it on, then off, persisting each", () => {
    useAppStore.setState((s) => {
      s.focusFollowsAgent = true;
    });
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    expect(filesOnlySwitch()).toBeEnabled();
    expect(filesOnlySwitch().closest(".settings-menu__row")).not.toHaveClass(
      "settings-menu__row--disabled",
    );

    fireEvent.click(filesOnlySwitch());
    expect(useAppStore.getState().focusFollowsFilesOnly).toBe(true);
    expect(filesOnlySwitch()).toHaveAttribute("aria-checked", "true");
    expect(layoutPrefsIpc.saveLayoutPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ focusFollowsFilesOnly: true }),
    );

    fireEvent.click(filesOnlySwitch());
    expect(useAppStore.getState().focusFollowsFilesOnly).toBe(false);
    expect(filesOnlySwitch()).toHaveAttribute("aria-checked", "false");
    expect(layoutPrefsIpc.saveLayoutPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ focusFollowsFilesOnly: false }),
    );
  });

  it("its label names the switch, apart from the follow's own", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    const sub = screen.getByRole("switch", { name: /Don’t collapse other agents/ });
    expect(sub).toBe(filesOnlySwitch());
    expect(sub).not.toBe(switchEl());
  });

  it("stays in place as the follow toggles: only its enabled state follows the master", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    const sub = filesOnlySwitch();
    expect(sub).toBeDisabled();

    fireEvent.click(switchEl());
    expect(filesOnlySwitch()).toBe(sub);
    expect(sub).toBeEnabled();

    fireEvent.click(switchEl());
    expect(filesOnlySwitch()).toBe(sub);
    expect(sub).toBeDisabled();
  });

  /* ── New view for each imported folder ────────────────────────────────────── */

  it("renders 'New view for each imported folder' with its hint, off by default", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    expect(newViewSwitch()).toHaveAttribute("role", "switch");
    expect(newViewSwitch()).toHaveAttribute("id", "new-view-per-folder");
    expect(screen.getByText("New view for each imported folder")).toBeInTheDocument();
    expect(
      screen.getByText("Opening a project folder gives it its own view, named after the folder."),
    ).toBeInTheDocument();
    expect(newViewSwitch()).toHaveAttribute("aria-checked", "false");
    // Always enabled and a top-level row: it depends on no other setting.
    expect(newViewSwitch()).toBeEnabled();
    const row = newViewSwitch().closest(".settings-menu__row");
    expect(row).not.toHaveClass("settings-menu__row--sub");
    expect(row).not.toHaveClass("settings-menu__row--disabled");
  });

  it("its aria-checked tracks the store both ways", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    act(() => {
      useAppStore.setState((s) => {
        s.newViewPerFolder = true;
      });
    });
    expect(newViewSwitch()).toHaveAttribute("aria-checked", "true");

    act(() => {
      useAppStore.setState((s) => {
        s.newViewPerFolder = false;
      });
    });
    expect(newViewSwitch()).toHaveAttribute("aria-checked", "false");
  });

  it("reflects a persisted 'on' at first paint", () => {
    useAppStore.setState((s) => {
      s.newViewPerFolder = true;
    });
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(newViewSwitch()).toHaveAttribute("aria-checked", "true");
  });

  it("🔴 a click turns it on, then off, persisting each", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    fireEvent.click(newViewSwitch());
    expect(useAppStore.getState().newViewPerFolder).toBe(true);
    expect(newViewSwitch()).toHaveAttribute("aria-checked", "true");
    expect(layoutPrefsIpc.saveLayoutPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ newViewPerFolder: true }),
    );

    fireEvent.click(newViewSwitch());
    expect(useAppStore.getState().newViewPerFolder).toBe(false);
    expect(newViewSwitch()).toHaveAttribute("aria-checked", "false");
    expect(layoutPrefsIpc.saveLayoutPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ newViewPerFolder: false }),
    );
    // It leaves the follow settings where they were.
    expect(useAppStore.getState().focusFollowsAgent).toBe(false);
    expect(useAppStore.getState().focusFollowsFilesOnly).toBe(false);
  });

  it("clicking its label toggles it too (label → switch)", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("New view for each imported folder"));
    expect(useAppStore.getState().newViewPerFolder).toBe(true);
  });

  it("its label names exactly this switch", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    const matches = screen.getAllByRole("switch", { name: /New view for each imported folder/ });
    expect(matches).toEqual([newViewSwitch()]);
    expect(matches[0]).not.toBe(switchEl());
    expect(matches[0]).not.toBe(filesOnlySwitch());
  });

  it("sits after the Focus follows agent block, a separator on each side, before Default agent", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    const row = newViewSwitch().closest(".settings-menu__row")!;
    const filesOnlyRow = filesOnlySwitch().closest(".settings-menu__row")!;
    expect(row.previousElementSibling).toHaveClass("settings-menu__separator");
    expect(row.previousElementSibling?.previousElementSibling).toBe(filesOnlyRow);
    expect(row.nextElementSibling).toHaveClass("settings-menu__separator");
    expect(row.nextElementSibling?.nextElementSibling).toContainElement(
      screen.getByTestId("settings-default-runtime"),
    );
  });

  it("stays enabled and in place while the follow toggles", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    const sw = newViewSwitch();
    fireEvent.click(switchEl());
    expect(newViewSwitch()).toBe(sw);
    expect(sw).toBeEnabled();
    fireEvent.click(switchEl());
    expect(newViewSwitch()).toBe(sw);
    expect(sw).toBeEnabled();
  });

  /* ── config bundles: the only way to reach export/import ───────────────────── */

  it("🔴 opens the EXPORT dialog, which is the feature's only entry point", () => {
    // Without this the whole bundle feature — Rust core, store slice, both dialogs, all of it
    // tested — is unreachable from the UI. That is the shape of two earlier blank-screen bugs,
    // and the rule is explicit: built is not the bar, working is.
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId("settings-export-config"));
    expect(useAppStore.getState().portabilityDialog).toBe("export");
  });

  it("opens the IMPORT dialog", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId("settings-import-config"));
    expect(useAppStore.getState().portabilityDialog).toBe("import");
  });

  it("closes the popover when either opens, so a menu cannot sit behind a modal", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId("settings-export-config"));
    // Two surfaces claiming focus is how a modal stops being modal.
    expect(screen.queryByTestId("settings-popover")).toBeNull();
  });

  it("describes what each one does, since one of them shares secrets", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(screen.getByText(/Share your database connections and API requests/i)).toBeInTheDocument();
    // The import hint promises a REVIEW before anything lands (import is inspect-then-apply)
    // — the menu should not imply a one-click import.
    expect(screen.getByText(/before anything is added/i)).toBeInTheDocument();
  });

  /* ── Agent Studio's tools in Claude Code ──────────────────────────────────── */

  it("holds 'Add Agent Studio to Claude Code', the UI way to `agent-studio mcp install`", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    const item = screen.getByTestId("settings-claude-mcp");
    expect(item).toHaveAttribute("role", "menuitem");
    expect(item).toHaveTextContent("Add Agent Studio to Claude Code");
    expect(item).toHaveTextContent("Checking Claude Code…");
  });

  it("asks Claude Code when the menu opens and never before; a reopen while it answers asks nothing new", () => {
    render(<SettingsMenu />);
    // A closed menu runs nothing: the vendor CLI runs on the user's action only.
    expect(claudeMcpIpc.claudeMcpStatus).not.toHaveBeenCalled();
    fireEvent.click(trigger());
    expect(claudeMcpIpc.claudeMcpStatus).toHaveBeenCalledTimes(1);
    // Closed and opened again while `claude mcp get` is still running: it waits for that one.
    fireEvent.click(trigger());
    fireEvent.click(trigger());
    expect(screen.getByTestId("settings-claude-mcp")).toHaveTextContent("Checking Claude Code…");
    expect(claudeMcpIpc.claudeMcpStatus).toHaveBeenCalledTimes(1);
    expect(claudeMcpIpc.claudeMcpInstall).not.toHaveBeenCalled();
    expect(claudeMcpIpc.claudeMcpUninstall).not.toHaveBeenCalled();
  });

  /* ── Default agent runtime selector ───────────────────────────────────────── */

  it("renders the 'Default agent' radio group with Claude checked by default and switches to AGY on click", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    const group = screen.getByTestId("settings-default-runtime");
    expect(group).toHaveAttribute("role", "radiogroup");
    expect(group).toHaveAttribute("aria-label", "Default agent");
    expect(screen.getByText("Used by quick-launch (⚡).")).toBeInTheDocument();

    const claudeRadio = screen.getByRole("radio", { name: "Claude" });
    const agyRadio = screen.getByRole("radio", { name: "AGY" });
    expect(claudeRadio).toHaveAttribute("aria-checked", "true");
    expect(agyRadio).toHaveAttribute("aria-checked", "false");
    expect(claudeRadio.querySelector('[data-icon="runtime-claude"]')).toBeInTheDocument();
    expect(agyRadio.querySelector('[data-icon="runtime-agy"]')).toBeInTheDocument();

    fireEvent.click(agyRadio);
    expect(useAppStore.getState().defaultAgentRuntime).toBe("agy");
    expect(agyRadio).toHaveAttribute("aria-checked", "true");
    expect(claudeRadio).toHaveAttribute("aria-checked", "false");
    expect(layoutPrefsIpc.saveLayoutPrefs).toHaveBeenCalledWith(
      expect.objectContaining({ defaultAgentRuntime: "agy" }),
    );

    fireEvent.click(claudeRadio);
    expect(useAppStore.getState().defaultAgentRuntime).toBe("claude-code");
    expect(claudeRadio).toHaveAttribute("aria-checked", "true");
  });

  it("'Don't ask' is off by default, names the default agent, and persists when switched", () => {
    render(<SettingsMenu />);
    fireEvent.click(trigger());

    expect(alwaysSwitch()).toHaveAttribute("role", "switch");
    expect(alwaysSwitch()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch", { name: /always use Claude/ })).toBe(alwaysSwitch());
    expect(screen.getByText("The + buttons skip the Claude / AGY menu.")).toBeInTheDocument();

    fireEvent.click(alwaysSwitch());
    expect(useAppStore.getState().alwaysUseDefaultAgent).toBe(true);
    expect(alwaysSwitch()).toHaveAttribute("aria-checked", "true");
    expect(layoutPrefsIpc.saveLayoutPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ alwaysUseDefaultAgent: true }),
    );

    // The label follows the runtime picked above it.
    fireEvent.click(screen.getByRole("radio", { name: "AGY" }));
    expect(screen.getByRole("switch", { name: /always use AGY/ })).toBe(alwaysSwitch());

    fireEvent.click(alwaysSwitch());
    expect(useAppStore.getState().alwaysUseDefaultAgent).toBe(false);
    expect(layoutPrefsIpc.saveLayoutPrefs).toHaveBeenLastCalledWith(
      expect.objectContaining({ alwaysUseDefaultAgent: false }),
    );
  });

  it("reflects a persisted 'Don't ask' (on → aria-checked=true)", () => {
    useAppStore.setState((s) => {
      s.alwaysUseDefaultAgent = true;
    });
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(alwaysSwitch()).toHaveAttribute("aria-checked", "true");
  });
});

describe("SettingsMenu — Interface page", () => {
  const openInterface = () => {
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId("settings-interface"));
  };
  const openGroups = () => {
    openInterface();
    fireEvent.click(screen.getByTestId("settings-project-groups"));
  };
  const choice = (style: string) => screen.getByTestId(`rail-group-style-${style}`);
  const lastSaved = () => {
    const calls = layoutPrefsIpc.saveLayoutPrefs.mock.calls;
    expect(calls.length, "saveLayoutPrefs should have run").toBeGreaterThan(0);
    return calls[calls.length - 1][0] as { railGroupStyle?: string };
  };

  it("the first page names the current project style beside the Interface item", () => {
    useAppStore.setState((s) => {
      s.railGroupStyle = "well";
    });
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    expect(screen.getByTestId("settings-interface")).toHaveTextContent("Project groups: Inset well");
  });

  it("opens the Interface page in place of the first page", () => {
    render(<SettingsMenu />);
    openInterface();
    expect(screen.getByRole("menu", { name: "Interface settings" })).toBeInTheDocument();
    // The first page's controls are gone: one page at a time.
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByTestId("settings-export-config")).toBeNull();
  });

  it("lists the four project styles, Framed card marked as the default", () => {
    render(<SettingsMenu />);
    openGroups();
    const radios = screen.getAllByRole("menuitemradio");
    expect(radios.map((r) => r.getAttribute("data-testid"))).toEqual([
      "rail-group-style-card",
      "rail-group-style-well",
      "rail-group-style-divider",
      "rail-group-style-pinned",
    ]);
    expect(choice("card")).toHaveTextContent("Framed card · default");
    expect(choice("well")).not.toHaveTextContent("default");
  });

  it("checks exactly the store's style", () => {
    useAppStore.setState((s) => {
      s.railGroupStyle = "divider";
    });
    render(<SettingsMenu />);
    openGroups();
    expect(choice("divider")).toHaveAttribute("aria-checked", "true");
    for (const other of ["card", "well", "pinned"]) {
      expect(choice(other)).toHaveAttribute("aria-checked", "false");
    }
  });

  it("🔴 choosing a style sets it in the store and persists it", () => {
    render(<SettingsMenu />);
    openGroups();

    fireEvent.click(choice("pinned"));

    expect(useAppStore.getState().railGroupStyle).toBe("pinned");
    expect(lastSaved().railGroupStyle).toBe("pinned");
    expect(choice("pinned")).toHaveAttribute("aria-checked", "true");
    expect(choice("card")).toHaveAttribute("aria-checked", "false");
    // The page stays open, so the choice can be compared against the rail.
    expect(screen.getByRole("menu", { name: "Project groups settings" })).toBeInTheDocument();
  });

  it("Back returns to the first page and puts focus back on the Interface item", () => {
    render(<SettingsMenu />);
    openInterface();
    expect(screen.getByTestId("settings-back")).toHaveFocus();

    fireEvent.click(screen.getByTestId("settings-back"));

    expect(screen.getByRole("menu", { name: "Settings menu" })).toBeInTheDocument();
    expect(screen.getByTestId("settings-interface")).toHaveFocus();
  });

  it("reopening the menu starts on the first page", () => {
    render(<SettingsMenu />);
    openInterface();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(popover()).toBeNull();

    fireEvent.click(trigger());
    expect(screen.getByRole("menu", { name: "Settings menu" })).toBeInTheDocument();
  });

  it("a click inside a sub-page does not close the menu", () => {
    render(<SettingsMenu />);
    openGroups();
    fireEvent.mouseDown(choice("well"));
    expect(popover()).not.toBeNull();
  });
});

describe("SettingsMenu — Interface sub-pages", () => {
  const openInterface = () => {
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId("settings-interface"));
  };
  const openUsage = () => {
    openInterface();
    fireEvent.click(screen.getByTestId("settings-usage"));
  };
  const usageChoice = (style: string) => screen.getByTestId(`usage-footer-style-${style}`);
  const lastSaved = () => {
    const calls = layoutPrefsIpc.saveLayoutPrefs.mock.calls;
    expect(calls.length, "saveLayoutPrefs should have run").toBeGreaterThan(0);
    return calls[calls.length - 1][0] as { usageFooterStyle?: string };
  };

  it("the first page names both choices beside the Interface item", () => {
    useAppStore.setState((s) => {
      s.railGroupStyle = "pinned";
      s.usageFooterStyle = "tabs";
    });
    render(<SettingsMenu />);
    fireEvent.click(trigger());
    const item = screen.getByTestId("settings-interface");
    expect(item).toHaveTextContent("Project groups: Pinned header bar");
    expect(item).toHaveTextContent("Usage: Tabs");
  });

  it("the Interface page is two sub-pages, each naming its current choice", () => {
    render(<SettingsMenu />);
    openInterface();
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.getAttribute("data-testid"))).toEqual([
      "settings-project-groups",
      "settings-usage",
    ]);
    expect(items[0]).toHaveTextContent("Project groupsFramed card");
    expect(items[1]).toHaveTextContent("UsageSummary");
    expect(screen.queryAllByRole("menuitemradio")).toEqual([]);
  });

  it("Project groups opens today's page; Back returns to Interface with focus on that item", () => {
    render(<SettingsMenu />);
    openInterface();
    fireEvent.click(screen.getByTestId("settings-project-groups"));

    expect(screen.getByRole("menu", { name: "Project groups settings" })).toBeInTheDocument();
    expect(screen.getByTestId("settings-back")).toHaveFocus();
    expect(screen.getByTestId("settings-back")).toHaveAccessibleName("Back to Interface");
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(4);

    fireEvent.click(screen.getByTestId("settings-back"));
    expect(screen.getByRole("menu", { name: "Interface settings" })).toBeInTheDocument();
    expect(screen.getByTestId("settings-project-groups")).toHaveFocus();
  });

  it("Usage lists the four layouts in order, Summary marked as the default", () => {
    render(<SettingsMenu />);
    openUsage();

    expect(screen.getByRole("menu", { name: "Usage settings" })).toBeInTheDocument();
    expect(screen.getByTestId("settings-back")).toHaveFocus();
    const radios = screen.getAllByRole("menuitemradio");
    expect(radios.map((r) => r.getAttribute("data-testid"))).toEqual([
      "usage-footer-style-summary",
      "usage-footer-style-stacked",
      "usage-footer-style-tabs",
      "usage-footer-style-bars",
    ]);
    expect(usageChoice("summary")).toHaveTextContent("Summary · default");
    expect(usageChoice("bars")).not.toHaveTextContent("default");
    expect(usageChoice("summary")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("One agent installed: no headers, tabs or summary line.")).toBeInTheDocument();
  });

  it("checks exactly the store's layout", () => {
    useAppStore.setState((s) => {
      s.usageFooterStyle = "stacked";
    });
    render(<SettingsMenu />);
    openUsage();
    expect(usageChoice("stacked")).toHaveAttribute("aria-checked", "true");
    for (const other of ["summary", "tabs", "bars"]) {
      expect(usageChoice(other)).toHaveAttribute("aria-checked", "false");
    }
  });

  it("🔴 choosing a layout sets it in the store and persists it; the page stays open", () => {
    render(<SettingsMenu />);
    openUsage();

    fireEvent.click(usageChoice("bars"));

    expect(useAppStore.getState().usageFooterStyle).toBe("bars");
    expect(lastSaved().usageFooterStyle).toBe("bars");
    expect(usageChoice("bars")).toHaveAttribute("aria-checked", "true");
    expect(usageChoice("summary")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("menu", { name: "Usage settings" })).toBeInTheDocument();
  });

  it("Back from Usage returns to Interface with focus on the Usage item, naming the new choice", () => {
    render(<SettingsMenu />);
    openUsage();
    fireEvent.click(usageChoice("tabs"));
    fireEvent.click(screen.getByTestId("settings-back"));

    expect(screen.getByRole("menu", { name: "Interface settings" })).toBeInTheDocument();
    expect(screen.getByTestId("settings-usage")).toHaveFocus();
    expect(screen.getByTestId("settings-usage")).toHaveTextContent("Tabs");
  });
});
