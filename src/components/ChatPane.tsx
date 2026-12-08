import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Folder,
  GitCompare,
  Loader2,
  Monitor,
  Square,
  Terminal,
} from "lucide-react";
import { api } from "../api";
import type { I18nStrings, ResolvedLang } from "../i18n";
import {
  EFFORT_LEVELS,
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
  lang: ResolvedLang;
  t: I18nStrings;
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
  defaultUseWorktree: boolean;
  defaultJsonSchema: string | null;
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

function getSlashCommands(lang: ResolvedLang) {
  if (lang === "zh") {
    return [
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
  }
  return [
    {
      cmd: "/review",
      desc: "Review uncommitted Git changes",
      expand: "Review uncommitted Git changes in this workspace and highlight potential bugs, edge cases, or security risks.",
    },
    { cmd: "/plan ", desc: "Create a step-by-step plan (/plan)", expand: null },
    { cmd: "/boost ", desc: "Deep multi-angle reasoning (/boost)", expand: null },
    { cmd: "/goal ", desc: "Run autonomous goal loop (/goal)", expand: null },
    { cmd: "/compact", desc: "Compact conversation context (/compact)", expand: null },
    { cmd: "/learn ", desc: "Save reusable rule or skill (/learn)", expand: null },
  ];
}

function formatEffortName(effortVal: string, t: I18nStrings): string {
  switch (effortVal) {
    case "low":
      return t.effortLow;
    case "medium":
      return t.effortMedium;
    case "high":
      return t.effortHigh;
    case "xhigh":
      return t.effortXHigh;
    case "max":
      return t.effortMax;
    default:
      return effortVal || t.effortDefault;
  }
}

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
  lang,
  t,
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
  defaultUseWorktree,
  defaultJsonSchema,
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
  const [homeModel, setHomeModel] = useState(defaultModel || models[0]?.id || "");
  const [homeEffort, setHomeEffort] = useState(defaultEffort);

  const [openMenu, setOpenMenu] = useState(false);
  const [copiedConv, setCopiedConv] = useState(false);
  const [selectedAcIdx, setSelectedAcIdx] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const isHomeScreen = !thread || thread.messages.length === 0;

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

  // Execution mode, sandbox, computer use, worktree, and JSON schema are managed in Settings
  const mode = defaultMode;
  const sandbox = defaultSandbox;
  const computerUse = computerUseGlobalEnabled;
  const jsonSchema = defaultJsonSchema;

  const availableEfforts = useMemo(() => {
    if (!selectedFamily) {
      return EFFORT_LEVELS.map((ef) => ({
        value: ef.value,
        label: ef.value ? `${t.effortPrefix}${formatEffortName(ef.value, t)}` : t.effortDefault,
      }));
    }
    if (selectedFamily.supportedEfforts.length === 0) return [];
    return [
      {
        value: "",
        label: selectedFamily.defaultEffort
          ? `${t.effortPrefix}${formatEffortName(selectedFamily.defaultEffort, t)}`
          : t.effortDefault,
      },
      ...EFFORT_LEVELS.filter(
        (ef) => ef.value !== "" && selectedFamily.supportedEfforts.includes(ef.value)
      ).map((ef) => ({
        value: ef.value,
        label: `${t.effortPrefix}${formatEffortName(ef.value, t)}`,
      })),
    ];
  }, [selectedFamily, t]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.id, thread?.messages.length, thread?.messages[thread.messages.length - 1]?.content]);

  const atMatch = useMemo(() => {
    const m = input.match(/(?:^|\s)@([^\s]*)$/);
    return m ? m[1] : null;
  }, [input]);

  const slashMatch = useMemo(() => {
    if (!input.startsWith("/") || input.includes("\n") || input.includes(" ")) return null;
    return input.toLowerCase();
  }, [input]);

  const slashCommands = useMemo(() => getSlashCommands(lang), [lang]);

  const acItems = useMemo(() => {
    if (atMatch !== null) {
      const q = atMatch.toLowerCase();
      return workspaceFiles
        .filter((f) => f.toLowerCase().includes(q))
        .slice(0, 12)
        .map((f) => ({ kind: "file" as const, label: f, desc: t.workspaceFile }));
    }
    if (slashMatch !== null) {
      return slashCommands.filter((s) => s.cmd.toLowerCase().startsWith(slashMatch)).map((s) => ({
        kind: "slash" as const,
        label: s.cmd,
        desc: s.desc,
        expand: s.expand,
      }));
    }
    return [];
  }, [atMatch, slashMatch, workspaceFiles, slashCommands, t.workspaceFile]);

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
      useWorktree: defaultUseWorktree,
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
            ? t.installingCliPlaceholder
            : isHome
              ? t.homePlaceholder
              : t.followUpPlaceholder
        }
      />

      <div className="composer-toolbar">
        <div className="toolbar-controls">
          {isHome && (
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
              title={t.selectFolder}
            >
              {projects.length === 0 && <option value="__none__">{t.selectFolder}</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="__add__">{t.openLocalFolder}</option>
            </select>
          )}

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
            title={t.defaultModel}
          >
            <option value="">{t.defaultModel}</option>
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
            title={t.effortDefault}
          >
            {selectedFamily && selectedFamily.supportedEfforts.length === 0 ? (
              <option value="">{t.effortFixed}</option>
            ) : (
              availableEfforts.map((ef) => (
                <option key={ef.value} value={ef.value}>
                  {ef.label}
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          {isRunning ? (
            <button className="stop-circle-btn" onClick={onStopTurn} title={t.stopGen}>
              <Square size={12} />
            </button>
          ) : (
            <button
              className="send-circle-btn"
              disabled={!cliStatus?.installed || !input.trim()}
              onClick={handleSubmit}
              title={t.send}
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
              {t.loginAgy}
            </button>
            <button className="secondary-btn" onClick={onRefreshStatus} style={{ padding: "4px 10px" }}>
              {t.refresh}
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
              <h1>{t.homeHeading}</h1>
            </div>

            {renderComposerCard(true)}

            <div className="starter-pills">
              <button
                className="starter-pill"
                onClick={() => setInput(t.starterExplorePrompt)}
              >
                <Folder size={13} />
                {t.starterExplore}
              </button>
              <button
                className="starter-pill"
                onClick={() => setInput(t.starterReviewPrompt)}
              >
                <GitCompare size={13} />
                {t.starterReview}
              </button>
              <button
                className="starter-pill"
                onClick={() => setInput(t.starterComputerPrompt)}
              >
                <Monitor size={13} />
                {t.starterComputer}
              </button>
              <button
                className="starter-pill"
                onClick={() => setInput(t.starterTestsPrompt)}
              >
                <Terminal size={13} />
                {t.starterTests}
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
                  {t.openBtn}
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
                      {t.openExplorer}
                    </button>
                    <button
                      className="dropdown-item"
                      onClick={() => {
                        setOpenMenu(false);
                        onLaunchTui();
                      }}
                    >
                      {t.openNativeTui}
                    </button>
                  </div>
                )}
              </div>

              <button
                className="secondary-btn"
                disabled={isRunning}
                onClick={() =>
                  onSendPrompt(t.starterReviewPrompt, {
                    model,
                    effort,
                    mode,
                    sandbox,
                    computerUse,
                    jsonSchema,
                  })
                }
              >
                <GitCompare size={12} />
                {t.reviewBtn}
              </button>

              <button
                className="secondary-btn"
                onClick={onToggleDrawer}
                style={drawerOpen ? { borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
              >
                {t.changesBtn}
                {dirtyFileCount > 0 ? ` (${dirtyFileCount})` : ""}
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
                        {t.thinking}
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
    </main>
  );
};
