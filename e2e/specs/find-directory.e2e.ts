/** S9/S10: search inside one folder — the Files tree's "Find in Directory…" / "Find File in Directory…"
 * and the Directory field, on a module whose `repos/` is gitignored (a whole-module search skips
 * it). Recents are seeded only in the container (/.dockerenv) and restored after. */

import { $, $$, browser, expect } from "@wdio/globals";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { pressCtrlShift } from "../support/find";
import { moment } from "../support/record";

const MODULE = "/tmp/e2e-roots/modulus";
const HERALD = `${MODULE}/repos/herald`;
const LEDGER = `${MODULE}/repos/ledger`;
/** Tauri's app_config_dir on Linux for identifier com.agentstudio.app (recent_projects.rs). */
const RECENTS = path.join(
  process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"),
  "com.agentstudio.app",
  "recent-projects.json",
);

/** A module whose `repos/` holds two repos and is gitignored; every file says "needle". */
function makeModule(): void {
  fs.rmSync(MODULE, { recursive: true, force: true });
  const write = (rel: string, body: string): void => {
    fs.mkdirSync(path.dirname(path.join(MODULE, rel)), { recursive: true });
    fs.writeFileSync(path.join(MODULE, rel), body);
  };
  write(".gitignore", "repos/\n");
  write("MODULUS_TOP.md", "# needle at the top of the module\n");
  write("repos/herald/src/herald_retry.ts", "// needle in herald\nexport const retries = 3;\n");
  write("repos/ledger/src/ledger_book.ts", "// needle in ledger\nexport const book = [];\n");
  const git = (...args: string[]): void => {
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@agentstudio.test", ...args], { cwd: MODULE, stdio: "ignore" });
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "modulus fixture");
}

let savedRecents: string | null = null;

function seedRecents(): void {
  // The app config dir of a REAL user holds their recents — only ever touch the container's.
  if (!fs.existsSync("/.dockerenv")) throw new Error("find-directory seeds the app's recent projects: run it in Docker (scripts/e2e-linux.mjs)");
  savedRecents = fs.existsSync(RECENTS) ? fs.readFileSync(RECENTS, "utf8") : null;
  fs.mkdirSync(path.dirname(RECENTS), { recursive: true });
  fs.writeFileSync(RECENTS, JSON.stringify([MODULE]));
}

function restoreRecents(): void {
  if (!fs.existsSync("/.dockerenv")) return;
  if (savedRecents === null) fs.rmSync(RECENTS, { force: true });
  else fs.writeFileSync(RECENTS, savedRecents);
}

async function closeOverlay(overlay: string): Promise<void> {
  await browser.keys("Escape");
  await browser.waitUntil(async () => !(await $(`[data-testid="${overlay}"]`).isExisting()), {
    timeout: 5_000,
    timeoutMsg: `Esc did not close ${overlay}`,
  });
}

/** Expand the module root and `repos/` so the repo folders are on screen. */
async function revealRepos(): Promise<void> {
  const herald = $(`[data-testid="ws-dir"][data-path="${HERALD}"]`);
  await browser.waitUntil(
    async () => {
      if (await herald.isExisting()) return true;
      const repos = $(`[data-testid="ws-dir"][data-path="${MODULE}/repos"]`);
      if (await repos.isExisting()) {
        if ((await repos.getAttribute("aria-expanded")) !== "true") await repos.click();
      } else {
        await $(`[data-testid="workspace-root"][data-path="${MODULE}"]`).click();
      }
      return herald.isExisting();
    },
    { timeout: 20_000, interval: 750, timeoutMsg: "could not reveal repos/herald in the Files rail" },
  );
}

/** Right-click a folder row and pick a menu item by its label (the shortcut hint follows it). */
async function folderMenu(dir: string, label: string): Promise<void> {
  await $(`[data-testid="ws-dir"][data-path="${dir}"]`).click({ button: "right" });
  const item = await $(`//*[@role="menu"]//button[@role="menuitem"][starts-with(normalize-space(.), "${label}")]`);
  await item.waitForClickable({ timeout: 5_000 });
  await item.click();
}

/** The file names in Find in Files' result groups, once there are some. */
async function resultNames(): Promise<string[]> {
  let names: string[] = [];
  await browser.waitUntil(
    async () => {
      names = await browser.execute(() =>
        Array.from(document.querySelectorAll('[data-testid="find-in-files"] [data-testid="find-file"] .find-group__name')).map(
          (n) => n.textContent?.trim() ?? "",
        ),
      );
      return names.length > 0;
    },
    { timeout: 20_000, timeoutMsg: "Find in Files listed nothing" },
  );
  return names;
}

const directoryField = (overlay: string) => $(`[data-testid="${overlay}"] input[aria-label="Directory"]`);

/** Wait until Find in Files lists exactly `names`. */
async function waitForResults(names: string[], why: string): Promise<void> {
  await browser.waitUntil(async () => (await resultNames()).join("|") === names.join("|"), {
    timeout: 20_000,
    timeoutMsg: why,
  });
}

describe("search inside one folder (a module with a gitignored repos/)", () => {
  before(async () => {
    makeModule();
    seedRecents();
    await $('[data-testid="app-shell"]').waitForExist({ timeout: 30_000 });
    // The frontend read its recents at boot (before this spec seeded them): reload so it reads them again.
    await browser.refresh();
    await $('[data-testid="app-shell"]').waitForExist({ timeout: 30_000 });
    const quick = await $('[data-testid="left-rail"] button[aria-label="Quick-launch an agent in modulus"]');
    await quick.waitForClickable({ timeout: 20_000 });
    await quick.click();
    await $(`[data-testid="workspace-root"][data-path="${MODULE}"]`).waitForExist({ timeout: 20_000 });
    await revealRepos();
  });

  after(() => {
    restoreRecents();
  });

  it("Find in Directory… on repos/herald searches only herald, though repos/ is gitignored", async () => {
    await folderMenu(HERALD, "Find in Directory…");
    await $('[data-testid="find-in-files"]').waitForDisplayed({ timeout: 10_000 });
    expect(await $('[data-testid="find-in-files"] [role="radio"][aria-checked="true"]').getText()).toBe("Directory");
    expect(await directoryField("find-in-files").getValue()).toBe(HERALD);

    await $('[data-testid="find-in-files"] input[aria-label="Search in files"]').setValue("needle");
    expect(await resultNames()).toEqual(["herald_retry.ts"]);
    await moment("find-in-directory-herald");
  });

  it("editing the path moves the search; a path that is not there says so", async () => {
    await directoryField("find-in-files").setValue(LEDGER);
    await waitForResults(["ledger_book.ts"], "the search did not follow the path to repos/ledger");

    await directoryField("find-in-files").setValue(`${MODULE}/repos/nope`);
    const alert = await $('[data-testid="find-in-files"] [data-testid="find-scope-error"]');
    await alert.waitForDisplayed({ timeout: 10_000 });
    expect(await alert.getText()).toBe("No such folder.");
    // The last good folder's results stay up.
    expect(await resultNames()).toEqual(["ledger_book.ts"]);
    await moment("find-in-directory-bad-path");
    await closeOverlay("find-in-files");
  });

  it("the Module tab searches the whole module, which skips the gitignored repos/", async () => {
    await pressCtrlShift("f");
    await $('[data-testid="find-in-files"]').waitForDisplayed({ timeout: 10_000 });
    // The tab and the path are kept between opens.
    expect(await directoryField("find-in-files").getValue()).toBe(`${MODULE}/repos/nope`);
    await $('//*[@data-testid="find-in-files"]//button[@role="radio"][normalize-space(.)="Module"]').click();
    await $('[data-testid="find-in-files"] select[aria-label="Module"]').selectByVisibleText("modulus");
    await $('[data-testid="find-in-files"] input[aria-label="Search in files"]').setValue("needle");
    await waitForResults(["MODULUS_TOP.md"], "the whole-module search should find only the top file");
    await closeOverlay("find-in-files");
  });

  it("Find File in Directory… lists files under that folder and Enter opens the chosen one", async () => {
    await folderMenu(LEDGER, "Find File in Directory…");
    await $('[data-testid="find-files"]').waitForDisplayed({ timeout: 10_000 });
    expect(await directoryField("find-files").getValue()).toBe(LEDGER);

    await $('[data-testid="find-files"] input[aria-label="Find files"]').setValue("ledger");
    await browser.waitUntil(async () => (await $$('[data-testid="find-files"] [data-testid="find-file-hit"]').length) > 0, {
      timeout: 20_000,
      timeoutMsg: "Find File listed nothing under repos/ledger",
    });
    await browser.keys("Enter");
    await $(".cm-content").waitForDisplayed({ timeout: 20_000 });
    await browser.waitUntil(
      async () =>
        (await browser.execute(() => document.querySelector('[role="tab"][aria-selected="true"] .pane-tab__title')?.textContent?.trim() ?? "")) ===
        "ledger_book.ts",
      { timeout: 10_000, timeoutMsg: "ledger_book.ts did not become the active tab" },
    );
    await moment("find-file-in-directory-opened");
  });
});
