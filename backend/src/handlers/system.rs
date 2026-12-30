use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::Serialize;
use serde_json::Value;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::handlers::proctor::{api_error, ApiError};
use crate::middleware::AuthUser;
use crate::models::AppState;

const UPDATE_LOG_PATH: &str = "/var/log/cbt-update.log";
const DEFAULT_GITHUB_REPO: &str = "oriza23/CBT-KEMPO";
const DEFAULT_GITHUB_BRANCH: &str = "main";
const GITHUB_VERSION_URL: &str =
    "https://raw.githubusercontent.com/oriza23/CBT-KEMPO/main/VERSION";
const FALLBACK_VERSION: &str = "1.15.3";

#[derive(Debug, Serialize)]
pub struct SystemVersionResponse {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub last_commit_message: String,
    pub latest_commit_message: String,
}

#[derive(Debug, Serialize)]
pub struct SystemUpdateStartResponse {
    pub started: bool,
    pub message: &'static str,
}

#[derive(Debug, Serialize)]
pub struct SystemUpdateStatusResponse {
    pub status: String,
    pub log: String,
}

pub fn ensure_admin(auth_user: &AuthUser) -> Result<(), ApiError> {
    if auth_user.role == "admin" {
        Ok(())
    } else {
        Err(api_error(
            StatusCode::FORBIDDEN,
            "Hanya admin yang dapat mengakses pembaruan sistem",
        ))
    }
}

fn project_root() -> PathBuf {
    if let Ok(root) = env::var("CBT_ROOT") {
        let path = PathBuf::from(root);
        if path.is_dir() {
            return path;
        }
    }

    let cwd = match env::current_dir() {
        Ok(path) => path,
        Err(_) => PathBuf::from("."),
    };
    if cwd.join("VERSION").is_file() || cwd.join(".git").is_dir() {
        return cwd;
    }
    if let Some(parent) = cwd.parent() {
        if parent.join("VERSION").is_file()
            || parent.join("backend").is_dir()
            || parent.join(".git").is_dir()
        {
            return parent.to_path_buf();
        }
    }
    cwd
}

fn read_trimmed_file(path: &Path) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn read_local_version() -> String {
    let candidates = [
        PathBuf::from("./VERSION"),
        PathBuf::from("../VERSION"),
        PathBuf::from("/root/CBT-KEMPO/VERSION"),
        PathBuf::from("/root/VERSION"),
    ];

    for path in candidates {
        if let Some(version) = read_trimmed_file(&path) {
            return version;
        }
    }

    FALLBACK_VERSION.to_string()
}

fn run_git(root: &Path, args: &[&str]) -> Result<String, String> {
    let safe = format!("safe.directory={}", root.display());
    let mut git_args = vec!["-c", safe.as_str()];
    git_args.extend_from_slice(args);
    run_command("git", &git_args, Some(root))
}

fn run_command(program: &str, args: &[&str], cwd: Option<&Path>) -> Result<String, String> {
    let mut command = Command::new(program);
    command.args(args);
    if let Some(dir) = cwd {
        command.current_dir(dir);
    }
    let output = command
        .output()
        .map_err(|err| format!("Gagal menjalankan {program}: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("{program} keluar dengan status {}", output.status)
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn github_repo() -> String {
    env::var("CBT_GITHUB_REPO")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_GITHUB_REPO.to_string())
}

fn github_branch() -> String {
    env::var("CBT_UPDATE_BRANCH")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_GITHUB_BRANCH.to_string())
}

fn parse_github_repo_from_remote(root: &Path) -> Option<String> {
    let url = run_git(root, &["remote", "get-url", "origin"]).ok()?;
    let trimmed = url.trim().trim_end_matches(".git");
    if let Some(path) = trimmed.strip_prefix("https://github.com/") {
        return Some(path.to_string());
    }
    if let Some(path) = trimmed.strip_prefix("git@github.com:") {
        return Some(path.to_string());
    }
    None
}

fn parse_semver(value: &str) -> (u64, u64, u64) {
    let cleaned = value.trim().trim_start_matches('v');
    let mut parts = cleaned.split('.');
    let major = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|part| part.parse().ok()).unwrap_or(0);
    let patch = parts
        .next()
        .and_then(|part| {
            part.chars()
                .take_while(|ch| ch.is_ascii_digit())
                .collect::<String>()
                .parse()
                .ok()
        })
        .unwrap_or(0);
    (major, minor, patch)
}

fn version_is_newer(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

/// URL per cabang di-cache CDN GitHub sampai 5 menit sehingga versi baru terlihat basi.
/// URL per SHA commit tidak pernah basi; `git ls-remote` selalu memberi SHA terbaru.
fn github_version_url() -> String {
    let repo = github_repo();
    let remote = format!("https://github.com/{repo}.git");
    let reference = format!("refs/heads/{}", github_branch());
    let sha = run_command(
        "timeout",
        &["10", "git", "ls-remote", &remote, &reference],
        None,
    )
    .ok()
    .and_then(|output| output.split_whitespace().next().map(str::to_string))
    .filter(|sha| sha.len() == 40 && sha.chars().all(|ch| ch.is_ascii_hexdigit()));

    match sha {
        Some(sha) => format!("https://raw.githubusercontent.com/{repo}/{sha}/VERSION"),
        None => GITHUB_VERSION_URL.to_string(),
    }
}

fn fetch_github_version() -> Result<String, String> {
    let url = github_version_url();
    let output = Command::new("curl")
        .args([
            "-sS",
            "-L",
            "--max-time",
            "12",
            "-w",
            "\nHTTP_STATUS:%{http_code}",
            url.as_str(),
        ])
        .output()
        .map_err(|err| format!("Gagal menjalankan curl: {err}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        return Err(if stderr.is_empty() {
            format!(
                "Request ke {url} gagal (status {}). {}",
                output.status, stdout
            )
        } else {
            format!(
                "Request ke {url} gagal: {stderr}. {stdout}"
            )
        });
    }

    let (body, status) = match stdout.rsplit_once("HTTP_STATUS:") {
        Some((body, status)) => (body.trim().to_string(), status.trim().to_string()),
        None => (stdout.clone(), String::new()),
    };

    if status != "200" {
        let detail = if body.is_empty() {
            format!("HTTP {status}")
        } else {
            format!("HTTP {status}: {body}")
        };
        return Err(format!(
            "Gagal membaca {url}. {detail}"
        ));
    }

    if body.is_empty() {
        return Err(format!(
            "File VERSION di {url} kosong"
        ));
    }

    Ok(body)
}

fn local_commit_message(root: &Path) -> String {
    run_git(root, &["log", "-1", "--pretty=%s"]).unwrap_or_default()
}

fn read_update_log() -> String {
    fs::read_to_string(UPDATE_LOG_PATH).unwrap_or_default()
}

fn detect_update_status(log: &str) -> String {
    let last_marker = log
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| matches!(*line, "DONE" | "FAILED" | "RUNNING"));

    match last_marker {
        Some("DONE") => "DONE".to_string(),
        Some("FAILED") => "FAILED".to_string(),
        Some("RUNNING") => "RUNNING".to_string(),
        _ if log.trim().is_empty() => "IDLE".to_string(),
        _ => "RUNNING".to_string(),
    }
}

fn update_is_running() -> bool {
    detect_update_status(&read_update_log()) == "RUNNING"
}

#[derive(Debug, Serialize)]
pub struct DynamicErrorResponse {
    status: &'static str,
    message: String,
}

fn dynamic_error(
    status: StatusCode,
    message: String,
) -> (StatusCode, Json<DynamicErrorResponse>) {
    (
        status,
        Json(DynamicErrorResponse {
            status: "error",
            message,
        }),
    )
}

pub async fn get_system_version(
    State(_state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<SystemVersionResponse>, (StatusCode, Json<DynamicErrorResponse>)> {
    if let Err((status, _)) = ensure_admin(&auth_user) {
        return Err(dynamic_error(
            status,
            "Hanya admin yang dapat mengakses pembaruan sistem".to_string(),
        ));
    }

    let root = project_root();
    let current_version = read_local_version();
    let last_commit_message = local_commit_message(&root);
    let branch = github_branch();
    let repo = parse_github_repo_from_remote(&root).unwrap_or_else(github_repo);

    let latest_version = fetch_github_version().map_err(|err| {
        dynamic_error(
            StatusCode::BAD_GATEWAY,
            format!("Gagal mengambil versi terbaru dari GitHub: {err}"),
        )
    })?;

    let latest_commit_message = run_command(
        "curl",
        &[
            "-fsSL",
            "--max-time",
            "12",
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            "User-Agent: cbt-kempo-updater",
            &format!("https://api.github.com/repos/{repo}/commits/{branch}"),
        ],
        None,
    )
    .ok()
    .and_then(|body| serde_json::from_str::<Value>(&body).ok())
    .and_then(|json| {
        json.get("commit")
            .and_then(|commit| commit.get("message"))
            .and_then(Value::as_str)
            .map(|message| message.lines().next().unwrap_or(message).trim().to_string())
    })
    .unwrap_or_default();

    Ok(Json(SystemVersionResponse {
        has_update: version_is_newer(&latest_version, &current_version),
        current_version,
        latest_version,
        last_commit_message,
        latest_commit_message,
    }))
}

pub async fn start_system_update(
    State(_state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<SystemUpdateStartResponse>, ApiError> {
    ensure_admin(&auth_user)?;

    if update_is_running() {
        return Err(api_error(
            StatusCode::CONFLICT,
            "Proses update sedang berjalan",
        ));
    }

    let root = project_root();
    let script = root.join("deploy").join("update.sh");
    if !script.is_file() {
        return Err(api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Script deploy/update.sh tidak ditemukan",
        ));
    }

    if let Err(_) = fs::write(UPDATE_LOG_PATH, "RUNNING\nProses update dimulai...\n") {
        return Err(api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Tidak dapat menulis log update",
        ));
    }

    Command::new("bash")
        .arg(&script)
        .current_dir(&root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| {
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Gagal menjalankan proses update di latar belakang",
            )
        })?;

    Ok(Json(SystemUpdateStartResponse {
        started: true,
        message: "Proses update dimulai di latar belakang",
    }))
}

pub async fn get_system_update_status(
    State(_state): State<AppState>,
    auth_user: AuthUser,
) -> Result<Json<SystemUpdateStatusResponse>, ApiError> {
    ensure_admin(&auth_user)?;

    let log = read_update_log();
    let status = detect_update_status(&log);
    let trimmed_log = if log.len() > 20_000 {
        log.chars()
            .rev()
            .take(20_000)
            .collect::<String>()
            .chars()
            .rev()
            .collect()
    } else {
        log
    };

    Ok(Json(SystemUpdateStatusResponse {
        status,
        log: trimmed_log,
    }))
}
