/** "Separate views by project", the pure half: which workspace root owns each tab, which tabs must
 * move to that root's view, and what a new project view is called. The store applies the plan
 * (`separateViewsByProject`); fleet and terminal-registry reads are injected to keep this pure. */

import { basename, dirname, relativeTo, trimTrailingSeparators } from "../lib/paths";
import type { ViewId } from "./store";
import type { AgentId, Tab, TabId, TerminalId } from "./types";

/** What a plain tab record cannot answer: an agent's ROOT agent cwd (a sub-agent belongs to its
 * root's folder) and a plain terminal's PTY cwd (only the terminal registry knows it). */
export interface ProjectLookups {
  rootCwdOfAgent: (agentId: AgentId) => string | null;
  cwdOfTerminal: (terminalId: TerminalId) => string | null;
}

/** The root that is `path` or contains it, the longest one so nested roots resolve to the
 * innermost (first listed wins a tie), or null. Segment-aware, either separator, via `relativeTo`. */
export function projectRootOf(roots: readonly string[], path: string): string | null {
  let best: string | null = null;
  let bestLen = -1;
  for (const root of roots) {
    if (relativeTo(root, path) === null) continue;
    const len = trimTrailingSeparators(root).length;
    if (len > bestLen) {
      best = root;
      bestLen = len;
    }
  }
  return best;
}

/** The folder or file that places `tab` in a project, or null. Exhaustive on purpose: a new tab
 * kind must decide here whether it belongs to a project. */
export function tabProjectPath(tab: Tab, lookups: ProjectLookups): string | null {
  const ref = tab.ref;
  switch (ref.kind) {
    case "agent-terminal":
    case "agent-activity":
      return lookups.rootCwdOfAgent(ref.agentId);
    case "terminal":
      return lookups.cwdOfTerminal(ref.terminalId);
    case "editor":
    case "diff":
      return ref.path;
    case "session-picker":
    case "metrics":
      return ref.cwd;
    case "api-request":
    case "sequence":
    case "db-console":
    case "agent-logs":
    case "network":
    case "village":
      return null;
  }
}

/** One view as the planner reads it: its tabs in visual order (live tree for the active view). */
export interface ViewTabs {
  id: ViewId;
  name: string;
  project?: string;
  tabIds: readonly TabId[];
}

/** Tabs that must move into `project`'s view, in visual order. `viewId` is the view made for
 * `project`, or null when one must be created; `name` is that view's name either way. */
export interface ProjectMove {
  project: string;
  viewId: ViewId | null;
  name: string;
  tabIds: TabId[];
}

/** What `separateViewsByProject` does: `moves` in `roots` order, then close `closes`. */
export interface SeparationPlan {
  moves: ProjectMove[];
  closes: ViewId[];
}

/** One move per project with a tab to move; tabs in visual order (view, pane, tab). A tab already
 * in its project's view, or with no project, is left out, so nothing reshuffles inside a view.
 * No moves means nothing to do: `closes` is then empty too. */
export function planProjectViews(
  roots: readonly string[],
  views: readonly ViewTabs[],
  tabs: Readonly<Record<TabId, Tab>>,
  lookups: ProjectLookups,
): SeparationPlan {
  const moving = new Map<string, TabId[]>();
  for (const view of views) {
    for (const tabId of view.tabIds) {
      const tab = tabs[tabId] as Tab | undefined;
      const path = tab ? tabProjectPath(tab, lookups) : null;
      const project = path ? projectRootOf(roots, path) : null;
      if (project === null || project === view.project) continue;
      const list = moving.get(project);
      if (list) list.push(tabId);
      else moving.set(project, [tabId]);
    }
  }
  if (moving.size === 0) return { moves: [], closes: [] };

  // A view with no project that every one of its tabs leaves (or that was empty) is closed. A
  // target view has a project or is new, so the bar never empties.
  const moved = new Set([...moving.values()].flat());
  const closes = views
    .filter((v) => !v.project && v.tabIds.every((id) => moved.has(id)))
    .map((v) => v.id);
  // Names are checked against the views that survive, so a closing "View 1" frees its name.
  const taken = new Set(views.filter((v) => !closes.includes(v.id)).map((v) => v.name));
  const moves = roots.flatMap((project): ProjectMove[] => {
    const tabIds = moving.get(project);
    if (!tabIds) return [];
    const existing = views.find((v) => v.project === project);
    if (existing) return [{ project, viewId: existing.id, name: existing.name, tabIds }];
    const name = projectViewName(project, taken);
    taken.add(name);
    return [{ project, viewId: null, name, tabIds }];
  });
  return { moves, closes };
}

/** A name for a new view of `project` that `taken` (the other views' names) does not use: the
 * folder name, else "folder (parent)", else that plus a counter. */
export function projectViewName(project: string, taken: ReadonlySet<string>): string {
  const folder = basename(project) || project;
  if (!taken.has(folder)) return folder;
  const parent = basename(dirname(project));
  const qualified = parent ? `${folder} (${parent})` : folder;
  if (!taken.has(qualified)) return qualified;
  let n = 2;
  while (taken.has(`${qualified} ${n}`)) n += 1;
  return `${qualified} ${n}`;
}
