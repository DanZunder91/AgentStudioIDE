/**
 * RuntimeIcon — renders the brand glyph for an agent's runtime.
 *
 * Shared across the left rail (`AgentRow`), pane tabs (`TabBar`), the launch
 * picker (`RuntimePickerMenu`), and the Settings default-agent selector.
 */

import { ClaudeIcon, GeminiIcon, TerminalIcon } from "../../components/icons";

export interface RuntimeIconProps {
  runtime: string;
  size?: number;
}

export function RuntimeIcon({ runtime, size = 13 }: RuntimeIconProps): React.JSX.Element {
  if (runtime === "claude-code") {
    return (
      <span className="runtime-icon runtime-icon--claude" title="Claude">
        <ClaudeIcon size={size} />
      </span>
    );
  }
  if (runtime === "agy") {
    return (
      <span className="runtime-icon runtime-icon--agy" title="AGY (Gemini)">
        <GeminiIcon size={size} />
      </span>
    );
  }
  return (
    <span className="runtime-icon runtime-icon--unknown" title={runtime}>
      <TerminalIcon size={size} />
    </span>
  );
}
