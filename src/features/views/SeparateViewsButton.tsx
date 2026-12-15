/** Titlebar action beside the rail toggles: one view per project folder. A one-shot action, not a
 * toggle, so no `aria-pressed`; the store does the moving (`separateViewsByProject`). */

import { useAppStore } from "../../app/store";

/** Three cascaded windows, the front one with a title bar: "many views". Same 16-grid and
 * 1.25 stroke as the rail toggles' icons, so the cluster reads as one set. */
function SeparateViewsIcon(): React.JSX.Element {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-icon="separate-views"
    >
      <rect x="1.5" y="6.5" width="8" height="8" rx="1.25" />
      <path d="M1.5 9h8" />
      <path d="M4 6.5V5.25A1.25 1.25 0 0 1 5.25 4h5.5A1.25 1.25 0 0 1 12 5.25v5.5A1.25 1.25 0 0 1 10.75 12H9.5" />
      <path d="M6.5 4V2.75A1.25 1.25 0 0 1 7.75 1.5h5.5A1.25 1.25 0 0 1 14.5 2.75v5.5A1.25 1.25 0 0 1 13.25 9.5H12" />
    </svg>
  );
}

export function SeparateViewsButton(): React.JSX.Element {
  return (
    <button
      type="button"
      className="titlebar__icon-btn"
      data-testid="titlebar-separate-views"
      aria-label="Separate views by project"
      title="Separate views by project"
      onClick={() => useAppStore.getState().layoutActions.separateViewsByProject()}
    >
      <SeparateViewsIcon />
    </button>
  );
}
