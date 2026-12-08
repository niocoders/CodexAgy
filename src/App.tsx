import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { AutomationsView } from "./components/AutomationsView";
import { AuxDrawer, type AuxTab } from "./components/AuxDrawer";
import { ChatPane } from "./components/ChatPane";
import { CliSetupModal } from "./components/CliSetupModal";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal";
import { Sidebar, type CodexNavView } from "./components/Sidebar";
import { SkillsView } from "./components/SkillsView";
import { getStrings, resolveLanguage } from "./i18n";
import {
  DEFAULT_COMPUTER_USE_CONFIG,
  type AgyModelFamily,
  type AppVersionInfo,
  type AutomationRecord,
  type ChatMessage,
  type CliStatus,
  type ComputerUseConfig,
  type ExecutionMode,
  type InstallLogEvent,
  type PersistedState,
  type ProjectRecord,
  type ThreadRecord,
  type ToolStepRecord,
  type TurnEvent,
  type UpdateInfo,
  type UpdateProgressEvent,
} from "./types";

function makeId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

function emptyUsage() {
  return {
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
  };
}

export const App: React.FC = () => {
  const [persisted, setPersisted] = useState<PersistedState>({
    customAgyPath: null,
    resolvedAgyPath: null,
    defaultModel: "",
    defaultEffort: "",
    defaultMode: "auto",
    defaultSandbox: true,
    defaultUseWorktree: false,
    defaultJsonSchema: null,
    language: "auto",
    theme: "dark",
    updateRepo: "niocoders/CodexAgy",
    preferredEditor: "vscode",
    computerUse: DEFAULT_COMPUTER_USE_CONFIG,
    automations: [],
    projects: [],
    threads: [],
  });
  const [activeNav, setActiveNav] = useState<CodexNavView>("threads");
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [homeProjectId, setHomeProjectId] = useState<string | null>(null);

  const [cliStatus, setCliStatus] = useState<CliStatus | null>(null);
  const [models, setModels] = useState<AgyModelFamily[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [runningThreads, setRunningThreads] = useState<Set<string>>(new Set());

  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installLogs, setInstallLogs] = useState<InstallLogEvent[]>([]);

  // Minimalist home: right drawer closed by default until user clicks Changes
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [auxTab, setAuxTab] = useState<AuxTab>("changes");
  const [dirtyFileCount, setDirtyFileCount] = useState(0);

  const [rawEvents, setRawEvents] = useState<string[]>([]);
  const [lastCommandPreview, setLastCommandPreview] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");

  const [versionInfo, setVersionInfo] = useState<AppVersionInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const autoInstallStartedRef = useRef(false);
  const persistedRef = useRef(persisted);
  persistedRef.current = persisted;

  const activeThread = useMemo(
    () => persisted.threads.find((t) => t.id === activeThreadId) ?? null,
    [persisted.threads, activeThreadId]
  );

  const lang = useMemo(() => resolveLanguage(persisted.language), [persisted.language]);
  const t = useMemo(() => getStrings(lang), [lang]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", persisted.theme);
  }, [persisted.theme]);

  const persistState = useCallback((next: PersistedState) => {
    setPersisted(next);
    api.savePersistedState(next).catch(() => {});
  }, []);

  const refreshModelsAndStatus = useCallback(async (customPath?: string) => {
    const st = await api.checkCliStatus(customPath);
    setCliStatus(st);
    if (st.installed) {
      const m = await api.listAgyModels();
      setModels(m);
    }
    return st;
  }, []);

  const triggerAutoInstall = useCallback(async () => {
    setSetupModalOpen(true);
    setInstalling(true);
    setInstallError(null);
    setInstallLogs([]);
    try {
      const st = await api.installAgyCli();
      setCliStatus(st);
      if (st.installed) {
        const m = await api.listAgyModels();
        setModels(m);
      }
    } catch (e) {
      setInstallError(String(e));
      await refreshModelsAndStatus();
    } finally {
      setInstalling(false);
    }
  }, [refreshModelsAndStatus]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const loaded = await api.loadPersistedState();
        if (!mounted) return;
        setPersisted(loaded);
        if (loaded.projects.length > 0) {
          setHomeProjectId(loaded.projects[0].id);
        }
        // Keep Home Screen clean on launch (activeThreadId remains null so user starts at "What are we building?")

        const st = await refreshModelsAndStatus();
        if (!mounted) return;
        if (!st.installed && !autoInstallStartedRef.current) {
          autoInstallStartedRef.current = true;
          triggerAutoInstall();
        }
      } catch (err) {
        console.error("Bootstrap error:", err);
      }
    })();

    api.getAppVersionInfo().then(setVersionInfo).catch(() => {});
    const timer = window.setTimeout(() => {
      api.checkAppUpdate().then(setUpdateInfo).catch(() => {});
    }, 2500);

    return () => {
      mounted = false;
      window.clearTimeout(timer);
    };
  }, [refreshModelsAndStatus, triggerAutoInstall]);

  useEffect(() => {
    const unlistenPromise = listen<InstallLogEvent>("agy://install-log", (ev) => {
      setInstallLogs((prev) => [...prev.slice(-200), ev.payload]);
    });
    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const unlistenPromise = listen<UpdateProgressEvent>("codex://update-progress", (ev) => {
      setUpdateProgress(ev.payload);
    });
    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const unlistenPromise = listen<TurnEvent>("agy://turn-event", (ev) => {
      const p = ev.payload;

      if (p.kind === "command" && p.commandPreview) {
        setLastCommandPreview(p.commandPreview);
      }
      if (p.rawLine) {
        setRawEvents((prev) => [...prev.slice(-150), p.rawLine!]);
      }

      setPersisted((prev) => {
        const threads = prev.threads.map((th) => {
          if (th.id !== p.threadId) return th;
          const updatedConvId = p.conversationId ?? th.agyConversationId;

          const messages = th.messages.map((msg) => {
            if (msg.id !== p.messageId) return msg;
            if (p.kind === "command") {
              return { ...msg, commandPreview: p.commandPreview ?? msg.commandPreview };
            }
            if (p.kind === "delta" && p.textDelta) {
              return { ...msg, content: msg.content + p.textDelta };
            }
            if (p.kind === "step" && p.step) {
              const incoming = p.step;
              const existingIdx = msg.steps.findIndex(
                (s) => s.stepIndex === incoming.stepIndex && s.stepType === incoming.stepType
              );
              const nextSteps: ToolStepRecord[] =
                existingIdx >= 0
                  ? msg.steps.map((s, idx) => (idx === existingIdx ? incoming : s))
                  : [...msg.steps, incoming];
              return { ...msg, steps: nextSteps };
            }
            if (p.kind === "stderr" && p.stderrLine) {
              return { ...msg, stderrNotices: [...msg.stderrNotices, p.stderrLine] };
            }
            if (p.kind === "done") {
              return {
                ...msg,
                status: p.status ?? "DONE",
                content: p.response && p.response.length > 0 ? p.response : msg.content,
                error: p.error ?? null,
                durationSeconds: p.durationSeconds ?? msg.durationSeconds,
                usage: p.usage ?? msg.usage,
                structuredOutput: p.structuredOutput ?? msg.structuredOutput,
              };
            }
            return msg;
          });

          return {
            ...th,
            agyConversationId: updatedConvId,
            totalUsage: p.kind === "done" && p.usage ? p.usage : th.totalUsage,
            updatedAt: p.kind === "done" ? new Date().toISOString() : th.updatedAt,
            messages,
          };
        });
        return { ...prev, threads };
      });

      if (p.kind === "done") {
        setRunningThreads((prev) => {
          const next = new Set(prev);
          next.delete(p.threadId);
          return next;
        });
      }
    });

    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const targetPath =
      activeThread?.workspacePath ??
      persisted.projects.find((p) => p.id === homeProjectId)?.path ??
      null;
    if (!targetPath) {
      setWorkspaceFiles([]);
      return;
    }
    api
      .listWorkspaceFiles(targetPath)
      .then(setWorkspaceFiles)
      .catch(() => setWorkspaceFiles([]));
  }, [activeThread?.id, activeThread?.workspacePath, homeProjectId, persisted.projects]);

  const handleAddProject = async (): Promise<string | null> => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "选择本地项目目录 (Codex Workspace)",
    });
    if (!selected || typeof selected !== "string") return null;

    const existing = persistedRef.current.projects.find(
      (p) => p.path.toLowerCase() === selected.toLowerCase()
    );
    if (existing) {
      setHomeProjectId(existing.id);
      return existing.id;
    }

    const parts = selected.replace(/[/\\]+$/, "").split(/[/\\]/);
    const name = parts[parts.length - 1] || selected;
    const projId = makeId();
    const now = new Date().toISOString();

    const newProj: ProjectRecord = {
      id: projId,
      name,
      path: selected,
      extraDirs: [],
      createdAt: now,
    };

    persistState({
      ...persistedRef.current,
      projects: [newProj, ...persistedRef.current.projects],
    });
    setHomeProjectId(projId);
    return projId;
  };

  const createThreadRecord = (
    projectId: string,
    workspacePath: string,
    isWorktree: boolean,
    title: string,
    overrides?: Partial<ThreadRecord>
  ): ThreadRecord => {
    const now = new Date().toISOString();
    return {
      id: makeId(),
      projectId,
      workspacePath,
      isWorktree,
      pinned: false,
      computerUse: persistedRef.current.computerUse?.enabled ?? false,
      title,
      agyConversationId: null,
      model: persistedRef.current.defaultModel || models[0]?.id || "",
      effort: persistedRef.current.defaultEffort || "",
      mode: persistedRef.current.defaultMode || "auto",
      sandbox: persistedRef.current.defaultSandbox,
      jsonSchema: null,
      messages: [],
      totalUsage: emptyUsage(),
      updatedAt: now,
      ...overrides,
    };
  };

  const handleCreateThread = (
    projectId: string,
    workspacePath?: string,
    isWorktree = false,
    titlePrefix = "新会话"
  ) => {
    const proj = persistedRef.current.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const newThread = createThreadRecord(
      projectId,
      workspacePath ?? proj.path,
      isWorktree,
      titlePrefix
    );
    persistState({
      ...persistedRef.current,
      threads: [newThread, ...persistedRef.current.threads],
    });
    setActiveNav("threads");
    setActiveThreadId(newThread.id);
  };

  const handleCreateWorktreeThread = async (proj: ProjectRecord, branchName: string) => {
    const wtPath = await api.createGitWorktree(proj.path, branchName);
    handleCreateThread(proj.id, wtPath, true, `WT: ${branchName}`);
  };

  const handleRemoveProject = (projectId: string) => {
    const nextThreads = persisted.threads.filter((t) => t.projectId !== projectId);
    const nextProjects = persisted.projects.filter((p) => p.id !== projectId);
    persistState({ ...persisted, projects: nextProjects, threads: nextThreads });
    if (activeThread && activeThread.projectId === projectId) {
      setActiveThreadId(null);
    }
    if (homeProjectId === projectId) {
      setHomeProjectId(nextProjects[0]?.id ?? null);
    }
  };

  const handleTogglePinThread = (threadId: string) => {
    persistState({
      ...persisted,
      threads: persisted.threads.map((t) =>
        t.id === threadId ? { ...t, pinned: !t.pinned } : t
      ),
    });
  };

  const handleForkThread = (thread: ThreadRecord) => {
    const now = new Date().toISOString();
    const newId = makeId();
    const forked: ThreadRecord = {
      ...thread,
      id: newId,
      pinned: false,
      title: `${thread.title} (Fork)`,
      updatedAt: now,
      messages: thread.messages.map((m) => ({ ...m, id: makeId() })),
    };
    persistState({ ...persisted, threads: [forked, ...persisted.threads] });
    setActiveNav("threads");
    setActiveThreadId(newId);
  };

  const handleDeleteThread = (threadId: string) => {
    const nextThreads = persisted.threads.filter((t) => t.id !== threadId);
    persistState({ ...persisted, threads: nextThreads });
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
    }
  };

  const handleUpdateThreadConfig = (patch: Partial<ThreadRecord>) => {
    if (!activeThread) return;
    const nextThreads = persisted.threads.map((t) =>
      t.id === activeThread.id ? { ...t, ...patch } : t
    );
    persistState({
      ...persisted,
      defaultModel: patch.model !== undefined ? patch.model : persisted.defaultModel,
      defaultEffort: patch.effort !== undefined ? patch.effort : persisted.defaultEffort,
      defaultMode: patch.mode !== undefined ? patch.mode : persisted.defaultMode,
      defaultSandbox: patch.sandbox !== undefined ? patch.sandbox : persisted.defaultSandbox,
      threads: nextThreads,
    });
  };

  const dispatchTurnToThread = async (
    targetThread: ThreadRecord,
    prompt: string,
    opts: {
      model: string;
      effort: string;
      mode: ExecutionMode;
      sandbox: boolean;
      computerUse: boolean;
      jsonSchema: string | null;
    }
  ) => {
    if (prompt.startsWith("!") && prompt.slice(1).trim().length > 0) {
      const cmd = prompt.slice(1).trim();
      const now = new Date().toISOString();
      const userMsg: ChatMessage = {
        id: makeId(),
        role: "user",
        content: prompt,
        timestamp: now,
        steps: [],
        stderrNotices: [],
      };
      try {
        const res = await api.runWorkspaceShell(targetThread.workspacePath, cmd);
        const body = [res.stdout, res.stderr].filter(Boolean).join("\n") || "(无输出)";
        const shellMsg: ChatMessage = {
          id: makeId(),
          role: "shell",
          content: `$ ${cmd}\n${body}`,
          timestamp: new Date().toISOString(),
          steps: [],
          stderrNotices: [],
          shellExitCode: res.exitCode,
        };
        const nextThreads = persistedRef.current.threads.map((t) =>
          t.id === targetThread.id
            ? {
                ...t,
                messages: [...t.messages, userMsg, shellMsg],
                updatedAt: new Date().toISOString(),
              }
            : t
        );
        persistState({ ...persistedRef.current, threads: nextThreads });
      } catch (e) {
        const errMsg: ChatMessage = {
          id: makeId(),
          role: "shell",
          content: `$ ${cmd}\n${String(e)}`,
          timestamp: new Date().toISOString(),
          steps: [],
          stderrNotices: [],
          shellExitCode: 1,
        };
        const nextThreads = persistedRef.current.threads.map((t) =>
          t.id === targetThread.id
            ? { ...t, messages: [...t.messages, userMsg, errMsg] }
            : t
        );
        persistState({ ...persistedRef.current, threads: nextThreads });
      }
      return;
    }

    const proj = persistedRef.current.projects.find((p) => p.id === targetThread.projectId);
    const now = new Date().toISOString();
    const pendingUserId = makeId();
    const titlePreview =
      targetThread.messages.length === 0
        ? prompt.split(/\r?\n/)[0].slice(0, 48) || targetThread.title
        : targetThread.title;

    setRunningThreads((prev) => new Set(prev).add(targetThread.id));
    setRawEvents([]);

    try {
      const assistantMsgId = await api.sendTurnPrompt({
        threadId: targetThread.id,
        workspacePath: targetThread.workspacePath,
        prompt,
        model: opts.model,
        effort: opts.effort,
        mode: opts.mode,
        sandbox: opts.sandbox,
        agent: null,
        extraDirs: proj?.extraDirs ?? [],
        jsonSchema: opts.jsonSchema,
        conversationId: targetThread.agyConversationId ?? null,
        computerUse: opts.computerUse,
        browserUse: persistedRef.current.computerUse?.browserUse ?? true,
      });

      setPersisted((prev) => ({
        ...prev,
        threads: prev.threads.map((t) => {
          if (t.id !== targetThread.id) return t;
          return {
            ...t,
            title: titlePreview,
            model: opts.model,
            effort: opts.effort,
            mode: opts.mode,
            sandbox: opts.sandbox,
            computerUse: opts.computerUse,
            jsonSchema: opts.jsonSchema,
            updatedAt: now,
            messages: [
              ...t.messages,
              {
                id: pendingUserId,
                role: "user",
                content: prompt,
                timestamp: now,
                steps: [],
                status: "DONE",
                stderrNotices: [],
              },
              {
                id: assistantMsgId,
                role: "assistant",
                content: "",
                timestamp: now,
                steps: [],
                status: "RUNNING",
                stderrNotices: [],
              },
            ],
          };
        }),
      }));
    } catch (err) {
      setRunningThreads((prev) => {
        const next = new Set(prev);
        next.delete(targetThread.id);
        return next;
      });
      const errMsg: ChatMessage = {
        id: makeId(),
        role: "assistant",
        content: "",
        timestamp: now,
        steps: [],
        status: "ERROR",
        error: String(err),
        stderrNotices: [],
      };
      persistState({
        ...persistedRef.current,
        threads: persistedRef.current.threads.map((t) =>
          t.id === targetThread.id ? { ...t, messages: [...t.messages, errMsg] } : t
        ),
      });
    }
  };

  const handleSendFromHome = async (opts: {
    prompt: string;
    projectId: string | null;
    useWorktree: boolean;
    model: string;
    effort: string;
    mode: ExecutionMode;
    sandbox: boolean;
    computerUse: boolean;
    jsonSchema: string | null;
  }) => {
    let projId = opts.projectId;
    let workspacePath = "";
    let isWt = false;

    if (projId) {
      const proj = persistedRef.current.projects.find((p) => p.id === projId);
      if (proj) {
        workspacePath = proj.path;
        if (opts.useWorktree) {
          const branch = `codex/task-${Date.now().toString().slice(-4)}`;
          workspacePath = await api.createGitWorktree(proj.path, branch);
          isWt = true;
        }
      }
    } else {
      // Fallback temporary desktop workspace if Computer Use ran without picking a repo
      projId = "desktop-session";
      workspacePath = ".";
    }

    const title = opts.prompt.split(/\r?\n/)[0].slice(0, 48) || "New thread";
    const newThread = createThreadRecord(projId, workspacePath, isWt, title, {
      model: opts.model,
      effort: opts.effort,
      mode: opts.mode,
      sandbox: opts.sandbox,
      computerUse: opts.computerUse,
      jsonSchema: opts.jsonSchema,
    });

    const nextState: PersistedState = {
      ...persistedRef.current,
      threads: [newThread, ...persistedRef.current.threads],
    };
    persistState(nextState);
    setActiveNav("threads");
    setActiveThreadId(newThread.id);

    await dispatchTurnToThread(newThread, opts.prompt, opts);
  };

  const handleRunAutomation = async (auto: AutomationRecord) => {
    const proj = persistedRef.current.projects.find((p) => p.id === auto.projectId);
    if (!proj) return;
    const now = new Date().toISOString();
    const updatedAutos = (persistedRef.current.automations ?? []).map((a) =>
      a.id === auto.id ? { ...a, lastRunAt: now } : a
    );
    const th = createThreadRecord(proj.id, proj.path, false, `Auto: ${auto.name}`);
    persistState({
      ...persistedRef.current,
      automations: updatedAutos,
      threads: [th, ...persistedRef.current.threads],
    });
    setActiveNav("threads");
    setActiveThreadId(th.id);
    await dispatchTurnToThread(th, auto.prompt, {
      model: th.model,
      effort: th.effort,
      mode: (th.mode as ExecutionMode) || "auto",
      sandbox: th.sandbox,
      computerUse: th.computerUse ?? false,
      jsonSchema: th.jsonSchema ?? null,
    });
  };

  return (
    <div className="app-shell">
      <Sidebar
        t={t}
        activeNav={activeNav}
        onChangeNav={setActiveNav}
        projects={persisted.projects}
        threads={persisted.threads}
        activeThreadId={activeThreadId}
        runningThreadIds={runningThreads}
        cliStatus={cliStatus}
        updateInfo={updateInfo}
        onNewThreadHome={() => {
          setActiveNav("threads");
          setActiveThreadId(null);
        }}
        onAddProject={() => {
          handleAddProject().catch(console.error);
        }}
        onRemoveProject={handleRemoveProject}
        onCreateThread={(pid) => handleCreateThread(pid)}
        onCreateWorktreeThread={handleCreateWorktreeThread}
        onSelectThread={(id) => {
          setActiveNav("threads");
          setActiveThreadId(id);
        }}
        onTogglePinThread={handleTogglePinThread}
        onForkThread={handleForkThread}
        onDeleteThread={handleDeleteThread}
        onOpenSettings={() => {
          setSettingsTab("general");
          setSettingsOpen(true);
        }}
      />

      {activeNav === "automations" ? (
        <AutomationsView
          lang={lang}
          t={t}
          projects={persisted.projects}
          automations={persisted.automations ?? []}
          onSaveAutomations={(next) =>
            persistState({ ...persisted, automations: next })
          }
          onRunAutomation={handleRunAutomation}
        />
      ) : activeNav === "skills" ? (
        <SkillsView
          t={t}
          projects={persisted.projects}
          activeProjectId={activeThread?.projectId ?? homeProjectId}
          cliStatus={cliStatus}
        />
      ) : (
        <>
          <ChatPane
            lang={lang}
            t={t}
            projects={persisted.projects}
            selectedProjectId={homeProjectId}
            thread={activeThread}
            cliStatus={cliStatus}
            models={models}
            workspaceFiles={workspaceFiles}
            isRunning={activeThread ? runningThreads.has(activeThread.id) : false}
            drawerOpen={drawerOpen}
            dirtyFileCount={dirtyFileCount}
            computerUseGlobalEnabled={persisted.computerUse?.enabled ?? false}
            defaultMode={(persisted.defaultMode as ExecutionMode) || "auto"}
            defaultModel={persisted.defaultModel}
            defaultEffort={persisted.defaultEffort}
            defaultSandbox={persisted.defaultSandbox}
            defaultUseWorktree={Boolean(persisted.defaultUseWorktree)}
            defaultJsonSchema={persisted.defaultJsonSchema ?? null}
            onSelectProjectForHome={setHomeProjectId}
            onAddProject={handleAddProject}
            onSendFromHome={handleSendFromHome}
            onSendPrompt={(prompt, opts) => {
              if (activeThread) {
                dispatchTurnToThread(activeThread, prompt, opts);
              }
            }}
            onStopTurn={() => {
              if (activeThread) {
                api.stopTurn(activeThread.id).catch(() => {});
              }
            }}
            onUpdateThreadConfig={handleUpdateThreadConfig}
            onToggleDrawer={() => setDrawerOpen((v) => !v)}
            onLaunchTui={() => {
              api
                .launchAgyInteractiveTerminal(activeThread?.workspacePath)
                .catch(console.error);
            }}
            onLaunchLogin={() => {
              api
                .launchAgyInteractiveTerminal(activeThread?.workspacePath)
                .catch(console.error);
            }}
            onRefreshStatus={() => {
              refreshModelsAndStatus().catch(console.error);
            }}
          />

          <AuxDrawer
            t={t}
            open={drawerOpen && Boolean(activeThread && activeThread.messages.length > 0)}
            activeTab={auxTab}
            onChangeTab={setAuxTab}
            onClose={() => setDrawerOpen(false)}
            thread={activeThread}
            onStatusCountChange={setDirtyFileCount}
            onAskReviewDiff={(prompt) => {
              if (!activeThread) return;
              dispatchTurnToThread(activeThread, prompt, {
                model: activeThread.model,
                effort: activeThread.effort,
                mode: (persisted.defaultMode as ExecutionMode) || "auto",
                sandbox: persisted.defaultSandbox,
                computerUse: persisted.computerUse?.enabled ?? false,
                jsonSchema: persisted.defaultJsonSchema ?? null,
              });
            }}
          />
        </>
      )}

      <CliSetupModal
        open={setupModalOpen}
        installing={installing}
        installError={installError}
        logs={installLogs}
        cliStatus={cliStatus}
        onRetryInstall={triggerAutoInstall}
        onLaunchLogin={() => {
          api
            .launchAgyInteractiveTerminal(activeThread?.workspacePath)
            .catch(console.error);
        }}
        onClose={() => setSetupModalOpen(false)}
      />

      <SettingsModal
        lang={lang}
        t={t}
        open={settingsOpen}
        initialTab={settingsTab}
        persisted={persisted}
        cliStatus={cliStatus}
        versionInfo={versionInfo}
        updateInfo={updateInfo}
        checkingUpdate={checkingUpdate}
        downloadingUpdate={downloadingUpdate}
        updateProgress={updateProgress}
        updateError={updateError}
        rawEvents={rawEvents}
        lastCommandPreview={lastCommandPreview}
        activeWorkspacePath={activeThread?.workspacePath ?? null}
        onUpdatePersisted={(patch) => persistState({ ...persisted, ...patch })}
        onSaveComputerUse={async (cfg: ComputerUseConfig) => {
          const saved = await api.saveComputerUseConfig(cfg);
          setPersisted((prev) => ({ ...prev, computerUse: saved }));
        }}
        onSaveCustomAgyPath={async (path) => {
          await refreshModelsAndStatus(path);
          const reloaded = await api.loadPersistedState();
          setPersisted(reloaded);
        }}
        onRunAutoInstall={triggerAutoInstall}
        onLaunchLogin={async () => {
          await api.launchAgyInteractiveTerminal(activeThread?.workspacePath);
        }}
        onRefreshCliStatus={async () => {
          await refreshModelsAndStatus();
        }}
        onCheckUpdate={async (repoOverride) => {
          setCheckingUpdate(true);
          setUpdateError(null);
          try {
            const info = await api.checkAppUpdate(repoOverride);
            setUpdateInfo(info);
          } catch (e) {
            setUpdateError(String(e));
          } finally {
            setCheckingUpdate(false);
          }
        }}
        onDownloadAndInstall={async (silent) => {
          if (!updateInfo?.assetUrl || !updateInfo.assetName) return;
          setDownloadingUpdate(true);
          setUpdateError(null);
          setUpdateProgress(null);
          try {
            await api.downloadAndInstallUpdate(
              updateInfo.assetUrl,
              updateInfo.assetName,
              updateInfo.assetSize,
              silent
            );
          } catch (e) {
            setUpdateError(String(e));
            setDownloadingUpdate(false);
          }
        }}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
};

export default App;
