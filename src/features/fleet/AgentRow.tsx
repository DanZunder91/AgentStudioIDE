/**
 * One row of the fleet — the recursive tree's unit, rendered flat.
 *
 * ── The 100%-CPU trap this is designed against ───────────────────────────────
 * cmux shipped a workspace sidebar where every list row subscribed to a store,
 * and it spun a core at 100% (issue #2586). We have the same shape — a list of
 * rows over a store — plus something they did not: a fleet of agents each
 * emitting telemetry. Two rules keep it cheap, and both are load-bearing:
 *
 *  1. **Subscribe to primitives, one field at a time.** Selecting the whole
 *     `AgentNode` would re-render this row on every `activity` tick, because
 *     `lastActivityAt` changes — a field this row does not even display.
 *     Selecting `agent.title` compares with Object.is and re-renders only when
 *     the title actually changes. Each subscription is a scalar; none allocate.
 *  2. **`memo` on primitive props.** `<AgentTree>` re-renders whenever any agent
 *     record changes; without this, that would cascade into every row.
 *
 * Net: one agent's status change re-renders exactly one row, and an `activity`
 * tick re-renders nothing at all.
 */

import { memo, useState, type DragEvent, type MouseEvent } from "react";

import { rootOf, useAppStore } from "../../app/store";
import { asAgentId, type AgentId } from "../../app/types";
// Right-click menu (Recover session): reused read-only — it owns surface/focus/dismissal,
// this row owns the items (same division as WorkspaceTree's menus).
import { ContextMenu } from "../../components/ContextMenu";
// The shared ✕ glyph — the same one the tab close uses, so the two dismissal
// affordances read identically.
import { CloseIcon, ResumeIcon } from "../../components/icons";
import { InlineEditInput } from "../../components/InlineEditInput";
import { useHomeDir } from "../../lib/homeDir";
import { tildeHome } from "../../lib/paths";
import { AgentStatusPill } from "./AgentStatusPill";
import { restoredMarkerCopy } from "./restoredMarker";
import { RuntimeIcon } from "./RuntimeIcon";
import { DEFAULT_AGENT_RUNTIME, runtimeMeta } from "./runtimes";
import { useResumeAgent } from "./useResumeAgent";
import "./fleet.css";

/** Indent per level. Applied as padding so the row's hit target stays full-width. */
const INDENT_PX = 14;

/**
 * A thumbtack for the pin toggle. Kept local (not `components/icons`)
 * so the whole affordance lives in the fleet feature; `filled` fills the head for
 * the pinned state, `currentColor` lets `.fleet-row__pin--active`'s accent tint
 * flow through. Stroke matches the other rail glyphs' 1.25 weight.
 */
function PinIcon({ size = 12, filled = false }: { size?: number; filled?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable={false}
    >
      {/* Pin head + collar (the fillable body) and the needle below it. */}
      <path d="M6 2h4l-.6 3 1.6 1.8v.7H5v-.7L6.6 5 6 2Z" />
      <path d="M8 7.5v6" />
    </svg>
  );
}

/**
 * Drag payload for reordering a ROOT agent within its folder (sortable rail). The
 * VALUE is the dragged agent's id; the drop target reads it back and calls
 * `moveRootAgent(dragged, target)` (dragged lands immediately before target).
 *
 * An agent-specific MIME so an agent-row drag, a folder-header drag
 * (FOLDER_DND_MIME) and a centre-pane tab drag (TAB_DND_MIME) never accept one
 * another.
 */
export const AGENT_DND_MIME = "application/x-agentstudio-agent";

/**
 * A dragover-readable marker encoding the source agent's FOLDER (cwd).
 *
 * `dataTransfer` VALUES are unreadable during `dragover` (protected mode until the
 * drop), but the TYPE list is — so the cwd is smuggled into a type name, letting a
 * `dragover` accept ONLY same-folder targets (root agents are grouped by cwd in the
 * rail, so a reorder must stay within one folder). Lowercased because the HTML5 DnD
 * spec lowercases every format string; a value-compare on drop still catches any
 * case-only collision. Cross-folder drags therefore never `preventDefault` — they
 * do nothing.
 */
export function agentCwdType(cwd: string): string {
  return `${AGENT_DND_MIME}-cwd:${cwd}`.toLowerCase();
}

/** A marker encoding the source agent's id — read on dragover to suppress the
 *  self-drop indicator (a self-drop is a no-op). Same rationale as `agentCwdType`. */
export function agentIdType(id: string): string {
  return `${AGENT_DND_MIME}-id:${id}`.toLowerCase();
}

export interface AgentRowProps {
  agentId: AgentId;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** Error (later waiting_input) somewhere below — surfaces on a collapsed row. */
  attention: boolean;
  /** Subtree status counts (0 when no children). Primitives, so memo holds. */
  rollupRunning: number;
  rollupDone: number;
  rollupError: number;
}

/** "3 running · 1 done · 1 error" — only the non-zero parts. Empty when all 0. */
function rollupSummary(running: number, done: number, error: number): string {
  const parts: string[] = [];
  if (running > 0) parts.push(`${running} running`);
  if (done > 0) parts.push(`${done} done`);
  if (error > 0) parts.push(`${error} error`);
  return parts.join(" · ");
}

function AgentRowImpl({
  agentId,
  depth,
  hasChildren,
  expanded,
  attention,
  rollupRunning,
  rollupDone,
  rollupError,
}: AgentRowProps) {
  // One scalar per subscription — see the header. Never select the node itself.
  // `?? ""` keeps it a string for the rename input; the empty case is only ever
  // the vanished-record race (status guard returns null just below).
  const title = useAppStore((s) => s.agents[agentId]?.title ?? "");
  const customTitle = useAppStore((s) => s.agents[agentId]?.customTitle ?? null);
  const status = useAppStore((s) => s.agents[agentId]?.status);
  const branch = useAppStore((s) => s.agents[agentId]?.branch);
  // `?? ""` keeps it a string (the vanished-record render exercises the empty
  // branch), so the drag handlers can pass it to `agentCwdType` without a fallback.
  const cwd = useAppStore((s) => s.agents[agentId]?.cwd ?? "");
  const unread = useAppStore((s) => s.agents[agentId]?.unread ?? 0);
  // `kind`, `pinned`, and `runtime` join the scalar subscriptions (one field
  // each — never the node; see the header's 100%-CPU note).
  const kind = useAppStore((s) => s.agents[agentId]?.kind);
  const pinned = useAppStore((s) => s.agents[agentId]?.pinned ?? false);
  const runtime = useAppStore((s) => s.agents[agentId]?.runtime ?? DEFAULT_AGENT_RUNTIME);
  // The "Resumed after restart" marker (open_agents.rs). The marker object is set once
  // at boot and replaced, never mutated, so selecting it compares by reference like a
  // scalar; `error` is the reason a dormant agent was not reopened.
  const restored = useAppStore((s) => s.agents[agentId]?.restored ?? null);
  const error = useAppStore((s) => s.agents[agentId]?.error);
  const selected = useAppStore((s) => s.selection.selectedAgentId === agentId);

  // The folder whose PAST sessions "Recover session…" lists. A sub-agent
  // has no folder of its own — its work belongs to its ROOT orchestrator's cwd
  // (the same `rootOf` walk the selection pivot uses) — so the walk, not this
  // row's `cwd`, names the folder. A scalar subscription like the rest.
  const rootCwd = useAppStore((s) => rootOf(s.agents, agentId)?.cwd ?? "");
  // For the subtitle's `~` (VISION: `trunk • ~/projects/gazelle`) — fetched once per
  // session for every row, then a plain value.
  const home = useHomeDir();

  const selectAgent = useAppStore((s) => s.agentActions.selectAgent);
  const toggleExpanded = useAppStore((s) => s.agentActions.toggleAgentExpanded);
  // `request*`, not the raw primitive: dismissing an agent tears down its PTY,
  // so it has to ask first when that session is still running.
  // `requestDismissAgent` falls straight through to `dismissAgent`
  // when the terminal is idle, so the ordinary case is unchanged.
  const requestDismissAgent = useAppStore((s) => s.agentActions.requestDismissAgent);
  const renameAgent = useAppStore((s) => s.agentActions.renameAgent);
  const resumeAgent = useResumeAgent();
  const pinAgent = useAppStore((s) => s.agentActions.pinAgent);
  const unpinAgent = useAppStore((s) => s.agentActions.unpinAgent);
  const moveRootAgent = useAppStore((s) => s.agentActions.moveRootAgent);
  const openSessionPickerTab = useAppStore((s) => s.layoutActions.openSessionPickerTab);

  const [editing, setEditing] = useState(false);
  // Right-click menu anchor — screen coords from the contextmenu event;
  // null = closed. The ContextMenu owns every dismissal path.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // Local drag chrome only — set in event handlers, never during render, so a row
  // that is not being dragged over keeps the memoized re-render budget.
  const [dragging, setDragging] = useState(false);
  const [dropTarget, setDropTarget] = useState(false);

  // The record can vanish between the parent's flatten and this render.
  if (status === undefined) return null;

  // The user's custom name wins; the caret / close / aria all follow it.
  const displayName = customTitle ?? title;

  // Pin is a ROOT-only affordance: sub-agents are transcript-derived,
  // so they re-materialize for free once their root resumes — nothing to pin. We
  // gate on BOTH depth and kind, not depth alone: an ORPHANED sub-agent (parent
  // not yet arrived) is surfaced at depth 0 by `linkAgent`, and it must NOT sprout
  // a pin button in that transient window.
  const isRoot = depth === 0 && kind === "orchestrator";
  const finishedRoot = isRoot && (status === "done" || status === "error");
  const canResume = finishedRoot && (runtimeMeta(runtime)?.supportsResume ?? false);
  const restoredCopy = restored ? restoredMarkerCopy(restored, error) : null;

  // ── drag-to-reorder (root rows only) ──────────────────────────────────────
  // Only ROOT orchestrators reorder; sub-agents are transcript-derived and their
  // order is structural, so they are neither drag sources nor drop targets.
  const onDragStart = (e: DragEvent) => {
    if (!isRoot) return;
    e.dataTransfer.setData(AGENT_DND_MIME, agentId);
    // Markers (empty values) read on dragover: cwd gates to same-folder targets,
    // id suppresses the self-drop indicator. The payload rides on AGENT_DND_MIME.
    e.dataTransfer.setData(agentCwdType(cwd), "");
    e.dataTransfer.setData(agentIdType(agentId), "");
    e.dataTransfer.effectAllowed = "move";
    setDragging(true);
  };

  const onDragEnd = () => setDragging(false);

  const onDragOver = (e: DragEvent) => {
    if (!isRoot) return;
    const dt = e.dataTransfer;
    if (!dt.types.includes(AGENT_DND_MIME)) return; // not an agent drag
    if (!dt.types.includes(agentCwdType(cwd))) return; // different folder → reject
    if (dt.types.includes(agentIdType(agentId))) return; // dragged over itself
    e.preventDefault();
    dt.dropEffect = "move";
    setDropTarget(true);
  };

  const onDragLeave = (e: DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropTarget(false);
  };

  // ── right-click → "Recover session…" ──────────────────────────────────────
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault(); // suppress the OS/webview menu (WorkspaceTree's rule)
    setMenu({ x: e.clientX, y: e.clientY });
  };

  const onDrop = (e: DragEvent) => {
    if (!isRoot || !e.dataTransfer.types.includes(AGENT_DND_MIME)) return;
    e.preventDefault();
    setDropTarget(false);
    const dragged = e.dataTransfer.getData(AGENT_DND_MIME);
    // Same-folder verified by the cwd marker (the "compare on drop" gate); a
    // self-drop is a no-op (moveRootAgent(self, self) would send it to the end).
    if (dragged && dragged !== agentId && e.dataTransfer.types.includes(agentCwdType(cwd))) {
      moveRootAgent(asAgentId(dragged), agentId);
    }
  };

  // Shown only when collapsed: expanded, the children are right there with their
  // own pills, so a summary would be redundant noise.
  const collapsed = hasChildren && !expanded;
  const summary = collapsed ? rollupSummary(rollupRunning, rollupDone, rollupError) : "";
  const showAttention = collapsed && attention;

  const className = [
    "fleet-row",
    selected && "fleet-row--selected",
    depth > 0 && "fleet-row--child",
    (status === "done" || status === "error") && "fleet-row--finished",
    showAttention && "fleet-row--attention",
    dragging && "fleet-row--dragging",
    dropTarget && "fleet-row--drop-target",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      className={className}
      style={{ paddingLeft: 10 + depth * INDENT_PX }}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={hasChildren ? expanded : undefined}
      aria-level={depth + 1}
      tabIndex={selected ? 0 : -1}
      // Root rows are drag-to-reorder handles; a row in inline-rename is frozen so
      // the text drag-select still works (mirrors TabBar). Sub-agents never drag.
      draggable={isRoot && !editing}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onContextMenu={onContextMenu}
      onClick={() => selectAgent(agentId)}
      onKeyDown={(e) => {
        // Only when the ROW itself has focus. Without this guard the row would
        // preventDefault Enter/Space even while a child control (the caret, the
        // ✕) is focused — swallowing that button's own keyboard activation and
        // selecting the row instead.
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectAgent(agentId);
        }
      }}
    >
      <div className="fleet-row__head">
        {/* Reserved even when absent so titles line up across siblings. */}
        <span className="fleet-row__caret">
          {hasChildren && (
            <button
              type="button"
              className="fleet-row__caret-btn"
              aria-label={expanded ? `Collapse ${displayName}` : `Expand ${displayName}`}
              onClick={(e) => {
                e.stopPropagation(); // disclosure is not selection
                toggleExpanded(agentId);
              }}
            >
              {expanded ? "▾" : "▸"}
            </button>
          )}
        </span>
        {/* The fan-out connector ("↳ explore-codebase") for sub-agents;
            root rows show the runtime glyph (Claude / AGY) right before the title. */}
        {depth > 0 ? (
          <span className="fleet-row__connector" aria-hidden="true">
            ↳
          </span>
        ) : (
          <RuntimeIcon runtime={runtime} size={13} />
        )}
        {editing ? (
          <InlineEditInput
            className="fleet-row__title-input"
            ariaLabel={`Rename agent ${displayName}`}
            value={displayName}
            onCommit={(name) => {
              setEditing(false);
              renameAgent(agentId, name);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <span
            className="fleet-row__title"
            onDoubleClick={(e) => {
              e.stopPropagation(); // rename, not select
              setEditing(true);
            }}
          >
            {displayName}
          </span>
        )}
        {/* A collapsed subtree with an error below lights up here — the "know
            without expanding" attention signal, bubbled from any depth. */}
        {showAttention && (
          <span
            className="fleet-row__attention-dot"
            role="img"
            aria-label="Attention needed below"
            title="Attention needed below"
          />
        )}
        {unread > 0 && (
          <span className="fleet-row__unread" aria-label={`${unread} unread`}>
            {unread}
          </span>
        )}
        {/* Pin 📌 — root agents only. `aria-pressed` gives it toggle
            semantics (an on/off control, unlike the one-shot ✕). Stays in the DOM
            (never display:none) so keyboard/AT reach it even while hover-hidden;
            a PINNED row keeps it visible + accent-tinted (see fleet.css) — the
            at-a-glance "this comes back" signal. `stopPropagation`: pinning is not
            selecting. */}
        {isRoot && (
          <button
            type="button"
            className={["fleet-row__pin", pinned && "fleet-row__pin--active"]
              .filter(Boolean)
              .join(" ")}
            aria-pressed={pinned}
            aria-label={pinned ? `Unpin ${displayName}` : `Pin ${displayName}`}
            // Every open agent comes back after a restart now (open_agents.rs); what a
            // pin adds is that it comes back even after it ENDED (/exit, a crash).
            title={pinned ? "Unpin agent" : "Pin agent (it comes back on restart even after it ends)"}
            onClick={(e) => {
              e.stopPropagation();
              if (pinned) unpinAgent(agentId);
              else pinAgent(agentId);
            }}
          >
            <PinIcon size={12} filled={pinned} />
          </button>
        )}
        {/* ↻ Resume: a root whose `claude` ended —
            crashed, killed by the OS, or exited — continues its saved conversation
            in a new agent, same folder. Only on finished roots: a live session is
            never resumed twice. `stopPropagation`: resuming is not selecting. */}
        {canResume && (
          <button
            type="button"
            className="fleet-row__resume"
            aria-label={`Resume conversation ${displayName}`}
            title="Resume this conversation (claude --resume)"
            onClick={(e) => {
              e.stopPropagation();
              void resumeAgent(agentId, cwd);
            }}
          >
            <ResumeIcon size={12} />
          </button>
        )}
        {/* Dismiss ✕. `stopPropagation` so dismissing does
            not also select the row on its way out. Subtle until hover, but a
            real button — labelled and keyboard-reachable. */}
        <button
          type="button"
          className="fleet-row__close"
          aria-label={`Close agent ${displayName}`}
          title="Close agent"
          onClick={(e) => {
            e.stopPropagation();
            requestDismissAgent(agentId);
          }}
        >
          <CloseIcon size={11} />
        </button>
      </div>
      <div className="fleet-row__status">
        <AgentStatusPill status={status} />
        {/* Roll-up of the hidden subtree — the payoff of collapsing a wall of
            children: know its health at a glance. */}
        {summary && <span className="fleet-row__rollup">{summary}</span>}
        {/* "Resumed after restart" — until its next turn (open_agents.rs). Text, not
            only a tooltip: "was working" is the one thing the user must not miss. */}
        {restoredCopy && (
          <span className="fleet-row__restored" title={restoredCopy.tooltip}>
            {restoredCopy.label}
          </span>
        )}
      </div>
      {/* "trunk • ~/projects/gazelle" — the row's subtitle. Two
          parts so a long path is clipped at ITS head and never eats the branch (one
          right-to-left box clipped the branch: Windows showed "…tive • C:\Users\…");
          the hover keeps the whole thing. */}
      <div className="fleet-row__meta" title={branch ? `${branch} • ${cwd}` : cwd}>
        {branch ? (
          <>
            <span className="fleet-row__branch">{branch}</span>
            <span className="fleet-row__sep"> • </span>
          </>
        ) : null}
        <span className="fleet-row__cwd">
          <bdi dir="ltr">{tildeHome(cwd, home)}</bdi>
        </span>
      </div>
      {/* Right-click menu. One item: open the folder's past-sessions
          picker. The FOLDER is the root's cwd (see `rootCwd`), so the same
          picker tab serves a whole subtree — the store dedupes it by cwd. */}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          ariaLabel={`Actions for agent ${displayName}`}
          onClose={() => setMenu(null)}
          items={[
            ...(canResume
              ? [{ label: "Resume conversation", onSelect: () => void resumeAgent(agentId, cwd) }]
              : []),
            {
              label: "Recover session…",
              onSelect: () => openSessionPickerTab(rootCwd),
            },
          ]}
        />
      )}
    </li>
  );
}

export const AgentRow = memo(AgentRowImpl);
