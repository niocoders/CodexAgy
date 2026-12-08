export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
}

export interface ToolStepRecord {
  stepIndex: number;
  stepType: string;
  state: string;
  toolName?: string | null;
  parameters?: Record<string, unknown> | null;
  output?: string | null;
  error?: Record<string, unknown> | null;
  subagents?: Record<string, unknown> | null;
  durationSeconds?: number | null;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "shell" | "system";
  content: string;
  timestamp: string;
  steps: ToolStepRecord[];
  status?: string | null;
  error?: string | null;
  stderrNotices: string[];
  commandPreview?: string | null;
  durationSeconds?: number | null;
  usage?: TokenUsage | null;
  structuredOutput?: unknown;
  shellExitCode?: number | null;
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  extraDirs: string[];
  createdAt: string;
}

export interface ComputerUseConfig {
  enabled: boolean;
  desktopControl: boolean;
  browserUse: boolean;
  accessMode: "any" | "allowlist";
  allowedApps: string[];
}

export interface AutomationRecord {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  intervalMinutes: number;
  enabled: boolean;
  lastRunAt?: string | null;
  lastResultSummary?: string | null;
}

export interface ThreadRecord {
  id: string;
  projectId: string;
  workspacePath: string;
  isWorktree: boolean;
  pinned?: boolean;
  computerUse?: boolean;
  title: string;
  agyConversationId?: string | null;
  model: string;
  effort: string;
  mode: string;
  sandbox: boolean;
  jsonSchema?: string | null;
  messages: ChatMessage[];
  totalUsage: TokenUsage;
  updatedAt: string;
}

export interface PersistedState {
  customAgyPath?: string | null;
  resolvedAgyPath?: string | null;
  defaultModel: string;
  defaultEffort: string;
  defaultMode: string;
  defaultSandbox: boolean;
  theme: "dark" | "light";
  language?: "auto" | "zh" | "en";
  defaultUseWorktree?: boolean;
  defaultJsonSchema?: string | null;
  updateRepo?: string;
  preferredEditor?: string;
  computerUse?: ComputerUseConfig;
  automations?: AutomationRecord[];
  projects: ProjectRecord[];
  threads: ThreadRecord[];
}

export interface AppVersionInfo {
  currentVersion: string;
  defaultRepo: string;
  platform: string;
  arch: string;
}

export interface UpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  notes: string;
  releaseUrl: string;
  publishedAt: string;
  assetName?: string | null;
  assetUrl?: string | null;
  assetSize: number;
  repo: string;
}

export interface UpdateProgressEvent {
  phase: string;
  downloaded: number;
  total: number;
  percent: number;
  message: string;
}

export interface CliStatus {
  installed: boolean;
  binaryPath?: string | null;
  version?: string | null;
  authenticated: boolean;
  authHint: string;
  usageSummary?: Record<string, unknown> | null;
  installing: boolean;
  platform: string;
}

export interface InstallLogEvent {
  line: string;
  stream: string;
  done: boolean;
  success: boolean;
  binaryPath?: string | null;
}

export interface CommandOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface SendPromptRequest {
  threadId: string;
  workspacePath: string;
  prompt: string;
  model: string;
  effort: string;
  mode: string;
  sandbox: boolean;
  agent?: string | null;
  extraDirs: string[];
  jsonSchema?: string | null;
  conversationId?: string | null;
  computerUse?: boolean;
  browserUse?: boolean;
}

export interface TurnEvent {
  threadId: string;
  messageId: string;
  kind: "command" | "raw" | "init" | "step" | "delta" | "stderr" | "result" | "done";
  commandPreview?: string | null;
  rawLine?: string | null;
  conversationId?: string | null;
  step?: ToolStepRecord | null;
  textDelta?: string | null;
  stderrLine?: string | null;
  status?: string | null;
  response?: string | null;
  error?: string | null;
  durationSeconds?: number | null;
  usage?: TokenUsage | null;
  structuredOutput?: unknown;
}

export interface GitChangedFile {
  path: string;
  statusCode: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
}

export interface GitStatusSummary {
  isRepo: boolean;
  branch: string;
  aheadBehind: string;
  files: GitChangedFile[];
}

export interface GitWorktreeInfo {
  path: string;
  branch: string;
  head: string;
}

export interface ShellExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export interface ScreenPreviewPayload {
  dataUrl: string;
  savedPath: string;
  screenWidth: number;
  screenHeight: number;
  imageWidth: number;
  imageHeight: number;
  windowCount: number;
  foregroundWindow: string;
}

export interface WorkspaceSkillInfo {
  name: string;
  description: string;
  body: string;
  path: string;
}

export type ExecutionMode = "auto" | "accept-edits" | "default" | "plan" | "full-bypass";

export const EXECUTION_MODES: { value: ExecutionMode; label: string; short: string; desc: string }[] = [
  { value: "auto", label: "Auto (Sandboxed)", short: "Auto", desc: "自动批准工作区改动与沙盒命令（对标 Codex Full-Auto）" },
  { value: "accept-edits", label: "Accept edits", short: "Accept edits", desc: "自动批准文件编辑，命令执行需确认" },
  { value: "default", label: "Ask permissions", short: "Ask", desc: "默认模式：编辑与命令均需要批准" },
  { value: "plan", label: "Plan mode", short: "Plan", desc: "只读规划模式，仅分析与制定方案" },
  { value: "full-bypass", label: "Full access", short: "Full access", desc: "对应 --dangerously-skip-permissions（谨慎使用）" },
];

export interface AgyModelFamily {
  id: string;
  label: string;
  supportedEfforts: string[];
  defaultEffort: string;
  variants: Record<string, string>;
}

const EFFORT_SUFFIXES = ["low", "medium", "high", "xhigh", "max"] as const;

export function stripEffortSuffix(model: string): {
  base: string;
  effort: string | null;
} {
  const trimmed = model.trim();
  for (const ef of EFFORT_SUFFIXES) {
    const suffix = `-${ef}`;
    if (trimmed.endsWith(suffix) && trimmed.length > suffix.length) {
      return { base: trimmed.slice(0, -suffix.length), effort: ef };
    }
  }
  return { base: trimmed, effort: null };
}

export const EFFORT_LEVELS = [
  { value: "", label: "Default" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra High" },
  { value: "max", label: "Max" },
];

export const DEFAULT_COMPUTER_USE_CONFIG: ComputerUseConfig = {
  enabled: false,
  desktopControl: true,
  browserUse: true,
  accessMode: "any",
  allowedApps: ["notepad.exe", "chrome.exe", "msedge.exe", "code.exe", "explorer.exe"],
};
