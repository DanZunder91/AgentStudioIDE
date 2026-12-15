/** Real xterm, the real WebGL addon, real Chromium. The damage is what a macOS wake leaves: the
 * shared glyph atlas page blanked, then re-uploaded when a new glyph lands, so old text vanishes
 * from EVERY terminal while new glyphs draw. Becoming visible again must bring the text back. */

import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { asTerminalId, type TerminalId } from "../../app/types";
import { installTauriMock, type ChannelDriver, type TauriMock } from "../../test/tauri-mock";
import { REBUILD_DELAY_MS } from "./glyphRecovery";
import { disposeAll, getRendererKind, getTerminal } from "./TerminalRegistry";
import { TerminalView } from "./TerminalView";

const A = asTerminalId("01J0GLYPHRECOVERY0000000A");
const B = asTerminalId("01J0GLYPHRECOVERY0000000B");
const TEXT = "HELLO WORLD from the agent";

async function settle(ms: number): Promise<void> {
  await act(async () => {
    const d = performance.now() + ms;
    while (performance.now() < d) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });
}

/** Light grey text pixels of `row` (the accent cursor does not count): restoredPaint's measure. */
function textPixels(data: ImageData, rows: number, row: number): number {
  const rowPx = data.height / rows;
  let n = 0;
  for (let y = Math.floor(row * rowPx); y < Math.floor((row + 1) * rowPx); y++) {
    for (let x = 0; x < data.width; x++) {
      const i = (y * data.width + x) * 4;
      const [r, g, b] = [data.data[i], data.data[i + 1], data.data[i + 2]];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > 90 && Math.max(r, g, b) - Math.min(r, g, b) < 50) n++;
    }
  }
  return n;
}

/** Row 0's text pixels as the browser composited them: a screenshot, not a buffer read. */
async function row0OnScreen(host: HTMLElement, id: TerminalId): Promise<number> {
  const screen = host.querySelector<HTMLElement>(".xterm-screen")!;
  const png = await page.screenshot({ element: screen, save: false });
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  return textPixels(ctx.getImageData(0, 0, c.width, c.height), getTerminal(id)!.rows, 0);
}

/** Page 0 of the atlas the terminal draws from. xterm exposes it only on its renderer, so this
 * reads an internal: a test-only reach, pinned to @xterm/addon-webgl 0.19 (WebglRenderer). */
function atlasPage0(id: TerminalId): HTMLCanvasElement {
  const core = (getTerminal(id) as unknown as { _core: { _renderService: { _renderer: { value: unknown } } } })._core;
  const renderer = core._renderService._renderer.value as { textureAtlas?: HTMLCanvasElement };
  if (!renderer.textureAtlas) throw new Error(`terminal ${id} has no WebGL texture atlas`);
  return renderer.textureAtlas;
}

let visibility: DocumentVisibilityState = "visible";
function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("terminals blanked by a wake get their text back", () => {
  let ipc: TauriMock;
  const ptys = new Map<string, ChannelDriver>();
  const hosts = new Map<TerminalId, HTMLElement>();

  beforeEach(() => {
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    ptys.clear();
    ipc = installTauriMock();
    ipc
      .handle("terminal_open", (a) => {
        ptys.set(String(a.terminalId), ipc.channel().capture(a.onOutput));
        return { id: a.terminalId, kind: "terminal", title: "sh", cwd: a.cwd, cols: a.cols, rows: a.rows, status: "live" };
      })
      .handle("terminal_write", () => null)
      .handle("terminal_resize", () => null)
      .handle("terminal_close", () => null);
  });

  afterEach(() => {
    disposeAll();
    ipc.reset();
    for (const h of hosts.values()) h.remove();
    hosts.clear();
    delete (document as { visibilityState?: unknown }).visibilityState;
  });

  async function twoTerminalsShowingText(): Promise<void> {
    for (const id of [A, B]) {
      const host = document.createElement("div");
      host.style.width = "700px";
      host.style.height = "200px";
      document.body.appendChild(host);
      hosts.set(id, host);
      render(<TerminalView terminalId={id} />, { container: host });
    }
    await expect.poll(() => ptys.size, { timeout: 3_000 }).toBe(2);
    await expect.poll(() => [getRendererKind(A), getRendererKind(B)], { timeout: 3_000 }).toEqual(["webgl", "webgl"]);
    for (const id of [A, B]) ptys.get(id)!.send(`${TEXT}\r\n`);
    await settle(150);
    expect(atlasPage0(A), "premise: both terminals draw from ONE shared atlas").toBe(atlasPage0(B));
    for (const id of [A, B]) {
      await expect.poll(() => row0OnScreen(hosts.get(id)!, id), { timeout: 3_000, interval: 150 }).toBeGreaterThan(50);
    }
  }

  /** What the wake leaves: the atlas page blank, and a new glyph re-uploading it to the GPU.
   * Non-ASCII on purpose: xterm warms ASCII up in idle time, so "rc a" may already be cached. */
  async function blankTheAtlasLikeAWake(): Promise<void> {
    const atlas = atlasPage0(A);
    atlas.getContext("2d")!.clearRect(0, 0, atlas.width, atlas.height);
    for (const id of [A, B]) ptys.get(id)!.send("\x1b[5;1H\u00e9\u00e8");
    await settle(150);
  }

  it("the damage is real: after the blank, the old text is gone from both terminals", async () => {
    await twoTerminalsShowingText();
    await blankTheAtlasLikeAWake();
    // Nothing shows the page again: a wake with no recovery is the screenshot the report showed.
    await settle(REBUILD_DELAY_MS * 3);
    for (const id of [A, B]) expect(await row0OnScreen(hosts.get(id)!, id), `${id} row 0`).toBeLessThan(10);
  });

  /** A terminal's WebGL canvas: the one in its screen holding a WebGL2 context (the link layer's is 2D). */
  function glOf(id: TerminalId): WebGL2RenderingContext {
    const canvases = Array.from(hosts.get(id)!.querySelectorAll<HTMLCanvasElement>(".xterm-screen canvas"));
    const gl = canvases.map((c) => c.getContext("webgl2")).find((g): g is WebGL2RenderingContext => g !== null);
    if (!gl) throw new Error(`terminal ${id} has no WebGL canvas`);
    return gl;
  }

  it("a GPU process restart (contexts lost, atlas blank, contexts restored) recovers on the restore alone", async () => {
    await twoTerminalsShowingText();
    const atlas = atlasPage0(A);
    atlas.getContext("2d")!.clearRect(0, 0, atlas.width, atlas.height);
    const exts = [A, B].map((id) => glOf(id).getExtension("WEBGL_lose_context")!);
    for (const ext of exts) ext.loseContext();
    await settle(50);
    for (const ext of exts) ext.restoreContext();
    // No visibility change, focus or wake: only the restored contexts can start the rebuild.
    await settle(REBUILD_DELAY_MS + 300);
    for (const id of [A, B]) {
      await expect.poll(() => row0OnScreen(hosts.get(id)!, id), { timeout: 3_000, interval: 150 }).toBeGreaterThan(50);
    }
    expect([getRendererKind(A), getRendererKind(B)], "restored, not degraded to DOM").toEqual(["webgl", "webgl"]);
  });

  it("hidden → visible rebuilds the shared atlas, and both terminals show their text again", async () => {
    await twoTerminalsShowingText();
    await blankTheAtlasLikeAWake();
    for (const id of [A, B]) expect(await row0OnScreen(hosts.get(id)!, id), `${id} damaged`).toBeLessThan(10);

    setVisibility("hidden");
    setVisibility("visible");
    await settle(REBUILD_DELAY_MS + 200);

    for (const id of [A, B]) {
      await expect.poll(() => row0OnScreen(hosts.get(id)!, id), { timeout: 3_000, interval: 150 }).toBeGreaterThan(50);
    }
  });
});
