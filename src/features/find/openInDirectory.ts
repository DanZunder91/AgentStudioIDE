/** Open a find overlay on the Directory tab at a folder: the Files tree's "Find in Directory…" and
 * "Find File in Directory…". The folder joins the recents, as a picked one does. */

import { useAppStore } from "../../app/store";
import { OPEN_FIND_FILES_EVENT } from "./FindFiles";

function aimAt(path: string): void {
  const ui = useAppStore.getState().uiActions;
  ui.setFindScopeMode("directory");
  ui.setFindDirectory(path);
  ui.rememberFindDir(path);
}

/** Find in Files (⇧⌘F), searching only `path`. */
export function openFindInDirectory(path: string): void {
  aimAt(path);
  useAppStore.getState().uiActions.setFindInFilesOpen(true);
}

/** Find File (⇧⌘O), listing only files under `path`. */
export function openFindFileInDirectory(path: string): void {
  aimAt(path);
  window.dispatchEvent(new Event(OPEN_FIND_FILES_EVENT));
}
