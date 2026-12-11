/** `read_dir`, the folder dialog and the home folder are mocked at the module boundary. Fake
 * timers: the Directory path is checked `DIR_CHECK_MS` after the last keystroke. */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const workspaceIpc = vi.hoisted(() => ({ readDir: vi.fn() }));
vi.mock("../workspace/workspaceIpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../workspace/workspaceIpc")>()),
  readDir: workspaceIpc.readDir,
}));

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);

const home = vi.hoisted(() => ({ dir: null as string | null }));
vi.mock("../../lib/homeDir", () => ({ useHomeDir: () => home.dir }));

import { FIND_RECENT_DIRS_MAX, pushRecentDir, useAppStore } from "../../app/store";
import { resetFleetStore } from "../../test/fleet-harness";
import { resetStore } from "../../test/store-harness";
import {
  ALL_WORKSPACES,
  DIR_CHECK_MS,
  ScopeSelector,
  describeDirError,
  directoryPath,
  folderName,
  useScope,
  workspaceOptions,
} from "./ScopeSelector";

const setRoots = (primary: string | null, browse: string[] = []) =>
  act(() => {
    useAppStore.setState((s) => {
      s.workspaceRoot = primary;
      s.browseRoots = browse;
    });
  });

const store = () => useAppStore.getState();

/** The hook wired to the real picker, as the overlays do, with its outputs on display. */
function Harness({ open = true }: { open?: boolean }): React.JSX.Element {
  const scope = useScope(open);
  return (
    <>
      <ScopeSelector scope={scope} />
      <span data-testid="roots">{scope.scopeRoots.join("|")}</span>
      <span data-testid="is-all">{String(scope.isAll)}</span>
      <span data-testid="empty">{scope.emptyText}</span>
    </>
  );
}

const roots = () => screen.getByTestId("roots").textContent;
const moduleSelect = () => screen.getByLabelText("Module") as HTMLSelectElement;
const dirInput = () => screen.getByLabelText("Directory") as HTMLInputElement;
const tab = (name: "Module" | "Directory") => screen.getByRole("radio", { name });
const typeDir = (value: string) => fireEvent.change(dirInput(), { target: { value } });
/** Let the path check's timer fire and its `read_dir` settle. */
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(DIR_CHECK_MS);
  });

beforeEach(() => {
  vi.useFakeTimers();
  resetStore();
  resetFleetStore();
  home.dir = null;
  workspaceIpc.readDir.mockReset();
  workspaceIpc.readDir.mockResolvedValue([]);
  dialog.open.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("workspaceOptions", () => {
  it("puts the primary root first, then the multi-root list, deduped", () => {
    expect(workspaceOptions("/w", ["/a", "/b"])).toEqual(["/w", "/a", "/b"]);
    expect(workspaceOptions("/w", ["/w", "/b"])).toEqual(["/w", "/b"]);
  });

  it("drops a null primary", () => {
    expect(workspaceOptions(null, ["/a"])).toEqual(["/a"]);
    expect(workspaceOptions(null, [])).toEqual([]);
  });
});

describe("folderName", () => {
  it("is the last path segment, tolerating trailing/mixed separators", () => {
    expect(folderName("/home/me/gazelle")).toBe("gazelle");
    expect(folderName("/home/me/gazelle/")).toBe("gazelle");
    expect(folderName("C:\\Users\\me\\proj")).toBe("proj");
  });

  it("falls back to the whole path when there is no segment", () => {
    expect(folderName("/")).toBe("/");
  });
});

describe("directoryPath", () => {
  it("is blank for a blank field", () => {
    expect(directoryPath("", "/h")).toBe("");
    expect(directoryPath("   ", "/h")).toBe("");
  });

  it("trims spaces and trailing separators, never past the root", () => {
    expect(directoryPath("  /w/repos/ ", null)).toBe("/w/repos");
    expect(directoryPath("/", null)).toBe("/");
    expect(directoryPath("C:\\w\\", null)).toBe("C:\\w");
  });

  it("expands a leading ~ once the home folder is known", () => {
    expect(directoryPath("~", "/Users/sam")).toBe("/Users/sam");
    expect(directoryPath("~/w/repos", "/Users/sam")).toBe("/Users/sam/w/repos");
    expect(directoryPath("~\\w", "C:\\Users\\sam")).toBe("C:\\Users\\sam\\w");
  });

  it("keeps ~ as typed while the home folder is unknown, and a ~ inside a name", () => {
    expect(directoryPath("~/w", null)).toBe("~/w");
    expect(directoryPath("~sam/w", "/Users/sam")).toBe("~sam/w");
  });
});

describe("describeDirError", () => {
  it("words the read_dir refusals for the field", () => {
    expect(describeDirError("path does not exist")).toBe("No such folder.");
    expect(describeDirError("path is outside the allowed workspace roots")).toBe(
      "That folder is not inside an open project.",
    );
    expect(describeDirError("path is not a directory")).toBe("That path is a file, not a folder.");
    expect(describeDirError(new Error("disk on fire"))).toBe("Error: disk on fire");
  });
});

describe("pushRecentDir", () => {
  it("puts the path first, drops its earlier copy, and caps the list", () => {
    expect(pushRecentDir(["/a", "/b"], "/b")).toEqual(["/b", "/a"]);
    const many = Array.from({ length: FIND_RECENT_DIRS_MAX }, (_, i) => `/d${i}`);
    const next = pushRecentDir(many, "/new");
    expect(next).toHaveLength(FIND_RECENT_DIRS_MAX);
    expect(next[0]).toBe("/new");
    expect(next).not.toContain(`/d${FIND_RECENT_DIRS_MAX - 1}`);
  });

  it("ignores a blank path, trims the rest", () => {
    expect(pushRecentDir(["/a"], "  ")).toEqual(["/a"]);
    expect(pushRecentDir([], " /a ")).toEqual(["/a"]);
  });
});

describe("Module tab", () => {
  it("lists All modules first, then each open root by name, and defaults to the primary", () => {
    setRoots("/home/me/gazelle", ["/home/me/gazelle", "/home/me/other"]);
    render(<Harness />);

    expect(tab("Module")).toHaveAttribute("aria-checked", "true");
    const opts = within(moduleSelect()).getAllByRole("option") as HTMLOptionElement[];
    expect(opts.map((o) => o.value)).toEqual([ALL_WORKSPACES, "/home/me/gazelle", "/home/me/other"]);
    expect(opts.map((o) => o.textContent)).toEqual(["All modules", "gazelle", "other"]);
    expect(moduleSelect().value).toBe("/home/me/gazelle");
    expect(roots()).toBe("/home/me/gazelle");
    expect(screen.getByTestId("is-all").textContent).toBe("false");
  });

  it("All modules searches every open root", () => {
    setRoots("/w", ["/w2"]);
    render(<Harness />);

    fireEvent.change(moduleSelect(), { target: { value: ALL_WORKSPACES } });

    expect(roots()).toBe("/w|/w2");
    expect(screen.getByTestId("is-all").textContent).toBe("true");
  });

  it("with nothing open: 'No folder open', no roots, and the open-a-folder text", () => {
    render(<Harness />);

    const opts = within(moduleSelect()).getAllByRole("option");
    expect(opts.map((o) => o.textContent)).toEqual(["No folder open"]);
    fireEvent.change(moduleSelect(), { target: { value: "" } });
    expect(roots()).toBe("");
    expect(screen.getByTestId("empty").textContent).toBe("Open a folder to search.");
    expect(store().findDirectory).toBeNull();
  });

  it("picking a module restarts the Directory path from it; All modules leaves the path alone", () => {
    setRoots("/w", ["/w2"]);
    render(<Harness />);

    fireEvent.change(moduleSelect(), { target: { value: "/w2" } });
    expect(roots()).toBe("/w2");
    expect(store().findDirectory).toBe("/w2");

    fireEvent.change(moduleSelect(), { target: { value: ALL_WORKSPACES } });
    expect(store().findDirectory).toBe("/w2");
  });
});

describe("Directory tab", () => {
  it("first visit starts from the module on screen, searched as typed until checked", async () => {
    setRoots("/w", ["/w2"]);
    render(<Harness />);
    fireEvent.change(moduleSelect(), { target: { value: "/w2" } });

    fireEvent.click(tab("Directory"));

    expect(store().findScopeMode).toBe("directory");
    expect(tab("Directory")).toHaveAttribute("aria-checked", "true");
    expect(dirInput().value).toBe("/w2");
    expect(roots()).toBe("/w2");
    await settle();
    expect(workspaceIpc.readDir).toHaveBeenCalledWith("/w2");
    expect(roots()).toBe("/w2");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(dirInput()).toHaveAttribute("aria-invalid", "false");
  });

  it("from All modules the first visit starts from the first module", () => {
    setRoots("/w", ["/w2"]);
    render(<Harness />);
    fireEvent.change(moduleSelect(), { target: { value: ALL_WORKSPACES } });

    fireEvent.click(tab("Directory"));

    expect(dirInput().value).toBe("/w");
  });

  it("with nothing open the field starts blank and says what to type", () => {
    render(<Harness />);
    fireEvent.click(tab("Directory"));

    expect(dirInput().value).toBe("");
    expect(roots()).toBe("");
    expect(screen.getByTestId("empty").textContent).toBe("Type a folder path to search in.");
  });

  it("keeps a path the user left, even a cleared one, instead of reseeding it", () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    typeDir("/w/repos/api");
    fireEvent.click(tab("Module"));
    expect(store().findScopeMode).toBe("module");
    expect(roots()).toBe("/w");

    fireEvent.click(tab("Directory"));
    expect(dirInput().value).toBe("/w/repos/api");

    typeDir("");
    fireEvent.click(tab("Module"));
    fireEvent.click(tab("Directory"));
    expect(dirInput().value).toBe("/w");
  });

  it("a typed path is checked once typing settles, then searched", async () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    await settle();

    typeDir("/w/repos/herald");
    await settle();

    expect(workspaceIpc.readDir).toHaveBeenLastCalledWith("/w/repos/herald");
    expect(roots()).toBe("/w/repos/herald");
  });

  it("a path that is not there says so and keeps searching the last good one", async () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    await settle();

    workspaceIpc.readDir.mockRejectedValue("path does not exist");
    typeDir("/w/repos/hera");
    // Unchecked yet: the last good path stays searched, not the half-typed one.
    expect(roots()).toBe("/w");
    await settle();

    expect(screen.getByRole("alert").textContent).toBe("No such folder.");
    expect(dirInput()).toHaveAttribute("aria-invalid", "true");
    expect(roots()).toBe("/w");
  });

  it("a bad path with nothing good before it searches nothing", async () => {
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    workspaceIpc.readDir.mockRejectedValue("path is outside the allowed workspace roots");

    typeDir("/elsewhere");
    expect(roots()).toBe("/elsewhere");
    await settle();

    expect(screen.getByRole("alert").textContent).toBe("That folder is not inside an open project.");
    expect(roots()).toBe("");
  });

  it("clearing the field keeps the last good path searched", async () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    await settle();

    typeDir("");
    await settle();

    expect(roots()).toBe("/w");
    expect(workspaceIpc.readDir).toHaveBeenCalledTimes(1);
  });

  it("expands ~ before checking and searching", async () => {
    home.dir = "/Users/sam";
    setRoots("/Users/sam/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));

    typeDir("~/w/repos");
    await settle();

    expect(workspaceIpc.readDir).toHaveBeenLastCalledWith("/Users/sam/w/repos");
    expect(roots()).toBe("/Users/sam/w/repos");
    expect(dirInput().value).toBe("~/w/repos");
  });

  it("a check that a newer path overtook is dropped, pass or fail", async () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    const pending: { resolve: () => void; reject: (e: string) => void }[] = [];
    workspaceIpc.readDir.mockImplementation(
      () =>
        new Promise<never[]>((resolve, reject) =>
          pending.push({ resolve: () => resolve([]), reject }),
        ),
    );

    await settle(); // checking "/w": pending[0]
    typeDir("/w/a");
    await settle(); // checking "/w/a": pending[1]
    typeDir("/w/b");
    await act(async () => {
      pending[0].resolve();
      pending[1].reject("path does not exist");
    });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(roots()).toBe("/w/b");
  });

  it("checks nothing while the overlay is closed", async () => {
    setRoots("/w");
    act(() => {
      store().uiActions.setFindScopeMode("directory");
      store().uiActions.setFindDirectory("/w/x");
    });
    const { rerender } = render(<Harness open={false} />);
    await settle();
    expect(workspaceIpc.readDir).not.toHaveBeenCalled();

    rerender(<Harness open />);
    await settle();
    expect(workspaceIpc.readDir).toHaveBeenCalledWith("/w/x");
  });

  it("Enter or leaving the field remembers a checked path; an unchecked or bad one is not", async () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));

    fireEvent.keyDown(dirInput(), { key: "Enter" }); // not checked yet
    expect(store().findRecentDirs).toEqual([]);
    await settle();
    fireEvent.keyDown(dirInput(), { key: "a" });
    expect(store().findRecentDirs).toEqual([]);
    fireEvent.keyDown(dirInput(), { key: "Enter" });
    expect(store().findRecentDirs).toEqual(["/w"]);

    typeDir("/w/src");
    await settle();
    fireEvent.blur(dirInput());
    expect(store().findRecentDirs).toEqual(["/w/src", "/w"]);

    workspaceIpc.readDir.mockRejectedValue("path does not exist");
    typeDir("/w/nope");
    await settle();
    fireEvent.blur(dirInput());
    expect(store().findRecentDirs).toEqual(["/w/src", "/w"]);
  });

  it("▾ lists the recent directories and picking one searches it", () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    const recentsBtn = screen.getByRole("button", { name: "Recent directories" });
    expect(recentsBtn).toBeDisabled();

    act(() => {
      store().uiActions.rememberFindDir("/w/old");
      store().uiActions.rememberFindDir("/w");
    });
    expect(recentsBtn).toBeEnabled();
    fireEvent.click(recentsBtn);
    expect(recentsBtn).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("listbox", { name: "Recent directories" });
    const options = within(list).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["/w", "/w/old"]);
    expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual(["true", "false"]);

    fireEvent.click(within(list).getByRole("button", { name: "/w/old" }));

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(dirInput().value).toBe("/w/old");
    expect(store().findRecentDirs).toEqual(["/w/old", "/w"]);
    expect(roots()).toBe("/w/old");

    fireEvent.click(recentsBtn);
    fireEvent.click(recentsBtn);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("… opens the folder picker at the current path and searches what it returns", async () => {
    setRoots("/w");
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    dialog.open.mockResolvedValue("/w/picked");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Choose a folder" }));
    });

    expect(dialog.open).toHaveBeenCalledWith({ directory: true, multiple: false, defaultPath: "/w" });
    expect(dirInput().value).toBe("/w/picked");
    expect(store().findRecentDirs).toEqual(["/w/picked"]);
  });

  it("a cancelled or failed folder picker changes nothing", async () => {
    render(<Harness />);
    fireEvent.click(tab("Directory"));
    const browse = screen.getByRole("button", { name: "Choose a folder" });

    dialog.open.mockResolvedValueOnce(null);
    await act(async () => fireEvent.click(browse));
    expect(dialog.open).toHaveBeenLastCalledWith({
      directory: true,
      multiple: false,
      defaultPath: undefined,
    });
    dialog.open.mockRejectedValueOnce(new Error("dialog not allowed"));
    await act(async () => fireEvent.click(browse));

    expect(dirInput().value).toBe("");
    expect(store().findRecentDirs).toEqual([]);
  });
});
