/**
 * Agent runtime registry — the single source of truth for supported runtimes.
 *
 * Pure and dependency-free (zero store imports), so `src/app/store.ts`, fleet
 * components, TabBar, SettingsMenu, ContextBar, and TerminalRegistry can all
 * share one definition without circular imports. Adding a future runtime is one
 * entry in `AGENT_RUNTIMES`.
 */

export type AgentRuntimeId = "claude-code" | "agy";

export interface AgentRuntimeOption {
  readonly id: AgentRuntimeId;
  readonly label: string;
  readonly subtitle: string;
  readonly defaultTitle: string;
  readonly supportsResume: boolean;
  readonly supportsContext: boolean;
}

export const DEFAULT_AGENT_RUNTIME: AgentRuntimeId = "claude-code";

export const AGENT_RUNTIMES: readonly AgentRuntimeOption[] = [
  {
    id: "claude-code",
    label: "Claude",
    subtitle: "Claude Code CLI",
    defaultTitle: "claude",
    supportsResume: true,
    supportsContext: true,
  },
  {
    id: "agy",
    label: "AGY",
    subtitle: "Gemini · Antigravity CLI",
    defaultTitle: "agy",
    supportsResume: false,
    supportsContext: false,
  },
];

/** Type guard for known runtime ids. */
export function isAgentRuntimeId(value: unknown): value is AgentRuntimeId {
  return typeof value === "string" && AGENT_RUNTIMES.some((r) => r.id === value);
}

/** Coerce a persisted/untrusted value to a valid runtime id, falling back to default. */
export function normalizeAgentRuntime(value: string | null | undefined): AgentRuntimeId {
  return isAgentRuntimeId(value) ? value : DEFAULT_AGENT_RUNTIME;
}

/** Look up runtime metadata by id, or undefined for an unknown/future runtime. */
export function runtimeMeta(runtime: string): AgentRuntimeOption | undefined {
  return AGENT_RUNTIMES.find((r) => r.id === runtime);
}

/** Human-readable runtime label ("Claude", "AGY", or the raw id if unknown). */
export function runtimeLabel(runtime: string): string {
  return runtimeMeta(runtime)?.label ?? runtime;
}
