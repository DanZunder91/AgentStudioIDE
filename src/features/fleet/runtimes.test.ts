import { describe, expect, it } from "vitest";

import {
  AGENT_RUNTIMES,
  DEFAULT_AGENT_RUNTIME,
  isAgentRuntimeId,
  normalizeAgentRuntime,
  runtimeLabel,
  runtimeMeta,
} from "./runtimes";

describe("runtimes registry", () => {
  it("lists Claude and AGY with accurate capabilities", () => {
    expect(DEFAULT_AGENT_RUNTIME).toBe("claude-code");
    expect(AGENT_RUNTIMES.map((r) => r.id)).toEqual(["claude-code", "agy"]);

    const claude = runtimeMeta("claude-code");
    expect(claude).toMatchObject({
      label: "Claude",
      subtitle: "Claude Code CLI",
      defaultTitle: "claude",
      supportsResume: true,
      supportsContext: true,
    });

    const agy = runtimeMeta("agy");
    expect(agy).toMatchObject({
      label: "AGY",
      subtitle: "Gemini · Antigravity CLI",
      defaultTitle: "agy",
      supportsResume: false,
      supportsContext: false,
    });

    expect(runtimeMeta("unknown-runtime")).toBeUndefined();
  });

  it("isAgentRuntimeId accepts only known runtime ids", () => {
    expect(isAgentRuntimeId("claude-code")).toBe(true);
    expect(isAgentRuntimeId("agy")).toBe(true);
    expect(isAgentRuntimeId("codex")).toBe(false);
    expect(isAgentRuntimeId("")).toBe(false);
    expect(isAgentRuntimeId(null)).toBe(false);
    expect(isAgentRuntimeId(undefined)).toBe(false);
    expect(isAgentRuntimeId(42)).toBe(false);
  });

  it("normalizeAgentRuntime preserves valid ids and falls back to default", () => {
    expect(normalizeAgentRuntime("claude-code")).toBe("claude-code");
    expect(normalizeAgentRuntime("agy")).toBe("agy");
    expect(normalizeAgentRuntime(null)).toBe("claude-code");
    expect(normalizeAgentRuntime(undefined)).toBe("claude-code");
    expect(normalizeAgentRuntime("future-cli")).toBe("claude-code");
  });

  it("runtimeLabel returns the friendly label or falls back to the raw id", () => {
    expect(runtimeLabel("claude-code")).toBe("Claude");
    expect(runtimeLabel("agy")).toBe("AGY");
    expect(runtimeLabel("custom-bot")).toBe("custom-bot");
  });
});
