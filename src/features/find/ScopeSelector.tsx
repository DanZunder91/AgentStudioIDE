/** The scope picker both find overlays share: Module (one open root, or all) or Directory (any
 * folder by path, seeded from the module). Tab, path and recents live in the store, so they
 * outlive a close and are shared; the module pick is per overlay and per open, as before. */

import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { useEffect, useMemo, useState } from "react";

import { useAppStore, workspaceRoots, type FindScopeMode } from "../../app/store";
import { useHomeDir } from "../../lib/homeDir";
import { joinPath, trimTrailingSeparators } from "../../lib/paths";
import { getTerminalMeta } from "../terminal";
import { readDir } from "../workspace/workspaceIpc";
import {
  contextRoot,
  rememberContextTab,
  type ContextMemory,
  type TerminalCwdLookup,
} from "./contextScope";

/** "All modules": search every open root. The leading space keeps it from colliding with a real
 * path. */
export const ALL_WORKSPACES = " all";

/** The Module tab's pick: an open root, `ALL_WORKSPACES`, or null until one is open. */
export interface ScopeValue {
  workspace: string | null;
}

/** Last path segment — a root's display label. Tolerates trailing / both separators. */
export function folderName(path: string): string {
  const parts = path.split(/[/\\]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** Primary root first, then `workspaceRoots`, deduped. The primary lets search work with no other
 * roots open. */
export function workspaceOptions(primary: string | null, roots: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of [primary, ...roots]) {
    if (path && !seen.has(path)) {
      seen.add(path);
      out.push(path);
    }
  }
  return out;
}

/** The Directory field's text as a path: `~` expanded once the home folder is known, trailing
 * separators dropped (not the root's own). "" stays "". */
export function directoryPath(text: string, home: string | null): string {
  const t = text.trim();
  if (t === "") return "";
  let path = t;
  if (home !== null && (t === "~" || t.startsWith("~/") || t.startsWith("~\\"))) {
    path = t === "~" ? home : joinPath(home, t.slice(2));
  }
  return trimTrailingSeparators(path);
}

/** A `read_dir` refusal as the Directory field states it. */
export function describeDirError(reason: unknown): string {
  const msg = String(reason);
  if (msg.includes("does not exist")) return "No such folder.";
  if (msg.includes("outside the allowed")) return "That folder is not inside an open project.";
  if (msg.includes("not a directory")) return "That path is a file, not a folder.";
  return msg;
}

/** A plain terminal's PTY spawn cwd (`TerminalMeta.cwd`), null before it opens; a live `cd` is
 * not tracked. */
const terminalCwd: TerminalCwdLookup = (id) => {
  const meta = getTerminalMeta(id);
  return meta ? meta.cwd : null;
};

/** Last focused tab that could name a folder. A module-level subscription, so it sees focus moves
 * while both overlays are closed; validated against the live tabs on every read. */
let contextMemory: ContextMemory | null = rememberContextTab(null, useAppStore.getState());
useAppStore.subscribe((s) => {
  contextMemory = rememberContextTab(contextMemory, s);
});

/** Typing settles this long before the path is checked, so a half-typed path is never searched. */
export const DIR_CHECK_MS = 150;

/** One checked path: `error` null means it is a folder `read_dir` accepts. */
interface DirCheck {
  path: string;
  error: string | null;
}

export interface Scope {
  mode: FindScopeMode;
  /** The Module tab's value: the user's pick this open, else the context default. */
  effectiveScope: ScopeValue;
  /** The Module dropdown's roots (primary first). */
  modules: string[];
  /** True when the Module tab is on "All modules". */
  isAll: boolean;
  /** Roots a search fans out over, one search each: every module, one module, or the directory.
   * A bad path keeps the last good one, so its results stay up. */
  scopeRoots: string[];
  /** The Directory field: its text, and why the path cannot be searched (null when it can). */
  directory: { text: string; error: string | null };
  /** What the results area says while `scopeRoots` is empty. */
  emptyText: string;
  recentDirs: string[];
  setMode: (mode: FindScopeMode) => void;
  /** An explicit module pick; the Directory path restarts from it. */
  pickModule: (workspace: string | null) => void;
  setDirectoryText: (text: string) => void;
  /** Enter / blur on the field: a path that checked out joins the recents. */
  commitDirectory: () => void;
  /** A recent or a folder-picker choice: set and remembered at once. */
  chooseDirectory: (path: string) => void;
}

const UNPINNED: ScopeValue = { workspace: null };

/** Module default: the open root owning the focused tab (else the last such tab, else the
 * primary), resolved once per closed→open edge, which also drops the pick. Closed, resolves
 * nothing. Without `open`: once, on mount. */
export function useScope(open = true): Scope {
  const workspaceRoot = useAppStore((s) => s.workspaceRoot);
  const rootAgentIds = useAppStore((s) => s.rootAgentIds);
  const agents = useAppStore((s) => s.agents);
  const browseRoots = useAppStore((s) => s.browseRoots);
  const mode = useAppStore((s) => s.findScopeMode);
  const dirText = useAppStore((s) => s.findDirectory);
  const recentDirs = useAppStore((s) => s.findRecentDirs);
  const ui = useAppStore((s) => s.uiActions);
  const home = useHomeDir();

  const allRoots = useMemo(
    () => workspaceOptions(workspaceRoot, workspaceRoots({ rootAgentIds, agents, browseRoots })),
    [workspaceRoot, rootAgentIds, agents, browseRoots],
  );

  const [scope, setScope] = useState<ScopeValue>(UNPINNED);
  // The context root this open started with — `undefined` while closed (or not
  // yet taken), `{ root }` once taken; `root` is null when no context root exists.
  const [opened, setOpened] = useState<{ root: string | null } | undefined>(undefined);
  const resolving = open && opened === undefined;
  // Live only on the edge render: a primitive (a root or null), and a constant
  // null the rest of the time, so nothing re-renders off it while open or closed.
  const contextNow = useAppStore((s) =>
    resolving ? contextRoot(allRoots, s, terminalCwd, contextMemory) : null,
  );
  // Adjusted during render, not in an effect, so the first open frame already shows the context
  // workspace.
  if (resolving) {
    setOpened({ root: contextNow });
    setScope(UNPINNED);
  } else if (!open && opened !== undefined) {
    setOpened(undefined);
  }
  const openedWith = resolving ? contextNow : (opened?.root ?? null);
  // A snapshot whose root has since been closed is dropped, never searched.
  const defaultWorkspace =
    (openedWith !== null && allRoots.includes(openedWith) ? openedWith : null) ??
    allRoots[0] ??
    null;
  const effectiveScope: ScopeValue = { workspace: scope.workspace ?? defaultWorkspace };
  const isAll = effectiveScope.workspace === ALL_WORKSPACES;
  const moduleRoot = isAll ? null : effectiveScope.workspace;

  // Directory: each settled path is checked with `read_dir` before it is searched; until then
  // (and after a failed check) the last path that passed stays searched, else the path as typed.
  const candidate = directoryPath(dirText ?? "", home);
  const [check, setCheck] = useState<DirCheck | null>(null);
  const [lastGood, setLastGood] = useState<string | null>(null);
  const checked = check !== null && check.path === candidate;
  const needsCheck = open && mode === "directory" && candidate !== "" && !checked;
  useEffect(() => {
    if (!needsCheck) return;
    let live = true;
    const timer = setTimeout(() => {
      readDir(candidate).then(
        () => {
          if (!live) return;
          setCheck({ path: candidate, error: null });
          setLastGood(candidate);
        },
        (reason: unknown) => {
          if (live) setCheck({ path: candidate, error: describeDirError(reason) });
        },
      );
    }, DIR_CHECK_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [needsCheck, candidate]);

  const dirRoot =
    checked && check.error === null ? candidate : (lastGood ?? (checked ? null : candidate || null));
  const dirError = checked ? check.error : null;

  // Memoized so its reference is stable while the set is unchanged — the overlays list it in a
  // debounced effect's deps, and a fresh array each render would re-fire the search every render.
  const scopeRoots = useMemo(() => {
    if (mode === "directory") return dirRoot ? [dirRoot] : [];
    return isAll ? allRoots : moduleRoot ? [moduleRoot] : [];
  }, [mode, dirRoot, isAll, allRoots, moduleRoot]);

  return {
    mode,
    effectiveScope,
    modules: allRoots,
    isAll,
    scopeRoots,
    directory: { text: dirText ?? "", error: dirError },
    emptyText: mode === "directory" ? "Type a folder path to search in." : "Open a folder to search.",
    recentDirs,
    setMode: (next) => {
      ui.setFindScopeMode(next);
      // First visit: start from the module on screen ("All modules": the first one).
      if (next === "directory" && (dirText ?? "") === "") {
        const seed = moduleRoot ?? allRoots[0] ?? null;
        if (seed !== null) ui.setFindDirectory(seed);
      }
    },
    pickModule: (workspace) => {
      setScope({ workspace });
      if (workspace !== null && workspace !== ALL_WORKSPACES) ui.setFindDirectory(workspace);
    },
    setDirectoryText: (text) => ui.setFindDirectory(text),
    commitDirectory: () => {
      if (checked && check.error === null) ui.rememberFindDir(candidate);
    },
    chooseDirectory: (path) => {
      ui.setFindDirectory(path);
      ui.rememberFindDir(path);
    },
  };
}

const MODES: { mode: FindScopeMode; label: string }[] = [
  { mode: "module", label: "Module" },
  { mode: "directory", label: "Directory" },
];

export function ScopeSelector({ scope }: { scope: Scope }): React.JSX.Element {
  return (
    <>
      <div className="find-scope">
        <div className="find-scope__modes" role="radiogroup" aria-label="Search in">
          {MODES.map(({ mode, label }) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={scope.mode === mode}
              className={
                scope.mode === mode ? "find-scope__mode find-scope__mode--on" : "find-scope__mode"
              }
              onClick={() => scope.setMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        {scope.mode === "module" ? <ModuleSelect scope={scope} /> : <DirectoryField scope={scope} />}
      </div>
      {scope.mode === "directory" && scope.directory.error !== null && (
        <p className="find-scope__error" role="alert" data-testid="find-scope-error">
          {scope.directory.error}
        </p>
      )}
    </>
  );
}

function ModuleSelect({ scope }: { scope: Scope }): React.JSX.Element {
  return (
    <select
      className="find-scope__select"
      aria-label="Module"
      value={scope.effectiveScope.workspace ?? ""}
      onChange={(e) => scope.pickModule(e.target.value || null)}
    >
      {scope.modules.length === 0 ? (
        <option value="">No folder open</option>
      ) : (
        <>
          {/* First, before the individual roots: the fan-out over every root. */}
          <option value={ALL_WORKSPACES}>All modules</option>
          {scope.modules.map((path) => (
            <option key={path} value={path}>
              {folderName(path)}
            </option>
          ))}
        </>
      )}
    </select>
  );
}

function DirectoryField({ scope }: { scope: Scope }): React.JSX.Element {
  const [recentOpen, setRecentOpen] = useState(false);
  const { text, error } = scope.directory;
  const choose = (path: string) => {
    setRecentOpen(false);
    scope.chooseDirectory(path);
  };
  const browse = () => {
    // No dialog capability (a torn-off window) or a cancel: nothing changes.
    openFolderDialog({ directory: true, multiple: false, defaultPath: text || undefined }).then(
      (picked) => {
        if (typeof picked === "string") choose(picked);
      },
      () => {},
    );
  };
  return (
    <div className="find-scope__dir">
      <input
        className="find-scope__dir-input"
        aria-label="Directory"
        aria-invalid={error !== null}
        spellCheck={false}
        autoComplete="off"
        value={text}
        placeholder="Folder path"
        onChange={(e) => scope.setDirectoryText(e.target.value)}
        onBlur={scope.commitDirectory}
        onKeyDown={(e) => {
          if (e.key === "Enter") scope.commitDirectory();
        }}
      />
      <button
        type="button"
        className="find-scope__dir-btn"
        aria-label="Recent directories"
        aria-expanded={recentOpen}
        disabled={scope.recentDirs.length === 0}
        onClick={() => setRecentOpen((v) => !v)}
      >
        ▾
      </button>
      <button
        type="button"
        className="find-scope__dir-btn"
        aria-label="Choose a folder"
        onClick={browse}
      >
        …
      </button>
      {recentOpen && (
        <ul className="find-scope__recents" role="listbox" aria-label="Recent directories">
          {scope.recentDirs.map((path) => (
            <li key={path} role="option" aria-selected={path === text}>
              <button type="button" className="find-scope__recent" onClick={() => choose(path)}>
                {path}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
