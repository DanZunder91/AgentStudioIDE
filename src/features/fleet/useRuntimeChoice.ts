/** A `+` button's runtime choice: it opens the Claude/AGY menu, or, with Settings' "Don't ask" on,
 * launches the default agent at once. `launch` gets the runtime either way. The caller owns the
 * anchor ref: returning it here makes the React Compiler treat every field as a ref. */

import { useCallback, useState } from "react";

import { useAppStore } from "../../app/store";
import type { AgentRuntimeId } from "./runtimes";

export function useRuntimeChoice(launch: (runtime: AgentRuntimeId) => void) {
  const skipMenu = useAppStore((s) => s.alwaysUseDefaultAgent);
  const defaultRuntime = useAppStore((s) => s.defaultAgentRuntime);
  const [open, setOpen] = useState(false);
  const onClose = useCallback(() => setOpen(false), []);

  return {
    skipMenu,
    defaultRuntime,
    triggerProps: {
      "aria-haspopup": skipMenu ? undefined : ("menu" as const),
      "aria-expanded": skipMenu ? undefined : open,
      onClick: () => (skipMenu ? launch(defaultRuntime) : setOpen((v) => !v)),
    },
    menuProps: { open: open && !skipMenu, onSelect: launch, onClose },
  };
}
