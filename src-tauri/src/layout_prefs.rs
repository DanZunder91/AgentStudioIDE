//! Persisted layout preferences keyed by absolute folder path: folder order (ONE list both rails
//! read), collapsed folders per rail, and the center layout (views, panes, terminals). Lives in
//! the OS app config dir, never a workspace; a missing or corrupt file loads as defaults.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// File name inside the config dir.
const FILE_NAME: &str = "layout-prefs.json";

/// Mirrors `Orientation` in `src/app/types.ts`. An enum, not a `String`: this type IS the
/// validator, so a hand-edited bad value is rejected before reaching live `PaneNode`s.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Orientation {
    Row,
    Column,
}

/// One restorable tab keyed by `TerminalId`, not `TabId` (minted fresh each boot): an agent's
/// terminal id is its agent id, which [`crate::pinned_agents`] reuses on re-spawn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedTerminal {
    pub terminal_id: String,
    /// The user's rename, or `None` when the tab still wears its derived title.
    /// This is the field that fixes a renamed tab losing its name after a
    /// restart — nothing else in the app persisted a custom name.
    #[serde(default)]
    pub custom_title: Option<String>,
}

/// The frontend's `PaneNode` with each leaf's tabs replaced by restorable terminals. No pane
/// ids: they are minted fresh on hydrate, and a persisted one could collide with the boot tree.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PersistedPane {
    #[serde(rename_all = "camelCase")]
    Split {
        orientation: Orientation,
        sizes: Vec<f64>,
        children: Vec<PersistedPane>,
    },
    #[serde(rename_all = "camelCase")]
    Leaf {
        terminals: Vec<PersistedTerminal>,
        /// Which of `terminals` was the selected tab, if any.
        active_terminal_id: Option<String>,
    },
}

/// One view of the center strip: a name the user can rename, and one whole pane
/// arrangement. The `id` is carried across so `activeViewId` can name one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedView {
    pub id: String,
    pub name: String,
    pub layout: PersistedPane,
    /// The project folder the view was made for; `None` (key omitted) for a hand-made view.
    /// [`lenient`] because `views` is: without it one bad `project` would blank every view.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient"
    )]
    pub project: Option<String>,
}

/// Deserialize `T`, or `T::default()` when present but wrong-shaped, so one malformed field
/// (like the recursive `views` tree) can't fail the struct and lose the folder order in [`load`].
fn lenient<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned + Default,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

/// [`Default`] (all empty) is what a missing/corrupt file loads as; every field is
/// `#[serde(default)]` so older files load. No `Eq`: `Split::sizes` is `Vec<f64>`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutPrefs {
    /// Absolute folder paths, in the order the user arranged them (shared by both
    /// rails). Paths not present fall back to discovery order on the frontend.
    #[serde(default)]
    pub folder_order: Vec<String>,
    /// Absolute folder paths the user collapsed in the left (Agents) rail.
    #[serde(default)]
    pub collapsed_folders: Vec<String>,
    /// Absolute folder paths the user collapsed in the right (Files) rail.
    #[serde(default)]
    pub collapsed_roots: Vec<String>,
    /// Selecting an agent collapses every other folder in both rails and expands its working dir.
    /// Defaults to `false`.
    #[serde(default)]
    pub focus_follows_agent: bool,
    /// Sub-option of [`Self::focus_follows_agent`]: the follow collapses in the Files rail only;
    /// the Agents rail never collapses. [`lenient`]: bad → `false`.
    #[serde(default, deserialize_with = "lenient")]
    pub focus_follows_files_only: bool,
    /// Importing a folder gives it its own view (tagged via [`PersistedView::project`]).
    /// [`lenient`]: bad → `false`.
    #[serde(default, deserialize_with = "lenient")]
    pub new_view_per_folder: bool,
    /// `"card"`, `"well"`, `"divider"` or `"pinned"`. A string, not an enum: the frontend owns
    /// the list, so a newer style round-trips through an older build. [`lenient`]: bad → `None`.
    #[serde(default, deserialize_with = "lenient")]
    pub rail_group_style: Option<String>,
    /// How the usage footer lays out Claude + AGY: `"summary"`, `"stacked"`, `"tabs"` or `"bars"`.
    /// A string for the same reason as [`Self::rail_group_style`]; [`lenient`]: bad → `None`.
    #[serde(default, deserialize_with = "lenient")]
    pub usage_footer_style: Option<String>,
    /// Ids of collapsed API-client saved-request folders (minted ids, no filesystem). Here, not in
    /// `api-store.json` (the Vault): this file is written wholesale with no Rust writer to race.
    /// A stale id is inert.
    #[serde(default)]
    pub collapsed_api_folders: Vec<String>,
    /// The center layout: every view in bar order with its name and panes, so restored terminals
    /// land back in their view. [`lenient`]: a malformed tree degrades to "no persisted layout"
    /// instead of blanking the folder order.
    #[serde(default, deserialize_with = "lenient")]
    pub views: Vec<PersistedView>,
    /// Which of [`Self::views`] was on screen. `None`, or an id naming no view,
    /// restores the first one.
    #[serde(default)]
    pub active_view_id: Option<String>,
    /// Preferred agent runtime id for new spawns (e.g. `"claude-code"` or `"agy"`).
    /// `None` lets the frontend fall back to its built-in default.
    #[serde(default, deserialize_with = "lenient")]
    pub default_agent_runtime: Option<String>,
    /// The `+` buttons start [`Self::default_agent_runtime`] without asking which agent.
    /// [`lenient`]: bad → `false`.
    #[serde(default, deserialize_with = "lenient")]
    pub always_use_default_agent: bool,
}

/// Load prefs from `path`. **Any** failure — missing file, unreadable, corrupt
/// JSON, or a wrong-shaped value — yields [`LayoutPrefs::default()`], so startup can
/// never break on a bad store. (Exactly `recent_projects::load`'s robustness contract.)
pub fn load(path: &Path) -> LayoutPrefs {
    let Ok(text) = std::fs::read_to_string(path) else {
        return LayoutPrefs::default();
    };
    serde_json::from_str::<LayoutPrefs>(&text).unwrap_or_default()
}

/// Write `prefs` to `path` as pretty JSON, creating the parent dir if needed.
/// Best-effort at the call site; a write failure surfaces as `Err` here.
fn save(path: &Path, prefs: &LayoutPrefs) -> std::io::Result<()> {
    // `store_file`: locked and atomic — a crash or a concurrent save can no
    // longer leave a half-written prefs file (the old plain `std::fs::write` truncated first).
    let json = serde_json::to_string_pretty(prefs).unwrap_or_else(|_| "{}".to_string());
    let _guard = crate::store_file::lock(path);
    crate::store_file::write_atomic(path, json.as_bytes(), false)
}

/// The store file's path: the Tauri app config dir if available (created on write),
/// else a `home_dir()`-based fallback. Always outside any workspace/repo.
fn store_path(app: &tauri::AppHandle) -> PathBuf {
    use tauri::Manager;
    if let Ok(dir) = app.path().app_config_dir() {
        return dir.join(FILE_NAME);
    }
    fallback_store_path()
}

/// `~/.config/agent-studio/layout-prefs.json` — used when the Tauri config dir can't
/// be resolved. Reuses `claude::home_dir` (the same fallback the other stores use).
fn fallback_store_path() -> PathBuf {
    crate::agent::claude::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".config")
        .join("agent-studio")
        .join(FILE_NAME)
}

/// The persisted rail layout prefs. Missing/corrupt store → [`LayoutPrefs::default()`].
///
/// Frontend contract: `invoke<LayoutPrefs>('layout_prefs_load')`.
#[tauri::command]
pub fn layout_prefs_load(app: tauri::AppHandle) -> LayoutPrefs {
    load(&store_path(&app))
}

/// Replace the whole blob (`invoke('layout_prefs_save', { prefs })`). Main window only
/// (docs/design/tab-tearoff.md §4.2): the wholesale, non-atomic save needs exactly one writer,
/// and a detached window's save would be a lost update.
#[tauri::command]
pub fn layout_prefs_save(
    app: tauri::AppHandle,
    window: tauri::Window,
    prefs: LayoutPrefs,
) -> Result<(), String> {
    if !crate::tearoff::writes_layout_prefs(window.label()) {
        return Err(format!(
            "layout-prefs is written by the main window only, not {}",
            window.label()
        ));
    }
    save(&store_path(&app), &prefs).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh temp directory that cleans itself up, plus the store path inside it.
    struct Fixture {
        dir: PathBuf,
        store: PathBuf,
    }

    impl Fixture {
        fn new(label: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "agentstudio-layoutprefs-{label}-{}",
                ulid::Ulid::new()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            let store = dir.join(FILE_NAME);
            Self { dir, store }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    /// A terminal slot with an explicit rename.
    fn term(id: &str, title: Option<&str>) -> PersistedTerminal {
        PersistedTerminal {
            terminal_id: id.into(),
            custom_title: title.map(str::to_string),
        }
    }

    /// A leaf holding `ids`, with the first one active.
    fn leaf(ids: &[&str]) -> PersistedPane {
        PersistedPane::Leaf {
            terminals: ids.iter().map(|id| term(id, None)).collect(),
            active_terminal_id: ids.first().map(|id| (*id).to_string()),
        }
    }

    /// Two views: a split one (two terminals side by side) made for a project, and a
    /// plain hand-made one — the shape that used to break restore.
    fn views() -> Vec<PersistedView> {
        vec![
            PersistedView {
                id: "v-1".into(),
                name: "Backend".into(),
                layout: PersistedPane::Split {
                    orientation: Orientation::Row,
                    sizes: vec![0.5, 0.5],
                    children: vec![
                        PersistedPane::Leaf {
                            terminals: vec![term("t-1", Some("gazelle"))],
                            active_terminal_id: Some("t-1".into()),
                        },
                        leaf(&["t-2"]),
                    ],
                },
                project: Some("/a".into()),
            },
            PersistedView {
                id: "v-2".into(),
                name: "Frontend".into(),
                layout: leaf(&["t-3"]),
                project: None,
            },
        ]
    }

    fn sample() -> LayoutPrefs {
        LayoutPrefs {
            folder_order: vec!["/a".into(), "/b".into(), "/c".into()],
            collapsed_folders: vec!["/b".into()],
            collapsed_roots: vec!["/a".into(), "/c".into()],
            focus_follows_agent: true,
            focus_follows_files_only: true,
            new_view_per_folder: true,
            rail_group_style: Some("well".into()),
            usage_footer_style: Some("tabs".into()),
            collapsed_api_folders: vec!["f-1".into(), "f-2".into()],
            views: views(),
            active_view_id: Some("v-2".into()),
            default_agent_runtime: Some("agy".into()),
            always_use_default_agent: true,
        }
    }

    #[test]
    fn round_trips_through_disk() {
        let f = Fixture::new("roundtrip");
        let prefs = sample();
        save(&f.store, &prefs).unwrap();
        assert_eq!(
            load(&f.store),
            prefs,
            "a saved store loads back identically"
        );
    }

    #[test]
    fn missing_file_reads_as_default() {
        let f = Fixture::new("missing");
        assert_eq!(
            load(&f.store),
            LayoutPrefs::default(),
            "no file yet => three empty lists"
        );
    }

    #[test]
    fn corrupt_file_reads_as_default_never_errors() {
        let f = Fixture::new("corrupt");
        for junk in ["{ not json", "\"a string\"", "42", "[1, 2, 3]", ""] {
            std::fs::write(&f.store, junk).unwrap();
            assert_eq!(
                load(&f.store),
                LayoutPrefs::default(),
                "corrupt {junk:?} must read as default"
            );
        }
    }

    #[test]
    fn a_partial_file_fills_missing_fields_with_defaults() {
        let f = Fixture::new("partial");
        // Only folderOrder present — collapsed* must default to empty, not error.
        std::fs::write(&f.store, r#"{ "folderOrder": ["/x"] }"#).unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.folder_order, vec!["/x".to_string()]);
        assert!(prefs.collapsed_folders.is_empty());
        assert!(prefs.collapsed_roots.is_empty());
        assert!(
            !prefs.focus_follows_agent,
            "focusFollowsAgent defaults false when absent"
        );
    }

    #[test]
    fn an_old_blob_without_focus_follows_agent_defaults_it_false() {
        // A pre-feature store carried all three lists but no focusFollowsAgent key.
        let f = Fixture::new("prefeature");
        std::fs::write(
            &f.store,
            r#"{ "folderOrder": ["/a"], "collapsedFolders": [], "collapsedRoots": ["/a"] }"#,
        )
        .unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.folder_order, vec!["/a".to_string()]);
        assert_eq!(prefs.collapsed_roots, vec!["/a".to_string()]);
        assert!(
            !prefs.focus_follows_agent,
            "an older store missing the key loads as false (today's behaviour)"
        );
    }

    #[test]
    fn rail_group_style_round_trips_and_serializes_camel_case() {
        let f = Fixture::new("rgs");
        save(&f.store, &sample()).unwrap();
        assert_eq!(load(&f.store).rail_group_style.as_deref(), Some("well"));

        let json = serde_json::to_string(&sample()).unwrap();
        assert!(json.contains("\"railGroupStyle\":\"well\""), "got: {json}");
    }

    #[test]
    fn an_old_blob_without_rail_group_style_loads_it_as_none() {
        let f = Fixture::new("rgs-old");
        std::fs::write(
            &f.store,
            r#"{ "folderOrder": ["/a"], "focusFollowsAgent": true }"#,
        )
        .unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.rail_group_style, None);
        assert!(
            prefs.focus_follows_agent,
            "the rest of the file still loads"
        );
    }

    #[test]
    fn a_style_this_build_does_not_know_survives_a_round_trip() {
        // A newer build wrote a style this one has never heard of. Rust keeps it as-is, so
        // going back to the newer build does not lose the user's choice.
        let f = Fixture::new("rgs-future");
        std::fs::write(&f.store, r#"{ "railGroupStyle": "orbit" }"#).unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.rail_group_style.as_deref(), Some("orbit"));
        save(&f.store, &prefs).unwrap();
        assert_eq!(load(&f.store).rail_group_style.as_deref(), Some("orbit"));
    }

    #[test]
    fn a_wrong_shaped_rail_group_style_costs_nothing_else() {
        let f = Fixture::new("rgs-bad");
        std::fs::write(
            &f.store,
            r#"{ "folderOrder": ["/a", "/b"], "railGroupStyle": { "not": "a string" } }"#,
        )
        .unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.rail_group_style, None);
        assert_eq!(
            prefs.folder_order,
            vec!["/a".to_string(), "/b".to_string()],
            "a malformed style must not take the folder order down with it"
        );
    }

    #[test]
    fn usage_footer_style_round_trips_and_serializes_camel_case() {
        let f = Fixture::new("ufs");
        save(&f.store, &sample()).unwrap();
        assert_eq!(load(&f.store).usage_footer_style.as_deref(), Some("tabs"));

        let json = serde_json::to_string(&sample()).unwrap();
        assert!(
            json.contains("\"usageFooterStyle\":\"tabs\""),
            "got: {json}"
        );
    }

    #[test]
    fn an_old_blob_without_usage_footer_style_loads_it_as_none() {
        let f = Fixture::new("ufs-old");
        std::fs::write(
            &f.store,
            r#"{ "folderOrder": ["/a"], "railGroupStyle": "well" }"#,
        )
        .unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.usage_footer_style, None);
        assert_eq!(prefs.rail_group_style.as_deref(), Some("well"));
    }

    #[test]
    fn a_usage_footer_style_this_build_does_not_know_survives_a_round_trip() {
        let f = Fixture::new("ufs-future");
        std::fs::write(&f.store, r#"{ "usageFooterStyle": "matrix" }"#).unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.usage_footer_style.as_deref(), Some("matrix"));
        save(&f.store, &prefs).unwrap();
        assert_eq!(load(&f.store).usage_footer_style.as_deref(), Some("matrix"));
    }

    #[test]
    fn a_wrong_shaped_usage_footer_style_costs_nothing_else() {
        for junk in ["42", "true", "[]", "{}", "null"] {
            let f = Fixture::new("ufs-bad");
            std::fs::write(
                &f.store,
                format!(r#"{{ "folderOrder": ["/a", "/b"], "usageFooterStyle": {junk} }}"#),
            )
            .unwrap();
            let prefs = load(&f.store);
            assert_eq!(prefs.usage_footer_style, None, "{junk}");
            assert_eq!(
                prefs.folder_order,
                vec!["/a".to_string(), "/b".to_string()],
                "{junk}"
            );
        }
    }

    #[test]
    fn focus_follows_agent_round_trips_and_serializes_camel_case() {
        let f = Fixture::new("ffa");
        save(&f.store, &sample()).unwrap();
        assert!(
            load(&f.store).focus_follows_agent,
            "true survives a round-trip"
        );

        let json = serde_json::to_string(&sample()).unwrap();
        assert!(json.contains("\"focusFollowsAgent\":true"), "got: {json}");
    }

    #[test]
    fn focus_follows_files_only_round_trips_and_serializes_camel_case() {
        let f = Fixture::new("ffo");
        save(&f.store, &sample()).unwrap();
        assert!(
            load(&f.store).focus_follows_files_only,
            "true survives a round-trip"
        );

        let json = serde_json::to_string(&sample()).unwrap();
        assert!(
            json.contains("\"focusFollowsFilesOnly\":true"),
            "got: {json}"
        );
        assert!(
            !json.contains("focus_follows_files_only"),
            "must not leak snake_case: {json}"
        );
    }

    #[test]
    fn an_old_blob_without_focus_follows_files_only_loads_it_as_false() {
        // A store written before the sub-option existed: the follow still covers both rails.
        let f = Fixture::new("ffo-old");
        std::fs::write(
            &f.store,
            r#"{ "folderOrder": ["/a", "/b"], "focusFollowsAgent": true }"#,
        )
        .unwrap();
        let prefs = load(&f.store);
        assert!(!prefs.focus_follows_files_only);
        assert_eq!(
            prefs.folder_order,
            vec!["/a".to_string(), "/b".to_string()],
            "the rest of the file still loads"
        );
        assert!(
            prefs.focus_follows_agent,
            "the rest of the file still loads"
        );
    }

    #[test]
    fn a_malformed_focus_follows_files_only_degrades_to_false_without_wiping_the_rest() {
        let f = Fixture::new("ffo-bad");
        for junk in [r#""yes""#, "3", "[]", "null", r#"{"on":true}"#] {
            let blob = format!(
                r#"{{ "folderOrder": ["/a", "/b"], "focusFollowsAgent": true, "focusFollowsFilesOnly": {junk} }}"#
            );
            std::fs::write(&f.store, &blob).unwrap();
            let prefs = load(&f.store);
            assert!(
                !prefs.focus_follows_files_only,
                "bad value must read as false: {junk}"
            );
            assert_eq!(
                prefs.folder_order,
                vec!["/a".to_string(), "/b".to_string()],
                "bad focusFollowsFilesOnly must not wipe folderOrder: {junk}"
            );
            assert!(
                prefs.focus_follows_agent,
                "bad focusFollowsFilesOnly must not wipe focusFollowsAgent: {junk}"
            );
        }
    }

    #[test]
    fn new_view_per_folder_round_trips_and_serializes_camel_case() {
        let f = Fixture::new("nvpf");
        save(&f.store, &sample()).unwrap();
        assert!(
            load(&f.store).new_view_per_folder,
            "true survives a round-trip"
        );

        let json = serde_json::to_string(&sample()).unwrap();
        assert!(json.contains("\"newViewPerFolder\":true"), "got: {json}");
        assert!(
            !json.contains("new_view_per_folder"),
            "must not leak snake_case: {json}"
        );
    }

    #[test]
    fn an_old_blob_without_new_view_per_folder_loads_it_as_false() {
        let f = Fixture::new("nvpf-old");
        std::fs::write(
            &f.store,
            r#"{ "folderOrder": ["/a", "/b"], "focusFollowsAgent": true, "focusFollowsFilesOnly": true }"#,
        )
        .unwrap();
        let prefs = load(&f.store);
        assert!(!prefs.new_view_per_folder);
        assert_eq!(
            prefs.folder_order,
            vec!["/a".to_string(), "/b".to_string()],
            "the rest of the file still loads"
        );
        assert!(prefs.focus_follows_agent && prefs.focus_follows_files_only);
    }

    #[test]
    fn a_malformed_new_view_per_folder_degrades_to_false_without_wiping_the_rest() {
        let f = Fixture::new("nvpf-bad");
        for junk in [r#""yes""#, "3", "[]", "null", r#"{"on":true}"#] {
            let blob = format!(
                r#"{{ "folderOrder": ["/a", "/b"], "focusFollowsAgent": true, "newViewPerFolder": {junk} }}"#
            );
            std::fs::write(&f.store, &blob).unwrap();
            let prefs = load(&f.store);
            assert!(
                !prefs.new_view_per_folder,
                "bad value must read as false: {junk}"
            );
            assert_eq!(
                prefs.folder_order,
                vec!["/a".to_string(), "/b".to_string()],
                "bad newViewPerFolder must not wipe folderOrder: {junk}"
            );
            assert!(
                prefs.focus_follows_agent,
                "bad newViewPerFolder must not wipe focusFollowsAgent: {junk}"
            );
        }
    }

    #[test]
    fn serializes_camel_case_on_the_wire() {
        // The frontend reads folderOrder/collapsedFolders/collapsedRoots.
        let json = serde_json::to_string(&sample()).unwrap();
        assert!(json.contains("\"folderOrder\""), "got: {json}");
        assert!(json.contains("\"collapsedFolders\""), "got: {json}");
        assert!(json.contains("\"collapsedRoots\""), "got: {json}");
    }

    #[test]
    fn persists_across_a_fresh_read() {
        let f = Fixture::new("persist");
        save(&f.store, &sample()).unwrap();
        // A brand-new read of the same store file sees the persisted prefs.
        assert_eq!(load(&f.store), sample());
    }

    #[test]
    fn the_center_layout_round_trips_through_disk_with_its_names_and_splits() {
        let f = Fixture::new("views");
        save(&f.store, &sample()).unwrap();
        let back = load(&f.store);

        assert_eq!(
            back.views,
            views(),
            "the whole view tree survives a restart"
        );
        assert_eq!(back.active_view_id.as_deref(), Some("v-2"));
        // The two former bugs, asserted as facts about the file.
        assert_eq!(
            back.views
                .iter()
                .map(|v| v.name.as_str())
                .collect::<Vec<_>>(),
            ["Backend", "Frontend"],
            "a renamed view keeps its name across a restart"
        );
        let PersistedPane::Split { children, .. } = &back.views[0].layout else {
            panic!(
                "view 1 must still be a split, got {:?}",
                back.views[0].layout
            );
        };
        assert_eq!(children.len(), 2, "the split arrangement survives");
    }

    #[test]
    fn an_old_blob_without_views_loads_as_no_persisted_layout() {
        // A store from before the center layout was persisted. It must not error, and it must not
        // invent a view — an empty list is how the frontend knows to keep its
        // own boot view.
        let f = Fixture::new("previews");
        std::fs::write(&f.store, r#"{ "folderOrder": ["/a"] }"#).unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.folder_order, vec!["/a".to_string()]);
        assert!(prefs.views.is_empty(), "absent views => none, not an error");
        assert!(prefs.active_view_id.is_none());
    }

    #[test]
    fn a_malformed_views_field_degrades_alone_and_keeps_the_rest_of_the_prefs() {
        // Why `views` is `lenient`: a wrong-shaped field fails the whole struct, and
        // `load` would then throw away the folder order.
        let f = Fixture::new("badviews");
        for junk in [
            r#""not an array""#,
            "42",
            r#"[{ "id": "v-1" }]"#, // missing name/layout
            r#"[{ "id": "v-1", "name": "n", "layout": { "type": "wat" } }]"#,
            // The orientation enum IS the validator — see `Orientation`.
            r#"[{ "id": "v-1", "name": "n", "layout": { "type": "split", "orientation": "sideways", "sizes": [], "children": [] } }]"#,
            "null",
        ] {
            let blob = format!(r#"{{ "folderOrder": ["/a"], "views": {junk} }}"#);
            std::fs::write(&f.store, &blob).unwrap();
            let prefs = load(&f.store);
            assert_eq!(
                prefs.folder_order,
                vec!["/a".to_string()],
                "a bad views field must not cost the user their folder order: {junk}"
            );
            assert!(prefs.views.is_empty(), "bad views drop to empty: {junk}");
        }
    }

    #[test]
    fn the_center_layout_is_camel_case_on_the_wire_and_omits_an_absent_rename() {
        let text = serde_json::to_string(&sample()).unwrap();
        for key in [
            "\"views\"",
            "\"activeViewId\"",
            "\"terminalId\"",
            "\"activeTerminalId\"",
            "\"customTitle\"",
            "\"orientation\"",
            "\"row\"",
        ] {
            assert!(text.contains(key), "missing {key} in: {text}");
        }
        assert!(
            !text.contains("terminal_id") && !text.contains("active_view_id"),
            "must not leak snake_case: {text}"
        );
        // `custom_title: None` is written as null (not skipped) — the frontend's
        // `PersistedTerminal.customTitle` is `string | null`, and a *present* null
        // is what says "this tab has no rename", as opposed to "older file".
        assert!(
            text.contains("\"customTitle\":null"),
            "an absent rename is an explicit null: {text}"
        );
    }

    /// A stored two-view blob; `first`/`second` are spliced into each view (e.g. `, "project": 3`).
    fn two_view_blob(first: &str, second: &str) -> String {
        format!(
            r#"{{ "folderOrder": ["/a"], "views": [
                {{ "id": "v-1", "name": "Backend",
                   "layout": {{ "type": "leaf", "terminals": [{{ "terminalId": "t-1" }}], "activeTerminalId": "t-1" }}{first} }},
                {{ "id": "v-2", "name": "Frontend",
                   "layout": {{ "type": "leaf", "terminals": [{{ "terminalId": "t-3" }}], "activeTerminalId": "t-3" }}{second} }}
            ] }}"#
        )
    }

    /// Asserts both views of [`two_view_blob`] loaded with their ids, names and layouts.
    fn assert_two_views_intact(prefs: &LayoutPrefs, why: &str) {
        let got: Vec<_> = prefs
            .views
            .iter()
            .map(|v| (v.id.as_str(), v.name.as_str(), &v.layout))
            .collect();
        let (l1, l3) = (leaf(&["t-1"]), leaf(&["t-3"]));
        assert_eq!(
            got,
            [("v-1", "Backend", &l1), ("v-2", "Frontend", &l3)],
            "{why}"
        );
        assert_eq!(prefs.folder_order, vec!["/a".to_string()], "{why}");
    }

    #[test]
    fn a_view_project_round_trips_through_disk_as_a_camel_case_key() {
        let f = Fixture::new("view-project");
        save(&f.store, &sample()).unwrap();
        let back = load(&f.store);
        assert_eq!(back.views[0].project.as_deref(), Some("/a"));
        assert_eq!(back.views[1].project, None);

        let json = serde_json::to_string(&sample()).unwrap();
        assert!(json.contains("\"project\":\"/a\""), "got: {json}");
    }

    #[test]
    fn a_hand_made_view_serializes_with_no_project_key() {
        // The TS side omits `project` for a hand-made view; a written `null` would change its shape.
        let hand_made = &views()[1];
        let value = serde_json::to_value(hand_made).unwrap();
        let mut keys: Vec<_> = value.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["id", "layout", "name"], "got: {value}");

        let json = serde_json::to_string(&sample()).unwrap();
        assert_eq!(
            json.matches("\"project\"").count(),
            1,
            "only the project view carries the key: {json}"
        );
    }

    #[test]
    fn an_old_views_blob_without_project_loads_it_as_none() {
        let f = Fixture::new("view-project-old");
        std::fs::write(&f.store, two_view_blob("", "")).unwrap();
        let prefs = load(&f.store);
        assert_two_views_intact(&prefs, "a view without the key still loads");
        assert!(prefs.views.iter().all(|v| v.project.is_none()));
    }

    #[test]
    fn a_malformed_view_project_degrades_to_none_and_keeps_every_view() {
        let f = Fixture::new("view-project-bad");
        for junk in ["3", "{}", "[]", "true", r#"{"path":"/a"}"#] {
            let bad = format!(r#", "project": {junk}"#);
            std::fs::write(&f.store, two_view_blob(&bad, r#", "project": "/b""#)).unwrap();
            let prefs = load(&f.store);
            assert_two_views_intact(&prefs, &format!("bad project {junk} must cost no view"));
            assert_eq!(
                prefs.views[0].project, None,
                "bad project reads as None: {junk}"
            );
            assert_eq!(prefs.views[1].project.as_deref(), Some("/b"), "{junk}");
        }
    }

    #[test]
    fn default_agent_runtime_round_trips_and_serializes_camel_case() {
        let f = Fixture::new("default-runtime");
        save(&f.store, &sample()).unwrap();
        assert_eq!(
            load(&f.store).default_agent_runtime.as_deref(),
            Some("agy"),
            "defaultAgentRuntime survives a round-trip"
        );

        let json = serde_json::to_string(&sample()).unwrap();
        assert!(
            json.contains("\"defaultAgentRuntime\":\"agy\""),
            "expected camelCase defaultAgentRuntime in: {json}"
        );
        assert!(
            !json.contains("default_agent_runtime"),
            "must not leak snake_case: {json}"
        );
    }

    #[test]
    fn an_old_blob_without_default_agent_runtime_loads_as_none() {
        let f = Fixture::new("pre-default-runtime");
        std::fs::write(&f.store, r#"{ "folderOrder": ["/a"] }"#).unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.folder_order, vec!["/a".to_string()]);
        assert_eq!(prefs.default_agent_runtime, None);
    }

    #[test]
    fn a_malformed_default_agent_runtime_degrades_to_none_without_wiping_folder_order() {
        let f = Fixture::new("bad-default-runtime");
        for junk in ["42", "true", "[]", r#"{"id":"agy"}"#] {
            let blob =
                format!(r#"{{ "folderOrder": ["/a", "/b"], "defaultAgentRuntime": {junk} }}"#);
            std::fs::write(&f.store, &blob).unwrap();
            let prefs = load(&f.store);
            assert_eq!(
                prefs.folder_order,
                vec!["/a".to_string(), "/b".to_string()],
                "bad defaultAgentRuntime must not wipe folderOrder: {junk}"
            );
            assert_eq!(
                prefs.default_agent_runtime, None,
                "bad defaultAgentRuntime must degrade to None: {junk}"
            );
        }
    }

    #[test]
    fn always_use_default_agent_round_trips_as_camel_case() {
        let f = Fixture::new("always-default-agent");
        save(&f.store, &sample()).unwrap();
        assert!(load(&f.store).always_use_default_agent);
        let json = serde_json::to_string(&sample()).unwrap();
        assert!(
            json.contains("\"alwaysUseDefaultAgent\":true"),
            "expected camelCase alwaysUseDefaultAgent in: {json}"
        );
    }

    #[test]
    fn an_old_blob_without_always_use_default_agent_asks() {
        let f = Fixture::new("pre-always-default-agent");
        std::fs::write(
            &f.store,
            r#"{ "folderOrder": ["/a"], "defaultAgentRuntime": "agy" }"#,
        )
        .unwrap();
        let prefs = load(&f.store);
        assert_eq!(prefs.default_agent_runtime.as_deref(), Some("agy"));
        assert!(!prefs.always_use_default_agent);
    }

    #[test]
    fn a_malformed_always_use_default_agent_degrades_to_false_without_wiping_folder_order() {
        let f = Fixture::new("bad-always-default-agent");
        for junk in ["1", r#""yes""#, "[]", "null", r#"{"on":true}"#] {
            let blob =
                format!(r#"{{ "folderOrder": ["/a", "/b"], "alwaysUseDefaultAgent": {junk} }}"#);
            std::fs::write(&f.store, &blob).unwrap();
            let prefs = load(&f.store);
            assert_eq!(
                prefs.folder_order,
                vec!["/a".to_string(), "/b".to_string()],
                "bad alwaysUseDefaultAgent must not wipe folderOrder: {junk}"
            );
            assert!(
                !prefs.always_use_default_agent,
                "bad value must read as false: {junk}"
            );
        }
    }

    #[test]
    fn save_creates_the_parent_dir() {
        let f = Fixture::new("mkdir");
        let nested = f.dir.join("does").join("not").join("exist").join(FILE_NAME);
        save(&nested, &sample()).unwrap();
        assert_eq!(load(&nested), sample(), "save creates the parent dir tree");
    }
}
