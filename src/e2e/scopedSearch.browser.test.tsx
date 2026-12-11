/** Search inside one folder, in the real `<App/>` over the mocked backend: the Files tree's
 * "Find in Directory…" / "Find File in Directory…" and the Directory field, with real layout. */

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import { useAppStore } from "../app/store";
import {
  FIND_QUERY,
  FIXTURE_ROOT,
  installE2EHarness,
  resetE2E,
  teardownE2E,
  type E2EHarness,
} from "./harness";

const SRC = `${FIXTURE_ROOT}/src`;

describe("search in a directory — real <App/> over a mocked Tauri backend", () => {
  let h: E2EHarness;

  beforeEach(() => {
    resetE2E();
    h = installE2EHarness();
  });

  afterEach(() => {
    teardownE2E(h.ipc);
  });

  /** Boot, open the fixture folder in Files, and right-click its `src` folder. */
  async function folderMenu(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    render(<App />);
    await screen.findByTestId("app-shell");
    act(() => {
      useAppStore.getState().workspaceActions.addBrowseRoot(FIXTURE_ROOT);
    });
    const dirs = await screen.findAllByTestId("ws-dir");
    const src = dirs.find((el) => el.getAttribute("data-path") === SRC);
    expect(src, "the src folder is listed in the Files tree").toBeTruthy();
    await user.pointer({ keys: "[MouseRight]", target: src! });
    return screen.findByRole("menu");
  }

  it("the folder menu fits its longest item with the Windows/Linux hint, nothing clipped", async () => {
    // `os()` reads navigator at call time; an own property shadows the prototype's getter.
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0)", configurable: true });
    Object.defineProperty(navigator, "platform", { value: "Win32", configurable: true });
    try {
      const menu = await folderMenu(userEvent.setup());
      const item = within(menu).getByRole("menuitem", { name: "Find File in Directory…" });
      expect(item).toHaveTextContent("Find File in Directory…Ctrl+Shift+O");
      for (const el of within(menu).getAllByRole("menuitem")) {
        expect(el.scrollWidth, el.textContent ?? "").toBeLessThanOrEqual(el.clientWidth);
      }
    } finally {
      Reflect.deleteProperty(navigator, "userAgent");
      Reflect.deleteProperty(navigator, "platform");
    }
  });

  it("Find in Directory… searches only that folder, and the field has room for a long path", async () => {
    const user = userEvent.setup();
    const menu = await folderMenu(user);

    await user.click(within(menu).getByRole("menuitem", { name: "Find in Directory…" }));

    const overlay = await screen.findByTestId("find-in-files");
    expect(within(overlay).getByRole("radio", { name: "Directory" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    const field = within(overlay).getByLabelText("Directory");
    expect(field).toHaveValue(SRC);
    // Real pixels: the path field takes the row's spare width, not a sliver.
    expect(field.getBoundingClientRect().width).toBeGreaterThan(200);

    await user.type(within(overlay).getByLabelText("Search in files"), FIND_QUERY);
    await vi.waitFor(() => expect(h.ipc.calls("find_in_files").length).toBeGreaterThan(0), {
      timeout: 2000,
    });
    expect(h.ipc.calls("find_in_files").every((c) => c.args.root === SRC)).toBe(true);
    expect(await within(overlay).findByTestId("find-match")).toBeInTheDocument();
  });

  it("Find File in Directory… lists files under that folder; ↓ and Enter open one", async () => {
    h.ipc.handle("find_files", () => ({
      files: [
        { path: "README.md", name: "README.md" },
        { path: "main.md", name: "main.md" },
      ],
      truncated: false,
    }));
    const user = userEvent.setup();
    const menu = await folderMenu(user);

    await user.click(within(menu).getByRole("menuitem", { name: "Find File in Directory…" }));

    const overlay = await screen.findByTestId("find-files");
    expect(within(overlay).getByLabelText("Directory")).toHaveValue(SRC);
    await user.type(within(overlay).getByLabelText("Find files"), "md");
    await vi.waitFor(() => expect(h.ipc.calls("find_files").length).toBeGreaterThan(0), {
      timeout: 2000,
    });
    expect(h.ipc.calls("find_files").every((c) => c.args.root === SRC)).toBe(true);
    expect(await within(overlay).findAllByTestId("find-file-hit")).toHaveLength(2);

    await user.keyboard("{ArrowDown}{Enter}");
    const editor = await screen.findByTestId("code-editor");
    expect(editor).toHaveAttribute("data-path", `${SRC}/main.md`);
  });
});
