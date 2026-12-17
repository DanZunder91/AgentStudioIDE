/** Real `netcapIpc` over a mocked Tauri: the click must reach the command Rust registers. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => core);

import { ResetConnectionsItem } from "./ResetConnectionsItem";

const item = () => screen.getByTestId("settings-reset-connections");
const hint = () => screen.getByTestId("settings-reset-connections-hint");

beforeEach(() => core.invoke.mockReset());
afterEach(cleanup);

describe("Reset network connections", () => {
  it("does nothing until clicked, and says what a click costs", () => {
    render(<ResetConnectionsItem />);
    expect(core.invoke).not.toHaveBeenCalled();
    expect(hint()).toHaveTextContent("Cuts off requests in progress; agents reconnect.");
  });

  it("is disabled while it runs, then says how many it closed and can run again", async () => {
    let answer!: (n: number) => void;
    core.invoke.mockReturnValueOnce(new Promise<number>((r) => (answer = r)));
    render(<ResetConnectionsItem />);
    fireEvent.click(item());
    expect(core.invoke.mock.calls).toEqual([["netcap_reset_connections"]]);
    expect(item()).toBeDisabled();
    expect(hint()).toHaveTextContent("Closing connections…");

    await act(async () => answer(99));
    expect(hint()).toHaveTextContent("Closed 99 connections. Agents reconnect on their next request.");
    expect(item()).toBeEnabled();

    core.invoke.mockResolvedValueOnce(1);
    await act(async () => void fireEvent.click(item()));
    expect(hint()).toHaveTextContent("Closed 1 connection.");
  });

  it("says when nothing was open", async () => {
    core.invoke.mockResolvedValueOnce(0);
    render(<ResetConnectionsItem />);
    await act(async () => void fireEvent.click(item()));
    expect(hint()).toHaveTextContent("No connections were open.");
  });

  it("shows a failure as a problem and lets the user try again", async () => {
    core.invoke.mockRejectedValueOnce(new Error("command not found"));
    render(<ResetConnectionsItem />);
    await act(async () => void fireEvent.click(item()));
    expect(hint()).toHaveTextContent("Couldn't reset connections: command not found");
    expect(hint()).toHaveClass("settings-menu__hint--problem");
    expect(item()).toBeEnabled();
  });
});
