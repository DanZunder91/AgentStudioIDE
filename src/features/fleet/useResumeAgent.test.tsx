import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ agentResumeSession: vi.fn() }));
vi.mock("./fleetIpc", () => ipc);
const launch = vi.hoisted(() => vi.fn(() => "new-agent"));
vi.mock("./useLaunchAgent", () => ({ useLaunchAgent: () => launch }));
const reg = vi.hoisted(() => ({ writeTerminalNotice: vi.fn() }));
vi.mock("../terminal/TerminalRegistry", () => reg);

import { useAppStore } from "../../app/store";
import { asAgentId } from "../../app/types";
import { resetFleetStore, wireAgent } from "../../test/fleet-harness";
import { resetStore } from "../../test/store-harness";
import { resumeRefusal, useResumeAgent } from "./useResumeAgent";

describe("useResumeAgent", () => {
  beforeEach(() => {
    resetStore();
    resetFleetStore();
    vi.clearAllMocks();
  });

  it("resumes the agent's own saved session in the same folder", async () => {
    ipc.agentResumeSession.mockResolvedValue("sess-123");
    const { result } = renderHook(() => useResumeAgent());
    const id = await result.current(asAgentId("old"), "/projects/gazelle");
    expect(ipc.agentResumeSession).toHaveBeenCalledWith("old");
    expect(launch).toHaveBeenCalledWith("/projects/gazelle", {
      resumeSessionId: "sess-123",
      runtime: "claude-code",
    });
    expect(id).toBe("new-agent");
  });

  it("preserves the finished agent's runtime even when defaultAgentRuntime is AGY", async () => {
    useAppStore.setState((s) => {
      s.defaultAgentRuntime = "agy";
      const oldId = asAgentId("old-claude");
      s.agents[oldId] = {
        ...wireAgent({ id: oldId, runtime: "claude-code", status: "done" }),
        childIds: [],
        sessionId: null,
        expanded: false,
        unread: 0,
      };
    });
    ipc.agentResumeSession.mockResolvedValue("sess-456");
    const { result } = renderHook(() => useResumeAgent());

    await result.current(asAgentId("old-claude"), "/projects/gazelle");

    expect(launch).toHaveBeenCalledWith("/projects/gazelle", {
      resumeSessionId: "sess-456",
      runtime: "claude-code",
    });
  });

  it("resumes a finished AGY root with runtime 'agy' even when defaultAgentRuntime is claude-code", async () => {
    useAppStore.setState((s) => {
      s.defaultAgentRuntime = "claude-code";
      const oldId = asAgentId("old-agy");
      s.agents[oldId] = {
        ...wireAgent({ id: oldId, runtime: "agy", status: "done" }),
        childIds: [],
        sessionId: null,
        expanded: false,
        unread: 0,
      };
    });
    ipc.agentResumeSession.mockResolvedValue("agy-conv-789");
    const { result } = renderHook(() => useResumeAgent());

    await result.current(asAgentId("old-agy"), "/projects/gazelle");

    expect(ipc.agentResumeSession).toHaveBeenCalledWith("old-agy");
    expect(launch).toHaveBeenCalledWith("/projects/gazelle", {
      resumeSessionId: "agy-conv-789",
      runtime: "agy",
    });
  });

  it("a refusal is shown in the ended agent's terminal and nothing launches", async () => {
    ipc.agentResumeSession.mockRejectedValue("no-session");
    const { result } = renderHook(() => useResumeAgent());
    expect(await result.current(asAgentId("old"), "/projects")).toBeNull();
    expect(launch).not.toHaveBeenCalled();
    expect(reg.writeTerminalNotice).toHaveBeenCalledWith(
      "old",
      "Can't resume: this agent has no saved conversation yet.",
    );
  });
});

describe("resumeRefusal", () => {
  it("maps every Rust code, and falls back to the raw text", () => {
    expect(resumeRefusal("not-finished")).toMatch(/still running/);
    expect(resumeRefusal(new Error("not-a-root"))).toMatch(/Only a root agent/);
    expect(resumeRefusal("supervisor dropped the reply")).toBe(
      "Can't resume: supervisor dropped the reply",
    );
  });
});
