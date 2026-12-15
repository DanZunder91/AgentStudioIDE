/** Settings' "Don't collapse other agents" in real CSS: its hint wraps inside the popover with
 * nothing clipped, its dimmed label keeps AA contrast, and toggling the follow moves no row. */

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

/** WCAG 2.x contrast of two opaque `rgb(r, g, b)` colours. */
function contrast(a: string, b: string): number {
  const lum = (css: string) => {
    const [r, g, bl] = (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("Settings — Don't collapse other agents", () => {
  let ipc: TauriMock;

  beforeEach(() => {
    resetStore();
    useAppStore.setState((s) => {
      s.focusFollowsAgent = false;
      s.focusFollowsFilesOnly = false;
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
    const sw = q('[data-testid="settings-focus-follows-files-only"]')!;
    const label = q('label[for="focus-follows-files-only"]')!;
    const hint = label.querySelector<HTMLElement>(".settings-menu__hint")!;
    const p = popover.getBoundingClientRect();
    const s = sw.getBoundingClientRect();
    const l = label.getBoundingClientRect();
    const h = hint.getBoundingClientRect();

    expect(s.width).toBeGreaterThan(20);
    expect(s.right).toBeLessThanOrEqual(p.right);
    expect(l.right).toBeLessThanOrEqual(s.left);
    expect(h.left).toBeGreaterThanOrEqual(p.left);
    expect(h.right).toBeLessThanOrEqual(l.right);
    // Wrapped onto two lines or more, and every line fits: no text runs past the hint's box.
    expect(h.height).toBeGreaterThanOrEqual(2 * parseFloat(getComputedStyle(hint).lineHeight));
    expect(hint.scrollWidth).toBeLessThanOrEqual(hint.clientWidth);
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
    expect(popover.scrollWidth).toBeLessThanOrEqual(popover.clientWidth);
    expect(h.bottom).toBeLessThanOrEqual(p.bottom);
  });

  it("dimmed while the follow is off, its label still reads at AA contrast", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));

    const popover = q('[data-testid="settings-popover"]')!;
    const sw = q<HTMLButtonElement>('[data-testid="settings-focus-follows-files-only"]')!;
    const label = q('label[for="focus-follows-files-only"]')!;
    const text = label.querySelector<HTMLElement>(".settings-menu__label-text")!;
    const hint = label.querySelector<HTMLElement>(".settings-menu__hint")!;
    const bg = getComputedStyle(popover).backgroundColor;

    expect(sw.disabled).toBe(true);
    expect(getComputedStyle(text).color).toBe(getComputedStyle(hint).color);
    // No opacity anywhere between the text and the popover, so the computed colour is the seen one.
    for (let el: HTMLElement | null = text; el && el !== popover; el = el.parentElement) {
      expect(getComputedStyle(el).opacity).toBe("1");
    }
    expect(contrast(getComputedStyle(text).color, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(getComputedStyle(hint).color, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("turning the follow on and off moves no row of the menu", async () => {
    await settle();
    await click(q('[aria-label="Settings"]'));

    const sub = () => q('[data-testid="settings-focus-follows-files-only"]')!;
    const below = () => q('[data-testid="settings-default-runtime"]')!;
    const at = () => [sub().getBoundingClientRect().top, below().getBoundingClientRect().top];
    const before = at();

    await click(q("#focus-follows-agent"));
    expect((sub() as HTMLButtonElement).disabled).toBe(false);
    expect(at()).toEqual(before);

    await click(q("#focus-follows-agent"));
    expect((sub() as HTMLButtonElement).disabled).toBe(true);
    expect(at()).toEqual(before);
  });
});
