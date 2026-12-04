//! The AGY (`agy`) adapter — interactive CLI agent runtime alongside Claude Code.
//! Fresh launch runs `agy` in `cwd` (optionally `--prompt-interactive <prompt>`);
//! resuming uses `--resume <id>`.

use std::path::{Path, PathBuf};

use anyhow::{bail, Context as _, Result};

use super::adapter::{AgentAdapter, AgentSpawn, SessionKey, SpawnRequest};
use crate::agent::fanout::TranscriptLocation;
use crate::pty::SpawnSpec;
use crate::winshim::find_node;

/// `AgentNode.runtime` for this adapter; also the `runtime` arg of `agent_spawn`.
pub const RUNTIME_ID: &str = "agy";

/// Explicit override for the `agy` binary (non-standard installs and stub-binary tests).
pub const AGY_BIN_ENV: &str = "AGENTSTUDIO_AGY_BIN";

/// Home-relative install locations checked after `PATH` (GUI-launched apps on
/// macOS do not inherit the interactive shell's `PATH`).
const KNOWN_INSTALL_PATHS: &[&str] = &[".local/bin/agy"];

/// Absolute fallbacks, checked after the home-relative ones. **macOS and Linux only**
/// ([`known_absolute_paths`]).
const KNOWN_ABSOLUTE_PATHS: &[&str] = &[
    "/usr/local/bin/agy",
    "/opt/homebrew/bin/agy",
    "/usr/bin/agy",
];

/// Absolute fallbacks for this OS: none on Windows, where `/usr/local/bin/agy`
/// resolves to a user-creatable drive-root path (same hijack rule as `claude`).
fn known_absolute_paths(windows: bool) -> &'static [&'static str] {
    if windows {
        &[]
    } else {
        KNOWN_ABSOLUTE_PATHS
    }
}

#[derive(Debug, Default, Clone)]
pub struct AgyAdapter;

impl AgyAdapter {
    pub fn new() -> Self {
        Self
    }
}

impl AgentAdapter for AgyAdapter {
    fn id(&self) -> &'static str {
        RUNTIME_ID
    }

    fn default_title(&self) -> &'static str {
        "agy"
    }

    fn spawn(&self, req: &SpawnRequest<'_>) -> Result<AgentSpawn> {
        // Pure binary resolution + argv assembly: no subprocesses are spawned here.
        let agy = resolve_invocation()?;
        Ok(build_spawn(agy, req))
    }

    fn discover_live_session_key(&self, pid: u32) -> Option<SessionKey> {
        let paths = crate::procscan::os::open_paths(pid);
        session_id_from_open_paths(&paths)
    }

    fn locate_transcript(&self, session_id: &str) -> Option<TranscriptLocation> {
        let home = super::claude::home_dir()?;
        locate_transcript_in(&home, session_id)
    }
}

/// Directory suffix under `~/.gemini` where live `agy` holds its active session lock.
const PRESENCE_DIR_SUFFIX: &[u8] = b"/antigravity-cli/presence";

/// Only ASCII alphanumerics, `-`, and `_` are valid session ids (rejects path traversal).
fn is_safe_session_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Byte-safe ASCII case-insensitive suffix check (never slices mid-UTF-8 char).
fn ends_with_ascii_ci(haystack: &str, suffix: &[u8]) -> bool {
    let bytes = haystack.as_bytes();
    bytes.len() >= suffix.len() && bytes[bytes.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
}

/// Extract the active conversation id from a live `agy` process's open file paths.
/// Matches ONLY `.../antigravity-cli/presence/<id>.lock` (never `conversations/*.db`).
fn session_id_from_open_paths(paths: &[String]) -> Option<SessionKey> {
    paths.iter().find_map(|raw| {
        let norm = raw.replace('\\', "/");
        let (dir, file) = norm.rsplit_once('/')?;
        let dir = dir.trim_end_matches('/');
        if !ends_with_ascii_ci(dir, PRESENCE_DIR_SUFFIX) {
            return None;
        }
        let id = file.strip_suffix(".lock")?;
        is_safe_session_id(id).then(|| SessionKey(id.to_string()))
    })
}

/// Locate an AGY conversation's transcript under `home/.gemini/antigravity-cli`.
/// Requires `conversations/<id>.db` so placeholder ULIDs for unstarted runs return `None`.
fn locate_transcript_in(home: &Path, session_id: &str) -> Option<TranscriptLocation> {
    if !is_safe_session_id(session_id) {
        return None;
    }
    let base = home.join(".gemini").join("antigravity-cli");
    let db = base.join("conversations").join(format!("{session_id}.db"));
    if !db.is_file() {
        return None;
    }
    let brain = base.join("brain").join(session_id);
    let transcript = brain
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    let root_transcript = if transcript.is_file() { transcript } else { db };
    Some(TranscriptLocation {
        root_transcript,
        subagents_dir: brain.join("subagents"),
    })
}

/// Assemble the [`AgentSpawn`] from a resolved invocation and request.
fn build_spawn(agy: AgyInvocation, req: &SpawnRequest<'_>) -> AgentSpawn {
    let (session_key, args) = match req.resume_session_id {
        Some(resume) => (resume.clone(), build_resume_args(resume, req.prompt)),
        None => (
            SessionKey(ulid::Ulid::new().to_string()),
            build_args(req.prompt),
        ),
    };

    AgentSpawn {
        spec: SpawnSpec {
            args: agy.with_args(args),
            program: agy.program,
            cwd: req.cwd.to_path_buf(),
            env: Vec::new(),
            rows: req.rows,
            cols: req.cols,
        },
        session_key,
    }
}

/// The `agy` argv for a fresh interactive session (`--prompt-interactive` when seeded).
fn build_args(prompt: Option<&str>) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(p) = prompt.filter(|p| !p.trim().is_empty()) {
        args.push("--prompt-interactive".to_string());
        args.push(p.to_string());
    }
    args
}

/// The `agy` argv for resuming an existing session interactively.
fn build_resume_args(session_key: &SessionKey, prompt: Option<&str>) -> Vec<String> {
    let mut args = vec!["--resume".to_string(), session_key.as_str().to_string()];
    if let Some(p) = prompt.filter(|p| !p.trim().is_empty()) {
        args.push("--prompt-interactive".to_string());
        args.push(p.to_string());
    }
    args
}

/// How to launch the resolved `agy`: the program the OS runs and any prefix
/// arguments placed ahead of ours (empty for native binaries; `node` + script
/// path when unwrapping an npm `.cmd` shim on Windows).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgyInvocation {
    pub program: String,
    pub prefix: Vec<String>,
}

impl AgyInvocation {
    /// `prefix` followed by `args` — the complete argv after `program`.
    pub fn with_args(&self, args: impl IntoIterator<Item = String>) -> Vec<String> {
        self.prefix.iter().cloned().chain(args).collect()
    }
}

/// Resolve the `agy` binary path from env, `PATH`, home-relative install paths,
/// Unix absolute fallbacks, and (on Windows) `%APPDATA%\npm\agy.cmd`.
pub(crate) fn resolve_binary() -> Result<String> {
    let env_override = std::env::var_os(AGY_BIN_ENV).map(PathBuf::from);
    let path_dirs = std::env::var_os("PATH")
        .map(|p| super::claude::absolute_path_dirs(&p))
        .unwrap_or_default();
    let home = super::claude::home_dir();
    let appdata = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        None
    };

    resolve_binary_in(
        env_override.as_deref(),
        &path_dirs,
        home.as_deref(),
        known_absolute_paths(cfg!(windows)),
        appdata.as_deref(),
        cfg!(windows),
    )
}

/// Pure core of [`resolve_binary`] with all external paths injected so unit tests
/// never read real `HOME`, `PATH`, or system directories.
fn resolve_binary_in(
    env_override: Option<&Path>,
    path_dirs: &[PathBuf],
    home: Option<&Path>,
    absolute_fallbacks: &[&str],
    appdata: Option<&Path>,
    windows: bool,
) -> Result<String> {
    // 1. Explicit override always wins.
    if let Some(p) = env_override {
        if is_executable(p) {
            return Ok(p.to_string_lossy().into_owned());
        }
        bail!(
            "{AGY_BIN_ENV} is set to `{}`, which is not an executable file",
            p.display()
        );
    }

    // 2. Absolute entries on PATH — native `.exe` beats `.cmd` on Windows.
    let names = program_file_names("agy", windows);
    if let Some(p) = find_in_dirs(path_dirs, &names) {
        return Ok(p.to_string_lossy().into_owned());
    }

    // 3. Home-relative install locations — the GUI-launch case.
    if let Some(home) = home {
        for rel in KNOWN_INSTALL_PATHS {
            let p = home.join(known_install_file(rel, windows));
            if is_executable(&p) {
                return Ok(p.to_string_lossy().into_owned());
            }
        }
    }

    // 4. Unix-only standard install paths (empty on Windows).
    for abs in absolute_fallbacks {
        let p = PathBuf::from(abs);
        if is_executable(&p) {
            return Ok(p.to_string_lossy().into_owned());
        }
    }

    // 5. Windows: npm's global shim when `%APPDATA%\npm` is missing from GUI PATH.
    if windows {
        if let Some(p) = appdata
            .map(|a| a.join("npm").join("agy.cmd"))
            .filter(|p| is_executable(p))
        {
            return Ok(p.to_string_lossy().into_owned());
        }
    }

    bail!(
        "could not find the `agy` executable. Install AGY, or set \
         {AGY_BIN_ENV} to its full path."
    )
}

/// [`resolve_binary`], made directly runnable by `CreateProcess` / `exec` without
/// ever invoking `cmd.exe` on a Windows `.cmd` shim.
pub(crate) fn resolve_invocation() -> Result<AgyInvocation> {
    let binary = resolve_binary()?;
    invocation_for(Path::new(&binary), cfg!(windows), find_node)
}

/// Turn a resolved binary path into an [`AgyInvocation`], unwrapping Windows npm
/// `.cmd` shims via [`crate::winshim::unwrap_npm_shim`] instead of passing them
/// through `cmd.exe`.
pub fn invocation_for(
    binary: &Path,
    windows: bool,
    node: impl FnOnce() -> Option<PathBuf>,
) -> Result<AgyInvocation> {
    if !windows || !crate::winshim::is_batch(binary) {
        return Ok(AgyInvocation {
            program: binary.to_string_lossy().into_owned(),
            prefix: Vec::new(),
        });
    }
    use crate::winshim::UnwrapError;
    match crate::winshim::unwrap_npm_shim(binary, None, node) {
        Ok(u) => Ok(AgyInvocation {
            program: u.program.to_string_lossy().into_owned(),
            prefix: u.prefix,
        }),
        Err(UnwrapError::Read(e)) => {
            Err(e).with_context(|| format!("could not read `{}`", binary.display()))
        }
        Err(UnwrapError::NotAShim) => bail!(
            "`{}` is not an npm shim this app can read, and running it through cmd.exe \
             would let a prompt's `%`, `&` or `^` be interpreted. Install the native `agy` \
             binary (agy.exe), or set {AGY_BIN_ENV} to it.",
            binary.display()
        ),
        Err(UnwrapError::NoNode) => bail!(
            "`{}` runs AGY with Node.js, and `node.exe` was not found",
            binary.display()
        ),
    }
}

/// The first of `names` found in any of `dirs` (every dir is checked for the
/// higher-priority name before falling back to the next name).
fn find_in_dirs(dirs: &[PathBuf], names: &[String]) -> Option<PathBuf> {
    names.iter().find_map(|name| {
        dirs.iter()
            .map(|dir| dir.join(name))
            .find(|candidate| is_executable(candidate))
    })
}

/// A [`KNOWN_INSTALL_PATHS`] entry with `.exe` appended on Windows.
fn known_install_file(rel: &str, windows: bool) -> String {
    if windows {
        format!("{rel}.exe")
    } else {
        rel.to_string()
    }
}

/// Candidate file names for `program` on this OS, in preference order.
fn program_file_names(program: &str, windows: bool) -> Vec<String> {
    if windows {
        vec![format!("{program}.exe"), format!("{program}.cmd")]
    } else {
        vec![program.to_string()]
    }
}

/// A regular file we are allowed to execute (never a directory).
fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(label: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("agentstudio-agy-{label}-{}", ulid::Ulid::new()));
            std::fs::create_dir_all(&path).unwrap();
            Self { path }
        }

        fn write_exec(&self, rel: &str, content: &str) -> PathBuf {
            let p = self.path.join(rel);
            if let Some(parent) = p.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(&p, content).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt as _;
                std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            p
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn adapter_identity_and_default_title() {
        let adapter = AgyAdapter::new();
        assert_eq!(adapter.id(), "agy");
        assert_eq!(adapter.id(), RUNTIME_ID);
        assert_eq!(adapter.default_title(), "agy");
    }

    #[test]
    fn fresh_args_handle_none_blank_and_real_prompt() {
        assert!(build_args(None).is_empty());
        for blank in ["", "   ", "\n", "\t  \r\n"] {
            assert!(
                build_args(Some(blank)).is_empty(),
                "blank prompt {blank:?} must be dropped"
            );
        }
        assert_eq!(
            build_args(Some("fix the failing tests")),
            vec!["--prompt-interactive", "fix the failing tests"]
        );
    }

    #[test]
    fn resume_args_include_session_and_optional_prompt() {
        let key = SessionKey("sess-42".into());
        assert_eq!(build_resume_args(&key, None), vec!["--resume", "sess-42"]);
        for blank in ["", "   ", "\n\t"] {
            assert_eq!(
                build_resume_args(&key, Some(blank)),
                vec!["--resume", "sess-42"],
                "blank prompt {blank:?} must be dropped on resume"
            );
        }
        assert_eq!(
            build_resume_args(&key, Some("continue from step 3")),
            vec![
                "--resume",
                "sess-42",
                "--prompt-interactive",
                "continue from step 3"
            ]
        );
    }

    #[test]
    fn build_spawn_populates_fresh_and_resumed_specs() {
        let cwd = Path::new("/tmp/project");
        let agent_id = "01AGENT".to_string();
        let inv = AgyInvocation {
            program: "/usr/local/bin/agy".to_string(),
            prefix: Vec::new(),
        };

        let fresh_req = SpawnRequest {
            agent_id: &agent_id,
            cwd,
            prompt: None,
            resume_session_id: None,
            rows: 30,
            cols: 120,
        };
        let fresh = build_spawn(inv.clone(), &fresh_req);
        assert_eq!(fresh.spec.program, "/usr/local/bin/agy");
        assert!(fresh.spec.args.is_empty());
        assert_eq!(fresh.spec.cwd, cwd);
        assert!(fresh.spec.env.is_empty());
        assert_eq!(fresh.spec.rows, 30);
        assert_eq!(fresh.spec.cols, 120);
        assert!(!fresh.session_key.as_str().is_empty());

        let resume_key = SessionKey("existing-session".into());
        let resume_req = SpawnRequest {
            agent_id: &agent_id,
            cwd,
            prompt: Some("keep going"),
            resume_session_id: Some(&resume_key),
            rows: 24,
            cols: 80,
        };
        let resumed = build_spawn(inv, &resume_req);
        assert_eq!(resumed.session_key, resume_key);
        assert_eq!(
            resumed.spec.args,
            vec![
                "--resume",
                "existing-session",
                "--prompt-interactive",
                "keep going"
            ]
        );
    }

    #[test]
    fn resolve_binary_in_honors_env_override_first() {
        let tmp = TempDir::new("env");
        let override_bin = tmp.write_exec("custom/agy", "#!/bin/sh\n");
        let path_dir = tmp.path.join("path");
        let _path_bin = tmp.write_exec("path/agy", "#!/bin/sh\n");
        let home = tmp.path.join("home");
        let _home_bin = tmp.write_exec("home/.local/bin/agy", "#!/bin/sh\n");

        let got = resolve_binary_in(
            Some(&override_bin),
            &[path_dir],
            Some(&home),
            &[],
            None,
            false,
        )
        .unwrap();
        assert_eq!(PathBuf::from(got), override_bin);
    }

    #[test]
    fn resolve_binary_in_rejects_non_executable_env_override() {
        let tmp = TempDir::new("env-bad");
        let missing = tmp.path.join("does-not-exist");
        let err = resolve_binary_in(Some(&missing), &[], None, &[], None, false)
            .unwrap_err()
            .to_string();
        assert!(err.contains(AGY_BIN_ENV), "got: {err}");
        assert!(err.contains("not an executable file"), "got: {err}");
    }

    #[test]
    fn resolve_binary_in_searches_path_before_home() {
        let tmp = TempDir::new("path");
        let path_dir = tmp.path.join("bin");
        let path_bin = tmp.write_exec("bin/agy", "#!/bin/sh\n");
        let home = tmp.path.join("home");
        let _home_bin = tmp.write_exec("home/.local/bin/agy", "#!/bin/sh\n");

        let got = resolve_binary_in(None, &[path_dir], Some(&home), &[], None, false).unwrap();
        assert_eq!(PathBuf::from(got), path_bin);
    }

    #[test]
    fn resolve_binary_in_falls_back_to_home_local_bin() {
        let tmp = TempDir::new("home");
        let home = tmp.path.join("home");
        let home_bin = tmp.write_exec("home/.local/bin/agy", "#!/bin/sh\n");

        let got = resolve_binary_in(None, &[], Some(&home), &[], None, false).unwrap();
        assert_eq!(PathBuf::from(got), home_bin);

        // Windows checks `.local/bin/agy.exe`.
        let win_home_bin = tmp.write_exec("home/.local/bin/agy.exe", "");
        let got_win = resolve_binary_in(None, &[], Some(&home), &[], None, true).unwrap();
        assert_eq!(PathBuf::from(got_win), win_home_bin);
    }

    #[test]
    fn resolve_binary_in_falls_back_to_appdata_npm_shim_on_windows() {
        let tmp = TempDir::new("appdata");
        let appdata = tmp.path.join("AppData/Roaming");
        let shim = tmp.write_exec("AppData/Roaming/npm/agy.cmd", "@echo off\r\n");

        let got = resolve_binary_in(None, &[], None, &[], Some(&appdata), true).unwrap();
        assert_eq!(PathBuf::from(got), shim);

        // Off Windows, `%APPDATA%\npm\agy.cmd` is ignored.
        assert!(resolve_binary_in(None, &[], None, &[], Some(&appdata), false).is_err());
    }

    #[test]
    fn resolve_binary_in_missing_error_mentions_agy_and_env_var() {
        let err = resolve_binary_in(None, &[], None, &[], None, false)
            .unwrap_err()
            .to_string();
        assert!(err.contains("agy"), "error must mention agy: {err}");
        assert!(
            err.contains(AGY_BIN_ENV),
            "error must mention {AGY_BIN_ENV}: {err}"
        );
    }

    #[test]
    fn known_absolute_paths_is_empty_on_windows() {
        assert!(
            known_absolute_paths(true).is_empty(),
            "Windows must never fall back to drive-relative /usr/local/bin paths"
        );
        let unix = known_absolute_paths(false);
        assert!(unix.contains(&"/usr/local/bin/agy"));
        assert!(unix.contains(&"/opt/homebrew/bin/agy"));
        assert!(unix.contains(&"/usr/bin/agy"));
    }

    #[test]
    fn windows_path_prefers_exe_over_cmd() {
        let tmp = TempDir::new("win-order");
        let npm_dir = tmp.path.join("npm");
        let native_dir = tmp.path.join("native");
        let cmd = tmp.write_exec("npm/agy.cmd", "@echo off\r\n");
        let names = program_file_names("agy", true);
        assert_eq!(
            find_in_dirs(&[npm_dir.clone(), native_dir.clone()], &names),
            Some(cmd)
        );
        let exe = tmp.write_exec("native/agy.exe", "");
        assert_eq!(find_in_dirs(&[npm_dir, native_dir], &names), Some(exe));
    }

    #[test]
    fn invocation_for_passes_native_binaries_through_and_unwraps_windows_shims() {
        let tmp = TempDir::new("inv");
        let native = tmp.write_exec("agy", "#!/bin/sh\n");
        assert_eq!(
            invocation_for(&native, false, || None).unwrap(),
            AgyInvocation {
                program: native.to_string_lossy().into_owned(),
                prefix: Vec::new(),
            }
        );

        let shim = tmp.write_exec(
            "npm/agy.cmd",
            "@ECHO off\r\n\"node\" \"%dp0%\\node_modules\\agy\\cli.js\" %*\r\n",
        );
        let got =
            invocation_for(&shim, true, || Some(PathBuf::from("C:\\nodejs\\node.exe"))).unwrap();
        assert_eq!(got.program, "C:\\nodejs\\node.exe");
        assert_eq!(
            got.prefix,
            vec![tmp
                .path
                .join("npm")
                .join("node_modules")
                .join("agy")
                .join("cli.js")
                .to_string_lossy()
                .into_owned()]
        );
    }

    #[test]
    fn session_id_from_open_paths_matches_unix_and_windows_presence_locks() {
        let unix = vec![
            "/Users/dev/.gemini/antigravity-cli/conversations/other-id.db".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/550e8400-e29b-41d4-a716-446655440000.lock"
                .to_string(),
        ];
        assert_eq!(
            session_id_from_open_paths(&unix),
            Some(SessionKey("550e8400-e29b-41d4-a716-446655440000".into()))
        );

        let linux = vec!["/home/user/.gemini/antigravity-cli/presence/conv_42.lock".to_string()];
        assert_eq!(
            session_id_from_open_paths(&linux),
            Some(SessionKey("conv_42".into()))
        );

        // Windows backslashes and mixed/uppercase directory names match case-insensitively.
        let windows =
            vec![r"C:\Users\Dev\.gemini\Antigravity-CLI\Presence\Win_Session-01.lock".to_string()];
        assert_eq!(
            session_id_from_open_paths(&windows),
            Some(SessionKey("Win_Session-01".into()))
        );
    }

    #[test]
    fn session_id_from_open_paths_ignores_db_non_locks_and_unsafe_ids() {
        let ignored = vec![
            "/Users/dev/.gemini/antigravity-cli/conversations/550e8400.db".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/abc.txt".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/abc.lock.bak".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/.lock".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/nested/abc.lock".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/../escape.lock".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/bad.id.lock".to_string(),
            "/Users/dev/.gemini/antigravity-cli/presence/has space.lock".to_string(),
            "/Users/dev/.gemini/other-cli/presence/abc.lock".to_string(),
            "/Users/日本語/a.lock".to_string(),
        ];
        assert_eq!(session_id_from_open_paths(&ignored), None);
    }

    #[test]
    fn locate_transcript_in_requires_db_and_prefers_transcript_jsonl() {
        let tmp = TempDir::new("transcript");
        let id = "550e8400-e29b-41d4-a716-446655440000";
        let base = tmp.path.join(".gemini").join("antigravity-cli");
        let db = base.join("conversations").join(format!("{id}.db"));
        let brain = base.join("brain").join(id);
        let transcript = brain
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl");

        // No `.db` yet (e.g. placeholder ULID before first conversation) → None.
        assert!(locate_transcript_in(&tmp.path, id).is_none());

        // Even with a stray transcript file, missing `.db` still returns None.
        std::fs::create_dir_all(transcript.parent().unwrap()).unwrap();
        std::fs::write(&transcript, "{}\n").unwrap();
        assert!(locate_transcript_in(&tmp.path, id).is_none());

        // Once `.db` exists alongside `transcript.jsonl`, prefer `transcript.jsonl`.
        std::fs::create_dir_all(db.parent().unwrap()).unwrap();
        std::fs::write(&db, b"sqlite").unwrap();
        let loc = locate_transcript_in(&tmp.path, id).expect("transcript located");
        assert_eq!(loc.root_transcript, transcript);
        assert_eq!(loc.subagents_dir, brain.join("subagents"));

        // Without `transcript.jsonl`, fall back to `conversations/<id>.db`.
        std::fs::remove_file(&transcript).unwrap();
        let loc = locate_transcript_in(&tmp.path, id).expect("db fallback located");
        assert_eq!(loc.root_transcript, db);
        assert_eq!(loc.subagents_dir, brain.join("subagents"));

        // Unsafe or empty session ids are always rejected.
        for bad in ["", "../escape", "a/b", "a\\b", "has.dot", "a b"] {
            assert!(
                locate_transcript_in(&tmp.path, bad).is_none(),
                "bad id: {bad}"
            );
        }
    }

    #[test]
    #[ignore = "reads live agy processes and ~/.gemini/antigravity-cli on the host"]
    fn live_discover_and_locate_running_agy() {
        let adapter = AgyAdapter::new();
        let uid = crate::procscan::os::my_uid().expect("current uid");
        let is_agy_name = |s: &str| {
            Path::new(s)
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n == "agy" || n.eq_ignore_ascii_case("agy.exe"))
        };
        let pids: Vec<u32> = crate::procscan::os::list(uid)
            .into_iter()
            .filter(|p| {
                p.exe.as_deref().is_some_and(is_agy_name)
                    || p.argv.first().map(String::as_str).is_some_and(is_agy_name)
            })
            .map(|p| p.pid)
            .collect();
        assert!(!pids.is_empty(), "expected at least one live agy process");
        let found: Vec<(u32, SessionKey)> = pids
            .into_iter()
            .filter_map(|pid| adapter.discover_live_session_key(pid).map(|k| (pid, k)))
            .collect();
        assert!(
            !found.is_empty(),
            "discover_live_session_key must detect a live agy presence lock"
        );
        for (pid, key) in &found {
            let loc = adapter
                .locate_transcript(key.as_str())
                .unwrap_or_else(|| panic!("locate_transcript failed for pid {pid} key {key}"));
            eprintln!(
                "verified live agy pid={pid} key={key} -> {:?}",
                loc.root_transcript
            );
            assert!(loc.root_transcript.is_file());
        }
    }
}
