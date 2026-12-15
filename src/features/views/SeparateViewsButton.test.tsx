/** Starts from the button: a store-level test cannot see which action a button calls, and the
 * action's effect is `separateViewsByProject`'s own suite. Here: name, place, click, keyboard. */

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `<App>` mounts `<CloseTabShortcut>`, whose `listen()` needs `__TAURI_INTERNALS__` (absent in
// jsdom); stubbed as App.test.tsx does.
vi.mock("@tauri-apps/api/event", () => ({
  listen: () => Promise.resolve(() => {}),
  once: () => Promise.resolve(() => {}),
  emit: () => Promise.resolve(),
  emitTo: () => Promise.resolve(),
  TauriEvent: {},
}));

import App from "../../App";
import { useAppStore } from "../../app/store";
import { resetStore } from "../../test/store-harness";
import { SeparateViewsButton } from "./SeparateViewsButton";

const button = () => screen.getByRole("button", { name: "Separate views by project" });

// Immer autofreezes the actions object, so the spy goes in via setState; restored after each test.
let separate: ReturnType<typeof vi.fn<() => void>>;
let restore: () => void;
beforeEach(() => {
  resetStore();
  separate = vi.fn<() => void>();
  const actions = useAppStore.getState().layoutActions;
  useAppStore.setState((s) => {
    s.layoutActions = { ...actions, separateViewsByProject: separate };
  });
  restore = () =>
    useAppStore.setState((s) => {
      s.layoutActions = actions;
    });
});
afterEach(() => {
  cleanup();
  restore();
});

describe("SeparateViewsButton", () => {
  it("is a titlebar icon button named and titled 'Separate views by project'", () => {
    render(<SeparateViewsButton />);
    const btn = button();
    expect(btn).toHaveAttribute("type", "button");
    expect(btn).toHaveAttribute("title", "Separate views by project");
    expect(btn).toHaveClass("titlebar__icon-btn");
    expect(btn).toHaveAttribute("data-testid", "titlebar-separate-views");
    // An action, not a toggle: a pressed state would claim a mode that does not exist.
    expect(btn).not.toHaveAttribute("aria-pressed");
    const icon = btn.querySelector('svg[data-icon="separate-views"]');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon).toHaveAttribute("width", "16");
    expect(separate).not.toHaveBeenCalled();
  });

  it("🔴 a click calls separateViewsByProject exactly once", async () => {
    render(<SeparateViewsButton />);
    await userEvent.setup().click(button());
    expect(separate).toHaveBeenCalledTimes(1);
  });

  it("works from the keyboard like any button: Tab to it, then Enter or Space", async () => {
    const user = userEvent.setup();
    render(<SeparateViewsButton />);

    await user.tab();
    expect(button()).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(separate).toHaveBeenCalledTimes(1);

    await user.keyboard(" ");
    expect(separate).toHaveBeenCalledTimes(2);
  });
});

describe("SeparateViewsButton — in the titlebar", () => {
  it("sits right after the two rail toggles in the titlebar's action cluster", () => {
    render(<App />);
    const btn = button();
    expect(btn.parentElement).toHaveClass("titlebar__actions");
    expect(btn.closest(".titlebar")).not.toBeNull();
    const prev = btn.previousElementSibling;
    expect(prev).toHaveAttribute("data-testid", "rail-toggle-right");
    expect(prev?.previousElementSibling).toHaveAttribute("data-testid", "rail-toggle-left");
    expect(screen.getAllByRole("button", { name: "Separate views by project" })).toHaveLength(1);
  });

  it("🔴 clicking it in the app calls separateViewsByProject once", async () => {
    render(<App />);
    await userEvent.setup().click(button());
    expect(separate).toHaveBeenCalledTimes(1);
  });
});
