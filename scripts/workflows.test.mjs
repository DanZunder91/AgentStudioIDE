/** Workflow facts: build.yml keeps release builds from filling artifact storage and unsigned macOS
 * bundles unpublished; ci.yml runs on pull requests, e2e.yml stays manual. Read as text. */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const yml = readFileSync(path.join(here, "../.github/workflows/build.yml"), "utf8");

/** The condition under which a run publishes a release. */
const RELEASE = "github.event_name == 'push' && github.ref == 'refs/heads/main'";

/** The text of one top-level job (`  name:` … up to the next top-level job or the end). */
function job(name) {
  const start = yml.indexOf(`\n  ${name}:\n`);
  if (start < 0) throw new Error(`no job "${name}" in build.yml`);
  const next = yml.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? yml.slice(start) : yml.slice(start, start + 1 + next);
}

describe("build.yml — bundle retention", () => {
  it("the release job runs exactly when a push lands on main", () => {
    expect(job("release")).toContain(`    if: ${RELEASE}\n`);
  });

  it("the release job publishes from THIS run's bundles, so they are needed only for minutes", () => {
    expect(job("release")).toContain('gh run download "${{ github.run_id }}" --dir bundles');
  });

  it("bundles are kept 1 day when the run publishes a release, 7 days for a tag or manual run", () => {
    const retention = job("bundle")
      .split("\n")
      .filter((l) => l.trim().startsWith("retention-days:"));
    expect(retention).toEqual([`          retention-days: \${{ (${RELEASE}) && 1 || 7 }}`]);
  });
});

describe("build.yml — the macOS app opens", () => {
  it("tauri.conf.json ad-hoc signs the bundle, so it is never published unsigned", () => {
    const conf = JSON.parse(readFileSync(path.join(here, "../src-tauri/tauri.conf.json"), "utf8"));
    expect(conf.bundle.macOS.signingIdentity).toBe("-");
  });

  it("the bundle job verifies the signature of the built app and of the app inside the .dmg", () => {
    const bundle = job("bundle");
    expect(bundle).toContain('codesign --verify --deep --strict --verbose=2 "$app"');
    expect(bundle).toContain('codesign --verify --deep --strict --verbose=2 "$mnt/Agent Studio.app"');
  });

  it("a failed check publishes nothing: the release job needs the bundle job", () => {
    expect(job("release")).toContain("    needs: bundle\n");
  });

  it("Apple secrets reach `tauri build` only when set: an empty identity would replace the ad-hoc one", () => {
    expect(job("bundle")).toContain('if [ -n "${!name}" ]; then');
  });

  it.each(["install-macos.sh", "install-linux.sh"])("the one-command installer %s is valid bash", (script) => {
    const res = spawnSync("bash", ["-n", path.join(here, script)], { encoding: "utf8" });
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
  });
});

/** The `on:` block of a workflow: from `on:` up to the next top-level key. */
function triggers(file) {
  const text = readFileSync(path.join(here, "../.github/workflows", file), "utf8");
  const start = text.indexOf("\non:\n");
  if (start < 0) throw new Error(`no on: block in ${file}`);
  const next = text.slice(start + 1).search(/\n[a-z][\w-]*:/);
  return text.slice(start + 1, next < 0 ? undefined : start + 1 + next);
}

describe("workflow triggers", () => {
  it("ci.yml runs on every pull request to main (doc-only skipped) and by hand", () => {
    const on = triggers("ci.yml");
    expect(on).toContain("  pull_request:\n    branches: [main]\n");
    expect(on).toContain('      - "docs/**"\n');
    expect(on).toContain("  workflow_dispatch:\n");
    // A pull_request_target run would hand a fork's code the repo's secrets.
    expect(on).not.toContain("pull_request_target");
  });

  it("ci.yml is read-only: a pull request's code gets no write token", () => {
    const text = readFileSync(path.join(here, "../.github/workflows/ci.yml"), "utf8");
    expect(text).toContain("\npermissions:\n  contents: read\n");
  });

  it("e2e.yml stays manual: the real-app E2E runs in local verify", () => {
    expect(triggers("e2e.yml").trim()).toBe("on:\n  workflow_dispatch:");
  });
});
