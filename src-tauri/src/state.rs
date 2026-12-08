use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use tauri::{AppHandle, Manager};
use tokio::sync::{oneshot, Mutex};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub cache_read_tokens: u64,
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStepRecord {
    pub step_index: u64,
    pub step_type: String,
    pub state: String,
    pub tool_name: Option<String>,
    pub parameters: Option<serde_json::Value>,
    pub output: Option<String>,
    pub error: Option<serde_json::Value>,
    pub subagents: Option<serde_json::Value>,
    pub duration_seconds: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub role: String, // "user" | "assistant" | "shell" | "system"
    pub content: String,
    pub timestamp: String,
    pub steps: Vec<ToolStepRecord>,
    pub status: Option<String>,
    pub error: Option<String>,
    pub stderr_notices: Vec<String>,
    pub command_preview: Option<String>,
    pub duration_seconds: Option<f64>,
    pub usage: Option<TokenUsage>,
    pub structured_output: Option<serde_json::Value>,
    pub shell_exit_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRecord {
    pub id: String,
    pub name: String,
    pub path: String,
    pub extra_dirs: Vec<String>,
    pub created_at: String,
}

fn default_true() -> bool {
    true
}

fn default_access_mode() -> String {
    "any".to_string()
}

fn default_allowed_apps() -> Vec<String> {
    vec![
        "notepad.exe".to_string(),
        "chrome.exe".to_string(),
        "msedge.exe".to_string(),
        "code.exe".to_string(),
        "explorer.exe".to_string(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputerUseConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub desktop_control: bool,
    #[serde(default = "default_true")]
    pub browser_use: bool,
    #[serde(default = "default_access_mode")]
    pub access_mode: String, // "any" | "allowlist"
    #[serde(default = "default_allowed_apps")]
    pub allowed_apps: Vec<String>,
}

impl Default for ComputerUseConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            desktop_control: true,
            browser_use: true,
            access_mode: default_access_mode(),
            allowed_apps: default_allowed_apps(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRecord {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub prompt: String,
    pub interval_minutes: u64,
    pub enabled: bool,
    pub last_run_at: Option<String>,
    pub last_result_summary: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRecord {
    pub id: String,
    pub project_id: String,
    pub workspace_path: String,
    pub is_worktree: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub computer_use: bool,
    pub title: String,
    pub agy_conversation_id: Option<String>,
    pub model: String,
    pub effort: String,
    pub mode: String,
    pub sandbox: bool,
    pub json_schema: Option<String>,
    pub messages: Vec<ChatMessage>,
    pub total_usage: TokenUsage,
    pub updated_at: String,
}

fn default_update_repo() -> String {
    "niocoders/CodexAgy".to_string()
}

fn default_editor() -> String {
    "code".to_string()
}

fn default_language() -> String {
    "auto".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    pub custom_agy_path: Option<String>,
    pub resolved_agy_path: Option<String>,
    pub default_model: String,
    pub default_effort: String,
    pub default_mode: String,
    pub default_sandbox: bool,
    pub theme: String,
    #[serde(default = "default_language")]
    pub language: String, // "auto" | "zh" | "en"
    #[serde(default)]
    pub default_use_worktree: bool,
    #[serde(default)]
    pub default_json_schema: Option<String>,
    #[serde(default = "default_update_repo")]
    pub update_repo: String,
    #[serde(default = "default_editor")]
    pub preferred_editor: String,
    #[serde(default)]
    pub sandbox_unavailable: bool,
    #[serde(default)]
    pub computer_use: ComputerUseConfig,
    #[serde(default)]
    pub automations: Vec<AutomationRecord>,
    pub projects: Vec<ProjectRecord>,
    pub threads: Vec<ThreadRecord>,
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            custom_agy_path: None,
            resolved_agy_path: None,
            default_model: String::new(),
            default_effort: String::new(),
            default_mode: "auto".to_string(),
            default_sandbox: true,
            theme: "dark".to_string(),
            language: default_language(),
            default_use_worktree: false,
            default_json_schema: None,
            update_repo: default_update_repo(),
            preferred_editor: default_editor(),
            sandbox_unavailable: false,
            computer_use: ComputerUseConfig::default(),
            automations: Vec::new(),
            projects: Vec::new(),
            threads: Vec::new(),
        }
    }
}

pub struct AppState {
    pub persisted: Mutex<PersistedState>,
    pub installing: AtomicBool,
    pub active_turns: Mutex<HashMap<String, oneshot::Sender<()>>>,
    pub models_catalog: Mutex<Vec<crate::cli_manager::AgyModelFamily>>,
}

impl AppState {
    pub fn new(initial: PersistedState) -> Self {
        Self {
            persisted: Mutex::new(initial),
            installing: AtomicBool::new(false),
            active_turns: Mutex::new(HashMap::new()),
            models_catalog: Mutex::new(crate::cli_manager::default_fallback_model_families()),
        }
    }
}

pub fn state_file_path(app: &AppHandle) -> PathBuf {
    if let Ok(dir) = app.path().app_config_dir() {
        let _ = std::fs::create_dir_all(&dir);
        return dir.join("codex-agy-state.json");
    }
    let home = std::env::var_os("APPDATA")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = home.join("com.codex.agy");
    let _ = std::fs::create_dir_all(&dir);
    dir.join("codex-agy-state.json")
}

pub fn load_state_from_disk(app: &AppHandle) -> PersistedState {
    let path = state_file_path(app);
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<PersistedState>(&raw) {
            let (def_base, def_emb) =
                crate::cli_manager::split_model_slug_and_effort(&parsed.default_model);
            if let Some(e) = def_emb {
                parsed.default_model = def_base;
                if parsed.default_effort.trim().is_empty() {
                    parsed.default_effort = e;
                }
            }
            for thread in &mut parsed.threads {
                let (base, emb) = crate::cli_manager::split_model_slug_and_effort(&thread.model);
                if let Some(e) = emb {
                    thread.model = base;
                    if thread.effort.trim().is_empty() {
                        thread.effort = e;
                    }
                }
            }
            return parsed;
        }
    }
    PersistedState::default()
}

pub fn save_state_to_disk(app: &AppHandle, state: &PersistedState) -> Result<(), String> {
    let path = state_file_path(app);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {e}"))?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("序列化状态失败: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("保存状态失败: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn load_persisted_state(
    state: tauri::State<'_, AppState>,
) -> Result<PersistedState, String> {
    let guard = state.persisted.lock().await;
    Ok(guard.clone())
}

#[tauri::command]
pub async fn save_persisted_state(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    new_state: PersistedState,
) -> Result<PersistedState, String> {
    let mut guard = state.persisted.lock().await;
    *guard = new_state.clone();
    save_state_to_disk(&app, &guard)?;
    Ok(guard.clone())
}
