/** The pure half of "Separate views by project": root matching, each tab kind's project, the move
 * plan (order, what stays, what closes) and view names. The store applies it (`store.test.ts`). */

import { describe, expect, it, vi } from "vitest";

import {
  planProjectViews,
  projectRootOf,
  projectViewName,
  tabProjectPath,
  type ProjectLookups,
  type ViewTabs,
} from "./projectViews";
import type { ViewId } from "./store";
import { asAgentId, asTabId, asTerminalId, type Tab, type TabId } from "./types";

/* ─────────────────────────── fixtures ─────────────────────────── */

// A cast, not the store's `asViewId`: importing the store would pull in xterm and Tauri.
const asViewId = (id: string): ViewId => id as ViewId;

const tab = (id: string, ref: Tab["ref"]): Tab => ({
  id: asTabId(id),
  kind: ref.kind,
  title: id,
  ref,
});

const editor = (id: string, path: string): Tab => tab(id, { kind: "editor", path });
const api = (id: string): Tab => tab(id, { kind: "api-request", requestId: `r-${id}` });

/** Lookups backed by plain maps; an absent key is "unknown" (null). */
const lookups = (
  agentCwds: Record<string, string> = {},
  terminalCwds: Record<string, string> = {},
): ProjectLookups => ({
  rootCwdOfAgent: (agentId) => agentCwds[agentId] ?? null,
  cwdOfTerminal: (terminalId) => terminalCwds[terminalId] ?? null,
});

const view = (id: string, tabIds: string[], extra: Partial<ViewTabs> = {}): ViewTabs => ({
  id: asViewId(id),
  name: id,
  tabIds: tabIds.map(asTabId),
  ...extra,
});

const record = (...tabs: Tab[]): Record<TabId, Tab> =>
  Object.fromEntries(tabs.map((t) => [t.id, t])) as Record<TabId, Tab>;

/* ─────────────────────────── projectRootOf ─────────────────────────── */

describe("projectRootOf", () => {
  it("matches the root itself and anything under it", () => {
    expect(projectRootOf(["/w/app"], "/w/app")).toBe("/w/app");
    expect(projectRootOf(["/w/app"], "/w/app/src/main.ts")).toBe("/w/app");
    expect(projectRootOf(["/w/app"], "/w/other/main.ts")).toBeNull();
    expect(projectRootOf([], "/w/app")).toBeNull();
  });

  it("picks the LONGEST containing root, whatever order the roots come in", () => {
    for (const roots of [
      ["/w", "/w/app"],
      ["/w/app", "/w"],
    ]) {
      expect(projectRootOf(roots, "/w/app/src/x.ts")).toBe("/w/app");
      expect(projectRootOf(roots, "/w/app")).toBe("/w/app");
      // The outer root still owns everything the inner one does not.
      expect(projectRootOf(roots, "/w/other/x.ts")).toBe("/w");
    }
  });

  it("respects segment boundaries: /w/app does not own /w/application", () => {
    expect(projectRootOf(["/w/app"], "/w/application/x.ts")).toBeNull();
    expect(projectRootOf(["/w/app"], "/w/application")).toBeNull();
    expect(projectRootOf(["/w/app", "/w/application"], "/w/application/x.ts")).toBe(
      "/w/application",
    );
    expect(projectRootOf(["/w/application", "/w/app"], "/w/app/x.ts")).toBe("/w/app");
  });

  it("handles Windows separators, mixed separators and drive-letter case", () => {
    const roots = ["C:\\w\\app"];
    expect(projectRootOf(roots, "C:\\w\\app\\src\\x.ts")).toBe("C:\\w\\app");
    expect(projectRootOf(roots, "c:/w/app/src/x.ts")).toBe("C:\\w\\app");
    expect(projectRootOf(roots, "C:\\w\\app")).toBe("C:\\w\\app");
    expect(projectRootOf(roots, "C:\\w\\application\\x.ts")).toBeNull();
    expect(projectRootOf(["C:\\w", "C:\\w\\app"], "C:\\w\\app\\x.ts")).toBe("C:\\w\\app");
  });

  it("measures a root without its trailing separator; the first listed wins a tie", () => {
    expect(projectRootOf(["/w/app/"], "/w/app/x.ts")).toBe("/w/app/");
    // Same folder spelled twice: equal length, so the first stays.
    expect(projectRootOf(["/w/app", "/w/app/"], "/w/app/x.ts")).toBe("/w/app");
    expect(projectRootOf(["/w/app/", "/w/app"], "/w/app/x.ts")).toBe("/w/app/");
  });
});

/* ─────────────────────────── tabProjectPath ─────────────────────────── */

describe("tabProjectPath", () => {
  const spies = (): ProjectLookups & {
    rootCwdOfAgent: ReturnType<typeof vi.fn>;
    cwdOfTerminal: ReturnType<typeof vi.fn>;
  } => ({
    rootCwdOfAgent: vi.fn(() => "/w/root-of-agent"),
    cwdOfTerminal: vi.fn(() => "/w/pty-cwd"),
  });

  it("agent terminals and activity tabs use the agent's ROOT cwd, never the PTY's", () => {
    const l = spies();
    const agentId = asAgentId("a-1");
    const terminal = tab("t", { kind: "agent-terminal", terminalId: asTerminalId("pty"), agentId });
    const activity = tab("a", { kind: "agent-activity", agentId });

    expect(tabProjectPath(terminal, l)).toBe("/w/root-of-agent");
    expect(tabProjectPath(activity, l)).toBe("/w/root-of-agent");
    expect(l.rootCwdOfAgent.mock.calls).toEqual([[agentId], [agentId]]);
    expect(l.cwdOfTerminal).not.toHaveBeenCalled();
  });

  it("a plain terminal uses its PTY cwd from the registry lookup", () => {
    const l = spies();
    const terminalId = asTerminalId("pty-7");
    expect(tabProjectPath(tab("t", { kind: "terminal", terminalId }), l)).toBe("/w/pty-cwd");
    expect(l.cwdOfTerminal).toHaveBeenCalledWith(terminalId);
    expect(l.rootCwdOfAgent).not.toHaveBeenCalled();
  });

  it("file tabs use their path, the picker and metrics their cwd", () => {
    const l = spies();
    expect(tabProjectPath(editor("e", "/w/a/x.ts"), l)).toBe("/w/a/x.ts");
    expect(tabProjectPath(tab("d", { kind: "diff", path: "/w/a/y.ts" }), l)).toBe("/w/a/y.ts");
    expect(tabProjectPath(tab("p", { kind: "session-picker", cwd: "/w/a" }), l)).toBe("/w/a");
    expect(tabProjectPath(tab("m", { kind: "metrics", cwd: "/w/b" }), l)).toBe("/w/b");
    expect(tabProjectPath(tab("m0", { kind: "metrics", cwd: null }), l)).toBeNull();
    expect(l.rootCwdOfAgent).not.toHaveBeenCalled();
    expect(l.cwdOfTerminal).not.toHaveBeenCalled();
  });

  it("API, sequence, DB console, logs, network and village tabs have no project", () => {
    const l = spies();
    const none: Tab[] = [
      api("r"),
      tab("s", { kind: "sequence", sequenceId: "s-1" }),
      tab("db", { kind: "db-console", connectionId: "c-1" }),
      tab("logs", { kind: "agent-logs" }),
      tab("net", { kind: "network" }),
      tab("v", { kind: "village" }),
    ];
    for (const t of none) expect(tabProjectPath(t, l), t.kind).toBeNull();
    expect(l.rootCwdOfAgent).not.toHaveBeenCalled();
    expect(l.cwdOfTerminal).not.toHaveBeenCalled();
  });
});

/* ─────────────────────────── planProjectViews ─────────────────────────── */

describe("planProjectViews", () => {
  it("groups by project in ROOTS order, tabs in visual order across views", () => {
    const tabs = record(
      editor("a1", "/w/a/1.ts"),
      editor("b1", "/w/b/1.ts"),
      editor("a2", "/w/a/2.ts"),
      editor("b2", "/w/b/2.ts"),
    );
    const views = [view("v1", ["a1", "b1"]), view("v2", ["b2", "a2"])];

    const plan = planProjectViews(["/w/b", "/w/a"], views, tabs, lookups());

    expect(plan.moves).toEqual([
      { project: "/w/b", viewId: null, name: "b", tabIds: ["b1", "b2"] },
      { project: "/w/a", viewId: null, name: "a", tabIds: ["a1", "a2"] },
    ]);
  });

  it("resolves every kind through the lookups: agents by root cwd, terminals by PTY cwd", () => {
    const agentId = asAgentId("agent");
    const tabs = record(
      tab("at", { kind: "agent-terminal", terminalId: asTerminalId("ignored"), agentId }),
      tab("act", { kind: "agent-activity", agentId }),
      tab("sh", { kind: "terminal", terminalId: asTerminalId("pty") }),
      tab("pick", { kind: "session-picker", cwd: "/w/b" }),
      tab("met", { kind: "metrics", cwd: "/w/b/sub" }),
    );
    const plan = planProjectViews(
      ["/w/a", "/w/b"],
      [view("v1", ["at", "act", "sh", "pick", "met"])],
      tabs,
      // The agent terminal's own PTY cwd says /w/b; the agent's root cwd (/w/a) must win.
      lookups({ agent: "/w/a" }, { pty: "/w/b/deep", ignored: "/w/b" }),
    );
    expect(plan.moves.map((m) => [m.project, m.tabIds])).toEqual([
      ["/w/a", ["at", "act"]],
      ["/w/b", ["sh", "pick", "met"]],
    ]);
  });

  it("leaves out tabs with no project: kinds without one, unknown cwds, paths outside every root", () => {
    const tabs = record(
      editor("in", "/w/a/x.ts"),
      api("api"),
      editor("outside", "/elsewhere/x.ts"),
      tab("gone-agent", { kind: "agent-activity", agentId: asAgentId("gone") }),
      tab("no-meta", { kind: "terminal", terminalId: asTerminalId("unknown") }),
      tab("met", { kind: "metrics", cwd: null }),
    );
    const plan = planProjectViews(
      ["/w/a"],
      [view("v1", ["api", "outside", "gone-agent", "in", "no-meta", "met"])],
      tabs,
      lookups(),
    );
    expect(plan.moves).toEqual([{ project: "/w/a", viewId: null, name: "a", tabIds: ["in"] }]);
    // v1 keeps five tabs, so it is not closed.
    expect(plan.closes).toEqual([]);
  });

  it("skips a tab id with no record instead of throwing", () => {
    const plan = planProjectViews(
      ["/w/a"],
      [view("v1", ["ghost", "real"])],
      record(editor("real", "/w/a/x.ts")),
      lookups(),
    );
    expect(plan.moves[0].tabIds).toEqual(["real"]);
  });

  it("leaves a tab in its own project's view, but moves one from another project's view", () => {
    const tabs = record(
      editor("home", "/w/a/x.ts"),
      editor("stray", "/w/b/y.ts"),
      editor("away", "/w/a/z.ts"),
    );
    const views = [
      view("va", ["home", "stray"], { project: "/w/a" }),
      view("v1", ["away"]),
    ];
    const plan = planProjectViews(["/w/a", "/w/b"], views, tabs, lookups());
    expect(plan.moves).toEqual([
      // "home" is already where it belongs: not listed, so it is not reshuffled.
      { project: "/w/a", viewId: "va", name: "va", tabIds: ["away"] },
      { project: "/w/b", viewId: null, name: "b", tabIds: ["stray"] },
    ]);
    // A project view that loses a tab is never closed; the emptied hand-made one is.
    expect(plan.closes).toEqual(["v1"]);
  });

  it("is a no-op when every tab is home or has no project — even with an empty view around", () => {
    const tabs = record(editor("home", "/w/a/x.ts"), api("api"));
    const views = [
      view("va", ["home"], { project: "/w/a" }),
      view("v1", ["api"]),
      view("empty", []),
    ];
    expect(planProjectViews(["/w/a"], views, tabs, lookups())).toEqual({ moves: [], closes: [] });
    expect(planProjectViews([], views, tabs, lookups())).toEqual({ moves: [], closes: [] });
  });

  it("closes the hand-made views it leaves empty (and empty ones), never a project view", () => {
    const tabs = record(
      editor("a1", "/w/a/1.ts"),
      editor("a2", "/w/a/2.ts"),
      api("api"),
      editor("b1", "/w/b/1.ts"),
    );
    const views = [
      view("all-moves", ["a1"]),
      view("keeps-api", ["a2", "api"]),
      view("empty", []),
      view("vb", ["b1"], { project: "/w/b" }),
      view("stale-project", [], { project: "/w/gone" }),
    ];
    const plan = planProjectViews(["/w/a", "/w/b"], views, tabs, lookups());
    expect(plan.closes).toEqual(["all-moves", "empty"]);
    expect(plan.moves).toEqual([{ project: "/w/a", viewId: null, name: "a", tabIds: ["a1", "a2"] }]);
  });

  it("names a new view after its folder, disambiguated only against views that survive", () => {
    const tabs = record(
      editor("x1", "/w/xray/1.ts"),
      editor("x2", "/w/xray/2.ts"),
      api("api"),
    );
    // A surviving hand-made "xray" (it keeps the API tab) forces the parent folder in.
    const kept = planProjectViews(
      ["/w/xray"],
      [view("xray", ["x1", "api"])],
      tabs,
      lookups(),
    );
    expect(kept.moves[0].name).toBe("xray (w)");
    // A closing "xray" frees the name: no needless disambiguation.
    const freed = planProjectViews(["/w/xray"], [view("xray", ["x1", "x2"])], tabs, lookups());
    expect(freed.closes).toEqual(["xray"]);
    expect(freed.moves[0].name).toBe("xray");
  });

  it("two new projects with the same folder name get distinct names", () => {
    const tabs = record(editor("p", "/apps/web/x.ts"), editor("q", "/libs/web/y.ts"));
    const plan = planProjectViews(
      ["/apps/web", "/libs/web"],
      [view("View 1", ["p", "q"])],
      tabs,
      lookups(),
    );
    expect(plan.moves.map((m) => m.name)).toEqual(["web", "web (libs)"]);
  });
});

/* ─────────────────────────── projectViewName ─────────────────────────── */

describe("projectViewName", () => {
  it("is the folder name when it is free", () => {
    expect(projectViewName("/apps/web", new Set(["View 1"]))).toBe("web");
    expect(projectViewName("/apps/web/", new Set())).toBe("web");
    expect(projectViewName("C:\\src\\web", new Set())).toBe("web");
  });

  it("adds the parent folder when the name is taken, then a counter", () => {
    expect(projectViewName("/apps/web", new Set(["web"]))).toBe("web (apps)");
    expect(projectViewName("C:\\src\\web", new Set(["web"]))).toBe("web (src)");
    expect(projectViewName("/apps/web", new Set(["web", "web (apps)"]))).toBe("web (apps) 2");
    expect(projectViewName("/apps/web", new Set(["web", "web (apps)", "web (apps) 2"]))).toBe(
      "web (apps) 3",
    );
  });

  it("a folder at the top has no parent to add, so the counter goes straight on", () => {
    expect(projectViewName("/w", new Set(["w"]))).toBe("w 2");
    // A bare root has no folder name at all: the path itself names the view.
    expect(projectViewName("/", new Set())).toBe("/");
  });
});
