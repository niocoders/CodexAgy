import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { AuxDrawer, type AuxTab } from "./components/AuxDrawer";
import { ChatPane } from "./components/ChatPane";
import { CliSetupModal } from "./components/CliSetupModal";
import { Sidebar } from "./components/Sidebar";
import { UpdateModal } from "./components/UpdateModal";
import type {
  AgyModelFamily,
  AppVersionInfo,
  ChatMessage,
  CliStatus,
  ExecutionMode,
  InstallLogEvent,
  PersistedState,
  ProjectRecord,
  ThreadRecord,
  ToolStepRecord,
  TurnEvent,
  UpdateInfo,
  UpdateProgressEvent,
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
    theme: "dark",
    projects: [],
    threads: [],
  });
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [cliStatus, setCliStatus] = useState<CliStatus | null>(null);
  const [models, setModels] = useState<AgyModelFamily[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
  const [runningThreads, setRunningThreads] = useState<Set<string>>(new Set());

  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installLogs, setInstallLogs] = useState<InstallLogEvent[]>([]);

  const [drawerOpen, setDrawerOpen] = useState(true);
  const [auxTab, setAuxTab] = useState<AuxTab>("changes");
  const [rawEvents, setRawEvents] = useState<string[]>([]);
  const [lastCommandPreview, setLastCommandPreview] = useState<string | null>(null);

  const [versionInfo, setVersionInfo] = useState<AppVersionInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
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

  // Initial bootstrap: load state, detect agy, auto-install if missing
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const loaded = await api.loadPersistedState();
        if (!mounted) return;
        setPersisted(loaded);
        if (loaded.threads.length > 0) {
          const sorted = [...loaded.threads].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          );
          setActiveThreadId(sorted[0].id);
        }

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

  // Listen for OTA update download progress
  useEffect(() => {
    const unlistenPromise = listen<UpdateProgressEvent>("codex://update-progress", (ev) => {
      setUpdateProgress(ev.payload);
    });
    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  // Listen for auto-install logs
  useEffect(() => {
    const unlistenPromise = listen<InstallLogEvent>("agy://install-log", (ev) => {
      setInstallLogs((prev) => [...prev.slice(-200), ev.payload]);
    });
    return () => {
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  // Listen for streaming agy turn events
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
          let updatedConvId = th.agyConversationId;
          if (p.conversationId) {
            updatedConvId = p.conversationId;
          }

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

  // Load workspace files when active thread changes
  useEffect(() => {
    if (!activeThread?.workspacePath) {
      setWorkspaceFiles([]);
      return;
    }
    api
      .listWorkspaceFiles(activeThread.workspacePath)
      .then(setWorkspaceFiles)
      .catch(() => setWorkspaceFiles([]));
  }, [activeThread?.id, activeThread?.workspacePath]);

  const handleAddProject = async () => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: "选择本地项目目录 (Codex Workspace)",
    });
    if (!selected || typeof selected !== "string") return;

    const existing = persisted.projects.find(
      (p) => p.path.toLowerCase() === selected.toLowerCase()
    );
    if (existing) {
      const existingThread = persisted.threads.find((t) => t.projectId === existing.id);
      if (existingThread) {
        setActiveThreadId(existingThread.id);
        return;
      }
      handleCreateThread(existing.id);
      return;
    }

    const parts = selected.replace(/[/\\]+$/, "").split(/[/\\]/);
    const name = parts[parts.length - 1] || selected;
    const projId = makeId();
    const threadId = makeId();
    const now = new Date().toISOString();

    const newProj: ProjectRecord = {
      id: projId,
      name,
      path: selected,
      extraDirs: [],
      createdAt: now,
    };
    const newThread: ThreadRecord = {
      id: threadId,
      projectId: projId,
      workspacePath: selected,
      isWorktree: false,
      title: "新会话",
      agyConversationId: null,
      model: persisted.defaultModel || models[0]?.id || "",
      effort: persisted.defaultEffort || "",
      mode: persisted.defaultMode || "auto",
      sandbox: persisted.defaultSandbox,
      jsonSchema: null,
      messages: [],
      totalUsage: emptyUsage(),
      updatedAt: now,
    };

    const next: PersistedState = {
      ...persisted,
      projects: [newProj, ...persisted.projects],
      threads: [newThread, ...persisted.threads],
    };
    persistState(next);
    setActiveThreadId(threadId);
  };

  const handleCreateThread = (
    projectId: string,
    workspacePath?: string,
    isWorktree = false,
    titlePrefix = "新会话"
  ) => {
    const proj = persisted.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const now = new Date().toISOString();
    const threadId = makeId();
    const newThread: ThreadRecord = {
      id: threadId,
      projectId,
      workspacePath: workspacePath ?? proj.path,
      isWorktree,
      title: titlePrefix,
      agyConversationId: null,
      model: persisted.defaultModel || models[0]?.id || "",
      effort: persisted.defaultEffort || "",
      mode: persisted.defaultMode || "auto",
      sandbox: persisted.defaultSandbox,
      jsonSchema: null,
      messages: [],
      totalUsage: emptyUsage(),
      updatedAt: now,
    };
    persistState({ ...persisted, threads: [newThread, ...persisted.threads] });
    setActiveThreadId(threadId);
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
      setActiveThreadId(nextThreads[0]?.id ?? null);
    }
  };

  const handleForkThread = (thread: ThreadRecord) => {
    const now = new Date().toISOString();
    const newId = makeId();
    const forked: ThreadRecord = {
      ...thread,
      id: newId,
      title: `${thread.title} (Fork)`,
      updatedAt: now,
      messages: thread.messages.map((m) => ({ ...m, id: makeId() })),
    };
    persistState({ ...persisted, threads: [forked, ...persisted.threads] });
    setActiveThreadId(newId);
  };

  const handleDeleteThread = (threadId: string) => {
    const nextThreads = persisted.threads.filter((t) => t.id !== threadId);
    persistState({ ...persisted, threads: nextThreads });
    if (activeThreadId === threadId) {
      setActiveThreadId(nextThreads[0]?.id ?? null);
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

  const handleSendPrompt = async (
    prompt: string,
    opts: {
      model: string;
      effort: string;
      mode: ExecutionMode;
      sandbox: boolean;
      jsonSchema: string | null;
    }
  ) => {
    if (!activeThread) return;

    // Handle !command local workspace shell execution (Codex CLI feature)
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
        const res = await api.runWorkspaceShell(activeThread.workspacePath, cmd);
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
          t.id === activeThread.id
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
          t.id === activeThread.id
            ? { ...t, messages: [...t.messages, userMsg, errMsg] }
            : t
        );
        persistState({ ...persistedRef.current, threads: nextThreads });
      }
      return;
    }

    const proj = persisted.projects.find((p) => p.id === activeThread.projectId);
    const now = new Date().toISOString();
    const pendingUserId = makeId();
    const titlePreview =
      activeThread.messages.length === 0
        ? prompt.split(/\r?\n/)[0].slice(0, 48) || activeThread.title
        : activeThread.title;

    setRunningThreads((prev) => new Set(prev).add(activeThread.id));
    setRawEvents([]);

    try {
      const assistantMsgId = await api.sendTurnPrompt({
        threadId: activeThread.id,
        workspacePath: activeThread.workspacePath,
        prompt,
        model: opts.model,
        effort: opts.effort,
        mode: opts.mode,
        sandbox: opts.sandbox,
        agent: null,
        extraDirs: proj?.extraDirs ?? [],
        jsonSchema: opts.jsonSchema,
        conversationId: activeThread.agyConversationId ?? null,
      });

      setPersisted((prev) => ({
        ...prev,
        threads: prev.threads.map((t) => {
          if (t.id !== activeThread.id) return t;
          return {
            ...t,
            title: titlePreview,
            model: opts.model,
            effort: opts.effort,
            mode: opts.mode,
            sandbox: opts.sandbox,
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
        next.delete(activeThread.id);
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
          t.id === activeThread.id ? { ...t, messages: [...t.messages, errMsg] } : t
        ),
      });
    }
  };

  return (
    <div className="app-shell">
      <Sidebar
        projects={persisted.projects}
        threads={persisted.threads}
        activeThreadId={activeThreadId}
        runningThreadIds={runningThreads}
        cliStatus={cliStatus}
        theme={persisted.theme}
        appVersion={versionInfo?.currentVersion ?? "0.1.0"}
        updateInfo={updateInfo}
        onAddProject={handleAddProject}
        onRemoveProject={handleRemoveProject}
        onCreateThread={(pid) => handleCreateThread(pid)}
        onCreateWorktreeThread={handleCreateWorktreeThread}
        onSelectThread={setActiveThreadId}
        onForkThread={handleForkThread}
        onDeleteThread={handleDeleteThread}
        onToggleTheme={() =>
          persistState({
            ...persisted,
            theme: persisted.theme === "dark" ? "light" : "dark",
          })
        }
        onOpenCliInspector={() => {
          setAuxTab("cli");
          setDrawerOpen(true);
        }}
        onOpenSetupModal={() => setSetupModalOpen(true)}
        onOpenUpdateModal={() => {
          setUpdateError(null);
          setUpdateModalOpen(true);
          setCheckingUpdate(true);
          api
            .checkAppUpdate(persisted.updateRepo)
            .then(setUpdateInfo)
            .catch((e) => setUpdateError(String(e)))
            .finally(() => setCheckingUpdate(false));
        }}
      />

      <ChatPane
        thread={activeThread}
        cliStatus={cliStatus}
        models={models}
        workspaceFiles={workspaceFiles}
        isRunning={activeThread ? runningThreads.has(activeThread.id) : false}
        drawerOpen={drawerOpen}
        onSendPrompt={handleSendPrompt}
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
        onAddProject={handleAddProject}
      />

      <AuxDrawer
        open={drawerOpen}
        activeTab={auxTab}
        onChangeTab={setAuxTab}
        thread={activeThread}
        cliStatus={cliStatus}
        customAgyPath={persisted.customAgyPath ?? ""}
        rawEvents={rawEvents}
        lastCommandPreview={lastCommandPreview}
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
        onAskReviewDiff={(prompt) => {
          if (!activeThread) return;
          handleSendPrompt(prompt, {
            model: activeThread.model,
            effort: activeThread.effort,
            mode: (activeThread.mode as ExecutionMode) || "auto",
            sandbox: activeThread.sandbox,
            jsonSchema: activeThread.jsonSchema ?? null,
          });
        }}
      />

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

      <UpdateModal
        open={updateModalOpen}
        versionInfo={versionInfo}
        updateRepo={persisted.updateRepo || versionInfo?.defaultRepo || "niocoders/CodexAgy"}
        updateInfo={updateInfo}
        checking={checkingUpdate}
        downloading={downloadingUpdate}
        progress={updateProgress}
        error={updateError}
        onChangeRepo={(repo) => persistState({ ...persisted, updateRepo: repo })}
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
        onClose={() => setUpdateModalOpen(false)}
      />
    </div>
  );
};

export default App;
