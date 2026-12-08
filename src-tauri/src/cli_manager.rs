use crate::state::{save_state_to_disk, AppState};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub fn configure_background_command(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    pub installed: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub authenticated: bool,
    pub auth_hint: String,
    pub usage_summary: Option<serde_json::Value>,
    pub installing: bool,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallLogEvent {
    pub line: String,
    pub stream: String, // "stdout" | "stderr" | "info" | "error"
    pub done: bool,
    pub success: bool,
    pub binary_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

pub fn resolve_agy_binary(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    let candidate_names: &[&str] = if cfg!(windows) {
        &["agy.exe", "agy.cmd", "agy"]
    } else {
        &["agy"]
    };

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in candidate_names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    let mut standard_candidates: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let local_pb = PathBuf::from(local);
            standard_candidates.push(local_pb.join("agy").join("bin").join("agy.exe"));
            standard_candidates.push(local_pb.join("Programs").join("agy").join("agy.exe"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            let prof_pb = PathBuf::from(profile);
            standard_candidates.push(prof_pb.join(".local").join("bin").join("agy.exe"));
            standard_candidates.push(prof_pb.join(".agy").join("bin").join("agy.exe"));
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let home_pb = PathBuf::from(home);
            standard_candidates.push(home_pb.join(".local").join("bin").join("agy"));
            standard_candidates.push(home_pb.join(".agy").join("bin").join("agy"));
        }
        standard_candidates.push(PathBuf::from("/usr/local/bin/agy"));
        standard_candidates.push(PathBuf::from("/opt/homebrew/bin/agy"));
    }

    for candidate in standard_candidates {
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    None
}

async fn run_agy_quick(bin: &PathBuf, args: &[&str], timeout_secs: u64) -> Result<CommandOutput, String> {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_background_command(&mut cmd);

    let fut = cmd.output();
    let out = tokio::time::timeout(Duration::from_secs(timeout_secs), fut)
        .await
        .map_err(|_| format!("执行 `agy {}` 超时 ({}s)", args.join(" "), timeout_secs))?
        .map_err(|e| format!("无法启动 `agy`: {e}"))?;

    Ok(CommandOutput {
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        exit_code: out.status.code().unwrap_or(-1),
    })
}

fn check_auth_from_output(out: &CommandOutput) -> (bool, String, Option<serde_json::Value>) {
    let combined = format!("{}\n{}", out.stdout, out.stderr).to_lowercase();
    let trimmed = out.stdout.trim();
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        let err_str = val
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_lowercase();
        let status_str = val
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_lowercase();
        if err_str.contains("auth") || err_str.contains("sign in") || status_str == "error" {
            return (
                false,
                val.get("error")
                    .and_then(|v| v.as_str())
                    .unwrap_or("需要登录 Antigravity 账号")
                    .to_string(),
                Some(val),
            );
        }
        if out.exit_code == 0 {
            return (true, "已通过官方凭据登录".to_string(), Some(val));
        }
    }

    if combined.contains("authentication required")
        || combined.contains("not signed in")
        || combined.contains("not authenticated")
        || combined.contains("please sign in")
        || combined.contains("login")
    {
        return (
            false,
            "检测到 `agy` 尚未登录，请点击「打开终端完成官方登录」进行浏览器 OAuth 认证（与 Antigravity App 共享凭据）".to_string(),
            None,
        );
    }

    if out.exit_code == 0 {
        return (true, "官方 Antigravity CLI 就绪".to_string(), None);
    }

    let detail = if !out.stderr.trim().is_empty() {
        out.stderr.trim().to_string()
    } else if !out.stdout.trim().is_empty() {
        out.stdout.trim().to_string()
    } else {
        "未能确认登录状态，可尝试打开终端运行 agy 完成登录".to_string()
    };
    (false, detail, None)
}

#[tauri::command]
pub async fn check_cli_status(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    custom_path: Option<String>,
) -> Result<CliStatus, String> {
    let installing = state.installing.load(Ordering::SeqCst);

    let effective_custom = {
        let mut guard = state.persisted.lock().await;
        if let Some(ref p) = custom_path {
            let trimmed = p.trim().to_string();
            guard.custom_agy_path = if trimmed.is_empty() { None } else { Some(trimmed) };
            let _ = save_state_to_disk(&app, &guard);
        }
        guard.custom_agy_path.clone()
    };

    let bin_opt = resolve_agy_binary(effective_custom.as_deref());
    let platform = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);

    let Some(bin) = bin_opt else {
        return Ok(CliStatus {
            installed: false,
            binary_path: None,
            version: None,
            authenticated: false,
            auth_hint: "系统未检测到 Antigravity CLI (agy)，将自动调用官方脚本安装。".to_string(),
            usage_summary: None,
            installing,
            platform,
        });
    };

    {
        let mut guard = state.persisted.lock().await;
        guard.resolved_agy_path = Some(bin.to_string_lossy().to_string());
        let _ = save_state_to_disk(&app, &guard);
    }

    let version_out = run_agy_quick(&bin, &["--version"], 8).await.ok();
    let version = version_out
        .as_ref()
        .filter(|o| o.exit_code == 0)
        .map(|o| o.stdout.trim().to_string())
        .filter(|s| !s.is_empty());

    let usage_out = run_agy_quick(&bin, &["usage", "--output-format", "json"], 10).await;
    let (authenticated, auth_hint, usage_summary) = match usage_out {
        Ok(out) => check_auth_from_output(&out),
        Err(err) => (false, err, None),
    };

    Ok(CliStatus {
        installed: true,
        binary_path: Some(bin.to_string_lossy().to_string()),
        version,
        authenticated,
        auth_hint,
        usage_summary,
        installing,
        platform,
    })
}

fn emit_install_log(
    app: &AppHandle,
    line: impl Into<String>,
    stream: &str,
    done: bool,
    success: bool,
    binary_path: Option<String>,
) {
    let _ = app.emit(
        "agy://install-log",
        InstallLogEvent {
            line: line.into(),
            stream: stream.to_string(),
            done,
            success,
            binary_path,
        },
    );
}

async fn run_installer_process(
    app: &AppHandle,
    program: &str,
    args: &[&str],
) -> Result<i32, String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_background_command(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动安装进程 `{program}` 失败: {e}"))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_out = app.clone();
    let out_task = tokio::spawn(async move {
        if let Some(s) = stdout {
            let mut reader = BufReader::new(s).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if !line.trim().is_empty() {
                    emit_install_log(&app_out, line, "stdout", false, false, None);
                }
            }
        }
    });

    let app_err = app.clone();
    let err_task = tokio::spawn(async move {
        if let Some(s) = stderr {
            let mut reader = BufReader::new(s).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if !line.trim().is_empty() {
                    emit_install_log(&app_err, line, "stderr", false, false, None);
                }
            }
        }
    });

    let status = child
        .wait()
        .await
        .map_err(|e| format!("等待安装进程结束失败: {e}"))?;
    let _ = out_task.await;
    let _ = err_task.await;
    Ok(status.code().unwrap_or(-1))
}

#[tauri::command]
pub async fn install_agy_cli(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<CliStatus, String> {
    if state
        .installing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("正在安装 Antigravity CLI，请等待当前安装完成。".to_string());
    }

    let result: Result<CliStatus, String> = async {
        emit_install_log(
            &app,
            "未检测到系统内的 agy，正在调用 Google 官方脚本自动安装 Antigravity CLI...",
            "info",
            false,
            false,
            None,
        );

        #[cfg(windows)]
        {
            emit_install_log(
                &app,
                "执行: powershell.exe -NoProfile -ExecutionPolicy Bypass -Command \"irm https://antigravity.google/cli/install.ps1 | iex\"",
                "info",
                false,
                false,
                None,
            );

            let ps_script = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $ProgressPreference = 'SilentlyContinue'; irm https://antigravity.google/cli/install.ps1 | iex";
            let ps_code = run_installer_process(
                &app,
                "powershell.exe",
                &[
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    ps_script,
                ],
            )
            .await;

            let need_fallback = match ps_code {
                Ok(0) => resolve_agy_binary(None).is_none(),
                Ok(code) => {
                    emit_install_log(
                        &app,
                        format!("PowerShell 安装脚本返回状态码 {code}，尝试使用官方 install.cmd 备选方案..."),
                        "stderr",
                        false,
                        false,
                        None,
                    );
                    true
                }
                Err(err) => {
                    emit_install_log(&app, err, "stderr", false, false, None);
                    true
                }
            };

            if need_fallback {
                let temp_cmd = std::env::temp_dir().join("codex_agy_install.cmd");
                let temp_str = temp_cmd.to_string_lossy().to_string();
                let dl_code = run_installer_process(
                    &app,
                    "curl.exe",
                    &["-fsSL", "https://antigravity.google/cli/install.cmd", "-o", &temp_str],
                )
                .await?;
                if dl_code == 0 {
                    let _ = run_installer_process(&app, "cmd.exe", &["/C", &temp_str]).await;
                }
                let _ = tokio::fs::remove_file(&temp_cmd).await;
            }
        }

        #[cfg(not(windows))]
        {
            emit_install_log(
                &app,
                "执行: curl -fsSL https://antigravity.google/cli/install.sh | bash",
                "info",
                false,
                false,
                None,
            );
            let _ = run_installer_process(
                &app,
                "bash",
                &["-c", "curl -fsSL https://antigravity.google/cli/install.sh | bash"],
            )
            .await?;
        }

        let custom = {
            let guard = state.persisted.lock().await;
            guard.custom_agy_path.clone()
        };
        let Some(bin) = resolve_agy_binary(custom.as_deref()) else {
            emit_install_log(
                &app,
                "官方安装脚本执行结束，但未能在默认目录找到 agy 可执行文件。请检查网络或手动指定路径。",
                "error",
                true,
                false,
                None,
            );
            return Err("自动安装后仍未定位到 agy 可执行文件".to_string());
        };

        let bin_str = bin.to_string_lossy().to_string();
        emit_install_log(
            &app,
            format!("Antigravity CLI 安装完成: {bin_str}"),
            "info",
            true,
            true,
            Some(bin_str.clone()),
        );

        check_cli_status(app.clone(), state.clone(), None).await
    }
    .await;

    state.installing.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub async fn launch_agy_interactive_terminal(
    state: tauri::State<'_, AppState>,
    cwd: Option<String>,
) -> Result<String, String> {
    let custom = state.persisted.lock().await.custom_agy_path.clone();
    let bin = resolve_agy_binary(custom.as_deref())
        .ok_or_else(|| "未找到 agy 可执行文件，请先完成安装".to_string())?;
    let bin_str = bin.to_string_lossy().to_string();
    let work_dir = cwd
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            std::env::var("USERPROFILE")
                .or_else(|_| std::env::var("HOME"))
                .unwrap_or_else(|_| ".".to_string())
        });

    #[cfg(windows)]
    {
        let mut cmd = std::process::Command::new("cmd.exe");
        cmd.args([
            "/C",
            "start",
            "Antigravity CLI (agy)",
            "/D",
            &work_dir,
            &bin_str,
        ]);
        cmd.spawn()
            .map_err(|e| format!("打开终端启动 agy 失败: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        let script = format!(
            "tell application \"Terminal\" to do script \"cd '{}' && '{}'\"",
            work_dir.replace('\'', "'\\''"),
            bin_str.replace('\'', "'\\''")
        );
        std::process::Command::new("osascript")
            .args(["-e", &script])
            .spawn()
            .map_err(|e| format!("打开 Terminal 失败: {e}"))?;
    }

    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let launched = ["x-terminal-emulator", "gnome-terminal", "konsole", "xterm"]
            .iter()
            .any(|term| {
                std::process::Command::new(term)
                    .current_dir(&work_dir)
                    .arg("-e")
                    .arg(&bin_str)
                    .spawn()
                    .is_ok()
            });
        if !launched {
            return Err("未找到可用的系统终端模拟器".to_string());
        }
    }

    Ok(format!("已在终端启动 {bin_str}"))
}

pub const EFFORT_ORDER: &[&str] = &["low", "medium", "high", "xhigh", "max"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgyModelFamily {
    pub id: String,
    pub label: String,
    pub supported_efforts: Vec<String>,
    pub default_effort: String,
    pub variants: std::collections::HashMap<String, String>,
}

pub fn split_model_slug_and_effort(slug: &str) -> (String, Option<String>) {
    let trimmed = slug.trim();
    for &effort in EFFORT_ORDER {
        let suffix = format!("-{effort}");
        if let Some(prefix) = trimmed.strip_suffix(&suffix) {
            if !prefix.is_empty() {
                return (prefix.to_string(), Some(effort.to_string()));
            }
        }
    }
    (trimmed.to_string(), None)
}

fn strip_effort_label_suffix(label: &str) -> String {
    let trimmed = label.trim();
    let lower = trimmed.to_lowercase();
    for suffix in [" (low)", " (medium)", " (high)", " (xhigh)", " (max)"] {
        if lower.ends_with(suffix) {
            let cut = trimmed.len() - suffix.len();
            return trimmed[..cut].trim().to_string();
        }
    }
    trimmed.to_string()
}

pub fn parse_model_families_output(raw: &str) -> Vec<AgyModelFamily> {
    let mut families: Vec<AgyModelFamily> = Vec::new();
    let mut index_by_id: std::collections::HashMap<String, usize> = std::collections::HashMap::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if lower.starts_with("available models")
            || lower.starts_with("fetching available models")
            || lower.starts_with("models:")
            || lower.starts_with("usage:")
            || lower.starts_with("---")
        {
            continue;
        }

        let mut parts = trimmed.splitn(2, '\t');
        let slug = parts
            .next()
            .unwrap_or(trimmed)
            .trim_start_matches(['*', '-', '•', ' '])
            .trim();
        if slug.is_empty() {
            continue;
        }
        let raw_label = parts.next().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(slug);
        let base_label = strip_effort_label_suffix(raw_label);
        let (family_id, effort_opt) = split_model_slug_and_effort(slug);

        let idx = if let Some(&existing) = index_by_id.get(&family_id) {
            existing
        } else {
            let pos = families.len();
            index_by_id.insert(family_id.clone(), pos);
            families.push(AgyModelFamily {
                id: family_id.clone(),
                label: base_label.clone(),
                supported_efforts: Vec::new(),
                default_effort: String::new(),
                variants: std::collections::HashMap::new(),
            });
            pos
        };

        if let Some(effort) = effort_opt {
            let fam = &mut families[idx];
            if fam.default_effort.is_empty() {
                fam.default_effort = effort.clone();
            }
            fam.variants.insert(effort.clone(), slug.to_string());
            if !fam.supported_efforts.contains(&effort) {
                fam.supported_efforts.push(effort);
            }
        }
    }

    for fam in &mut families {
        fam.supported_efforts.sort_by_key(|ef| {
            EFFORT_ORDER
                .iter()
                .position(|&x| x == ef.as_str())
                .unwrap_or(usize::MAX)
        });
    }

    families
}

pub fn default_fallback_model_families() -> Vec<AgyModelFamily> {
    parse_model_families_output(
        "\
gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-neon-medium\tGemini 4 Neon (Medium)
gemini-4-neon-low\tGemini 4 Neon (Low)
gemini-4-carbon-medium\tGemini 4 Carbon (Medium)
gemini-4-carbon-high\tGemini 4 Carbon (High)
gemini-4-carbon-low\tGemini 4 Carbon (Low)
gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)
gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)
gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)
gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
gemini-pro-orchestrator\tOrchestrator (Carbon)
gemini-pro-orchestrator-argon\tOrchestrator (Argon)
claude-opus-5-5-low\tClaude Opus 5.5 (Low)
claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)
claude-opus-5-5-high\tClaude Opus 5.5 (High)
claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)
claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)
claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)",
    )
}

#[tauri::command]
pub async fn list_agy_models(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<AgyModelFamily>, String> {
    let custom = state.persisted.lock().await.custom_agy_path.clone();
    let families = match resolve_agy_binary(custom.as_deref()) {
        None => default_fallback_model_families(),
        Some(bin) => match run_agy_quick(&bin, &["models"], 10).await {
            Ok(out) if out.exit_code == 0 => {
                let parsed = parse_model_families_output(&out.stdout);
                if parsed.is_empty() {
                    default_fallback_model_families()
                } else {
                    parsed
                }
            }
            _ => default_fallback_model_families(),
        },
    };
    *state.models_catalog.lock().await = families.clone();
    Ok(families)
}

#[tauri::command]
pub async fn get_agy_usage(state: tauri::State<'_, AppState>) -> Result<serde_json::Value, String> {
    let custom = state.persisted.lock().await.custom_agy_path.clone();
    let bin = resolve_agy_binary(custom.as_deref())
        .ok_or_else(|| "未找到 agy 可执行文件".to_string())?;
    let out = run_agy_quick(&bin, &["usage", "--output-format", "json"], 10).await?;
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(out.stdout.trim()) {
        return Ok(json);
    }
    let plain = run_agy_quick(&bin, &["usage"], 10).await?;
    Ok(serde_json::json!({
        "raw": plain.stdout.trim(),
        "stderr": plain.stderr.trim(),
        "exitCode": plain.exit_code
    }))
}

#[tauri::command]
pub async fn update_agy_cli(state: tauri::State<'_, AppState>) -> Result<CommandOutput, String> {
    let custom = state.persisted.lock().await.custom_agy_path.clone();
    let bin = resolve_agy_binary(custom.as_deref())
        .ok_or_else(|| "未找到 agy 可执行文件".to_string())?;
    run_agy_quick(&bin, &["update"], 120).await
}

#[tauri::command]
pub async fn run_agy_subcommand(
    state: tauri::State<'_, AppState>,
    subcommand: String,
    args: Vec<String>,
    cwd: Option<String>,
) -> Result<CommandOutput, String> {
    let allowed = ["mcp", "plugin", "agents", "conversations", "changelog", "models"];
    if !allowed.contains(&subcommand.as_str()) {
        return Err(format!("不允许的子命令: {subcommand}"));
    }

    let custom = state.persisted.lock().await.custom_agy_path.clone();
    let bin = resolve_agy_binary(custom.as_deref())
        .ok_or_else(|| "未找到 agy 可执行文件".to_string())?;

    let mut cmd = Command::new(&bin);
    cmd.arg(&subcommand)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = cwd.filter(|d| !d.trim().is_empty()) {
        cmd.current_dir(dir);
    }
    configure_background_command(&mut cmd);

    let out = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| format!("执行 `agy {subcommand}` 超时"))?
        .map_err(|e| format!("启动 `agy {subcommand}` 失败: {e}"))?;

    Ok(CommandOutput {
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        exit_code: out.status.code().unwrap_or(-1),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_agy_models_output() {
        let sample = "Fetching available models...\n\
            gemini-4-neon-high\tGemini 4 Neon (High)\n\
            gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\n\
            gemini-4-neon-low\tGemini 4 Neon (Low)\n\
            gemini-4-carbon-medium\tGemini 4 Carbon (Medium)\n\
            gemini-4-carbon-high\tGemini 4 Carbon (High)\n\
            gemini-pro-orchestrator\tOrchestrator (Carbon)\n";
        let families = parse_model_families_output(sample);
        assert_eq!(families.len(), 3);
        assert_eq!(families[0].id, "gemini-4-neon");
        assert_eq!(families[0].label, "Gemini 4 Neon");
        assert_eq!(families[0].default_effort, "high");
        assert_eq!(families[0].supported_efforts, vec!["low", "high", "xhigh"]);
        assert_eq!(
            families[0].variants.get("xhigh").map(String::as_str),
            Some("gemini-4-neon-xhigh")
        );
        assert_eq!(families[1].id, "gemini-4-carbon");
        assert_eq!(families[1].supported_efforts, vec!["medium", "high"]);
        assert_eq!(families[2].id, "gemini-pro-orchestrator");
        assert!(families[2].supported_efforts.is_empty());
    }

    #[test]
    fn detects_auth_required_json_and_text() {
        let out = CommandOutput {
            stdout: String::new(),
            stderr: "Error: authentication required. Please run agy to sign in.".to_string(),
            exit_code: 1,
        };
        let (ok, hint, _) = check_auth_from_output(&out);
        assert!(!ok);
        assert!(hint.contains("尚未登录"));

        let ok_out = CommandOutput {
            stdout: r#"{"status":"OK","plan":"Pro"}"#.to_string(),
            stderr: String::new(),
            exit_code: 0,
        };
        let (ok2, _, usage) = check_auth_from_output(&ok_out);
        assert!(ok2);
        assert!(usage.is_some());
    }
}
