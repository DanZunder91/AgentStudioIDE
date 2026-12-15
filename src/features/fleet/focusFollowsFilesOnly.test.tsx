/** Focus-follow at the layer the user touches (LESSONS §41, §71): a click in the real Agents rail,
 * read back from what both rails draw. `focusFollowsFilesOnly` limits the follow to the Files rail;
 * the Agents rail then only ever opens the selected agent's own folder. */

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LayoutPrefs } from "../../app/layoutPrefsIpc";

// The persist call every follow ends in; spied so the saved blob can be compared with the DOM.
const layoutPrefsIpc = vi.hoisted(() => ({
  saveLayoutPrefs: vi.fn<(prefs: LayoutPrefs) => Promise<void>>(),
}));
vi.mock("../../app/layoutPrefsIpc", async (importActual) => ({
  ...(await importActual<typeof import("../../app/layoutPrefsIpc")>()),
  ...layoutPrefsIpc,
}));

// A launch from a folder's `+` registers its PTY options; no terminal belongs in jsdom.
const terminal = vi.hoisted(() => ({
  configureTerminal: vi.fn(),
  dispose: vi.fn(),
  setDefaultTerminalCwd: vi.fn(),
}));
vi.mock("../terminal", async (importActual) => ({
  ...(await importActual<typeof import("../terminal")>()),
  ...terminal,
}));

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);
const fleetIpc = vi.hoisted(() => ({
  pushRecentProject: vi.fn().mockResolvedValue(undefined),
  ensureAgentHooks: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./fleetIpc", () => fleetIpc);

// The Files rail reads each root through `readDir`; the pure path helpers stay real.
const workspaceIpc = vi.hoisted(() => ({ readDir: vi.fn() }));
vi.mock("../workspace/workspaceIpc", async (importActual) => ({
  ...(await importActual<typeof import("../workspace/workspaceIpc")>()),
  ...workspaceIpc,
}));
const gitMock = vi.hoisted(() => ({ startGitPolling: vi.fn(() => vi.fn()) }));
vi.mock("../git", async (importActual) => ({
  ...(await importActual<typeof import("../git")>()),
  ...gitMock,
}));
const browserIpc = vi.hoisted(() => ({
  primeBrowsers: vi.fn().mockResolvedValue([]),
  cachedBrowsers: vi.fn().mockReturnValue(null),
  openInBrowser: vi.fn(),
}));
vi.mock("../workspace/browserIpc", async (importActual) => ({
  ...(await importActual<typeof import("../workspace/browserIpc")>()),
  ...browserIpc,
}));

// The usage footer would invoke and start pollers on mount; stubbed to its empty-loading state.
vi.mock("../usage/usageStore", () => {
  const usage = { snapshot: null, error: null, loading: true, refresh: () => {} };
  return {
    USAGE_POLL_MS: 5000,
    USAGE_BACKOFF_MS: [5000, 15_000, 30_000, 60_000] as readonly number[],
    useUsageStore: <T,>(selector: (s: typeof usage) => T): T => selector(usage),
    startUsagePolling: () => () => {},
  };
});
vi.mock("../usage/agyUsageStore", () => ({
  useAgyUsageStore: <T,>(selector: (s: { snapshot: null; error: null; loading: boolean }) => T): T =>
    selector({ snapshot: null, error: null, loading: false }),
  startAgyUsagePolling: () => () => {},
}));

import { useAppStore } from "../../app/store";
import type { AgentEvent, AgentId, FsEntry } from "../../app/types";
import { resetFleetStore } from "../../test/fleet-harness";
import { resetStore } from "../../test/store-harness";
import { WorkspaceTree } from "../workspace/WorkspaceTree";
import { LeftRail } from "./LeftRail";

const state = () => useAppStore.getState();
const ws = () => useAppStore.getState().workspaceActions;

/** One project: its folder (an Agents-rail group and a Files-rail root), its root agent, its file. */
interface Project {
  path: string;
  name: string;
  agent: string;
  file: string;
}
const X: Project = { path: "/w/xray", name: "xray", agent: "agent-x", file: "x.ts" };
const Y: Project = { path: "/w/yankee", name: "yankee", agent: "agent-y", file: "y.ts" };
const Z: Project = { path: "/w/zulu", name: "zulu", agent: "agent-z", file: "z.ts" };
const PROJECTS = [X, Y, Z];

const started = (p: Project): AgentEvent => ({
  t: "agent_started",
  agentId: p.agent as AgentId,
  parentId: null,
  title: p.agent,
  cwd: p.path,
  branch: "trunk",
  runtime: "claude-code",
});

const agentsRail = () => within(screen.getByTestId("left-rail"));
const filesRail = () => within(screen.getByTestId("workspace-tree"));

/** The Agents-rail row a user clicks, or null when the rail does not draw it. */
const agentRow = (title: string) =>
  agentsRail().queryByText(title, { selector: ".fleet-row__title" })?.closest(".fleet-row") ?? null;

/** The Agents-rail folder group (`<li role="treeitem">`), whichever way its toggle points. */
const agentFolder = (p: Project) =>
  agentsRail()
    .getByRole("button", { name: new RegExp(`^(Collapse|Expand) folder ${p.name}$`) })
    .closest("li");

const filesRoot = (p: Project) =>
  filesRail()
    .getAllByTestId("workspace-root")
    .find((el) => el.getAttribute("data-path") === p.path);

/** The Agents rail draws `p` open: its header expanded and its agent's row on screen. */
function expectAgentsOpen(p: Project): void {
  expect(agentFolder(p), `${p.name} folder`).toHaveAttribute("aria-expanded", "true");
  expect(agentRow(p.agent), `${p.agent} row`).toBeInTheDocument();
}

function expectAgentsFolded(p: Project): void {
  expect(agentFolder(p), `${p.name} folder`).toHaveAttribute("aria-expanded", "false");
  expect(agentRow(p.agent), `${p.agent} row`).toBeNull();
}

/** The Files rail shows only `open`'s listing and open caret; every other root is folded. */
function expectFilesFocusedOn(open: Project): void {
  for (const p of PROJECTS) {
    const caret = filesRoot(p)?.querySelector(".workspace-root__caret");
    if (p === open) {
      expect(caret, `${p.name} caret`).toHaveClass("is-open");
      expect(filesRail().getByText(p.file)).toBeInTheDocument();
    } else {
      expect(caret, `${p.name} caret`).not.toHaveClass("is-open");
      expect(filesRail().queryByText(p.file), `${p.file} listed`).toBeNull();
    }
  }
}

const lastSaved = (): LayoutPrefs => {
  const calls = layoutPrefsIpc.saveLayoutPrefs.mock.calls;
  expect(calls.length, "saveLayoutPrefs should have run").toBeGreaterThan(0);
  return calls[calls.length - 1][0];
};

/** Both rails as App lays them out, with focus-follow on and nothing selected yet, so every folder
 * starts open in both; the persist spy is cleared so it only sees what the test's clicks cause. */
async function renderBothRails(filesOnly: boolean) {
  act(() => {
    for (const p of PROJECTS) state().agentActions.applyAgentEvent(started(p));
    ws().setFocusFollowsAgent(true);
    ws().setFocusFollowsFilesOnly(filesOnly);
  });
  render(
    <>
      <LeftRail />
      <WorkspaceTree />
    </>,
  );
  for (const p of PROJECTS) {
    expect(await filesRail().findByText(p.file)).toBeInTheDocument();
    expectAgentsOpen(p);
  }
  layoutPrefsIpc.saveLayoutPrefs.mockClear();
  return userEvent.setup();
}

beforeEach(() => {
  resetStore();
  resetFleetStore();
  // Reset here whatever the harnesses cover: a leaked flag or folder order changes what a click folds.
  act(() => {
    useAppStore.setState((s) => {
      s.folderOrder = [];
      s.focusFollowsAgent = false;
      s.focusFollowsFilesOnly = false;
    });
  });
  const listings = new Map<string, FsEntry[]>(
    PROJECTS.map((p) => [p.path, [{ name: p.file, path: `${p.path}/${p.file}`, isDir: false }]]),
  );
  workspaceIpc.readDir.mockReset().mockImplementation((path: string) => {
    const entries = listings.get(path);
    return entries ? Promise.resolve(entries) : Promise.reject(new Error(`no ${path}`));
  });
  layoutPrefsIpc.saveLayoutPrefs.mockReset().mockResolvedValue(undefined);
  terminal.configureTerminal.mockClear();
});

describe("focus follows agent, clicked in the Agents rail", () => {
  it("files only: the click folds the other folders in Files, and the Agents rail keeps every agent", async () => {
    const user = await renderBothRails(true);

    await user.click(agentRow(X.agent) as HTMLElement);

    expect(agentRow(X.agent)).toHaveAttribute("aria-selected", "true");
    for (const p of PROJECTS) expectAgentsOpen(p);
    expectFilesFocusedOn(X);
    // What a restart restores must be what is on screen now.
    expect([...lastSaved().collapsedRoots].sort()).toEqual([Y.path, Z.path]);
    expect(lastSaved().collapsedFolders).toEqual([]);
  });

  it("both rails (files only off): the same click folds the other folders in the Agents rail too", async () => {
    const user = await renderBothRails(false);

    await user.click(agentRow(X.agent) as HTMLElement);

    expectAgentsOpen(X);
    expectAgentsFolded(Y);
    expectAgentsFolded(Z);
    expectFilesFocusedOn(X);
    expect([...lastSaved().collapsedFolders].sort()).toEqual([Y.path, Z.path]);
  });

  it("files only: a folder folded by hand in the Agents rail stays folded when another agent is clicked", async () => {
    const user = await renderBothRails(true);
    await user.click(agentsRail().getByRole("button", { name: `Collapse folder ${Y.name}` }));
    expectAgentsFolded(Y);

    await user.click(agentRow(X.agent) as HTMLElement);

    expectAgentsOpen(X);
    expectAgentsFolded(Y);
    expectAgentsOpen(Z);
    expectFilesFocusedOn(X);
  });

  it("files only: launching into a folder folded by hand opens that folder alone in the Agents rail", async () => {
    const user = await renderBothRails(true);
    await user.click(agentsRail().getByRole("button", { name: `Collapse folder ${X.name}` }));
    await user.click(agentsRail().getByRole("button", { name: `Collapse folder ${Y.name}` }));
    expectAgentsFolded(X);

    // The folder's own `+` selects the agent it starts, which is what makes the follow run.
    await user.click(agentsRail().getByRole("button", { name: `New agent in ${X.name}` }));
    await user.click(screen.getByRole("menuitem", { name: /Claude/ }));

    const launched = state().selection.selectedAgentId;
    expect(launched).not.toBeNull();
    const agent = state().agents[launched as AgentId];
    expect(agent.cwd).toBe(X.path);
    expect(agentRow(agent.title)).toHaveAttribute("aria-selected", "true");
    expectAgentsOpen(X);
    expectAgentsFolded(Y);
    expectAgentsOpen(Z);
    expectFilesFocusedOn(X);
  });

  it("turning files only on after a both-rails follow gives the folded agents back", async () => {
    const user = await renderBothRails(false);
    await user.click(agentRow(X.agent) as HTMLElement);
    expectAgentsFolded(Y);

    act(() => ws().setFocusFollowsFilesOnly(true));

    for (const p of PROJECTS) expectAgentsOpen(p);
    expectFilesFocusedOn(X);
  });
});
