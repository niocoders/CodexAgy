import { invoke } from "@tauri-apps/api/core";
import type {
  AgyModelFamily,
  AppVersionInfo,
  CliStatus,
  CommandOutput,
  GitStatusSummary,
  GitWorktreeInfo,
  PersistedState,
  SendPromptRequest,
  ShellExecResult,
  UpdateInfo,
} from "./types";

export const api = {
  loadPersistedState: () => invoke<PersistedState>("load_persisted_state"),
  savePersistedState: (newState: PersistedState) =>
    invoke<PersistedState>("save_persisted_state", { newState }),

  checkCliStatus: (customPath?: string) =>
    invoke<CliStatus>("check_cli_status", { customPath: customPath ?? null }),
  installAgyCli: () => invoke<CliStatus>("install_agy_cli"),
  launchAgyInteractiveTerminal: (cwd?: string) =>
    invoke<string>("launch_agy_interactive_terminal", { cwd: cwd ?? null }),
  listAgyModels: () => invoke<AgyModelFamily[]>("list_agy_models"),
  getAgyUsage: () => invoke<Record<string, unknown>>("get_agy_usage"),
  updateAgyCli: () => invoke<CommandOutput>("update_agy_cli"),
  runAgySubcommand: (subcommand: string, args: string[], cwd?: string) =>
    invoke<CommandOutput>("run_agy_subcommand", {
      subcommand,
      args,
      cwd: cwd ?? null,
    }),

  sendTurnPrompt: (req: SendPromptRequest) =>
    invoke<string>("send_turn_prompt", { req }),
  stopTurn: (threadId: string) => invoke<boolean>("stop_turn", { threadId }),

  listWorkspaceFiles: (workspacePath: string) =>
    invoke<string[]>("list_workspace_files", { workspacePath }),
  getGitStatus: (workspacePath: string) =>
    invoke<GitStatusSummary>("get_git_status", { workspacePath }),
  getGitDiff: (workspacePath: string, filePath?: string, staged = false) =>
    invoke<string>("get_git_diff", {
      workspacePath,
      filePath: filePath ?? null,
      staged,
    }),
  gitStageFiles: (workspacePath: string, paths: string[], stage: boolean) =>
    invoke<void>("git_stage_files", { workspacePath, paths, stage }),
  gitDiscardFile: (workspacePath: string, filePath: string, statusCode: string) =>
    invoke<void>("git_discard_file", { workspacePath, filePath, statusCode }),
  gitCommitChanges: (workspacePath: string, message: string) =>
    invoke<string>("git_commit_changes", { workspacePath, message }),
  listGitWorktrees: (workspacePath: string) =>
    invoke<GitWorktreeInfo[]>("list_git_worktrees", { workspacePath }),
  createGitWorktree: (workspacePath: string, branchName: string) =>
    invoke<string>("create_git_worktree", { workspacePath, branchName }),
  readAgentsMd: (workspacePath: string) =>
    invoke<string>("read_agents_md", { workspacePath }),
  writeAgentsMd: (workspacePath: string, content: string) =>
    invoke<void>("write_agents_md", { workspacePath, content }),
  runWorkspaceShell: (workspacePath: string, command: string) =>
    invoke<ShellExecResult>("run_workspace_shell", { workspacePath, command }),

  getAppVersionInfo: () => invoke<AppVersionInfo>("get_app_version_info"),
  checkAppUpdate: (repoOverride?: string) =>
    invoke<UpdateInfo>("check_app_update", { repoOverride: repoOverride ?? null }),
  downloadAndInstallUpdate: (
    assetUrl: string,
    assetName: string,
    expectedSize: number,
    silent: boolean
  ) =>
    invoke<string>("download_and_install_update", {
      assetUrl,
      assetName,
      expectedSize,
      silent,
    }),
};
