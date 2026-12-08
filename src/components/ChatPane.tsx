import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Braces,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Folder,
  GitBranch,
  GitCompare,
  Loader2,
  Monitor,
  Shield,
  Square,
  Terminal,
} from "lucide-react";
import { api } from "../api";
import {
  EFFORT_LEVELS,
  EXECUTION_MODES,
  stripEffortSuffix,
  type AgyModelFamily,
  type CliStatus,
  type ExecutionMode,
  type ProjectRecord,
  type ThreadRecord,
} from "../types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { ToolStepCard } from "./ToolStepCard";

interface Props {
  projects: ProjectRecord[];
  selectedProjectId: string | null;
  thread: ThreadRecord | null;
  cliStatus: CliStatus | null;
  models: AgyModelFamily[];
  workspaceFiles: string[];
  isRunning: boolean;
  drawerOpen: boolean;
  dirtyFileCount: number;
  computerUseGlobalEnabled: boolean;
  defaultMode: ExecutionMode;
  defaultModel: string;
  defaultEffort: string;
  defaultSandbox: boolean;
  onSelectProjectForHome: (projectId: string) => void;
  onAddProject: () => Promise<string | null>;
  onSendFromHome: (opts: {
    prompt: string;
    projectId: string | null;
    useWorktree: boolean;
    model: string;
    effort: string;
    mode: ExecutionMode;
    sandbox: boolean;
    computerUse: boolean;
    jsonSchema: string | null;
  }) => void;
  onSendPrompt: (
    prompt: string,
    opts: {
      model: string;
      effort: string;
      mode: ExecutionMode;
      sandbox: boolean;
      computerUse: boolean;
      jsonSchema: string | null;
    }
  ) => void;
  onStopTurn: () => void;
  onUpdateThreadConfig: (patch: Partial<ThreadRecord>) => void;
  onToggleDrawer: () => void;
  onLaunchTui: () => void;
  onLaunchLogin: () => void;
  onRefreshStatus: () => void;
}

const SLASH_COMMANDS = [
  {
    cmd: "/review",
    desc: "对当前 Git 改动执行代码审查",
    expand: "请审查当前工作区的 Git 改动与未提交代码，找出潜在 Bug、边界条件与安全隐患。",
  },
  { cmd: "/plan ", desc: "制定分步实施方案 (/plan)", expand: null },
  { cmd: "/boost ", desc: "开启深度多角度推理 (/boost)", expand: null },
  { cmd: "/goal ", desc: "设定自主完成目标 (/goal)", expand: null },
  { cmd: "/compact", desc: "压缩当前对话上下文 (/compact)", expand: null },
  { cmd: "/learn ", desc: "沉淀项目规则或技能 (/learn)", expand: null },
];

const ContextRing: React.FC<{ tokens: number }> = ({ tokens }) => {
  const max = 258_000;
  const pct = Math.min(1, tokens / max);
  const r = 7;
  const c = 2 * Math.PI * r;
  const dash = c * (1 - pct);
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        fontSize: 11.5,
        color: "var(--text-muted)",
        padding: "3px 7px",
        borderRadius: 6,
      }}
      title={`上下文用量: ${tokens.toLocaleString()} / 258,000 tokens`}
    >
      <svg width="18" height="18" viewBox="0 0 18 18">
        <circle cx="9" cy="9" r={r} fill="none" stroke="var(--border-strong)" strokeWidth="2" />
        <circle
          cx="9"
          cy="9"
          r={r}
          fill="none"
          stroke={pct > 0.8 ? "var(--warn)" : "var(--accent)"}
          strokeWidth="2"
          strokeDasharray={c}
          strokeDashoffset={dash}
          transform="rotate(-90 9 9)"
        />
      </svg>
      <span>{tokens > 0 ? `${Math.round(tokens / 1000)}k` : "0k"}</span>
    </div>
  );
};

export const ChatPane: React.FC<Props> = ({
  projects,
  selectedProjectId,
  thread,
  cliStatus,
  models,
  workspaceFiles,
  isRunning,
  drawerOpen,
  dirtyFileCount,
  computerUseGlobalEnabled,
  defaultMode,
  defaultModel,
  defaultEffort,
  defaultSandbox,
  onSelectProjectForHome,
  onAddProject,
  onSendFromHome,
  onSendPrompt,
  onStopTurn,
  onUpdateThreadConfig,
  onToggleDrawer,
  onLaunchTui,
  onLaunchLogin,
  onRefreshStatus,
}) => {
  const [input, setInput] = useState("");
  const [homeUseWorktree, setHomeUseWorktree] = useState(false);
  const [homeComputerUse, setHomeComputerUse] = useState(computerUseGlobalEnabled);
  const [homeMode, setHomeMode] = useState<ExecutionMode>(defaultMode);
  const [homeModel, setHomeModel] = useState(defaultModel || models[0]?.id || "");
  const [homeEffort, setHomeEffort] = useState(defaultEffort);
  const [homeSandbox, setHomeSandbox] = useState(defaultSandbox);

  const [openMenu, setOpenMenu] = useState(false);
  const [showSchemaModal, setShowSchemaModal] = useState(false);
  const [schemaDraft, setSchemaDraft] = useState("");
  const [copiedConv, setCopiedConv] = useState(false);
  const [selectedAcIdx, setSelectedAcIdx] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const isHomeScreen = !thread || thread.messages.length === 0;

  useEffect(() => {
    setHomeComputerUse(computerUseGlobalEnabled);
  }, [computerUseGlobalEnabled]);

  useEffect(() => {
    if (!homeModel && models[0]) {
      setHomeModel(models[0].id);
    }
  }, [models, homeModel]);

  const rawModel = thread ? thread.model : homeModel;
  const { base: normalizedModel, effort: legacyEffort } = stripEffortSuffix(rawModel);
  const selectedFamily = useMemo(
    () => models.find((m) => m.id === normalizedModel || m.id === rawModel) ?? null,
    [models, normalizedModel, rawModel]
  );
  const model = selectedFamily ? selectedFamily.id : rawModel;
  const rawEffort = (thread ? thread.effort : homeEffort) ?? legacyEffort ?? "";
  const effort =
    selectedFamily && selectedFamily.supportedEfforts.length === 0
      ? ""
      : selectedFamily && rawEffort && !selectedFamily.supportedEfforts.includes(rawEffort)
        ? selectedFamily.defaultEffort
        : rawEffort;

  const mode = thread ? ((thread.mode as ExecutionMode) || "auto") : homeMode;
  const sandbox = thread ? thread.sandbox : homeSandbox;
  const computerUse = thread ? Boolean(thread.computerUse) : homeComputerUse;
  const jsonSchema = thread?.jsonSchema ?? null;

  const availableEfforts = useMemo(() => {
    if (!selectedFamily) return EFFORT_LEVELS;
    if (selectedFamily.supportedEfforts.length === 0) return [];
    return [
      { value: "", label: `Effort: ${selectedFamily.defaultEffort || "auto"}` },
      ...EFFORT_LEVELS.filter(
        (ef) => ef.value !== "" && selectedFamily.supportedEfforts.includes(ef.value)
      ),
    ];
  }, [selectedFamily]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.id, thread?.messages.length, thread?.messages[thread.messages.length - 1]?.content]);

  useEffect(() => {
    setSchemaDraft(thread?.jsonSchema ?? "");
  }, [thread?.id, thread?.jsonSchema]);

  const atMatch = useMemo(() => {
    const m = input.match(/(?:^|\s)@([^\s]*)$/);
    return m ? m[1] : null;
  }, [input]);

  const slashMatch = useMemo(() => {
    if (!input.startsWith("/") || input.includes("\n") || input.includes(" ")) return null;
    return input.toLowerCase();
  }, [input]);

  const acItems = useMemo(() => {
    if (atMatch !== null) {
      const q = atMatch.toLowerCase();
      return workspaceFiles
        .filter((f) => f.toLowerCase().includes(q))
        .slice(0, 12)
        .map((f) => ({ kind: "file" as const, label: f, desc: "工作区文件" }));
    }
    if (slashMatch !== null) {
      return SLASH_COMMANDS.filter((s) => s.cmd.toLowerCase().startsWith(slashMatch)).map((s) => ({
        kind: "slash" as const,
        label: s.cmd,
        desc: s.desc,
        expand: s.expand,
      }));
    }
    return [];
  }, [atMatch, slashMatch, workspaceFiles]);

  useEffect(() => {
    setSelectedAcIdx(0);
  }, [acItems.length, atMatch, slashMatch]);

  const applyAutocomplete = (idx: number) => {
    const item = acItems[idx];
    if (!item) return;
    if (item.kind === "file") {
      setInput((prev) => prev.replace(/@[^\s]*$/, `@${item.label} `));
    } else if (item.kind === "slash") {
      setInput(item.expand ?? item.label);
    }
    textareaRef.current?.focus();
  };

  const handleSubmit = async () => {
    if (isRunning || !cliStatus?.installed) return;
    const trimmed = input.trim();
    if (!trimmed) return;

    if (thread) {
      setInput("");
      onSendPrompt(trimmed, {
        model,
        effort,
        mode,
        sandbox,
        computerUse,
        jsonSchema,
      });
      return;
    }

    let projId = selectedProjectId || projects[0]?.id || null;
    if (!projId && !trimmed.startsWith("!")) {
      // Allow starting a Computer Use or general task even without a project if user picked one or asks to pick
      if (!computerUse) {
        projId = await onAddProject();
        if (!projId) return;
      }
    }
    setInput("");
    onSendFromHome({
      prompt: trimmed,
      projectId: projId,
      useWorktree: homeUseWorktree,
      model,
      effort,
      mode,
      sandbox,
      computerUse,
      jsonSchema,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (acItems.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedAcIdx((i) => (i + 1) % acItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedAcIdx((i) => (i - 1 + acItems.length) % acItems.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        applyAutocomplete(selectedAcIdx);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const updateControl = (patch: Partial<ThreadRecord>) => {
    if (thread) {
      onUpdateThreadConfig(patch);
    } else {
      if (patch.model !== undefined) setHomeModel(patch.model);
      if (patch.effort !== undefined) setHomeEffort(patch.effort);
      if (patch.mode !== undefined) setHomeMode(patch.mode as ExecutionMode);
      if (patch.sandbox !== undefined) setHomeSandbox(patch.sandbox);
      if (patch.computerUse !== undefined) setHomeComputerUse(patch.computerUse);
    }
  };

  const renderComposerCard = (isHome: boolean) => (
    <div className="composer-box">
      {acItems.length > 0 && (
        <div className="autocomplete-popover">
          {acItems.map((item, idx) => (
            <div
              key={`${item.kind}-${item.label}`}
              className={`autocomplete-item ${idx === selectedAcIdx ? "selected" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                applyAutocomplete(idx);
              }}
            >
              <span style={{ fontFamily: "var(--font-mono)", fontWeight: 500 }}>{item.label}</span>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{item.desc}</span>
            </div>
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        className="composer-textarea"
        disabled={!cliStatus?.installed}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={
          !cliStatus?.installed
            ? "正在安装官方 Antigravity CLI..."
            : isHome
              ? "Ask Codex anything — build features, review diffs, or control your computer..."
              : "Follow up... (@file, /command, !shell, Shift+Enter newline)"
        }
      />

      <div className="composer-toolbar">
        <div className="toolbar-controls">
          {isHome && (
            <>
              <select
                className="pill-select"
                value={selectedProjectId || projects[0]?.id || "__none__"}
                onChange={async (e) => {
                  if (e.target.value === "__add__") {
                    await onAddProject();
                  } else if (e.target.value !== "__none__") {
                    onSelectProjectForHome(e.target.value);
                  }
                }}
                title="选择项目工作区"
              >
                {projects.length === 0 && <option value="__none__">选择项目文件夹...</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="__add__">+ 打开本地文件夹...</option>
              </select>

              <button
                className={`pill-toggle ${homeUseWorktree ? "active" : ""}`}
                onClick={() => setHomeUseWorktree((v) => !v)}
                title="在隔离的 Git Worktree 分支中执行任务"
              >
                <GitBranch size={12} />
                {homeUseWorktree ? "Worktree" : "Local"}
              </button>
            </>
          )}

          <select
            className="pill-select"
            value={mode}
            onChange={(e) => updateControl({ mode: e.target.value as ExecutionMode })}
            title="执行与权限策略"
          >
            {EXECUTION_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.short}
              </option>
            ))}
          </select>

          <select
            className="pill-select"
            value={model}
            onChange={(e) => {
              const nextModel = e.target.value;
              const fam = models.find((m) => m.id === nextModel) ?? null;
              if (!fam) {
                updateControl({ model: nextModel });
              } else if (fam.supportedEfforts.length === 0) {
                updateControl({ model: nextModel, effort: "" });
              } else if (effort && !fam.supportedEfforts.includes(effort)) {
                updateControl({ model: nextModel, effort: fam.defaultEffort });
              } else {
                updateControl({ model: nextModel });
              }
            }}
            title="选择推理模型"
          >
            <option value="">Default model</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>

          <select
            className="pill-select"
            value={effort}
            disabled={selectedFamily !== null && selectedFamily.supportedEfforts.length === 0}
            onChange={(e) => updateControl({ effort: e.target.value })}
            title="推理强度 (--effort)"
          >
            {selectedFamily && selectedFamily.supportedEfforts.length === 0 ? (
              <option value="">Fixed</option>
            ) : (
              availableEfforts.map((ef) => (
                <option key={ef.value} value={ef.value}>
                  {ef.label}
                </option>
              ))
            )}
          </select>

          <button
            className={`pill-toggle ${computerUse ? "active" : ""}`}
            onClick={() => updateControl({ computerUse: !computerUse })}
            title="开启 Computer Use（允许模型查看屏幕并操控桌面/浏览器）"
          >
            <Monitor size={12} />
            Computer
          </button>

          {!isHome && (
            <>
              <button
                className={`pill-toggle ${sandbox ? "active" : ""}`}
                onClick={() => updateControl({ sandbox: !sandbox })}
                title="切换 --sandbox 沙盒"
              >
                <Shield size={12} />
              </button>
              <button
                className={`pill-toggle ${jsonSchema ? "active" : ""}`}
                onClick={() => setShowSchemaModal(true)}
                title="结构化 JSON Schema"
              >
                <Braces size={12} />
              </button>
            </>
          )}
        </div>

        <div>
          {isRunning ? (
            <button className="stop-circle-btn" onClick={onStopTurn} title="停止生成">
              <Square size={12} />
            </button>
          ) : (
            <button
              className="send-circle-btn"
              disabled={!cliStatus?.installed || !input.trim()}
              onClick={handleSubmit}
              title="发送"
            >
              <ArrowUp size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const showAuthBanner = cliStatus?.installed && !cliStatus.authenticated;

  return (
    <main className="center-pane">
      {showAuthBanner && (
        <div className="auth-banner">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={15} color="var(--warn)" />
            <span>{cliStatus.authHint}</span>
          </div>
          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            <button className="primary-btn" onClick={onLaunchLogin} style={{ padding: "4px 10px" }}>
              <Terminal size={13} />
              登录 agy
            </button>
            <button className="secondary-btn" onClick={onRefreshStatus} style={{ padding: "4px 10px" }}>
              刷新
            </button>
          </div>
        </div>
      )}

      {isHomeScreen ? (
        <div className="codex-home">
          <div className="codex-home-inner">
            <div className="codex-home-heading">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none">
                <rect x="2" y="2" width="20" height="20" rx="6" stroke="currentColor" strokeWidth="1.8" />
                <path d="M8 9l3.5 3L8 15" stroke="var(--accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M13 15h3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              <h1>What are we building?</h1>
            </div>

            {renderComposerCard(true)}

            <div className="starter-pills">
              <button
                className="starter-pill"
                onClick={() =>
                  setInput("梳理当前项目的整体目录结构、核心入口与构建脚本。")
                }
              >
                <Folder size={13} />
                探索代码库
              </button>
              <button
                className="starter-pill"
                onClick={() =>
                  setInput("审查当前工作区的 Git 改动与未提交变更，指出潜在 Bug。")
                }
              >
                <GitCompare size={13} />
                Review 改动
              </button>
              <button
                className="starter-pill"
                onClick={() => {
                  setHomeComputerUse(true);
                  setInput("使用 Computer Use 截取当前桌面屏幕并告诉我屏幕上正在运行哪些主要窗口。");
                }}
              >
                <Monitor size={13} />
                Computer Use 操控屏幕
              </button>
              <button
                className="starter-pill"
                onClick={() =>
                  setInput("运行项目测试套件，检查并修复失败用例。")
                }
              >
                <Terminal size={13} />
                运行测试与修复
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <header className="chat-header">
            <div className="chat-header-left">
              <span className="chat-header-title">{thread.title}</span>
              <span className="path-chip" title={thread.workspacePath}>
                {thread.isWorktree ? "worktree · " : ""}
                {thread.workspacePath}
              </span>
              {thread.agyConversationId && (
                <button
                  className="icon-btn"
                  onClick={async () => {
                    if (!thread.agyConversationId) return;
                    await navigator.clipboard.writeText(thread.agyConversationId);
                    setCopiedConv(true);
                    setTimeout(() => setCopiedConv(false), 1500);
                  }}
                  title={`会话 ID: ${thread.agyConversationId}`}
                  style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}
                >
                  {copiedConv ? <Check size={12} color="var(--accent)" /> : <Copy size={12} />}
                  <span>{thread.agyConversationId.slice(0, 8)}</span>
                </button>
              )}
            </div>

            <div className="chat-header-actions">
              <ContextRing tokens={thread.totalUsage?.totalTokens ?? 0} />

              <div style={{ position: "relative" }}>
                <button
                  className="secondary-btn"
                  onClick={() => setOpenMenu((v) => !v)}
                >
                  <ExternalLink size={12} />
                  Open
                  <ChevronDown size={12} />
                </button>
                {openMenu && (
                  <div className="dropdown-menu" onMouseLeave={() => setOpenMenu(false)}>
                    <button
                      className="dropdown-item"
                      onClick={() => {
                        setOpenMenu(false);
                        api.openInExternalApp(thread.workspacePath, "vscode").catch(console.error);
                      }}
                    >
                      VS Code
                    </button>
                    <button
                      className="dropdown-item"
                      onClick={() => {
                        setOpenMenu(false);
                        api.openInExternalApp(thread.workspacePath, "cursor").catch(console.error);
                      }}
                    >
                      Cursor
                    </button>
                    <button
                      className="dropdown-item"
                      onClick={() => {
                        setOpenMenu(false);
                        api.openInExternalApp(thread.workspacePath, "explorer").catch(console.error);
                      }}
                    >
                      系统文件管理器
                    </button>
                    <button
                      className="dropdown-item"
                      onClick={() => {
                        setOpenMenu(false);
                        onLaunchTui();
                      }}
                    >
                      原生 agy TUI
                    </button>
                  </div>
                )}
              </div>

              <button
                className="secondary-btn"
                disabled={isRunning}
                onClick={() =>
                  onSendPrompt(
                    "请检查当前工作区（包含 Git diff 和未提交变更），进行深入代码审查并指出潜在问题。",
                    { model, effort, mode, sandbox, computerUse, jsonSchema }
                  )
                }
              >
                <GitCompare size={12} />
                Review
              </button>

              <button
                className="secondary-btn"
                onClick={onToggleDrawer}
                style={drawerOpen ? { borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
              >
                Changes{dirtyFileCount > 0 ? ` (${dirtyFileCount})` : ""}
              </button>
            </div>
          </header>

          <div className="messages-scroll">
            {thread.messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="msg-block">
                    <div className="msg-user">{msg.content}</div>
                  </div>
                );
              }

              if (msg.role === "shell") {
                return (
                  <div key={msg.id} className="msg-block">
                    <div className="msg-shell">
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          color: "var(--text-muted)",
                          marginBottom: 6,
                        }}
                      >
                        <span>Shell (!exec)</span>
                        <span
                          style={{
                            color: msg.shellExitCode === 0 ? "var(--accent)" : "var(--danger)",
                          }}
                        >
                          exit {msg.shellExitCode ?? 0}
                        </span>
                      </div>
                      <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>{msg.content}</pre>
                    </div>
                  </div>
                );
              }

              const runningThis = msg.status === "RUNNING";
              return (
                <div key={msg.id} className="msg-block">
                  <div className="msg-assistant">
                    <div className="msg-assistant-header">
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        {runningThis ? (
                          <Loader2 size={12} className="spin" color="var(--accent)" />
                        ) : (
                          <span className={`dot ${msg.status === "ERROR" ? "err" : "ok"}`} />
                        )}
                        <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>
                          {(() => {
                            const { base } = stripEffortSuffix(thread.model || "");
                            const fam = models.find((m) => m.id === base || m.id === thread.model);
                            const label = fam?.label || thread.model || "Codex (agy)";
                            const eff =
                              fam && fam.supportedEfforts.length === 0
                                ? ""
                                : thread.effort || fam?.defaultEffort || "";
                            return eff ? `${label} · ${eff}` : label;
                          })()}
                        </span>
                      </div>
                    </div>

                    {msg.steps.length > 0 && (
                      <div className="steps-list">
                        {msg.steps.map((s) => (
                          <ToolStepCard key={`${s.stepIndex}-${s.stepType}`} step={s} />
                        ))}
                      </div>
                    )}

                    {msg.content ? (
                      <MarkdownRenderer content={msg.content} />
                    ) : runningThis ? (
                      <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                        Thinking...
                      </div>
                    ) : null}

                    {msg.structuredOutput !== undefined && msg.structuredOutput !== null && (
                      <div className="md-code-wrap">
                        <div className="md-code-head">
                          <span>structured_output</span>
                        </div>
                        <pre>
                          <code>{JSON.stringify(msg.structuredOutput, null, 2)}</code>
                        </pre>
                      </div>
                    )}

                    {msg.stderrNotices.length > 0 && (
                      <div className="notice-box">{msg.stderrNotices.join("\n")}</div>
                    )}

                    {msg.error && <div className="error-box">{msg.error}</div>}

                    {(typeof msg.durationSeconds === "number" || msg.usage) && (
                      <div className="msg-footer-meta">
                        {typeof msg.durationSeconds === "number" && (
                          <span>{msg.durationSeconds.toFixed(2)}s</span>
                        )}
                        {msg.usage && (
                          <span>
                            {msg.usage.inputTokens.toLocaleString()} in ·{" "}
                            {msg.usage.outputTokens.toLocaleString()} out
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          <div className="composer-wrap">{renderComposerCard(false)}</div>
        </>
      )}

      {showSchemaModal && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 520 }}>
            <strong style={{ fontSize: 14 }}>JSON Schema (`--json-schema`)</strong>
            <textarea
              value={schemaDraft}
              onChange={(e) => setSchemaDraft(e.target.value)}
              rows={6}
              placeholder='{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"]}'
              style={{
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--border-strong)",
                background: "var(--bg-code)",
                fontFamily: "var(--font-mono)",
                fontSize: 12,
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                className="secondary-btn"
                onClick={() => {
                  setSchemaDraft("");
                  onUpdateThreadConfig({ jsonSchema: null });
                  setShowSchemaModal(false);
                }}
              >
                清空关闭
              </button>
              <button
                className="primary-btn"
                onClick={() => {
                  onUpdateThreadConfig({ jsonSchema: schemaDraft.trim() || null });
                  setShowSchemaModal(false);
                }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
