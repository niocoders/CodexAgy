import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Braces,
  Check,
  Copy,
  GitCompare,
  Loader2,
  PanelRight,
  Send,
  Shield,
  Square,
  Terminal,
} from "lucide-react";
import {
  EFFORT_LEVELS,
  EXECUTION_MODES,
  stripEffortSuffix,
  type AgyModelFamily,
  type CliStatus,
  type ExecutionMode,
  type ThreadRecord,
} from "../types";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { ToolStepCard } from "./ToolStepCard";

interface Props {
  thread: ThreadRecord | null;
  cliStatus: CliStatus | null;
  models: AgyModelFamily[];
  workspaceFiles: string[];
  isRunning: boolean;
  drawerOpen: boolean;
  onSendPrompt: (
    prompt: string,
    opts: {
      model: string;
      effort: string;
      mode: ExecutionMode;
      sandbox: boolean;
      jsonSchema: string | null;
    }
  ) => void;
  onStopTurn: () => void;
  onUpdateThreadConfig: (patch: Partial<ThreadRecord>) => void;
  onToggleDrawer: () => void;
  onLaunchTui: () => void;
  onLaunchLogin: () => void;
  onRefreshStatus: () => void;
  onAddProject: () => void;
}

const SLASH_COMMANDS = [
  { cmd: "/review", desc: "对当前 Git 改动执行 Codex 风格代码审查", expand: "请审查当前工作区的 Git 改动与未提交代码，找出潜在 Bug、边界条件、安全隐患和改进建议。" },
  { cmd: "/plan ", desc: "使用 Antigravity /plan 制定分步实施方案", expand: null },
  { cmd: "/boost ", desc: "开启深度多角度推理 (/boost)", expand: null },
  { cmd: "/goal ", desc: "设定自主完成目标 (/goal)", expand: null },
  { cmd: "/compact", desc: "压缩当前对话上下文 (/compact)", expand: null },
  { cmd: "/learn ", desc: "沉淀项目规则或技能 (/learn)", expand: null },
];

export const ChatPane: React.FC<Props> = ({
  thread,
  cliStatus,
  models,
  workspaceFiles,
  isRunning,
  drawerOpen,
  onSendPrompt,
  onStopTurn,
  onUpdateThreadConfig,
  onToggleDrawer,
  onLaunchTui,
  onLaunchLogin,
  onRefreshStatus,
  onAddProject,
}) => {
  const [input, setInput] = useState("");
  const [showSchemaModal, setShowSchemaModal] = useState(false);
  const [schemaDraft, setSchemaDraft] = useState("");
  const [copiedConv, setCopiedConv] = useState(false);
  const [selectedAcIdx, setSelectedAcIdx] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const rawModel = thread?.model ?? models[0]?.id ?? "";
  const { base: normalizedModel, effort: legacyEffort } = stripEffortSuffix(rawModel);
  const selectedFamily = useMemo(
    () => models.find((m) => m.id === normalizedModel || m.id === rawModel) ?? null,
    [models, normalizedModel, rawModel]
  );
  const model = selectedFamily ? selectedFamily.id : rawModel;
  const rawEffort = thread?.effort ?? legacyEffort ?? "";
  const effort =
    selectedFamily && selectedFamily.supportedEfforts.length === 0
      ? ""
      : selectedFamily && rawEffort && !selectedFamily.supportedEfforts.includes(rawEffort)
        ? selectedFamily.defaultEffort
        : rawEffort;
  const mode = (thread?.mode as ExecutionMode) || "auto";
  const sandbox = thread?.sandbox ?? true;
  const jsonSchema = thread?.jsonSchema ?? null;

  const availableEfforts = useMemo(() => {
    if (!selectedFamily) {
      return EFFORT_LEVELS;
    }
    if (selectedFamily.supportedEfforts.length === 0) {
      return [];
    }
    return [
      {
        value: "",
        label: `Effort: Default (${selectedFamily.defaultEffort || "auto"})`,
      },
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

  const handleSubmit = () => {
    if (!thread || isRunning) return;
    const trimmed = input.trim();
    if (!trimmed) return;
    setInput("");
    onSendPrompt(trimmed, { model, effort, mode, sandbox, jsonSchema });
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

  const copyConversationId = async () => {
    if (!thread?.agyConversationId) return;
    await navigator.clipboard.writeText(thread.agyConversationId);
    setCopiedConv(true);
    setTimeout(() => setCopiedConv(false), 1500);
  };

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
              打开终端完成官方登录
            </button>
            <button className="secondary-btn" onClick={onRefreshStatus} style={{ padding: "4px 10px" }}>
              重新检测
            </button>
          </div>
        </div>
      )}

      <header className="chat-header">
        <div className="chat-header-left">
          <span className="chat-header-title">
            {thread ? thread.title : "Codex · Antigravity CLI"}
          </span>
          {thread && (
            <span className="path-chip" title={thread.workspacePath}>
              {thread.isWorktree ? "worktree: " : ""}
              {thread.workspacePath}
            </span>
          )}
          {thread?.agyConversationId && (
            <button
              className="icon-btn"
              onClick={copyConversationId}
              title={`Antigravity 会话 ID: ${thread.agyConversationId}`}
              style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}
            >
              {copiedConv ? <Check size={12} color="var(--accent)" /> : <Copy size={12} />}
              <span>{thread.agyConversationId.slice(0, 8)}</span>
            </button>
          )}
        </div>

        <div className="chat-header-actions">
          {thread && (
            <button
              className="secondary-btn"
              disabled={isRunning}
              onClick={() =>
                onSendPrompt(
                  "请检查当前工作区（包含 Git diff 和未提交变更），进行深入代码审查，指出潜在缺陷并给出可执行的修复建议。",
                  { model, effort, mode, sandbox, jsonSchema }
                )
              }
              title="对当前工作区变更进行一键 Code Review"
            >
              <GitCompare size={13} />
              Review 改动
            </button>
          )}
          <button
            className="secondary-btn"
            onClick={onLaunchTui}
            disabled={!cliStatus?.installed}
            title="在系统终端中打开官方原生 agy 交互界面"
          >
            <Terminal size={13} />
            原生 agy TUI
          </button>
          <button className="icon-btn" onClick={onToggleDrawer} title="展开/收起右侧工具面板">
            <PanelRight size={16} color={drawerOpen ? "var(--accent)" : undefined} />
          </button>
        </div>
      </header>

      <div className="messages-scroll">
        {!thread ? (
          <div className="empty-state">
            <h2>Codex 桌面客户端（底层由官方 agy CLI 驱动）</h2>
            <p>
              在左侧打开任意本地代码仓库，即可体验多项目 / Git Worktree 并行线程、流式工具调用追踪、Git Diff 审查与沙盒权限控制。
            </p>
            <button className="primary-btn" onClick={onAddProject}>
              选择本地项目文件夹开始
            </button>
          </div>
        ) : thread.messages.length === 0 ? (
          <div className="empty-state">
            <h2>{thread.title}</h2>
            <p>
              工作目录：<code>{thread.workspacePath}</code>
              <br />
              输入任务指令，使用 <code>@</code> 引用文件，<code>/</code> 调用斜杠命令，或以{" "}
              <code>!</code> 开头直接执行本地终端命令。
            </p>
            <div className="quick-prompts">
              {[
                {
                  title: "架构梳理与入口分析",
                  prompt: "请分析当前项目的目录结构、核心入口文件以及主要技术栈，生成一份简明导读。",
                },
                {
                  title: "定位并修复 Bug",
                  prompt: "检查最近修改的文件或测试失败原因，定位问题并提出或直接应用最小化修复。",
                },
                {
                  title: "编写并运行单元测试",
                  prompt: "为核心逻辑补充单元测试，并运行测试套件验证全部通过。",
                },
                {
                  title: "Git 变更代码审查",
                  prompt: "审查当前 Git 工作区中的未提交变更，检查边界条件、类型安全与潜在风险。",
                },
              ].map((q) => (
                <button
                  key={q.title}
                  className="quick-prompt-card"
                  onClick={() =>
                    onSendPrompt(q.prompt, { model, effort, mode, sandbox, jsonSchema })
                  }
                >
                  <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 4 }}>{q.title}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{q.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          thread.messages.map((msg) => {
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
                      <span>本地终端命令 (!exec)</span>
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
                        <Loader2 size={13} className="spin" color="var(--accent)" />
                      ) : (
                        <span className={`dot ${msg.status === "ERROR" ? "err" : "ok"}`} />
                      )}
                      <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                        Antigravity CLI (
                        {(() => {
                          const { base } = stripEffortSuffix(thread.model || "");
                          const fam = models.find((m) => m.id === base || m.id === thread.model);
                          const label = fam?.label || thread.model || "默认模型";
                          const eff =
                            fam && fam.supportedEfforts.length === 0
                              ? ""
                              : thread.effort || fam?.defaultEffort || "";
                          return eff ? `${label} · ${eff}` : label;
                        })()}
                        )
                      </span>
                      <span>· {msg.status || "DONE"}</span>
                    </div>
                    {msg.commandPreview && (
                      <span
                        title={msg.commandPreview}
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: 10.5,
                          maxWidth: 360,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {msg.commandPreview}
                      </span>
                    )}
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
                    <div style={{ color: "var(--text-muted)", fontSize: 12.5 }}>
                      正在通过官方 agy CLI 流式处理...
                    </div>
                  ) : null}

                  {msg.structuredOutput !== undefined && msg.structuredOutput !== null && (
                    <div className="md-code-wrap">
                      <div className="md-code-head">
                        <span>structured_output (JSON Schema)</span>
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

                  {(msg.durationSeconds !== null && msg.durationSeconds !== undefined) || msg.usage ? (
                    <div className="msg-footer-meta">
                      {typeof msg.durationSeconds === "number" && (
                        <span>耗时 {msg.durationSeconds.toFixed(2)}s</span>
                      )}
                      {msg.usage && (
                        <>
                          <span>输入 {msg.usage.inputTokens.toLocaleString()}</span>
                          <span>输出 {msg.usage.outputTokens.toLocaleString()}</span>
                          {msg.usage.thinkingTokens > 0 && (
                            <span>思考 {msg.usage.thinkingTokens.toLocaleString()}</span>
                          )}
                          {msg.usage.cacheReadTokens > 0 && (
                            <span>缓存命中 {msg.usage.cacheReadTokens.toLocaleString()}</span>
                          )}
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="composer-wrap">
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
                  <span style={{ fontFamily: "var(--font-mono)", fontWeight: 500 }}>
                    {item.label}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{item.desc}</span>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            className="composer-textarea"
            disabled={!thread || !cliStatus?.installed}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              !cliStatus?.installed
                ? "正在等待官方 Antigravity CLI 安装完成..."
                : !thread
                  ? "请先在左侧打开或创建一个项目线程..."
                  : "输入指令让 Codex (agy) 执行任务... (@引用文件, /斜杠命令, !本地shell, Shift+Enter换行)"
            }
          />

          <div className="composer-toolbar">
            <div className="toolbar-controls">
              <select
                className="toolbar-select"
                value={mode}
                disabled={!thread}
                onChange={(e) =>
                  onUpdateThreadConfig({ mode: e.target.value as ExecutionMode })
                }
                title="执行与权限策略"
              >
                {EXECUTION_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>

              <select
                className="toolbar-select"
                value={model}
                disabled={!thread}
                onChange={(e) => {
                  const nextModel = e.target.value;
                  const fam = models.find((m) => m.id === nextModel) ?? null;
                  if (!fam) {
                    onUpdateThreadConfig({ model: nextModel });
                  } else if (fam.supportedEfforts.length === 0) {
                    onUpdateThreadConfig({ model: nextModel, effort: "" });
                  } else if (effort && !fam.supportedEfforts.includes(effort)) {
                    onUpdateThreadConfig({
                      model: nextModel,
                      effort: fam.defaultEffort,
                    });
                  } else {
                    onUpdateThreadConfig({ model: nextModel });
                  }
                }}
                title="选择推理模型 (来自 agy models)"
              >
                <option value="">Model: CLI 默认</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>

              <select
                className="toolbar-select"
                value={effort}
                disabled={!thread || (selectedFamily !== null && selectedFamily.supportedEfforts.length === 0)}
                onChange={(e) => onUpdateThreadConfig({ effort: e.target.value })}
                title="推理思考强度 (--effort)"
              >
                {selectedFamily && selectedFamily.supportedEfforts.length === 0 ? (
                  <option value="">Effort: Fixed (固定)</option>
                ) : (
                  availableEfforts.map((ef) => (
                    <option key={ef.value} value={ef.value}>
                      {ef.label}
                    </option>
                  ))
                )}
              </select>

              <button
                className={`toolbar-toggle ${sandbox ? "active" : ""}`}
                disabled={!thread}
                onClick={() => onUpdateThreadConfig({ sandbox: !sandbox })}
                title="切换 --sandbox 终端容器沙盒"
              >
                <Shield size={12} />
                Sandbox
              </button>

              <button
                className={`toolbar-toggle ${jsonSchema ? "active" : ""}`}
                disabled={!thread}
                onClick={() => setShowSchemaModal(true)}
                title="设置 --json-schema 结构化输出约束"
              >
                <Braces size={12} />
                Schema
              </button>
            </div>

            <div>
              {isRunning ? (
                <button
                  className="secondary-btn"
                  onClick={onStopTurn}
                  style={{ borderColor: "var(--danger)", color: "var(--danger)" }}
                >
                  <Square size={12} />
                  停止生成
                </button>
              ) : (
                <button
                  className="primary-btn"
                  disabled={!thread || !cliStatus?.installed || !input.trim()}
                  onClick={handleSubmit}
                >
                  <Send size={13} />
                  发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {showSchemaModal && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 520 }}>
            <strong style={{ fontSize: 14 }}>设置结构化 JSON Schema (`--json-schema`)</strong>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              留空则关闭结构化输出；填写 JSON Schema 字符串或本地 schema 文件路径后，底层 <code>agy -p</code> 将携带 <code>--json-schema</code> 约束输出。
            </div>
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
                  const clean = schemaDraft.trim();
                  onUpdateThreadConfig({ jsonSchema: clean || null });
                  setShowSchemaModal(false);
                }}
              >
                保存设置
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
