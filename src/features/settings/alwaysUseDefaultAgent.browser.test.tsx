/** Settings' "Don't ask, always use …" in real CSS: the row fits the popover beside its switch,
 * and switching it on makes a project's + start the default agent with no Claude/AGY menu. */

import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import App from "../../App";
import { useAppStore } from "../../app/store";
import { asAgentId } from "../../app/types";
import { wireAgent } from "../../test/fleet-harness";
import { resetStore } from "../../test/store-harness";
import { installTauriMock, type TauriMock } from "../../test/tauri-mock";
import { disposeAll } from "../terminal";

async function settle(ms = 150): Promise<void> {
  await act(async () => {
    const d = performance.now() + ms;
    while (performance.now() < d) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });
}

const PROJECT = "/w/docs-site";
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const click = async (el: Element | null) => {
  act(() => (el as HTMLElement).click());
  await settle(30);
};
const agentsIn = (cwd: string) =>
  Object.values(useAppStore.getState().agents).filter((a) => a.parentId === null && a.cwd === cwd);

describe("Settings — Don't ask, always use the default agent", () => {
  let ipc: TauriMock;

  beforeEach(() => {
    resetStore();
    ipc = installTauriMock();
    act(() => {
      useAppStore
        .getState()
        .agentActions.applyFleetSnapshot([
          wireAgent({ id: asAgentId("01J0ALWAYS0000000000000001"), title: "docs-1", cwd: PROJECT, status: "idle" }),
        ]);
    });
    render(<App />);
  });
  afterEach(() => {
    disposeAll();
    ipc.reset();
  });

  it("the row fits the popover: label and switch side by side, nothing clipped", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));

    const popover = q('[data-testid="settings-popover"]')!;
    const sw = q('[data-testid="settings-always-default-agent"]')!;
    const label = q('label[for="always-use-default-agent"]')!;
    const p = popover.getBoundingClientRect();
    const s = sw.getBoundingClientRect();
    const l = label.getBoundingClientRect();

    expect(s.width).toBeGreaterThan(20);
    expect(s.right).toBeLessThanOrEqual(p.right);
    expect(l.right).toBeLessThanOrEqual(s.left);
    expect(popover.scrollWidth).toBeLessThanOrEqual(popover.clientWidth);
    expect(label.textContent).toContain("always use Claude");
  });

  it("🔴 switched on, a project's + starts the default agent with no menu", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));
    await click(q('[data-testid="settings-always-default-agent"]'));
    await click(q('[aria-label="Settings"]')); // close the popover

    const before = agentsIn(PROJECT).length;
    await click(q(`button[aria-label="New agent in docs-site"]`));

    expect(q('[data-testid="runtime-picker-menu"]')).toBeNull();
    expect(agentsIn(PROJECT)).toHaveLength(before + 1);
    expect(agentsIn(PROJECT).every((a) => a.runtime === "claude-code")).toBe(true);
  });
});
