use crate::cli_manager::{
    configure_background_command, resolve_agy_binary, split_model_slug_and_effort, AgyModelFamily,
    EFFORT_ORDER,
};
use crate::state::{save_state_to_disk, AppState, ChatMessage, TokenUsage, ToolStepRecord};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::process::Stdio;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendPromptRequest {
    pub thread_id: String,
    pub workspace_path: String,
    pub prompt: String,
    pub model: String,
    pub effort: String,
    pub mode: String, // "auto" | "accept-edits" | "default" | "plan" | "full-bypass"
    pub sandbox: bool,
    pub agent: Option<String>,
    pub extra_dirs: Vec<String>,
    pub json_schema: Option<String>,
    pub conversation_id: Option<String>,
    #[serde(default)]
    pub computer_use: bool,
    #[serde(default)]
    pub browser_use: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnEvent {
    pub thread_id: String,
    pub message_id: String,
    pub kind: String, // "command" | "raw" | "init" | "step" | "delta" | "stderr" | "result" | "done"
    pub command_preview: Option<String>,
    pub raw_line: Option<String>,
    pub conversation_id: Option<String>,
    pub step: Option<ToolStepRecord>,
    pub text_delta: Option<String>,
    pub stderr_line: Option<String>,
    pub status: Option<String>,
    pub response: Option<String>,
    pub error: Option<String>,
    pub duration_seconds: Option<f64>,
    pub usage: Option<TokenUsage>,
    pub structured_output: Option<serde_json::Value>,
}

#[derive(Debug, Clone)]
pub struct BuiltAgyInvocation {
    pub args: Vec<String>,
    pub stdin_payload: Option<String>,
    pub temp_prompt_file: Option<std::path::PathBuf>,
    pub command_preview: String,
}

fn quote_preview_arg(arg: &str) -> String {
    if arg.contains(' ') || arg.contains('"') || arg.contains('\n') || arg.is_empty() {
        let escaped = arg.replace('"', "\\\"");
        format!("\"{escaped}\"")
    } else {
        arg.to_string()
    }
}

fn effort_rank(ef: &str) -> usize {
    EFFORT_ORDER
        .iter()
        .position(|&x| x == ef)
        .unwrap_or(usize::MAX)
}

pub fn resolve_model_and_effort(
    raw_model: &str,
    raw_effort: &str,
    catalog: &[AgyModelFamily],
) -> (Option<String>, Option<String>) {
    let m = raw_model.trim();
    let m = if m == "default" { "" } else { m };
    let ef = raw_effort.trim();
    let ef = if ef == "default" { "" } else { ef };

    if m.is_empty() {
        return (None, if ef.is_empty() { None } else { Some(ef.to_string()) });
    }

    let (base_id, embedded_effort) = split_model_slug_and_effort(m);
    let desired_effort: Option<&str> = if !ef.is_empty() {
        Some(ef)
    } else {
        embedded_effort.as_deref()
    };

    if let Some(family) = catalog.iter().find(|f| f.id == base_id || f.id == m) {
        if family.supported_efforts.is_empty() {
            return (Some(family.id.clone()), None);
        }

        let chosen_effort = match desired_effort {
            Some(de) => {
                if family.supported_efforts.iter().any(|s| s == de) {
                    de.to_string()
                } else {
                    let target_rank = effort_rank(de);
                    family
                        .supported_efforts
                        .iter()
                        .filter(|s| effort_rank(s) <= target_rank)
                        .max_by_key(|s| effort_rank(s))
                        .or_else(|| family.supported_efforts.first())
                        .cloned()
                        .unwrap_or_else(|| family.default_effort.clone())
                }
            }
            None => family.default_effort.clone(),
        };

        if let Some(full_slug) = family.variants.get(&chosen_effort) {
            return (Some(full_slug.clone()), None);
        }
        return (Some(family.id.clone()), Some(chosen_effort));
    }

    if base_id.contains("orchestrator") {
        return (Some(m.to_string()), None);
    }
    if let Some(de) = desired_effort {
        return (Some(base_id), Some(de.to_string()));
    }
    (Some(m.to_string()), None)
}

pub fn build_agy_invocation(
    req: &SendPromptRequest,
    catalog: &[AgyModelFamily],
    sandbox_supported: bool,
) -> BuiltAgyInvocation {
    let mut args: Vec<String> = Vec::new();
    let mut stdin_payload: Option<String> = None;
    let mut temp_prompt_file: Option<std::path::PathBuf> = None;

    let use_stdin_stream = req.prompt.len() > 20_000 && req.conversation_id.is_none();
    let use_temp_file = req.prompt.len() > 20_000 && req.conversation_id.is_some();

    if use_stdin_stream {
        args.push("--input-format".to_string());
        args.push("stream-json".to_string());
        args.push("--output-format".to_string());
        args.push("stream-json".to_string());
        let event = serde_json::json!({
            "event": "user",
            "message": { "content": req.prompt }
        });
        stdin_payload = Some(format!("{event}\n"));
    } else if use_temp_file {
        let tmp_path = std::env::temp_dir().join(format!("codex_agy_prompt_{}.txt", Uuid::new_v4()));
        let _ = std::fs::write(&tmp_path, &req.prompt);
        let prompt_ref = format!(
            "Read and follow the complete prompt stored in {}.",
            tmp_path.display()
        );
        args.push("-p".to_string());
        args.push(prompt_ref);
        args.push("--output-format".to_string());
        args.push("stream-json".to_string());
        if let Some(parent) = tmp_path.parent() {
            args.push("--add-dir".to_string());
            args.push(parent.to_string_lossy().to_string());
        }
        temp_prompt_file = Some(tmp_path);
    } else {
        args.push("-p".to_string());
        args.push(req.prompt.clone());
        args.push("--output-format".to_string());
        args.push("stream-json".to_string());
    }

    let mut sandbox_added = false;
    match req.mode.as_str() {
        "plan" => {
            args.push("--mode".to_string());
            args.push("plan".to_string());
        }
        "accept-edits" => {
            args.push("--mode".to_string());
            args.push("accept-edits".to_string());
        }
        "auto" => {
            if sandbox_supported {
                args.push("--mode".to_string());
                args.push("auto".to_string());
                if req.sandbox {
                    args.push("--sandbox".to_string());
                    sandbox_added = true;
                }
            } else {
                // Gracefully fall back to accept-edits on Windows versions without 24H2 OS sandbox
                args.push("--mode".to_string());
                args.push("accept-edits".to_string());
            }
        }
        "full-bypass" => {
            args.push("--dangerously-skip-permissions".to_string());
        }
        _ => {}
    }

    if req.sandbox && sandbox_supported && !sandbox_added {
        args.push("--sandbox".to_string());
    }

    let (resolved_model, resolved_effort) =
        resolve_model_and_effort(&req.model, &req.effort, catalog);
    if let Some(model) = resolved_model {
        args.push("--model".to_string());
        args.push(model);
    }
    if let Some(effort) = resolved_effort {
        args.push("--effort".to_string());
        args.push(effort);
    }

    if let Some(agent) = req.agent.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--agent".to_string());
        args.push(agent.to_string());
    }

    for dir in &req.extra_dirs {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            args.push("--add-dir".to_string());
            args.push(trimmed.to_string());
        }
    }

    if let Some(schema) = req
        .json_schema
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        args.push("--json-schema".to_string());
        args.push(schema.to_string());
    }

    if let Some(conv_id) = req
        .conversation_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        args.push("--conversation".to_string());
        args.push(conv_id.to_string());
    }

    if req.computer_use {
        let cu_dir = crate::computer_use::computer_use_temp_dir();
        args.push("--add-dir".to_string());
        args.push(cu_dir.to_string_lossy().to_string());

        let mut allow_rules = vec![
            "mcp(codex-computer-use/*)".to_string(),
            "view_file".to_string(),
        ];
        if req.browser_use {
            allow_rules.push("browser_subagent".to_string());
        }
        let mut settings_obj = serde_json::json!({
            "allowNonWorkspaceAccess": true,
            "permissions": {
                "allow": allow_rules
            }
        });
        if !req.browser_use {
            settings_obj["permissions"]["deny"] = serde_json::json!([
                "browser_subagent",
                "open_browser_url"
            ]);
        }
        args.push("--settings".to_string());
        args.push(settings_obj.to_string());
    }

    let preview_parts: Vec<String> = std::iter::once("agy".to_string())
        .chain(args.iter().map(|a| {
            if a == &req.prompt && a.len() > 140 {
                let short: String = a.chars().take(120).collect();
                quote_preview_arg(&format!("{short}..."))
            } else {
                quote_preview_arg(a)
            }
        }))
        .collect();

    BuiltAgyInvocation {
        args,
        stdin_payload,
        temp_prompt_file,
        command_preview: preview_parts.join(" "),
    }
}

#[derive(Debug, Clone)]
pub enum ParsedNdjson {
    Init {
        conversation_id: Option<String>,
    },
    StepUpdate {
        conversation_id: Option<String>,
        step: ToolStepRecord,
        text_delta: Option<String>,
    },
    Result {
        conversation_id: Option<String>,
        status: String,
        response: String,
        error: Option<String>,
        duration_seconds: Option<f64>,
        usage: Option<TokenUsage>,
        structured_output: Option<serde_json::Value>,
    },
}

fn parse_usage(val: Option<&serde_json::Value>) -> Option<TokenUsage> {
    let u = val?;
    Some(TokenUsage {
        input_tokens: u.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0),
        output_tokens: u.get("output_tokens").and_then(|v| v.as_u64()).unwrap_or(0),
        thinking_tokens: u.get("thinking_tokens").and_then(|v| v.as_u64()).unwrap_or(0),
        cache_read_tokens: u
            .get("cache_read_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
        total_tokens: u.get("total_tokens").and_then(|v| v.as_u64()).unwrap_or(0),
    })
}

pub fn parse_ndjson_line(line: &str) -> Option<ParsedNdjson> {
    let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    let event = v.get("event").and_then(|e| e.as_str())?;
    match event {
        "init" => {
            let conv = v
                .get("conversation_id")
                .and_then(|c| c.as_str())
                .or_else(|| {
                    v.get("init")
                        .and_then(|i| i.get("conversation_id"))
                        .and_then(|c| c.as_str())
                })
                .map(ToString::to_string);
            Some(ParsedNdjson::Init {
                conversation_id: conv,
            })
        }
        "step_update" => {
            let su = v.get("step_update")?;
            let conv = su
                .get("conversation_id")
                .and_then(|c| c.as_str())
                .map(ToString::to_string);
            let step_index = su.get("step_index").and_then(|i| i.as_u64()).unwrap_or(0);
            let step_type = su
                .get("step_type")
                .and_then(|t| t.as_str())
                .unwrap_or("unknown")
                .to_string();
            let state = su
                .get("state")
                .and_then(|s| s.as_str())
                .unwrap_or("ACTIVE")
                .to_string();
            let text_delta = su
                .get("text_delta")
                .and_then(|d| d.as_str())
                .map(ToString::to_string);
            let tool_info = su.get("tool_info");
            let tool_name = su
                .get("tool_name")
                .and_then(|n| n.as_str())
                .or_else(|| tool_info.and_then(|ti| ti.get("name")).and_then(|n| n.as_str()))
                .map(ToString::to_string);
            let parameters = tool_info.and_then(|ti| ti.get("parameters")).cloned();
            let output = tool_info
                .and_then(|ti| ti.get("output"))
                .and_then(|o| {
                    o.as_str()
                        .map(ToString::to_string)
                        .or_else(|| Some(o.to_string()))
                });
            let error = tool_info.and_then(|ti| ti.get("error")).cloned();
            let subagents = su.get("subagent_info").cloned();
            let duration_seconds = su.get("duration_seconds").and_then(|d| d.as_f64());

            Some(ParsedNdjson::StepUpdate {
                conversation_id: conv,
                step: ToolStepRecord {
                    step_index,
                    step_type,
                    state,
                    tool_name,
                    parameters,
                    output,
                    error,
                    subagents,
                    duration_seconds,
                },
                text_delta,
            })
        }
        "result" => {
            let res = v.get("result").unwrap_or(&v);
            let conv = res
                .get("conversation_id")
                .and_then(|c| c.as_str())
                .map(ToString::to_string);
            let status = res
                .get("status")
                .and_then(|s| s.as_str())
                .unwrap_or("SUCCESS")
                .to_string();
            let response = res
                .get("response")
                .and_then(|r| r.as_str())
                .unwrap_or("")
                .to_string();
            let error = res
                .get("error")
                .and_then(|e| e.as_str())
                .map(ToString::to_string);
            let duration_seconds = res.get("duration_seconds").and_then(|d| d.as_f64());
            let usage = parse_usage(res.get("usage"));
            let structured_output = res.get("structured_output").cloned();

            Some(ParsedNdjson::Result {
                conversation_id: conv,
                status,
                response,
                error,
                duration_seconds,
                usage,
                structured_output,
            })
        }
        _ => None,
    }
}

async fn kill_process_tree(pid: Option<u32>) {
    #[cfg(windows)]
    if let Some(p) = pid {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &p.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_background_command(&mut cmd);
        let _ = cmd.output().await;
    }
    #[cfg(not(windows))]
    let _ = pid;
}

fn upsert_step(steps: &mut Vec<ToolStepRecord>, incoming: ToolStepRecord) {
    if let Some(existing) = steps
        .iter_mut()
        .find(|s| s.step_index == incoming.step_index && s.step_type == incoming.step_type)
    {
        *existing = incoming;
    } else {
        steps.push(incoming);
    }
}

#[tauri::command]
pub async fn send_turn_prompt(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    req: SendPromptRequest,
) -> Result<String, String> {
    {
        let active = state.active_turns.lock().await;
        if active.contains_key(&req.thread_id) {
            return Err("当前会话已有正在运行的任务，请等待完成或先点击停止。".to_string());
        }
    }

    let custom_path = state.persisted.lock().await.custom_agy_path.clone();
    let agy_bin = resolve_agy_binary(custom_path.as_deref())
        .ok_or_else(|| "未检测到 Antigravity CLI (`agy`)，请先完成安装。".to_string())?;

    let catalog = state.models_catalog.lock().await.clone();
    let sandbox_supported = {
        let guard = state.persisted.lock().await;
        !guard.sandbox_unavailable
    };
    if req.computer_use {
        let mut cu_cfg = state.persisted.lock().await.computer_use.clone();
        cu_cfg.enabled = true;
        let _ = crate::computer_use::sync_agy_mcp_config(&cu_cfg);
    }
    let invocation = build_agy_invocation(&req, &catalog, sandbox_supported);
    let user_msg_id = Uuid::new_v4().to_string();
    let assistant_msg_id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();

    // Persist user message + pending assistant placeholder immediately
    {
        let mut guard = state.persisted.lock().await;
        if let Some(thread) = guard.threads.iter_mut().find(|t| t.id == req.thread_id) {
            thread.model = req.model.clone();
            thread.effort = req.effort.clone();
            thread.mode = req.mode.clone();
            thread.sandbox = req.sandbox;
            thread.computer_use = req.computer_use;
            thread.json_schema = req.json_schema.clone();
            thread.updated_at = now.clone();
            if thread.messages.is_empty() {
                let title_preview: String = req.prompt.lines().next().unwrap_or("New Thread").chars().take(48).collect();
                if !title_preview.trim().is_empty() {
                    thread.title = title_preview;
                }
            }
            thread.messages.push(ChatMessage {
                id: user_msg_id,
                role: "user".to_string(),
                content: req.prompt.clone(),
                timestamp: now.clone(),
                steps: Vec::new(),
                status: Some("DONE".to_string()),
                error: None,
                stderr_notices: Vec::new(),
                command_preview: None,
                duration_seconds: None,
                usage: None,
                structured_output: None,
                shell_exit_code: None,
            });
            thread.messages.push(ChatMessage {
                id: assistant_msg_id.clone(),
                role: "assistant".to_string(),
                content: String::new(),
                timestamp: now,
                steps: Vec::new(),
                status: Some("RUNNING".to_string()),
                error: None,
                stderr_notices: Vec::new(),
                command_preview: Some(invocation.command_preview.clone()),
                duration_seconds: None,
                usage: None,
                structured_output: None,
                shell_exit_code: None,
            });
            let _ = save_state_to_disk(&app, &guard);
        }
    }

    let _ = app.emit(
        "agy://turn-event",
        TurnEvent {
            thread_id: req.thread_id.clone(),
            message_id: assistant_msg_id.clone(),
            kind: "command".to_string(),
            command_preview: Some(invocation.command_preview.clone()),
            raw_line: None,
            conversation_id: None,
            step: None,
            text_delta: None,
            stderr_line: None,
            status: Some("RUNNING".to_string()),
            response: None,
            error: None,
            duration_seconds: None,
            usage: None,
            structured_output: None,
        },
    );

    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
    {
        let mut active = state.active_turns.lock().await;
        active.insert(req.thread_id.clone(), cancel_tx);
    }

    let app_clone = app.clone();
    let thread_id = req.thread_id.clone();
    let workspace_path = req.workspace_path.clone();
    let msg_id_clone = assistant_msg_id.clone();

    tokio::spawn(async move {
        let mut cmd = Command::new(&agy_bin);
        cmd.args(&invocation.args)
            .current_dir(&workspace_path)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if invocation.stdin_payload.is_some() {
            cmd.stdin(Stdio::piped());
        } else {
            cmd.stdin(Stdio::null());
        }
        configure_background_command(&mut cmd);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                let err_msg = format!("无法启动官方 agy 进程: {err}");
                finalize_turn_in_state(
                    &app_clone,
                    &thread_id,
                    &msg_id_clone,
                    None,
                    "ERROR".to_string(),
                    String::new(),
                    Some(err_msg.clone()),
                    Vec::new(),
                    Vec::new(),
                    None,
                    None,
                    None,
                )
                .await;
                let _ = app_clone.emit(
                    "agy://turn-event",
                    TurnEvent {
                        thread_id: thread_id.clone(),
                        message_id: msg_id_clone.clone(),
                        kind: "done".to_string(),
                        command_preview: None,
                        raw_line: None,
                        conversation_id: None,
                        step: None,
                        text_delta: None,
                        stderr_line: None,
                        status: Some("ERROR".to_string()),
                        response: None,
                        error: Some(err_msg),
                        duration_seconds: None,
                        usage: None,
                        structured_output: None,
                    },
                );
                if let Some(tmp) = invocation.temp_prompt_file {
                    let _ = tokio::fs::remove_file(tmp).await;
                }
                return;
            }
        };

        if let Some(payload) = invocation.stdin_payload {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(payload.as_bytes()).await;
                let _ = stdin.shutdown().await;
            }
        }

        let pid = child.id();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<(bool, String)>();

        if let Some(out) = stdout {
            let tx_out = tx.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(out).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let _ = tx_out.send((true, line));
                }
            });
        }
        if let Some(err) = stderr {
            let tx_err = tx.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(err).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let _ = tx_err.send((false, line));
                }
            });
        }
        drop(tx);

        let mut acc_text = String::new();
        let mut steps: Vec<ToolStepRecord> = Vec::new();
        let mut stderr_notices: Vec<String> = Vec::new();
        let mut captured_conv_id: Option<String> = None;
        let mut final_status = "SUCCESS".to_string();
        let mut final_error: Option<String> = None;
        let mut final_duration: Option<f64> = None;
        let mut final_usage: Option<TokenUsage> = None;
        let mut final_structured: Option<serde_json::Value> = None;
        let mut canceled = false;

        loop {
            tokio::select! {
                _ = &mut cancel_rx => {
                    canceled = true;
                    kill_process_tree(pid).await;
                    let _ = child.kill().await;
                    final_status = "CANCELED".to_string();
                    final_error = Some("用户手动停止了当前响应".to_string());
                    break;
                }
                maybe_line = rx.recv() => {
                    let Some((is_stdout, line)) = maybe_line else {
                        break;
                    };
                    if line.trim().is_empty() {
                        continue;
                    }
                    if !is_stdout {
                        if line.contains("--mode auto is not available")
                            || line.contains("sandboxing on Windows requires")
                            || line.contains("process security environments are not supported")
                        {
                            mark_sandbox_unavailable(&app_clone).await;
                            continue;
                        }
                        stderr_notices.push(line.clone());
                        let _ = app_clone.emit(
                            "agy://turn-event",
                            TurnEvent {
                                thread_id: thread_id.clone(),
                                message_id: msg_id_clone.clone(),
                                kind: "stderr".to_string(),
                                command_preview: None,
                                raw_line: Some(line.clone()),
                                conversation_id: None,
                                step: None,
                                text_delta: None,
                                stderr_line: Some(line),
                                status: None,
                                response: None,
                                error: None,
                                duration_seconds: None,
                                usage: None,
                                structured_output: None,
                            },
                        );
                        continue;
                    }

                    let _ = app_clone.emit(
                        "agy://turn-event",
                        TurnEvent {
                            thread_id: thread_id.clone(),
                            message_id: msg_id_clone.clone(),
                            kind: "raw".to_string(),
                            command_preview: None,
                            raw_line: Some(line.clone()),
                            conversation_id: None,
                            step: None,
                            text_delta: None,
                            stderr_line: None,
                            status: None,
                            response: None,
                            error: None,
                            duration_seconds: None,
                            usage: None,
                            structured_output: None,
                        },
                    );

                    if let Some(parsed) = parse_ndjson_line(&line) {
                        match parsed {
                            ParsedNdjson::Init { conversation_id } => {
                                if let Some(cid) = conversation_id {
                                    captured_conv_id = Some(cid.clone());
                                    persist_conversation_id(&app_clone, &thread_id, &cid).await;
                                    let _ = app_clone.emit(
                                        "agy://turn-event",
                                        TurnEvent {
                                            thread_id: thread_id.clone(),
                                            message_id: msg_id_clone.clone(),
                                            kind: "init".to_string(),
                                            command_preview: None,
                                            raw_line: None,
                                            conversation_id: Some(cid),
                                            step: None,
                                            text_delta: None,
                                            stderr_line: None,
                                            status: None,
                                            response: None,
                                            error: None,
                                            duration_seconds: None,
                                            usage: None,
                                            structured_output: None,
                                        },
                                    );
                                }
                            }
                            ParsedNdjson::StepUpdate { conversation_id, step, text_delta } => {
                                if captured_conv_id.is_none() {
                                    if let Some(cid) = conversation_id {
                                        captured_conv_id = Some(cid.clone());
                                        persist_conversation_id(&app_clone, &thread_id, &cid).await;
                                    }
                                }
                                if let Some(ref delta) = text_delta {
                                    if step.step_type == "agent_response" {
                                        acc_text.push_str(delta);
                                        let _ = app_clone.emit(
                                            "agy://turn-event",
                                            TurnEvent {
                                                thread_id: thread_id.clone(),
                                                message_id: msg_id_clone.clone(),
                                                kind: "delta".to_string(),
                                                command_preview: None,
                                                raw_line: None,
                                                conversation_id: None,
                                                step: None,
                                                text_delta: Some(delta.clone()),
                                                stderr_line: None,
                                                status: None,
                                                response: None,
                                                error: None,
                                                duration_seconds: None,
                                                usage: None,
                                                structured_output: None,
                                            },
                                        );
                                    }
                                }
                                if step.step_type != "user_input" && step.step_type != "agent_response" {
                                    upsert_step(&mut steps, step.clone());
                                    let _ = app_clone.emit(
                                        "agy://turn-event",
                                        TurnEvent {
                                            thread_id: thread_id.clone(),
                                            message_id: msg_id_clone.clone(),
                                            kind: "step".to_string(),
                                            command_preview: None,
                                            raw_line: None,
                                            conversation_id: None,
                                            step: Some(step),
                                            text_delta: None,
                                            stderr_line: None,
                                            status: None,
                                            response: None,
                                            error: None,
                                            duration_seconds: None,
                                            usage: None,
                                            structured_output: None,
                                        },
                                    );
                                }
                            }
                            ParsedNdjson::Result {
                                conversation_id,
                                status,
                                response,
                                error,
                                duration_seconds,
                                usage,
                                structured_output,
                            } => {
                                if let Some(cid) = conversation_id {
                                    captured_conv_id = Some(cid.clone());
                                }
                                final_status = status;
                                if !response.is_empty() {
                                    acc_text = response;
                                }
                                final_error = error;
                                final_duration = duration_seconds;
                                final_usage = usage;
                                final_structured = structured_output;
                            }
                        }
                    } else {
                        // Fallback if agy outputs plain text on stdout
                        if !acc_text.is_empty() {
                            acc_text.push('\n');
                        }
                        acc_text.push_str(&line);
                        let _ = app_clone.emit(
                            "agy://turn-event",
                            TurnEvent {
                                thread_id: thread_id.clone(),
                                message_id: msg_id_clone.clone(),
                                kind: "delta".to_string(),
                                command_preview: None,
                                raw_line: None,
                                conversation_id: None,
                                step: None,
                                text_delta: Some(format!("{line}\n")),
                                stderr_line: None,
                                status: None,
                                response: None,
                                error: None,
                                duration_seconds: None,
                                usage: None,
                                structured_output: None,
                            },
                        );
                    }
                }
            }
        }

        if !canceled {
            let exit_status = child.wait().await;
            if let Ok(st) = exit_status {
                if !st.success() && final_status == "SUCCESS" && final_error.is_none() && acc_text.is_empty() {
                    final_status = "ERROR".to_string();
                    final_error = Some(format!(
                        "agy 进程退出异常 (code: {:?})。{}",
                        st.code(),
                        stderr_notices.join("\n")
                    ));
                }
            }
        }

        if let Some(tmp) = invocation.temp_prompt_file {
            let _ = tokio::fs::remove_file(tmp).await;
        }

        finalize_turn_in_state(
            &app_clone,
            &thread_id,
            &msg_id_clone,
            captured_conv_id.clone(),
            final_status.clone(),
            acc_text.clone(),
            final_error.clone(),
            steps,
            stderr_notices,
            final_duration,
            final_usage.clone(),
            final_structured.clone(),
        )
        .await;

        let _ = app_clone.emit(
            "agy://turn-event",
            TurnEvent {
                thread_id,
                message_id: msg_id_clone,
                kind: "done".to_string(),
                command_preview: None,
                raw_line: None,
                conversation_id: captured_conv_id,
                step: None,
                text_delta: None,
                stderr_line: None,
                status: Some(final_status),
                response: Some(acc_text),
                error: final_error,
                duration_seconds: final_duration,
                usage: final_usage,
                structured_output: final_structured,
            },
        );
    });

    Ok(assistant_msg_id)
}

async fn mark_sandbox_unavailable(app: &AppHandle) {
    use tauri::Manager;
    let state = app.state::<AppState>();
    let mut guard = state.persisted.lock().await;
    if !guard.sandbox_unavailable {
        guard.sandbox_unavailable = true;
        let _ = save_state_to_disk(app, &guard);
    }
}

async fn persist_conversation_id(app: &AppHandle, thread_id: &str, conversation_id: &str) {
    use tauri::Manager;
    let state = app.state::<AppState>();
    let mut guard = state.persisted.lock().await;
    if let Some(thread) = guard.threads.iter_mut().find(|t| t.id == thread_id) {
        if !conversation_id.trim().is_empty() {
            thread.agy_conversation_id = Some(conversation_id.to_string());
            let _ = save_state_to_disk(app, &guard);
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn finalize_turn_in_state(
    app: &AppHandle,
    thread_id: &str,
    message_id: &str,
    conversation_id: Option<String>,
    status: String,
    content: String,
    error: Option<String>,
    steps: Vec<ToolStepRecord>,
    stderr_notices: Vec<String>,
    duration_seconds: Option<f64>,
    usage: Option<TokenUsage>,
    structured_output: Option<serde_json::Value>,
) {
    use tauri::Manager;
    let state = app.state::<AppState>();
    {
        let mut active = state.active_turns.lock().await;
        active.remove(thread_id);
    }

    let mut guard = state.persisted.lock().await;
    if let Some(thread) = guard.threads.iter_mut().find(|t| t.id == thread_id) {
        if let Some(cid) = conversation_id.filter(|c| !c.trim().is_empty()) {
            thread.agy_conversation_id = Some(cid);
        }
        thread.updated_at = Utc::now().to_rfc3339();
        if let Some(ref u) = usage {
            thread.total_usage = u.clone();
        }
        if let Some(msg) = thread.messages.iter_mut().find(|m| m.id == message_id) {
            msg.content = content;
            msg.status = Some(status);
            msg.error = error;
            msg.steps = steps;
            msg.stderr_notices = stderr_notices;
            msg.duration_seconds = duration_seconds;
            msg.usage = usage;
            msg.structured_output = structured_output;
        }
        let _ = save_state_to_disk(app, &guard);
    }
}

#[tauri::command]
pub async fn stop_turn(
    state: tauri::State<'_, AppState>,
    thread_id: String,
) -> Result<bool, String> {
    let mut active = state.active_turns.lock().await;
    if let Some(tx) = active.remove(&thread_id) {
        let _ = tx.send(());
        Ok(true)
    } else {
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_flags_for_codex_modes() {
        let catalog = crate::cli_manager::default_fallback_model_families();
        let base_req = SendPromptRequest {
            thread_id: "t1".into(),
            workspace_path: "C:/repo".into(),
            prompt: "Fix tests".into(),
            model: "gemini-4-neon-high".into(),
            effort: "xhigh".into(),
            mode: "auto".into(),
            sandbox: true,
            agent: None,
            extra_dirs: vec!["C:/shared".into()],
            json_schema: None,
            conversation_id: Some("conv-123".into()),
            computer_use: false,
            browser_use: true,
        };

        // Combined variant slug + different effort resolves to exact non-conflicting variant slug without --effort
        let inv = build_agy_invocation(&base_req, &catalog, true);
        assert!(inv.args.contains(&"-p".to_string()));
        assert!(inv.args.contains(&"stream-json".to_string()));
        assert!(inv.args.contains(&"--mode".to_string()));
        assert!(inv.args.contains(&"auto".to_string()));
        assert!(inv.args.contains(&"--sandbox".to_string()));
        assert!(inv.args.contains(&"--model".to_string()));
        assert!(inv.args.contains(&"gemini-4-neon-xhigh".to_string()));
        assert!(!inv.args.contains(&"--effort".to_string()));
        assert!(inv.args.contains(&"--add-dir".to_string()));
        assert!(inv.args.contains(&"--conversation".to_string()));
        assert!(inv.args.contains(&"conv-123".to_string()));

        // When OS sandbox is unsupported, auto falls back to accept-edits without --sandbox
        let nosb_inv = build_agy_invocation(&base_req, &catalog, false);
        assert!(nosb_inv.args.contains(&"accept-edits".to_string()));
        assert!(!nosb_inv.args.contains(&"auto".to_string()));
        assert!(!nosb_inv.args.contains(&"--sandbox".to_string()));

        // Exceeding family ceiling (`max` on gemini-4-neon) clamps cleanly to `xhigh`
        let max_req = SendPromptRequest {
            effort: "max".into(),
            ..base_req.clone()
        };
        let max_inv = build_agy_invocation(&max_req, &catalog, true);
        assert!(max_inv.args.contains(&"gemini-4-neon-xhigh".to_string()));
        assert!(!max_inv.args.contains(&"--effort".to_string()));

        // `xhigh` on gemini-4-carbon clamps to `high`
        let carbon_req = SendPromptRequest {
            model: "gemini-4-carbon".into(),
            effort: "xhigh".into(),
            ..base_req.clone()
        };
        let carbon_inv = build_agy_invocation(&carbon_req, &catalog, true);
        assert!(carbon_inv.args.contains(&"gemini-4-carbon-high".to_string()));
        assert!(!carbon_inv.args.contains(&"--effort".to_string()));

        // Orchestrator omits --effort entirely
        let orch_req = SendPromptRequest {
            model: "gemini-pro-orchestrator".into(),
            effort: "high".into(),
            ..base_req.clone()
        };
        let orch_inv = build_agy_invocation(&orch_req, &catalog, true);
        assert!(orch_inv.args.contains(&"gemini-pro-orchestrator".to_string()));
        assert!(!orch_inv.args.contains(&"--effort".to_string()));

        // Empty model + effort passes --effort without --model
        let default_model_req = SendPromptRequest {
            model: "".into(),
            effort: "high".into(),
            ..base_req.clone()
        };
        let def_inv = build_agy_invocation(&default_model_req, &catalog, true);
        assert!(!def_inv.args.contains(&"--model".to_string()));
        assert!(def_inv.args.contains(&"--effort".to_string()));
        assert!(def_inv.args.contains(&"high".to_string()));

        let bypass_req = SendPromptRequest {
            mode: "full-bypass".into(),
            sandbox: false,
            ..base_req.clone()
        };
        let bypass_inv = build_agy_invocation(&bypass_req, &catalog, true);
        assert!(bypass_inv
            .args
            .contains(&"--dangerously-skip-permissions".to_string()));

        let cu_req = SendPromptRequest {
            computer_use: true,
            browser_use: false,
            ..base_req
        };
        let cu_inv = build_agy_invocation(&cu_req, &catalog, true);
        assert!(cu_inv.args.contains(&"--settings".to_string()));
        let settings_str = cu_inv
            .args
            .iter()
            .find(|a| a.contains("codex-computer-use"))
            .unwrap();
        assert!(settings_str.contains("browser_subagent"));
    }

    #[test]
    fn parses_official_ndjson_events() {
        let init_line = r#"{"event":"init","conversation_id":"c3b66b04-872b-4fbe-a3a4-058a026ef20a","init":{"cwd":"/repo","permission_mode":"request-review"}}"#;
        match parse_ndjson_line(init_line) {
            Some(ParsedNdjson::Init { conversation_id }) => {
                assert_eq!(
                    conversation_id.as_deref(),
                    Some("c3b66b04-872b-4fbe-a3a4-058a026ef20a")
                );
            }
            _ => panic!("expected Init"),
        }

        let tool_line = r#"{"event":"step_update","step_update":{"conversation_id":"c3","step_index":4,"state":"DONE","step_type":"tool","tool_name":"run_command","duration_seconds":0.07,"tool_info":{"name":"run_command","parameters":{"CommandLine":"echo hi"},"output":"hi\r\n"}}}"#;
        match parse_ndjson_line(tool_line) {
            Some(ParsedNdjson::StepUpdate { step, .. }) => {
                assert_eq!(step.step_index, 4);
                assert_eq!(step.tool_name.as_deref(), Some("run_command"));
                assert_eq!(step.output.as_deref(), Some("hi\r\n"));
            }
            _ => panic!("expected StepUpdate"),
        }

        let res_line = r#"{"event":"result","result":{"conversation_id":"c3","status":"SUCCESS","response":"Done","duration_seconds":2.5,"usage":{"input_tokens":100,"output_tokens":20,"thinking_tokens":5,"cache_read_tokens":50,"total_tokens":120}}}"#;
        match parse_ndjson_line(res_line) {
            Some(ParsedNdjson::Result {
                status,
                response,
                usage,
                ..
            }) => {
                assert_eq!(status, "SUCCESS");
                assert_eq!(response, "Done");
                assert_eq!(usage.unwrap().total_tokens, 120);
            }
            _ => panic!("expected Result"),
        }
    }
}
