/** ↑↓ through Find File results: the active row, its highlight, and Enter opening it. Same
 * harness as `FindFiles.test.tsx`; `revealInEditor` is a spy so the opened path is asserted. */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The factory replaces the module: a forgotten export arrives as `undefined` and crashes inside
// an effect while the suite stays green.
const findIpc = vi.hoisted(() => ({
  findFiles: vi.fn(),
  cancelFind: vi.fn(),
  newSearchId: vi.fn(),
}));
vi.mock("./findIpc", () => findIpc);

// The scope selector's Folder dropdown reads subdirs via `read_dir`.
const workspaceIpc = vi.hoisted(() => ({ readDir: vi.fn() }));
vi.mock("../workspace/workspaceIpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../workspace/workspaceIpc")>()),
  readDir: workspaceIpc.readDir,
}));

const editor = vi.hoisted(() => ({ revealInEditor: vi.fn() }));
vi.mock("../editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../editor")>()),
  revealInEditor: editor.revealInEditor,
}));

import { useAppStore } from "../../app/store";
import { resetFleetStore } from "../../test/fleet-harness";
import { resetStore } from "../../test/store-harness";
import { FindFiles } from "./FindFiles";
import type { FindFileHit, FindFilesResult } from "./findIpc";

const DEBOUNCE_MS = 200;

const hit = (path: string): FindFileHit => ({ path, name: path.split("/").pop() ?? path });
const result = (...paths: string[]): FindFilesResult => ({ files: paths.map(hit), truncated: false });

const openPanel = () => fireEvent.keyDown(window, { key: "O", metaKey: true, shiftKey: true });
const input = () => screen.getByLabelText("Find files");
const typeQuery = (value: string) => fireEvent.change(input(), { target: { value } });
/** Fire a key on the query input; `false` means the handler called `preventDefault`. */
const key = (k: string) => fireEvent.keyDown(input(), { key: k });

const rows = () => screen.getAllByTestId("find-file-hit");
/** Index of every row that claims to be current — exactly one when the list is up. */
const currentRows = () =>
  rows().flatMap((r, i) => (r.getAttribute("aria-current") === "true" ? [i] : []));
const activeRows = () =>
  rows().flatMap((r, i) => (r.classList.contains("find-file--active") ? [i] : []));

/** Fire the debounce timer and flush the resolved search promise. */
async function runSearch() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
  });
}

/** Open the panel over root `/w` and land `paths` as the hit list. */
async function searchFor(...paths: string[]) {
  findIpc.findFiles.mockResolvedValue(result(...paths));
  render(<FindFiles />);
  openPanel();
  typeQuery("x");
  await runSearch();
}

let mintedIds = 0;

beforeEach(() => {
  resetStore();
  resetFleetStore();
  act(() => {
    useAppStore.setState((s) => {
      s.workspaceRoot = "/w";
    });
  });
  findIpc.findFiles.mockReset();
  findIpc.cancelFind.mockReset();
  findIpc.cancelFind.mockResolvedValue(true);
  mintedIds = 0;
  findIpc.newSearchId.mockReset();
  findIpc.newSearchId.mockImplementation(() => `sid-${++mintedIds}`);
  workspaceIpc.readDir.mockReset();
  workspaceIpc.readDir.mockResolvedValue([]);
  editor.revealInEditor.mockReset();
  editor.revealInEditor.mockResolvedValue(undefined);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("FindFiles — ↑↓ through the results", () => {
  it("starts on the first row; ArrowDown moves the highlight and Enter opens the SECOND hit", async () => {
    await searchFor("a.ts", "src/b.ts", "c.ts");
    expect(currentRows()).toEqual([0]);
    expect(activeRows()).toEqual([0]);

    // `false`: the handler prevented the default, so the caret did not move.
    expect(key("ArrowDown")).toBe(false);
    expect(currentRows()).toEqual([1]);
    expect(activeRows()).toEqual([1]);

    expect(key("Enter")).toBe(false);
    expect(editor.revealInEditor).toHaveBeenCalledTimes(1);
    expect(editor.revealInEditor).toHaveBeenCalledWith("/w/src/b.ts", 1);
    expect(screen.queryByTestId("find-files")).toBeNull();
  });

  it("Enter with no arrow press still opens the first hit", async () => {
    await searchFor("a.ts", "b.ts");
    key("Enter");
    expect(editor.revealInEditor).toHaveBeenCalledWith("/w/a.ts", 1);
  });

  it("clamps at both ends: ArrowUp at the top stays on row 0, ArrowDown at the bottom stays on the last", async () => {
    await searchFor("a.ts", "b.ts", "c.ts");

    expect(key("ArrowUp")).toBe(false);
    expect(currentRows()).toEqual([0]);

    key("ArrowDown");
    key("ArrowDown");
    expect(currentRows()).toEqual([2]);
    // No wrap back to the top.
    expect(key("ArrowDown")).toBe(false);
    expect(currentRows()).toEqual([2]);

    key("ArrowUp");
    expect(currentRows()).toEqual([1]);

    key("ArrowDown");
    key("Enter");
    expect(editor.revealInEditor).toHaveBeenCalledWith("/w/c.ts", 1);
  });

  it("marks exactly one row current after every move", async () => {
    await searchFor("a.ts", "b.ts", "c.ts", "d.ts");
    for (const k of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown"]) {
      key(k);
      expect(currentRows()).toHaveLength(1);
      expect(activeRows()).toEqual(currentRows());
    }
    // Rows that are not current carry no aria-current at all, not "false".
    expect(rows().filter((r) => r.hasAttribute("aria-current"))).toHaveLength(1);
  });

  it("a new result list resets the active row to the first", async () => {
    await searchFor("a.ts", "b.ts", "c.ts");
    key("ArrowDown");
    key("ArrowDown");
    expect(currentRows()).toEqual([2]);

    findIpc.findFiles.mockResolvedValue(result("n/d.ts", "n/e.ts", "n/f.ts"));
    typeQuery("xy");
    await runSearch();
    expect(screen.getByText("n/d.ts")).toBeInTheDocument();
    expect(currentRows()).toEqual([0]);

    key("Enter");
    expect(editor.revealInEditor).toHaveBeenCalledWith("/w/n/d.ts", 1);
  });

  it("hovering a row does not move the active row", async () => {
    await searchFor("a.ts", "b.ts", "c.ts");
    fireEvent.mouseOver(rows()[2]);
    fireEvent.mouseEnter(rows()[2]);
    fireEvent.mouseMove(rows()[2]);
    expect(currentRows()).toEqual([0]);

    key("Enter");
    expect(editor.revealInEditor).toHaveBeenCalledWith("/w/a.ts", 1);
  });

  it("scrolls the newly active row into view (block: nearest)", async () => {
    // jsdom ships no scrollIntoView; a prototype stub makes the call observable.
    const scroll = vi.fn();
    const proto = Element.prototype as unknown as { scrollIntoView?: typeof scroll };
    proto.scrollIntoView = scroll;
    try {
      await searchFor("a.ts", "b.ts", "c.ts");
      key("ArrowDown");
      expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
      expect(scroll.mock.contexts.at(-1)).toBe(rows()[1].closest("li"));
    } finally {
      delete proto.scrollIntoView;
    }
  });

  it("with no results, the arrows and Enter do nothing (and leave the default alone)", async () => {
    // Empty query: the resting hint, no list at all.
    render(<FindFiles />);
    openPanel();
    expect(key("ArrowDown")).toBe(true);
    expect(key("ArrowUp")).toBe(true);
    expect(key("Enter")).toBe(true);

    // A finished search with zero hits.
    findIpc.findFiles.mockResolvedValue(result());
    typeQuery("nope");
    await runSearch();
    expect(screen.getByText("No matching files")).toBeInTheDocument();
    expect(key("ArrowDown")).toBe(true);
    expect(key("ArrowUp")).toBe(true);
    expect(key("Enter")).toBe(true);

    expect(editor.revealInEditor).not.toHaveBeenCalled();
    expect(screen.getByTestId("find-files")).toBeInTheDocument();
  });
});
