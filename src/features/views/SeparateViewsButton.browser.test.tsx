/** The titlebar's "Separate views by project" in real CSS: the same box as the rail toggles beside
 * it, on their centre line, its glyph drawn at 16 px inside the titlebar. */

import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import App from "../../App";
import { resetStore } from "../../test/store-harness";
import { installTauriMock, type TauriMock } from "../../test/tauri-mock";
import { disposeAll } from "../terminal";

async function settle(ms = 150): Promise<void> {
  await act(async () => {
    const d = performance.now() + ms;
    while (performance.now() < d) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });
}

const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();

describe("SeparateViewsButton — titlebar layout", () => {
  let ipc: TauriMock;

  beforeEach(() => {
    resetStore();
    ipc = installTauriMock();
    render(<App />);
  });
  afterEach(() => {
    disposeAll();
    ipc.reset();
  });

  it("matches the rail toggles' size and centre line, right of them, inside the titlebar", async () => {
    await settle();

    const btn = box('[data-testid="titlebar-separate-views"]');
    const toggle = box('[data-testid="rail-toggle-right"]');
    const icon = box('[data-testid="titlebar-separate-views"] svg');
    const bar = box(".titlebar");

    expect(btn.width).toBeCloseTo(toggle.width, 0);
    expect(btn.height).toBeCloseTo(toggle.height, 0);
    expect(btn.top + btn.height / 2).toBeCloseTo(toggle.top + toggle.height / 2, 0);
    expect(btn.left).toBeGreaterThan(toggle.right);
    expect(icon.width).toBe(16);
    expect(icon.height).toBe(16);
    expect(btn.top).toBeGreaterThanOrEqual(bar.top);
    expect(btn.bottom).toBeLessThanOrEqual(bar.bottom);
  });
});
