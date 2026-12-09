//! AGY quota windows for the usage strip, read from `agy usage --json`; same wire shape as
//! `usage.rs`. AGY reports what is LEFT and the strip shows what is used: `used = 100 − left`.
//! A reset of 1970-01-01 means no window is running, so it becomes `None`, never a date.

use std::process::Stdio;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::LazyLock;
use std::time::Duration;

use regex::Regex;
use serde::Deserialize;
use tokio::process::Command;

use crate::spawn::NoWindow as _;
use crate::usage::{
    days_from_civil, first_line, looks_signed_out, now_ms, slugify, unique_key, Captured,
    UsageSnapshot, UsageWindow,
};

/// One `agy usage` call asks the AGY service and takes ~4 s; 20 s still self-clears.
const CLI_TIMEOUT: Duration = Duration::from_secs(20);

/// agy's own switch that stops a poll from spawning `agy --bg-updater`: on Windows that detached
/// child opens a visible terminal about every 15 min. agy 1.5.25 honours only "true" ("1" is
/// ignored); its log then says "Auto-update disabled via environment variable".
const NO_AUTO_UPDATE: (&str, &str) = ("AGY_CLI_DISABLE_AUTO_UPDATE", "true");

/// With the poll's own updater off, the app runs `agy update` itself, hidden, at most this often.
const UPDATE_EVERY_MS: i64 = 60 * 60 * 1000;

/// A whole `agy update` (check + download) gets this long; `kill_on_drop` ends a wedged one.
const UPDATE_TIMEOUT: Duration = Duration::from_secs(300);

/// When the last hidden `agy update` started (unix ms); 0 = not yet this app run.
static LAST_UPDATE_MS: AtomicI64 = AtomicI64::new(0);

/// Longest JSON `status` echoed into an error detail.
const STATUS_MAX_CHARS: usize = 40;

/// Read the AGY account's quota via the local `agy` CLI. `Err` is a `usage::ERROR_CODES` code,
/// so the frontend parses both commands' failures the same way.
#[tauri::command]
pub async fn agy_usage() -> Result<UsageSnapshot, String> {
    let agy = crate::agent::agy::resolve_invocation()
        .map_err(|_| "cli-missing: the agy CLI could not be found".to_string())?;
    if update_due(&LAST_UPDATE_MS, now_ms()) {
        let agy = agy.clone();
        tauri::async_runtime::spawn(async move { run_update_cli(&agy).await });
    }
    let captured = run_usage_cli(&agy).await?;
    interpret(&captured, now_ms())
}

/// True at most once per [`UPDATE_EVERY_MS`] (and on the first poll); claims the slot atomically
/// so overlapping polls never start two updates.
fn update_due(last: &AtomicI64, now: i64) -> bool {
    let prev = last.load(Ordering::Relaxed);
    if prev != 0 && now - prev < UPDATE_EVERY_MS {
        return false;
    }
    last.compare_exchange(prev, now, Ordering::Relaxed, Ordering::Relaxed)
        .is_ok()
}

/// `agy update` with no console window, output discarded: it keeps agy current without the
/// terminal its own `--bg-updater` opens. A failure only means the next hour tries again.
async fn run_update_cli(agy: &crate::agent::agy::AgyInvocation) {
    let mut cmd = Command::new(&agy.program);
    cmd.args(agy.with_args(["update".to_string()]))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .no_window();
    if let Ok(mut child) = cmd.spawn() {
        let _ = tokio::time::timeout(UPDATE_TIMEOUT, child.wait()).await;
    }
}

/// Spawn `agy usage --json` with null stdin and cwd = home, bounded by [`CLI_TIMEOUT`];
/// `kill_on_drop` makes the timeout non-leaky.
async fn run_usage_cli(agy: &crate::agent::agy::AgyInvocation) -> Result<Captured, String> {
    let mut cmd = Command::new(&agy.program);
    cmd.args(agy.with_args(["usage".to_string(), "--json".to_string()]))
        .env(NO_AUTO_UPDATE.0, NO_AUTO_UPDATE.1)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .no_window();
    if let Some(home) = crate::agent::claude::home_dir() {
        cmd.current_dir(home);
    }

    let child = cmd.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "cli-missing: the agy CLI could not be run".to_string(),
        _ => "unknown: the agy CLI could not be started".to_string(),
    })?;
    match tokio::time::timeout(CLI_TIMEOUT, child.wait_with_output()).await {
        Ok(Ok(out)) => Ok(Captured {
            code: out.status.code(),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        }),
        Ok(Err(_)) => Err("unknown: the agy CLI could not be run".to_string()),
        Err(_elapsed) => Err("timeout".to_string()),
    }
}

/// A finished run → a snapshot or a coded error. Signed-out wording is consulted only when the
/// run failed or held no readable quota, never to second-guess a good reading.
fn interpret(captured: &Captured, now_ms: i64) -> Result<UsageSnapshot, String> {
    let signed_out = || looks_signed_out(captured);
    match captured.code {
        Some(0) => parse_agy_usage(&captured.stdout, now_ms).map_err(|e| {
            if signed_out() {
                "not-signed-in".to_string()
            } else {
                e
            }
        }),
        Some(code) => Err(if signed_out() {
            "not-signed-in".to_string()
        } else {
            match first_line(&captured.stderr).or_else(|| first_line(&captured.stdout)) {
                Some(detail) => format!("cli-failed: exit {code} ({detail})"),
                None => format!("cli-failed: exit {code}"),
            }
        }),
        None => Err(if signed_out() {
            "not-signed-in".to_string()
        } else {
            "unknown: the agy CLI ended without an exit code".to_string()
        }),
    }
}

// ---------------------------------------------------------------------------
// Parsing `agy usage --json`
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct Output {
    status: Option<String>,
    command: Option<CommandResult>,
}

#[derive(Deserialize)]
struct CommandResult {
    data: Option<Data>,
}

#[derive(Deserialize)]
struct Data {
    #[serde(default)]
    groups: Vec<Group>,
}

#[derive(Deserialize)]
struct Group {
    #[serde(default)]
    name: String,
    #[serde(default)]
    buckets: Vec<Bucket>,
}

#[derive(Deserialize)]
struct Bucket {
    #[serde(default)]
    name: String,
    #[serde(default)]
    window: String,
    remaining_fraction: Option<f64>,
    reset_time: Option<String>,
}

/// Parse the CLI's JSON into windows: per group, the 5-hour window first, then the week, as
/// the Claude strip orders them. A bucket without a readable fraction is skipped, never zeroed.
pub fn parse_agy_usage(stdout: &str, now_ms: i64) -> Result<UsageSnapshot, String> {
    let output = std::iter::once(stdout.trim())
        .chain(stdout.lines().map(str::trim))
        .filter(|text| text.starts_with('{'))
        .find_map(|text| serde_json::from_str::<Output>(text).ok())
        .ok_or_else(|| "parse: no JSON in the agy output".to_string())?;

    if let Some(status) = output.status.as_deref() {
        if !status.eq_ignore_ascii_case("success") {
            let short: String = status.chars().take(STATUS_MAX_CHARS).collect();
            return Err(format!("cli-failed: agy reported {short}"));
        }
    }

    let groups = output
        .command
        .and_then(|c| c.data)
        .map(|d| d.groups)
        .unwrap_or_default();

    let mut windows: Vec<UsageWindow> = Vec::new();
    for group in &groups {
        let group_label = condense_group(&group.name);
        let mut buckets: Vec<&Bucket> = group.buckets.iter().collect();
        buckets.sort_by_key(|b| period_rank(&b.window));
        for bucket in buckets {
            let Some(left) = bucket.remaining_fraction.filter(|f| f.is_finite()) else {
                continue;
            };
            let period = period_label(bucket);
            let key = unique_key(
                &format!("{}-{}", slugify(&group_label), slugify(&period)),
                &windows,
            );
            windows.push(UsageWindow {
                key,
                label: format!("{group_label} · {period}"),
                used_pct: (1.0 - left.clamp(0.0, 1.0)) * 100.0,
                resets_at_ms: parse_reset(bucket.reset_time.as_deref()),
            });
        }
    }

    if windows.is_empty() {
        return Err("parse: the agy output held no quota windows".to_string());
    }
    Ok(UsageSnapshot {
        windows,
        fetched_at_ms: now_ms,
    })
}

/// Sort key: the 5-hour window, then the week, then anything newer, in the CLI's order.
fn period_rank(window: &str) -> u8 {
    match window {
        "5h" => 0,
        "weekly" => 1,
        _ => 2,
    }
}

/// "5h" and "week" for the two windows AGY has today. A window this build does not know keeps
/// the CLI's own bucket name, so it is still shown truthfully.
fn period_label(bucket: &Bucket) -> String {
    match bucket.window.as_str() {
        "5h" => "5h".to_string(),
        "weekly" => "week".to_string(),
        other => {
            let name = bucket.name.trim();
            if name.is_empty() {
                other.trim().to_string()
            } else {
                name.to_string()
            }
        }
    }
}

/// "Gemini Models" → "Gemini", "Claude and GPT models" → "Claude/GPT": the rail is ~290px.
/// An unnamed group reads as "AGY".
fn condense_group(raw: &str) -> String {
    const SUFFIX: &str = " models";
    let trimmed = raw.trim();
    let base = trimmed
        .len()
        .checked_sub(SUFFIX.len())
        .filter(|&i| trimmed.is_char_boundary(i) && trimmed[i..].eq_ignore_ascii_case(SUFFIX))
        .map_or(trimmed, |i| &trimmed[..i]);
    let condensed = base.replace(" and ", "/").trim().to_string();
    if condensed.is_empty() {
        "AGY".to_string()
    } else {
        condensed
    }
}

static RE_RFC3339: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|([+-])(\d{2}):(\d{2}))$",
    )
    .expect("static regex")
});

/// An RFC 3339 instant → unix ms. The epoch (AGY's "no window running") and anything
/// unreadable are `None`: the strip then shows no reset hint rather than a wrong one.
fn parse_reset(raw: Option<&str>) -> Option<i64> {
    let caps = RE_RFC3339.captures(raw?.trim())?;
    let num = |i: usize| caps.get(i)?.as_str().parse::<i64>().ok();
    let (year, month, day) = (num(1)?, num(2)?, num(3)?);
    let (hour, minute, second) = (num(4)?, num(5)?, num(6)?);
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    let mut secs = days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second;
    if let Some(sign) = caps.get(7) {
        let offset = num(8)? * 3600 + num(9)? * 60;
        secs -= if sign.as_str() == "+" {
            offset
        } else {
            -offset
        };
    }
    (secs > 0).then_some(secs * 1000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_poll_never_starts_agys_own_updater() {
        // The name and value agy reads ("1" is ignored); a change here brings the 15-minute
        // terminal window back.
        assert_eq!(NO_AUTO_UPDATE, ("AGY_CLI_DISABLE_AUTO_UPDATE", "true"));
    }

    #[test]
    fn a_hidden_update_runs_on_the_first_poll_then_at_most_hourly() {
        let last = AtomicI64::new(0);
        let t0 = 1_000_000_000_000;
        assert!(update_due(&last, t0));
        assert!(!update_due(&last, t0 + 5_000));
        assert!(!update_due(&last, t0 + UPDATE_EVERY_MS - 1));
        assert!(update_due(&last, t0 + UPDATE_EVERY_MS));
        assert!(!update_due(&last, t0 + UPDATE_EVERY_MS + 1));
    }

    /// Same shape as a real `agy usage --json` run, with made-up readings.
    const FIXTURE: &str = include_str!("../tests/fixtures/agy/usage.json");

    const NOW: i64 = 1_796_360_000_000;

    fn ok(stdout: &str) -> Captured {
        Captured {
            code: Some(0),
            stdout: stdout.to_string(),
            stderr: String::new(),
        }
    }

    fn ms(rfc3339: &str) -> i64 {
        parse_reset(Some(rfc3339)).expect("valid instant")
    }

    #[test]
    fn the_fixture_reads_as_four_windows_5h_first_in_each_group() {
        let snap = parse_agy_usage(FIXTURE, NOW).unwrap();
        let keys: Vec<&str> = snap.windows.iter().map(|w| w.key.as_str()).collect();
        assert_eq!(
            keys,
            [
                "gemini-5h",
                "gemini-week",
                "claude-gpt-5h",
                "claude-gpt-week"
            ]
        );
        let labels: Vec<&str> = snap.windows.iter().map(|w| w.label.as_str()).collect();
        assert_eq!(
            labels,
            [
                "Gemini · 5h",
                "Gemini · week",
                "Claude/GPT · 5h",
                "Claude/GPT · week"
            ]
        );
        assert_eq!(snap.fetched_at_ms, NOW);
    }

    #[test]
    fn remaining_becomes_used() {
        let snap = parse_agy_usage(FIXTURE, NOW).unwrap();
        let used: Vec<f64> = snap.windows.iter().map(|w| w.used_pct).collect();
        assert_eq!(used, [100.0, 37.5, 0.0, 0.0]);
    }

    #[test]
    fn resets_are_instants_and_the_epoch_is_none() {
        let snap = parse_agy_usage(FIXTURE, NOW).unwrap();
        assert_eq!(snap.windows[0].resets_at_ms, Some(1_796_365_800_000));
        assert_eq!(
            snap.windows[1].resets_at_ms,
            Some(ms("2026-12-10T08:00:00Z"))
        );
        assert_eq!(
            snap.windows[2].resets_at_ms, None,
            "1970-01-01 = no window running"
        );
        assert_eq!(snap.windows[3].resets_at_ms, None);
    }

    #[test]
    fn parse_reset_reads_offsets_and_fractions_and_refuses_junk() {
        assert_eq!(parse_reset(Some("1970-01-01T00:00:01Z")), Some(1000));
        assert_eq!(
            parse_reset(Some("2026-12-04T08:30:00+02:00")),
            parse_reset(Some("2026-12-04T06:30:00Z"))
        );
        assert_eq!(
            parse_reset(Some("2026-12-04T01:30:00-05:00")),
            parse_reset(Some("2026-12-04T06:30:00Z"))
        );
        assert_eq!(
            parse_reset(Some("2026-12-04T06:30:00.123456Z")),
            parse_reset(Some("2026-12-04T06:30:00Z"))
        );
        for junk in [
            "1970-01-01T00:00:00Z",
            "2026-13-01T00:00:00Z",
            "2026-12-04T25:00:00Z",
            "2026-12-04",
            "tomorrow",
            "",
        ] {
            assert_eq!(parse_reset(Some(junk)), None, "{junk:?}");
        }
        assert_eq!(parse_reset(None), None);
    }

    #[test]
    fn fractions_outside_0_to_1_clamp_and_missing_ones_are_skipped() {
        let json = r#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Gemini Models","buckets":[
            {"window":"5h","remaining_fraction":1.5},
            {"window":"weekly","remaining_fraction":-0.25},
            {"window":"weekly","name":"No fraction"}]}]}}}"#;
        let snap = parse_agy_usage(json, NOW).unwrap();
        let used: Vec<f64> = snap.windows.iter().map(|w| w.used_pct).collect();
        assert_eq!(used, [0.0, 100.0]);
    }

    #[test]
    fn an_unknown_window_keeps_the_clis_name_and_a_unique_key() {
        let json = r#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Gemini Models","buckets":[
            {"window":"daily","name":"Daily Limit Remaining","remaining_fraction":0.5},
            {"window":"5h","remaining_fraction":0.9},
            {"window":"5h","remaining_fraction":0.8}]}]}}}"#;
        let snap = parse_agy_usage(json, NOW).unwrap();
        let keys: Vec<&str> = snap.windows.iter().map(|w| w.key.as_str()).collect();
        assert_eq!(
            keys,
            ["gemini-5h", "gemini-5h-2", "gemini-daily-limit-remaining"]
        );
        assert_eq!(snap.windows[2].label, "Gemini · Daily Limit Remaining");
    }

    #[test]
    fn a_log_line_before_the_json_does_not_hide_it() {
        let stdout = format!("note: update available\n{FIXTURE}");
        assert_eq!(parse_agy_usage(&stdout, NOW).unwrap().windows.len(), 4);
    }

    #[test]
    fn a_non_success_status_is_a_cli_failure() {
        let err = parse_agy_usage(r#"{"status":"ERROR"}"#, NOW).unwrap_err();
        assert_eq!(err, "cli-failed: agy reported ERROR");
    }

    #[test]
    fn no_json_or_no_windows_is_a_parse_error() {
        for stdout in [
            "",
            "Gemini Models\tWeekly Limit Remaining\t64%",
            r#"{"status":"SUCCESS","command":{"data":{"groups":[]}}}"#,
            r#"{"status":"SUCCESS"}"#,
        ] {
            let err = parse_agy_usage(stdout, NOW).unwrap_err();
            assert!(err.starts_with("parse:"), "{stdout:?} → {err}");
        }
    }

    #[test]
    fn condense_group_shortens_names_for_the_rail() {
        assert_eq!(condense_group("Gemini Models"), "Gemini");
        assert_eq!(condense_group("Claude and GPT models"), "Claude/GPT");
        assert_eq!(condense_group("  Other  "), "Other");
        assert_eq!(condense_group(""), "AGY");
        assert_eq!(condense_group("Models"), "Models");
        assert_eq!(condense_group("Modèles"), "Modèles");
    }

    #[test]
    fn interpret_classifies_failures() {
        assert_eq!(interpret(&ok(FIXTURE), NOW).unwrap().windows.len(), 4);

        let signed_out = Captured {
            code: Some(1),
            stdout: String::new(),
            stderr: "Error: not signed in. Run agy to log in.".into(),
        };
        assert_eq!(interpret(&signed_out, NOW).unwrap_err(), "not-signed-in");

        let failed = Captured {
            code: Some(2),
            stdout: String::new(),
            stderr: "boom\nmore".into(),
        };
        assert_eq!(
            interpret(&failed, NOW).unwrap_err(),
            "cli-failed: exit 2 (boom)"
        );

        let killed = Captured {
            code: None,
            stdout: String::new(),
            stderr: String::new(),
        };
        assert!(interpret(&killed, NOW).unwrap_err().starts_with("unknown:"));

        let unreadable_but_signed_out = ok("Please log in first");
        assert_eq!(
            interpret(&unreadable_but_signed_out, NOW).unwrap_err(),
            "not-signed-in"
        );
        assert!(interpret(&ok("garbage"), NOW)
            .unwrap_err()
            .starts_with("parse:"));
    }

    #[test]
    fn every_error_is_a_known_code() {
        let errors = [
            parse_agy_usage("", NOW).unwrap_err(),
            parse_agy_usage(r#"{"status":"NOPE"}"#, NOW).unwrap_err(),
            interpret(
                &Captured {
                    code: Some(3),
                    stdout: String::new(),
                    stderr: String::new(),
                },
                NOW,
            )
            .unwrap_err(),
        ];
        for err in errors {
            let code = err.split(':').next().unwrap();
            assert!(crate::usage::ERROR_CODES.contains(&code), "{err}");
        }
    }

    // Live smoke against the real `agy` (`-- --ignored live_smoke`): the fixture proves only that
    // we read output we saw once; `agy usage --json` is no published contract.
    #[test]
    #[ignore = "spawns the real `agy` CLI — run with --ignored"]
    fn live_smoke_reads_real_usage_from_agy() {
        let snap = tokio::runtime::Runtime::new()
            .expect("runtime")
            .block_on(agy_usage())
            .expect("agy_usage should succeed on a machine signed in to AGY");
        assert!(
            !snap.windows.is_empty(),
            "no windows parsed from the live CLI"
        );
        for w in &snap.windows {
            assert!(!w.key.is_empty() && !w.label.is_empty(), "{w:?}");
            assert!((0.0..=100.0).contains(&w.used_pct), "{w:?}");
        }
        assert!(snap.fetched_at_ms > 0);
    }
}
