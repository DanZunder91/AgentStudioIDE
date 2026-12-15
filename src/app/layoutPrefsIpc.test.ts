import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the Tauri invoke boundary — the wrapper's only dependency.
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { EMPTY_LAYOUT_PREFS, loadLayoutPrefs, saveLayoutPrefs } from "./layoutPrefsIpc";

beforeEach(() => {
  invoke.mockReset();
});

describe("loadLayoutPrefs", () => {
  it("returns the prefs Rust reports", async () => {
    invoke.mockResolvedValue({
      folderOrder: ["/a", "/b"],
      collapsedFolders: ["/a"],
      collapsedRoots: ["/b"],
      focusFollowsAgent: true,
      focusFollowsFilesOnly: true,
      defaultAgentRuntime: "agy",
      alwaysUseDefaultAgent: true,
      collapsedApiFolders: ["f-1"],
    });
    await expect(loadLayoutPrefs()).resolves.toEqual({
      folderOrder: ["/a", "/b"],
      collapsedFolders: ["/a"],
      collapsedRoots: ["/b"],
      focusFollowsAgent: true,
      focusFollowsFilesOnly: true,
      // Absent from what Rust sent, so defaulted off.
      newViewPerFolder: false,
      defaultAgentRuntime: "agy",
      alwaysUseDefaultAgent: true,
      railGroupStyle: null,
      usageFooterStyle: null,
      collapsedApiFolders: ["f-1"],
      views: [],
      activeViewId: null,
    });
    expect(invoke).toHaveBeenCalledWith("layout_prefs_load", {});
  });

  it("defaults any field an older Rust build omitted", async () => {
    invoke.mockResolvedValue({ folderOrder: ["/x"] });
    await expect(loadLayoutPrefs()).resolves.toEqual({
      folderOrder: ["/x"],
      collapsedFolders: [],
      collapsedRoots: [],
      focusFollowsAgent: false,
      focusFollowsFilesOnly: false,
      newViewPerFolder: false,
      defaultAgentRuntime: null,
      alwaysUseDefaultAgent: false,
      railGroupStyle: null,
      usageFooterStyle: null,
      collapsedApiFolders: [],
      views: [],
      activeViewId: null,
    });
  });

  it("defaults focusFollowsAgent to false when absent but the lists are present", async () => {
    // A pre-feature store carried the three lists but not the toggle.
    invoke.mockResolvedValue({
      folderOrder: ["/a"],
      collapsedFolders: [],
      collapsedRoots: ["/a"],
    });
    await expect(loadLayoutPrefs()).resolves.toEqual({
      folderOrder: ["/a"],
      collapsedFolders: [],
      collapsedRoots: ["/a"],
      focusFollowsAgent: false,
      focusFollowsFilesOnly: false,
      newViewPerFolder: false,
      defaultAgentRuntime: null,
      alwaysUseDefaultAgent: false,
      // …and one written before the project styles existed has no style (the store
      // reads null as the default, Framed card).
      railGroupStyle: null,
      // …and one written before the usage footer styles existed has none either.
      usageFooterStyle: null,
      // A prefs file written before saved-request folders existed omits this too.
      collapsedApiFolders: [],
      // …and one written before the center layout was persisted omits these.
      // Empty, NOT a fabricated view: the store reads "nothing persisted" from
      // the empty list and keeps its own boot view.
      views: [],
      activeViewId: null,
    });
  });

  it("defaults focusFollowsFilesOnly to false when absent but focusFollowsAgent is present", async () => {
    // A store written before the Files-only sub-option carried the master toggle alone.
    invoke.mockResolvedValue({ folderOrder: [], focusFollowsAgent: true });
    const prefs = await loadLayoutPrefs();
    expect(prefs.focusFollowsFilesOnly).toBe(false);
    expect(prefs.focusFollowsAgent).toBe(true);
  });

  it("keeps a persisted focusFollowsFilesOnly true through load, even with the follow off", async () => {
    invoke.mockResolvedValue({ folderOrder: [], focusFollowsFilesOnly: true });
    const prefs = await loadLayoutPrefs();
    expect(prefs.focusFollowsFilesOnly).toBe(true);
    expect(prefs.focusFollowsAgent).toBe(false);
  });

  it("returns the persisted center layout — views, names, splits and all", async () => {
    // 🔴 The two restart bugs, at the wire: a view's NAME and which pane each
    // terminal sat in are the two things that were never on disk.
    const views = [
      {
        id: "v-1",
        name: "Backend",
        layout: {
          type: "split" as const,
          orientation: "row" as const,
          sizes: [0.5, 0.5],
          children: [
            {
              type: "leaf" as const,
              terminals: [{ terminalId: "t-1", customTitle: "gazelle" }],
              activeTerminalId: "t-1",
            },
            {
              type: "leaf" as const,
              terminals: [{ terminalId: "t-2", customTitle: null }],
              activeTerminalId: null,
            },
          ],
        },
      },
      {
        id: "v-2",
        name: "Frontend",
        layout: {
          type: "leaf" as const,
          terminals: [{ terminalId: "t-3", customTitle: null }],
          activeTerminalId: "t-3",
        },
      },
    ];
    invoke.mockResolvedValue({ views, activeViewId: "v-2" });
    const prefs = await loadLayoutPrefs();
    expect(prefs.views).toEqual(views);
    expect(prefs.activeViewId).toBe("v-2");
  });

  it("defaults newViewPerFolder to false when absent, and keeps a persisted true", async () => {
    invoke.mockResolvedValue({ folderOrder: [] });
    expect((await loadLayoutPrefs()).newViewPerFolder).toBe(false);
    invoke.mockResolvedValue({ folderOrder: [], newViewPerFolder: true });
    expect((await loadLayoutPrefs()).newViewPerFolder).toBe(true);
  });

  it("keeps a view's project through load, and adds none to a hand-made view", async () => {
    const layout = { type: "leaf" as const, terminals: [], activeTerminalId: null };
    const views = [
      { id: "v-1", name: "View 1", layout },
      { id: "v-2", name: "web", layout, project: "/w/web" },
    ];
    invoke.mockResolvedValue({ views, activeViewId: "v-2" });
    const prefs = await loadLayoutPrefs();
    expect(prefs.views).toEqual(views);
    expect(prefs.views?.[0]).not.toHaveProperty("project");
  });

  it("EMPTY_LAYOUT_PREFS has new-view-per-folder off", () => {
    expect(EMPTY_LAYOUT_PREFS.newViewPerFolder).toBe(false);
  });

  it("EMPTY_LAYOUT_PREFS has the Files-only sub-option off", () => {
    expect(EMPTY_LAYOUT_PREFS.focusFollowsFilesOnly).toBe(false);
    expect(EMPTY_LAYOUT_PREFS.focusFollowsAgent).toBe(false);
  });

  it("defaults every field when the payload is an empty object", async () => {
    // Covers each `?? []` fallback (including folderOrder's) — an all-missing blob.
    invoke.mockResolvedValue({});
    await expect(loadLayoutPrefs()).resolves.toEqual(EMPTY_LAYOUT_PREFS);
  });

  it("yields empty prefs (never throws) when the command fails", async () => {
    invoke.mockRejectedValue(new Error("not implemented"));
    await expect(loadLayoutPrefs()).resolves.toEqual(EMPTY_LAYOUT_PREFS);
  });
});

describe("loadLayoutPrefs — project style", () => {
  it("passes the persisted style through as written, even one this build does not know", async () => {
    // The store decides what a value means; the wire must not drop a newer build's style.
    for (const railGroupStyle of ["pinned", "orbit"]) {
      invoke.mockResolvedValue({ folderOrder: [], railGroupStyle });
      await expect(loadLayoutPrefs()).resolves.toMatchObject({ railGroupStyle });
    }
  });
});

describe("loadLayoutPrefs — usage footer style", () => {
  it("passes the persisted style through as written, even one this build does not know", async () => {
    for (const usageFooterStyle of ["tabs", "matrix"]) {
      invoke.mockResolvedValue({ folderOrder: [], usageFooterStyle });
      await expect(loadLayoutPrefs()).resolves.toMatchObject({ usageFooterStyle });
    }
  });
});

describe("saveLayoutPrefs", () => {
  it("passes the prefs blob under the `prefs` key", async () => {
    invoke.mockResolvedValue(undefined);
    const prefs = { folderOrder: ["/a"], collapsedFolders: [], collapsedRoots: ["/a"] };
    await saveLayoutPrefs(prefs);
    expect(invoke).toHaveBeenCalledWith("layout_prefs_save", { prefs });
  });

  it("round-trips focusFollowsAgent through the save blob", async () => {
    invoke.mockResolvedValue(undefined);
    const prefs = {
      folderOrder: [],
      collapsedFolders: [],
      collapsedRoots: [],
      focusFollowsAgent: true,
    };
    await saveLayoutPrefs(prefs);
    expect(invoke).toHaveBeenCalledWith("layout_prefs_save", { prefs });
  });

  it("round-trips focusFollowsFilesOnly through the save blob", async () => {
    invoke.mockResolvedValue(undefined);
    const prefs = { ...EMPTY_LAYOUT_PREFS, focusFollowsAgent: true, focusFollowsFilesOnly: true };
    await saveLayoutPrefs(prefs);
    expect(invoke).toHaveBeenCalledWith("layout_prefs_save", { prefs });
  });

  it("carries the center layout through the save blob verbatim", async () => {
    invoke.mockResolvedValue(undefined);
    const prefs = {
      ...EMPTY_LAYOUT_PREFS,
      views: [
        {
          id: "v-1",
          name: "Renamed by the user",
          layout: {
            type: "leaf" as const,
            terminals: [{ terminalId: "t-1", customTitle: "api" }],
            activeTerminalId: "t-1",
          },
        },
      ],
      activeViewId: "v-1",
    };
    await saveLayoutPrefs(prefs);
    expect(invoke).toHaveBeenCalledWith("layout_prefs_save", { prefs });
  });

  it("round-trips newViewPerFolder and a view's project through the save blob", async () => {
    invoke.mockResolvedValue(undefined);
    const prefs = {
      ...EMPTY_LAYOUT_PREFS,
      newViewPerFolder: true,
      views: [
        {
          id: "v-1",
          name: "web",
          project: "/w/web",
          layout: { type: "leaf" as const, terminals: [], activeTerminalId: null },
        },
      ],
      activeViewId: "v-1",
    };
    await saveLayoutPrefs(prefs);
    expect(invoke).toHaveBeenCalledWith("layout_prefs_save", { prefs });
  });

  it("round-trips defaultAgentRuntime through the save blob", async () => {
    invoke.mockResolvedValue(undefined);
    const prefs = {
      ...EMPTY_LAYOUT_PREFS,
      defaultAgentRuntime: "agy",
    };
    await saveLayoutPrefs(prefs);
    expect(invoke).toHaveBeenCalledWith("layout_prefs_save", { prefs });
  });

  it("swallows a failed save (best-effort, never rejects)", async () => {
    invoke.mockRejectedValue(new Error("disk full"));
    await expect(
      saveLayoutPrefs({ ...EMPTY_LAYOUT_PREFS }),
    ).resolves.toBeUndefined();
  });
});
