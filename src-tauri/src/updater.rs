use crate::cli_manager::configure_background_command;
use crate::state::AppState;
use serde::Serialize;
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncReadExt;
use tokio::process::Command;

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const DEFAULT_GITHUB_REPO: &str = "niocoders/CodexAgy";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVersionInfo {
    pub current_version: String,
    pub default_repo: String,
    pub platform: String,
    pub arch: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_name: String,
    pub notes: String,
    pub release_url: String,
    pub published_at: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: u64,
    pub repo: String,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let cleaned = v.trim().trim_start_matches(['v', 'V']);
    let main = cleaned.split('-').next().unwrap_or(cleaned);
    let mut parts = main.split('.').map(|s| s.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    parse_semver(latest).cmp(&parse_semver(current)) == Ordering::Greater
}

pub fn select_asset(assets: &[Value], os: &str, arch: &str) -> Option<(String, String, u64)> {
    let items: Vec<(String, String, u64)> = assets
        .iter()
        .filter_map(|a| {
            let name = a.get("name")?.as_str()?.to_string();
            let url = a.get("browser_download_url")?.as_str()?.to_string();
            let size = a.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            Some((name, url, size))
        })
        .collect();

    let patterns: &[&str] = match (os, arch) {
        ("windows", _) => &["-setup.exe", ".msi", "portable.zip"],
        ("macos", "aarch64") => &["aarch64.dmg", "universal.dmg", ".dmg"],
        ("macos", _) => &["x64.dmg", "x86_64.dmg", "universal.dmg", ".dmg"],
        ("linux", _) => &[".AppImage", ".deb"],
        _ => &[],
    };

    for pat in patterns {
        let pat_lower = pat.to_ascii_lowercase();
        if let Some(found) = items
            .iter()
            .find(|(name, _, _)| name.to_ascii_lowercase().ends_with(&pat_lower))
        {
            return Some(found.clone());
        }
    }
    None
}

#[tauri::command]
pub fn get_app_version_info() -> AppVersionInfo {
    AppVersionInfo {
        current_version: CURRENT_VERSION.to_string(),
        default_repo: DEFAULT_GITHUB_REPO.to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

#[tauri::command]
pub async fn check_app_update(
    state: tauri::State<'_, AppState>,
    repo_override: Option<String>,
) -> Result<UpdateInfo, String> {
    let repo = repo_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or({
            let guard = state.persisted.lock().await;
            let saved = guard.update_repo.trim().to_string();
            if saved.is_empty() {
                DEFAULT_GITHUB_REPO.to_string()
            } else {
                saved
            }
        });

    let url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let curl_bin = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut cmd = Command::new(curl_bin);
    cmd.args([
        "-sS",
        "-L",
        "--max-time",
        "15",
        "-H",
        "Accept: application/vnd.github+json",
        "-A",
        "CodexAgy-Updater/1.0",
        &url,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    configure_background_command(&mut cmd);

    let out = tokio::time::timeout(Duration::from_secs(20), cmd.output())
        .await
        .map_err(|_| "检查更新超时，请稍后重试".to_string())?
        .map_err(|e| format!("无法调用 {curl_bin}: {e}"))?;

    if !out.status.success() {
        return Err(format!(
            "请求 GitHub Releases 失败: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }

    let val: Value =
        serde_json::from_slice(&out.stdout).map_err(|e| format!("解析 GitHub 响应失败: {e}"))?;

    if let Some(msg) = val.get("message").and_then(|v| v.as_str()) {
        if val.get("tag_name").is_none() {
            if msg.eq_ignore_ascii_case("Not Found") {
                return Ok(UpdateInfo {
                    has_update: false,
                    current_version: CURRENT_VERSION.to_string(),
                    latest_version: CURRENT_VERSION.to_string(),
                    release_name: "首个 GitHub Release 尚未发布或正在构建中".to_string(),
                    notes: String::new(),
                    release_url: format!("https://github.com/{repo}/releases"),
                    published_at: String::new(),
                    asset_name: None,
                    asset_url: None,
                    asset_size: 0,
                    repo,
                });
            }
            return Err(format!("GitHub API 返回: {msg}"));
        }
    }

    let tag = val
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(CURRENT_VERSION);
    let latest = tag.trim_start_matches(['v', 'V']).to_string();
    let release_name = val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or(tag)
        .to_string();
    let notes = val
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let release_url = val
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let published_at = val
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let assets = val
        .get("assets")
        .and_then(|v| v.as_array())
        .map(|v| v.as_slice())
        .unwrap_or(&[]);
    let chosen = select_asset(assets, std::env::consts::OS, std::env::consts::ARCH);

    Ok(UpdateInfo {
        has_update: is_newer(&latest, CURRENT_VERSION),
        current_version: CURRENT_VERSION.to_string(),
        latest_version: latest,
        release_name,
        notes,
        release_url,
        published_at,
        asset_name: chosen.as_ref().map(|c| c.0.clone()),
        asset_url: chosen.as_ref().map(|c| c.1.clone()),
        asset_size: chosen.as_ref().map(|c| c.2).unwrap_or(0),
        repo,
    })
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    asset_url: String,
    asset_name: String,
    expected_size: u64,
    silent: bool,
) -> Result<String, String> {
    if asset_url.trim().is_empty() || asset_name.trim().is_empty() {
        return Err("未找到适配当前操作系统的安装包下载地址".to_string());
    }
    let safe_name: String = asset_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c))
        .collect();
    if safe_name.is_empty() {
        return Err("安装包文件名无效".to_string());
    }

    let dir = std::env::temp_dir().join("CodexAgy-Updates");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时更新目录失败: {e}"))?;
    let dst = dir.join(&safe_name);
    let _ = std::fs::remove_file(&dst);

    let _ = app.emit(
        "codex://update-progress",
        json!({
            "phase": "downloading",
            "downloaded": 0,
            "total": expected_size,
            "percent": 0,
            "message": format!("正在下载 {safe_name}...")
        }),
    );

    let curl_bin = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut cmd = Command::new(curl_bin);
    cmd.args([
        "-fSL",
        "--connect-timeout",
        "20",
        "--max-time",
        "600",
        "-A",
        "CodexAgy-Updater/1.0",
        asset_url.trim(),
        "-o",
    ])
    .arg(&dst)
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    configure_background_command(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 {curl_bin} 下载更新: {e}"))?;

    let dst_poll = dst.clone();
    let app_poll = app.clone();
    let safe_clone = safe_name.clone();
    let monitor = tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(250)).await;
            let cur = std::fs::metadata(&dst_poll).map(|m| m.len()).unwrap_or(0);
            let pct = if expected_size > 0 {
                ((cur as f64 / expected_size as f64) * 100.0).min(99.0) as u32
            } else {
                0
            };
            let _ = app_poll.emit(
                "codex://update-progress",
                json!({
                    "phase": "downloading",
                    "downloaded": cur,
                    "total": expected_size,
                    "percent": pct,
                    "message": format!("正在下载 {safe_clone} ({:.1} MB)", cur as f64 / 1_048_576.0)
                }),
            );
        }
    });

    let mut stderr_buf = Vec::new();
    if let Some(mut se) = child.stderr.take() {
        let _ = se.read_to_end(&mut stderr_buf).await;
    }
    let status = child
        .wait()
        .await
        .map_err(|e| format!("等待下载进程失败: {e}"))?;
    monitor.abort();

    if !status.success() {
        let err = String::from_utf8_lossy(&stderr_buf);
        return Err(format!("下载安装包失败: {}", err.trim()));
    }

    let final_size = std::fs::metadata(&dst).map(|m| m.len()).unwrap_or(0);
    if final_size < 100_000 {
        return Err(format!("下载的安装包文件过小或不完整 ({final_size} 字节)"));
    }

    let _ = app.emit(
        "codex://update-progress",
        json!({
            "phase": "installing",
            "downloaded": final_size,
            "total": final_size,
            "percent": 100,
            "message": "下载完成，正在启动安装程序升级..."
        }),
    );

    let should_exit = launch_installer(&dst, silent)?;
    if should_exit {
        let app_exit = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(600)).await;
            app_exit.exit(0);
        });
    }

    Ok(dst.to_string_lossy().to_string())
}

fn launch_installer(path: &PathBuf, silent: bool) -> Result<bool, String> {
    let lower = path.to_string_lossy().to_ascii_lowercase();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const WIN_CREATE_NO_WINDOW: u32 = 0x0800_0000;

        if lower.ends_with(".exe") {
            if silent {
                let dst_str = path.to_string_lossy();
                let batch = format!(
                    "timeout /t 1 /nobreak >nul & \"{dst_str}\" /S & start \"\" \"%LOCALAPPDATA%\\CodexAgy\\CodexAgy.exe\""
                );
                std::process::Command::new("cmd.exe")
                    .args(["/C", &batch])
                    .creation_flags(WIN_CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("启动静默安装升级失败: {e}"))?;
            } else {
                std::process::Command::new("cmd.exe")
                    .args(["/C", "start", "", &path.to_string_lossy()])
                    .spawn()
                    .map_err(|e| format!("启动 Windows 安装程序失败: {e}"))?;
            }
            return Ok(true);
        } else if lower.ends_with(".msi") {
            std::process::Command::new("msiexec")
                .args(["/i", &path.to_string_lossy()])
                .spawn()
                .map_err(|e| format!("启动 MSI 安装程序失败: {e}"))?;
            return Ok(true);
        } else {
            std::process::Command::new("explorer.exe")
                .arg(format!("/select,{}", path.display()))
                .spawn()
                .map_err(|e| format!("打开安装包目录失败: {e}"))?;
            return Ok(false);
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (lower, silent);
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("打开 macOS DMG 镜像失败: {e}"))?;
        Ok(false)
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = silent;
        if lower.ends_with(".appimage") {
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755));
            std::process::Command::new(path)
                .spawn()
                .map_err(|e| format!("启动 AppImage 失败: {e}"))?;
        } else if let Some(parent) = path.parent() {
            let _ = std::process::Command::new("xdg-open").arg(parent).spawn();
        }
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions() {
        assert!(is_newer("0.2.0", "0.1.0"));
        assert!(is_newer("v1.0.0", "0.9.9"));
        assert!(!is_newer("0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.2.0"));
    }

    #[test]
    fn selects_platform_installer_assets() {
        let assets = vec![
            json!({"name": "CodexAgy_0.2.0_x64-setup.exe", "browser_download_url": "https://example.com/setup.exe", "size": 5000000}),
            json!({"name": "CodexAgy_0.2.0_aarch64.dmg", "browser_download_url": "https://example.com/arm.dmg", "size": 6000000}),
            json!({"name": "CodexAgy_0.2.0_x64.dmg", "browser_download_url": "https://example.com/x64.dmg", "size": 6100000}),
            json!({"name": "CodexAgy_0.2.0_amd64.AppImage", "browser_download_url": "https://example.com/app.AppImage", "size": 7000000}),
        ];

        let win = select_asset(&assets, "windows", "x86_64").unwrap();
        assert_eq!(win.0, "CodexAgy_0.2.0_x64-setup.exe");

        let mac_arm = select_asset(&assets, "macos", "aarch64").unwrap();
        assert_eq!(mac_arm.0, "CodexAgy_0.2.0_aarch64.dmg");

        let mac_x64 = select_asset(&assets, "macos", "x86_64").unwrap();
        assert_eq!(mac_x64.0, "CodexAgy_0.2.0_x64.dmg");

        let lin = select_asset(&assets, "linux", "x86_64").unwrap();
        assert_eq!(lin.0, "CodexAgy_0.2.0_amd64.AppImage");
    }
}
