/** Closes every connection through the capture proxy, for agents left offline by a sleep or a
 * Wi-Fi change. The popover stays open: the result shows in the item. */
import { useState } from "react";

import { netcapResetConnections } from "../network/netcapIpc";

type View =
  | { phase: "idle" }
  | { phase: "working" }
  | { phase: "done"; closed: number }
  | { phase: "failed"; message: string };

function hintFor(view: View): string {
  switch (view.phase) {
    case "idle":
      return "For agents stuck offline after sleep or a Wi-Fi change. Cuts off requests in progress; agents reconnect.";
    case "working":
      return "Closing connections…";
    case "done":
      if (view.closed === 0) return "No connections were open.";
      return `Closed ${view.closed} connection${view.closed === 1 ? "" : "s"}. Agents reconnect on their next request.`;
    case "failed":
      return `Couldn't reset connections: ${view.message}`;
  }
}

export function ResetConnectionsItem(): React.JSX.Element {
  const [view, setView] = useState<View>({ phase: "idle" });
  const working = view.phase === "working";

  const reset = () => {
    setView({ phase: "working" });
    netcapResetConnections().then(
      (closed) => setView({ phase: "done", closed }),
      (e: unknown) => setView({ phase: "failed", message: e instanceof Error ? e.message : String(e) }),
    );
  };

  return (
    <button
      type="button"
      role="menuitem"
      className="settings-menu__item"
      data-testid="settings-reset-connections"
      disabled={working}
      aria-busy={working}
      onClick={reset}
    >
      <span className="settings-menu__label-text">Reset network connections</span>
      <span
        className={`settings-menu__hint settings-menu__hint--wrap${view.phase === "failed" ? " settings-menu__hint--problem" : ""}`}
        data-testid="settings-reset-connections-hint"
        aria-live="polite"
      >
        {hintFor(view)}
      </span>
    </button>
  );
}
