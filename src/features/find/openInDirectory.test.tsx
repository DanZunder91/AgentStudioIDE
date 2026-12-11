/** The Files tree's two entry points: each opens its overlay on the Directory tab at the folder,
 * and the folder joins the recents. IPC is mocked at the module boundary. */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findIpc = vi.hoisted(() => ({
  findInFiles: vi.fn(),
  findFiles: vi.fn(),
  cancelFind: vi.fn(),
  newSearchId: vi.fn(() => "sid"),
}));
vi.mock("./findIpc", () => findIpc);

const workspaceIpc = vi.hoisted(() => ({ readDir: vi.fn() }));
vi.mock("../workspace/workspaceIpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../workspace/workspaceIpc")>()),
  readDir: workspaceIpc.readDir,
}));

import { useAppStore } from "../../app/store";
import { resetFleetStore } from "../../test/fleet-harness";
import { resetStore } from "../../test/store-harness";
import { FindFiles } from "./FindFiles";
import { FindInFiles } from "./FindInFiles";
import { openFindFileInDirectory, openFindInDirectory } from "./openInDirectory";

beforeEach(() => {
  resetStore();
  resetFleetStore();
  workspaceIpc.readDir.mockReset();
  workspaceIpc.readDir.mockResolvedValue([]);
  act(() => {
    useAppStore.setState((s) => {
      s.workspaceRoot = "/w";
    });
  });
});

afterEach(() => cleanup());

describe("openFindInDirectory", () => {
  it("opens Find in Files on the Directory tab at the folder", () => {
    render(<FindInFiles />);

    act(() => openFindInDirectory("/w/repos/herald"));

    expect(screen.getByTestId("find-in-files")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Directory" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Directory")).toHaveValue("/w/repos/herald");
    expect(useAppStore.getState().findRecentDirs).toEqual(["/w/repos/herald"]);
  });
});

describe("openFindFileInDirectory", () => {
  it("opens Find File on the Directory tab at the folder, leaving Find in Files closed", () => {
    render(
      <>
        <FindInFiles />
        <FindFiles />
      </>,
    );

    act(() => openFindFileInDirectory("/w/repos/api"));

    expect(screen.getByTestId("find-files")).toBeInTheDocument();
    expect(screen.queryByTestId("find-in-files")).toBeNull();
    expect(screen.getByLabelText("Directory")).toHaveValue("/w/repos/api");
    expect(useAppStore.getState().findScopeMode).toBe("directory");
    expect(useAppStore.getState().findRecentDirs).toEqual(["/w/repos/api"]);
  });
});
