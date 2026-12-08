mod agent_runner;
mod cli_manager;
mod computer_use;
mod state;
mod updater;
mod workspace_git;

use state::{load_state_from_disk, AppState};
use tauri::Manager;

pub fn run_computer_use_mcp_stdio() {
    computer_use::run_mcp_stdio_server();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let initial = load_state_from_disk(app.handle());
            let _ = computer_use::sync_agy_mcp_config(&initial.computer_use);
            app.manage(AppState::new(initial));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            state::load_persisted_state,
            state::save_persisted_state,
            cli_manager::check_cli_status,
            cli_manager::install_agy_cli,
            cli_manager::launch_agy_interactive_terminal,
            cli_manager::list_agy_models,
            cli_manager::get_agy_usage,
            cli_manager::update_agy_cli,
            cli_manager::run_agy_subcommand,
            agent_runner::send_turn_prompt,
            agent_runner::stop_turn,
            workspace_git::list_workspace_files,
            workspace_git::get_git_status,
            workspace_git::get_git_diff,
            workspace_git::git_stage_files,
            workspace_git::git_discard_file,
            workspace_git::git_commit_changes,
            workspace_git::list_git_worktrees,
            workspace_git::create_git_worktree,
            workspace_git::read_agents_md,
            workspace_git::write_agents_md,
            workspace_git::run_workspace_shell,
            updater::get_app_version_info,
            updater::check_app_update,
            updater::download_and_install_update,
            computer_use::save_computer_use_config,
            computer_use::test_computer_use_screenshot,
            computer_use::read_image_data_url,
            computer_use::open_in_external_app,
            computer_use::list_workspace_skills,
            computer_use::save_workspace_skill,
            computer_use::delete_workspace_skill,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CodexAgy application");
}
