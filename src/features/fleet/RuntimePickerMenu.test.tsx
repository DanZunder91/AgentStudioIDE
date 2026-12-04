import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAppStore } from "../../app/store";
import { resetStore } from "../../test/store-harness";
import { RuntimePickerMenu } from "./RuntimePickerMenu";
import type { AgentRuntimeId } from "./runtimes";

function Harness({
  open,
  onSelect,
  onClose,
}: {
  open: boolean;
  onSelect: (runtime: AgentRuntimeId) => void;
  onClose: () => void;
}) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  return (
    <div>
      <span data-testid="outside">outside</span>
      <div ref={anchorRef} data-testid="anchor">
        <button type="button">Trigger</button>
        <RuntimePickerMenu
          open={open}
          anchorRef={anchorRef}
          ariaLabel="Choose agent runtime"
          onSelect={onSelect}
          onClose={onClose}
        />
      </div>
    </div>
  );
}

beforeEach(() => {
  resetStore();
});

afterEach(cleanup);

describe("RuntimePickerMenu", () => {
  it("renders nothing when closed and installs no listeners", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<Harness open={false} onSelect={onSelect} onClose={onClose} />);

    expect(screen.queryByTestId("runtime-picker-menu")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.mouseDown(screen.getByTestId("outside"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("renders Claude and AGY entries with Default badge on the active default runtime", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<Harness open onSelect={onSelect} onClose={onClose} />);

    const menu = screen.getByTestId("runtime-picker-menu");
    expect(menu).toHaveAttribute("role", "menu");
    expect(menu).toHaveAttribute("aria-label", "Choose agent runtime");

    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Claude");
    expect(items[0]).toHaveTextContent("Claude Code CLI");
    expect(items[0]).toHaveTextContent("Default");
    expect(items[1]).toHaveTextContent("AGY");
    expect(items[1]).toHaveTextContent("Gemini · Antigravity CLI");
    expect(items[1]).not.toHaveTextContent("Default");
  });

  it("moves the Default badge when defaultAgentRuntime is agy", () => {
    useAppStore.setState((s) => {
      s.defaultAgentRuntime = "agy";
    });
    render(<Harness open onSelect={vi.fn()} onClose={vi.fn()} />);

    const items = screen.getAllByRole("menuitem");
    expect(items[0]).not.toHaveTextContent("Default");
    expect(items[1]).toHaveTextContent("Default");
  });

  it("clicking an item closes and calls onSelect with the chosen runtime", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<Harness open onSelect={onSelect} onClose={onClose} />);

    fireEvent.click(screen.getByRole("menuitem", { name: /AGY/ }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("agy");
  });

  it("closes on Escape and ignores non-Escape keys", () => {
    const onClose = vi.fn();
    render(<Harness open onSelect={vi.fn()} onClose={onClose} />);

    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on outside mousedown, but ignores mousedown inside the menu or its anchor", () => {
    const onClose = vi.fn();
    render(<Harness open onSelect={vi.fn()} onClose={onClose} />);

    fireEvent.mouseDown(screen.getByTestId("runtime-picker-menu"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByText("Trigger"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(screen.getByTestId("outside"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on outside mousedown even when anchorRef.current is null", () => {
    const onClose = vi.fn();
    const nullRef = createRef<HTMLElement>();
    render(
      <div>
        <span data-testid="outside">outside</span>
        <RuntimePickerMenu
          open
          anchorRef={nullRef}
          ariaLabel="Detached picker"
          onSelect={vi.fn()}
          onClose={onClose}
        />
      </div>,
    );

    fireEvent.mouseDown(screen.getByTestId("outside"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
