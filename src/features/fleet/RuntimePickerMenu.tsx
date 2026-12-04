/**
 * RuntimePickerMenu — lightweight anchored popover for choosing which agent
 * runtime (Claude, AGY, …) to launch.
 *
 * Used by both the LeftRail header `+` ("Open project folder") and each
 * FolderGroupRow's per-folder `+` button. Follows SettingsMenu's dismissal
 * conventions: installs window Escape + outside-mousedown listeners only while
 * open, ignoring clicks inside the menu or its anchor wrapper.
 */

import { useEffect, useRef, type RefObject } from "react";

import { useAppStore } from "../../app/store";
import { RuntimeIcon } from "./RuntimeIcon";
import { AGENT_RUNTIMES, type AgentRuntimeId } from "./runtimes";
import "./fleet.css";

export interface RuntimePickerMenuProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  ariaLabel: string;
  onSelect: (runtime: AgentRuntimeId) => void;
  onClose: () => void;
}

export function RuntimePickerMenu({
  open,
  anchorRef,
  ariaLabel,
  onSelect,
  onClose,
}: RuntimePickerMenuProps): React.JSX.Element | null {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const defaultAgentRuntime = useAppStore((s) => s.defaultAgentRuntime);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // Non-null: the menu div is mounted whenever `open` is true.
      if (menuRef.current!.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [open, anchorRef, onClose]);

  if (!open) return null;

  return (
    <div
      ref={menuRef}
      className="runtime-picker"
      role="menu"
      aria-label={ariaLabel}
      data-testid="runtime-picker-menu"
    >
      {AGENT_RUNTIMES.map((rt) => (
        <button
          key={rt.id}
          type="button"
          role="menuitem"
          className="runtime-picker__item"
          data-runtime={rt.id}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
            onSelect(rt.id);
          }}
        >
          <RuntimeIcon runtime={rt.id} size={14} />
          <span className="runtime-picker__body">
            <span className="runtime-picker__row">
              <span className="runtime-picker__label">{rt.label}</span>
              {rt.id === defaultAgentRuntime && (
                <span className="runtime-picker__badge">Default</span>
              )}
            </span>
            <span className="runtime-picker__subtitle">{rt.subtitle}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
