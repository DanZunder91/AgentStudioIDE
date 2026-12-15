/** Settings' "New view for each imported folder" in real CSS: its hint wraps inside the popover
 * beside its switch with nothing clipped, the menu still fits the window, and toggling it moves
 * no row of the menu. */

import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import App from "../../App";
import { useAppStore } from "../../app/store";
import { resetStore } from "../../test/store-harness";
import { installTauriMock, type TauriMock } from "../../test/tauri-mock";
import { disposeAll } from "../terminal";

async function settle(ms = 150): Promise<void> {
  await act(async () => {
    const d = performance.now() + ms;
    while (performance.now() < d) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const click = async (el: Element | null) => {
  act(() => (el as HTMLElement).click());
  await settle(30);
};

describe("Settings — New view for each imported folder", () => {
  let ipc: TauriMock;

  beforeEach(() => {
    resetStore();
    useAppStore.setState((s) => {
      s.focusFollowsAgent = false;
      s.focusFollowsFilesOnly = false;
      s.newViewPerFolder = false;
    });
    ipc = installTauriMock();
    render(<App />);
  });
  afterEach(() => {
    disposeAll();
    ipc.reset();
  });

  it("the hint wraps inside the popover beside its switch, nothing clipped or overflowing", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));

    const popover = q('[data-testid="settings-popover"]')!;
    const sw = q('[data-testid="settings-new-view-per-folder"]')!;
    const label = q('label[for="new-view-per-folder"]')!;
    const text = label.querySelector<HTMLElement>(".settings-menu__label-text")!;
    const hint = label.querySelector<HTMLElement>(".settings-menu__hint")!;
    const p = popover.getBoundingClientRect();
    const s = sw.getBoundingClientRect();
    const l = label.getBoundingClientRect();
    const h = hint.getBoundingClientRect();

    expect(s.width).toBeGreaterThan(20);
    expect(s.right).toBeLessThanOrEqual(p.right);
    expect(l.left).toBeGreaterThanOrEqual(p.left);
    expect(l.right).toBeLessThanOrEqual(s.left);
    expect(h.left).toBeGreaterThanOrEqual(p.left);
    expect(h.right).toBeLessThanOrEqual(l.right);
    // Wrapped onto two lines or more, and every line fits: no text runs past its box.
    expect(h.height).toBeGreaterThanOrEqual(2 * parseFloat(getComputedStyle(hint).lineHeight));
    expect(hint.scrollWidth).toBeLessThanOrEqual(hint.clientWidth);
    expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
    expect(popover.scrollWidth).toBeLessThanOrEqual(popover.clientWidth);
    expect(h.bottom).toBeLessThanOrEqual(p.bottom);
    // The longer menu still ends inside the window.
    expect(p.bottom).toBeLessThanOrEqual(window.innerHeight);
  });

  it("the longer menu scrolls in a short window: its last item can be scrolled into view", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));

    const popover = q('[data-testid="settings-popover"]')!;
    const last = q('[data-testid="settings-claude-mcp"]')!;
    expect(popover.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);

    act(() => last.scrollIntoView({ block: "nearest" }));
    const p = popover.getBoundingClientRect();
    const l = last.getBoundingClientRect();
    expect(l.top).toBeGreaterThanOrEqual(p.top);
    expect(l.bottom).toBeLessThanOrEqual(p.bottom);
    expect(l.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(popover.scrollWidth).toBeLessThanOrEqual(popover.clientWidth);
  });

  it("sits between the follow block and Default agent, top to bottom", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));

    const top = (sel: string) => q(sel)!.getBoundingClientRect().top;
    const filesOnly = q('[data-testid="settings-focus-follows-files-only"]')!.getBoundingClientRect();
    const row = q("#new-view-per-folder")!.closest(".settings-menu__row")!.getBoundingClientRect();
    expect(row.top).toBeGreaterThanOrEqual(filesOnly.bottom);
    expect(top('[data-testid="settings-default-runtime"]')).toBeGreaterThan(row.bottom);
  });

  it("turning it on and off moves no row of the menu, and the follow still moves none", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));

    const sw = () => q<HTMLButtonElement>("#new-view-per-folder")!;
    const tops = () =>
      [
        "#focus-follows-agent",
        '[data-testid="settings-focus-follows-files-only"]',
        "#new-view-per-folder",
        '[data-testid="settings-default-runtime"]',
        '[data-testid="settings-export-config"]',
      ].map((sel) => q(sel)!.getBoundingClientRect().top);
    const before = tops();

    await click(sw());
    expect(sw().getAttribute("aria-checked")).toBe("true");
    expect(useAppStore.getState().newViewPerFolder).toBe(true);
    expect(tops()).toEqual(before);

    await click(sw());
    expect(sw().getAttribute("aria-checked")).toBe("false");
    expect(tops()).toEqual(before);

    await click(q("#focus-follows-agent"));
    expect(tops()).toEqual(before);
    expect(sw().disabled).toBe(false);
  });
});
