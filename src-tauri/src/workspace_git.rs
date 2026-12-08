use crate::cli_manager::configure_background_command;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangedFile {
    pub path: String,
    pub status_code: String,
    pub staged: bool,
    pub unstaged: bool,
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusSummary {
    pub is_repo: bool,
    pub branch: String,
    pub ahead_behind: String,
    pub files: Vec<GitChangedFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreeInfo {
    pub path: String,
    pub branch: String,
    pub head: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellExecResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
    pub duration_ms: u64,
}

async fn run_git(cwd: &str, args: &[&str]) -> Result<(i32, String, String), String> {
    let mut cmd = Command::new("git");
    cmd.arg("-c")
        .arg("core.quotepath=false")
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_background_command(&mut cmd);

    let out = tokio::time::timeout(Duration::from_secs(20), cmd.output())
        .await
        .map_err(|_| format!("git {} 超时", args.join(" ")))?
        .map_err(|e| format!("执行 git 失败: {e}"))?;

    Ok((
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

pub fn parse_git_status_porcelain(raw: &str) -> GitStatusSummary {
    let mut branch = String::new();
    let mut ahead_behind = String::new();
    let mut files = Vec::new();

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("## ") {
            let mut parts = rest.splitn(2, "...");
            let b = parts.next().unwrap_or("").trim();
            branch = b.to_string();
            if let Some(track) = parts.next() {
                if let (Some(l), Some(r)) = (track.find('['), track.find(']')) {
                    ahead_behind = track[l + 1..r].to_string();
                }
            }
            continue;
        }
        if line.len() < 4 {
            continue;
        }
        let bytes = line.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let path_part = line[3..].trim();
        let path = if let Some((_, new_p)) = path_part.split_once(" -> ") {
            new_p.trim_matches('"').to_string()
        } else {
            path_part.trim_matches('"').to_string()
        };
        let untracked = x == '?' && y == '?';
        let staged = !untracked && x != ' ';
        let unstaged = !untracked && y != ' ';
        files.push(GitChangedFile {
            path,
            status_code: format!("{x}{y}"),
            staged,
            unstaged,
            untracked,
        });
    }

    GitStatusSummary {
        is_repo: true,
        branch,
        ahead_behind,
        files,
    }
}

fn collect_files_walk(root: &Path, current: &Path, out: &mut Vec<String>, limit: usize) {
    if out.len() >= limit {
        return;
    }
    let Ok(entries) = std::fs::read_dir(current) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= limit {
            break;
        }
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if p.is_dir() {
            if matches!(
                name.as_str(),
                ".git" | "node_modules" | "target" | "dist" | ".next" | ".venv" | "__pycache__"
            ) {
                continue;
            }
            collect_files_walk(root, &p, out, limit);
        } else if let Ok(rel) = p.strip_prefix(root) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

#[tauri::command]
pub async fn list_workspace_files(workspace_path: String) -> Result<Vec<String>, String> {
    if let Ok((0, stdout, _)) = run_git(
        &workspace_path,
        &["ls-files", "--cached", "--others", "--exclude-standard"],
    )
    .await
    {
        let files: Vec<String> = stdout
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .take(2500)
            .map(|s| s.replace('\\', "/"))
            .collect();
        return Ok(files);
    }

    let root = PathBuf::from(&workspace_path);
    let files = tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        collect_files_walk(&root, &root, &mut out, 2500);
        out.sort();
        out
    })
    .await
    .map_err(|e| format!("遍历工作区文件失败: {e}"))?;
    Ok(files)
}

#[tauri::command]
pub async fn get_git_status(workspace_path: String) -> Result<GitStatusSummary, String> {
    let Ok((code, stdout, _)) =
        run_git(&workspace_path, &["status", "--porcelain=v1", "-b"]).await
    else {
        return Ok(GitStatusSummary {
            is_repo: false,
            branch: String::new(),
            ahead_behind: String::new(),
            files: Vec::new(),
        });
    };
    if code != 0 {
        return Ok(GitStatusSummary {
            is_repo: false,
            branch: String::new(),
            ahead_behind: String::new(),
            files: Vec::new(),
        });
    }
    Ok(parse_git_status_porcelain(&stdout))
}

pub fn format_untracked_diff(rel_path: &str, content: &str) -> String {
    let mut out = format!("--- /dev/null\n+++ b/{rel_path}\n");
    let lines: Vec<&str> = content.lines().collect();
    out.push_str(&format!("@@ -0,0 +1,{} @@\n", lines.len()));
    for line in lines {
        out.push('+');
        out.push_str(line);
        out.push('\n');
    }
    out
}

#[tauri::command]
pub async fn get_git_diff(
    workspace_path: String,
    file_path: Option<String>,
    staged: bool,
) -> Result<String, String> {
    if let Some(ref fp) = file_path {
        let abs = PathBuf::from(&workspace_path).join(fp);
        if abs.is_file() {
            if let Ok((0, status_out, _)) =
                run_git(&workspace_path, &["status", "--porcelain=v1", "--", fp]).await
            {
                if status_out.trim_start().starts_with("??") {
                    let bytes = tokio::fs::read(&abs)
                        .await
                        .map_err(|e| format!("读取未跟踪文件失败: {e}"))?;
                    if bytes.len() > 120 * 1024 {
                        return Ok(format!("(文件过大，已省略预览: {} bytes)", bytes.len()));
                    }
                    let text = String::from_utf8_lossy(&bytes);
                    return Ok(format_untracked_diff(fp, &text));
                }
            }
        }
    }

    let mut args: Vec<&str> = vec!["diff"];
    if staged {
        args.push("--cached");
    }
    if let Some(ref fp) = file_path {
        args.push("--");
        args.push(fp.as_str());
    }

    let (_, stdout, stderr) = run_git(&workspace_path, &args).await?;
    if stdout.trim().is_empty() && !staged && file_path.is_some() {
        let mut staged_args = vec!["diff", "--cached", "--"];
        if let Some(ref fp) = file_path {
            staged_args.push(fp.as_str());
        }
        if let Ok((_, s_out, _)) = run_git(&workspace_path, &staged_args).await {
            if !s_out.trim().is_empty() {
                return Ok(s_out);
            }
        }
    }
    if stdout.trim().is_empty() && !stderr.trim().is_empty() {
        return Err(stderr);
    }
    Ok(stdout)
}

#[tauri::command]
pub async fn git_stage_files(
    workspace_path: String,
    paths: Vec<String>,
    stage: bool,
) -> Result<(), String> {
    if paths.is_empty() {
        let args = if stage {
            vec!["add", "-A"]
        } else {
            vec!["reset", "HEAD"]
        };
        let (code, _, stderr) = run_git(&workspace_path, &args).await?;
        if code != 0 {
            return Err(stderr);
        }
        return Ok(());
    }

    let mut args: Vec<&str> = if stage {
        vec!["add", "--"]
    } else {
        vec!["reset", "HEAD", "--"]
    };
    for p in &paths {
        args.push(p.as_str());
    }
    let (code, _, stderr) = run_git(&workspace_path, &args).await?;
    if code != 0 {
        return Err(stderr);
    }
    Ok(())
}

#[tauri::command]
pub async fn git_discard_file(
    workspace_path: String,
    file_path: String,
    status_code: String,
) -> Result<(), String> {
    if status_code == "??" {
        let target = PathBuf::from(&workspace_path).join(&file_path);
        if target.exists() {
            tokio::fs::remove_file(&target)
                .await
                .map_err(|e| format!("删除未跟踪文件失败: {e}"))?;
        }
        return Ok(());
    }
    let (code, _, stderr) =
        run_git(&workspace_path, &["checkout", "--", file_path.as_str()]).await?;
    if code != 0 {
        return Err(stderr);
    }
    Ok(())
}

#[tauri::command]
pub async fn git_commit_changes(
    workspace_path: String,
    message: String,
) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("提交说明不能为空".to_string());
    }
    let (code, stdout, stderr) =
        run_git(&workspace_path, &["commit", "-m", trimmed]).await?;
    if code != 0 {
        return Err(if stderr.trim().is_empty() { stdout } else { stderr });
    }
    Ok(stdout)
}

#[tauri::command]
pub async fn list_git_worktrees(workspace_path: String) -> Result<Vec<GitWorktreeInfo>, String> {
    let Ok((0, stdout, _)) = run_git(&workspace_path, &["worktree", "list", "--porcelain"]).await
    else {
        return Ok(Vec::new());
    };
    let mut items = Vec::new();
    let mut cur_path = String::new();
    let mut cur_head = String::new();
    let mut cur_branch = String::new();
    for line in stdout.lines().chain(std::iter::once("")) {
        if line.trim().is_empty() {
            if !cur_path.is_empty() {
                items.push(GitWorktreeInfo {
                    path: cur_path.clone(),
                    branch: cur_branch.clone(),
                    head: cur_head.clone(),
                });
                cur_path.clear();
                cur_head.clear();
                cur_branch.clear();
            }
            continue;
        }
        if let Some(p) = line.strip_prefix("worktree ") {
            cur_path = p.trim().to_string();
        } else if let Some(h) = line.strip_prefix("HEAD ") {
            cur_head = h.trim().chars().take(8).collect();
        } else if let Some(b) = line.strip_prefix("branch ") {
            cur_branch = b
                .trim()
                .strip_prefix("refs/heads/")
                .unwrap_or(b.trim())
                .to_string();
        }
    }
    Ok(items)
}

#[tauri::command]
pub async fn create_git_worktree(
    workspace_path: String,
    branch_name: String,
) -> Result<String, String> {
    let clean_branch = branch_name.trim();
    if clean_branch.is_empty() {
        return Err("分支名称不能为空".to_string());
    }
    let repo_pb = PathBuf::from(&workspace_path);
    let parent = repo_pb
        .parent()
        .ok_or_else(|| "无法解析仓库父目录".to_string())?;
    let repo_name = repo_pb
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repo");
    let sanitized: String = clean_branch
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let target = parent.join(format!("{repo_name}-wt-{sanitized}"));
    let target_str = target.to_string_lossy().to_string();

    let (code_new, _, err_new) = run_git(
        &workspace_path,
        &["worktree", "add", "-b", clean_branch, &target_str],
    )
    .await?;
    if code_new == 0 {
        return Ok(target_str);
    }

    let (code_exist, _, err_exist) = run_git(
        &workspace_path,
        &["worktree", "add", &target_str, clean_branch],
    )
    .await?;
    if code_exist == 0 {
        return Ok(target_str);
    }

    Err(format!("创建 Worktree 失败:\n{err_new}\n{err_exist}"))
}

#[tauri::command]
pub async fn read_agents_md(workspace_path: String) -> Result<String, String> {
    let path = PathBuf::from(&workspace_path).join("AGENTS.md");
    if !path.is_file() {
        return Ok(String::new());
    }
    tokio::fs::read_to_string(&path)
        .await
        .map_err(|e| format!("读取 AGENTS.md 失败: {e}"))
}

#[tauri::command]
pub async fn write_agents_md(workspace_path: String, content: String) -> Result<(), String> {
    let path = PathBuf::from(&workspace_path).join("AGENTS.md");
    tokio::fs::write(&path, content)
        .await
        .map_err(|e| format!("写入 AGENTS.md 失败: {e}"))
}

#[tauri::command]
pub async fn run_workspace_shell(
    workspace_path: String,
    command: String,
) -> Result<ShellExecResult, String> {
    let started = Instant::now();
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-Command", &command]);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new("sh");
        c.args(["-c", &command]);
        c
    };

    cmd.current_dir(&workspace_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_background_command(&mut cmd);

    let out = tokio::time::timeout(Duration::from_secs(60), cmd.output())
        .await
        .map_err(|_| "命令执行超时 (60s)".to_string())?
        .map_err(|e| format!("执行命令失败: {e}"))?;

    Ok(ShellExecResult {
        stdout: String::from_utf8_lossy(&out.stdout).to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        exit_code: out.status.code().unwrap_or(-1),
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_git_porcelain_v1_with_branch() {
        let raw = "## main...origin/main [ahead 2, behind 1]\nM  src/lib.rs\n M src/app.tsx\n?? new_file.txt\nR  old.rs -> new.rs\n";
        let summary = parse_git_status_porcelain(raw);
        assert!(summary.is_repo);
        assert_eq!(summary.branch, "main");
        assert_eq!(summary.ahead_behind, "ahead 2, behind 1");
        assert_eq!(summary.files.len(), 4);
        assert!(summary.files[0].staged);
        assert!(!summary.files[0].unstaged);
        assert!(summary.files[1].unstaged);
        assert!(summary.files[2].untracked);
        assert_eq!(summary.files[3].path, "new.rs");
    }

    #[test]
    fn formats_untracked_file_as_unified_diff() {
        let diff = format_untracked_diff("foo.txt", "line1\nline2");
        assert!(diff.contains("--- /dev/null"));
        assert!(diff.contains("+++ b/foo.txt"));
        assert!(diff.contains("@@ -0,0 +1,2 @@"));
        assert!(diff.contains("+line1\n+line2\n"));
    }
}
