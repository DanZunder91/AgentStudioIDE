import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { RuntimeIcon } from "./RuntimeIcon";

afterEach(cleanup);

describe("RuntimeIcon", () => {
  it("renders the Claude icon with claude styling and title", () => {
    const { container } = render(<RuntimeIcon runtime="claude-code" />);
    const span = container.querySelector(".runtime-icon");
    expect(span).toHaveClass("runtime-icon--claude");
    expect(span).toHaveAttribute("title", "Claude");
    const svg = span?.querySelector("svg");
    expect(svg).toHaveAttribute("data-icon", "runtime-claude");
    expect(svg).toHaveAttribute("width", "13");
  });

  it("renders the Gemini/AGY icon with agy styling, title, and custom size", () => {
    const { container } = render(<RuntimeIcon runtime="agy" size={14} />);
    const span = container.querySelector(".runtime-icon");
    expect(span).toHaveClass("runtime-icon--agy");
    expect(span).toHaveAttribute("title", "AGY (Gemini)");
    const svg = span?.querySelector("svg");
    expect(svg).toHaveAttribute("data-icon", "runtime-agy");
    expect(svg).toHaveAttribute("width", "14");
    expect(svg).toHaveAttribute("height", "14");
  });

  it("falls back to TerminalIcon for an unknown/future runtime", () => {
    const { container } = render(<RuntimeIcon runtime="future-cli" />);
    const span = container.querySelector(".runtime-icon");
    expect(span).toHaveClass("runtime-icon--unknown");
    expect(span).toHaveAttribute("title", "future-cli");
    const svg = span?.querySelector("svg");
    expect(svg).toHaveAttribute("data-icon", "terminal");
  });
});
