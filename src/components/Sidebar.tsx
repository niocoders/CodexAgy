import React, { useState } from "react";
import {
  FolderPlus,
  GitBranch,
  GitFork,
  Loader2,
  MessageSquarePlus,
  Moon,
  Search,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
} from "lucide-react";
import type { CliStatus, ProjectRecord, ThreadRecord, UpdateInfo } from "../types";

interface Props {
  projects: ProjectRecord[];
  threads: ThreadRecord[];
  activeThreadId: string | null;
  runningThreadIds: Set<string>;
  cliStatus: CliStatus | null;
  theme: "dark" | "light";
  appVersion: string;
  updateInfo: UpdateInfo | null;
  onAddProject: () => void;
  onRemoveProject: (projectId: string) => void;
  onCreateThread: (projectId: string, workspacePath?: string, isWorktree?: boolean) => void;
  onCreateWorktreeThread: (project: ProjectRecord, branchName: string) => Promise<void>;
  onSelectThread: (threadId: string) => void;
  onForkThread: (thread: ThreadRecord) => void;
  onDeleteThread: (threadId: string) => void;
  onToggleTheme: () => void;
  onOpenCliInspector: () => void;
  onOpenSetupModal: () => void;
  onOpenUpdateModal: () => void;
}

export const Sidebar: React.FC<Props> = ({
  projects,
  threads,
  activeThreadId,
  runningThreadIds,
  cliStatus,
  theme,
  appVersion,
  updateInfo,
  onAddProject,
  onRemoveProject,
  onCreateThread,
  onCreateWorktreeThread,
  onSelectThread,
  onForkThread,
  onDeleteThread,
  onToggleTheme,
  onOpenCliInspector,
  onOpenSetupModal,
  onOpenUpdateModal,
}) => {
  const [search, setSearch] = useState("");
  const [wtTargetProject, setWtTargetProject] = useState<ProjectRecord | null>(null);
  const [wtBranch, setWtBranch] = useState("feat/codex-task");
  const [wtBusy, setWtBusy] = useState(false);
  const [wtErr, setWtErr] = useState<string | null>(null);

  const query = search.trim().toLowerCase();

  const submitWorktree = async () => {
    if (!wtTargetProject || !wtBranch.trim()) return;
    setWtBusy(true);
    setWtErr(null);
    try {
      await onCreateWorktreeThread(wtTargetProject, wtBranch.trim());
      setWtTargetProject(null);
    } catch (e) {
      setWtErr(String(e));
    } finally {
      setWtBusy(false);
    }
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="brand-row">
          <div className="brand-title">
            <Terminal size={16} color="var(--accent)" />
            <span>Codex</span>
            <span className="brand-badge">agy CLI</span>
          </div>
          <div style={{ display: "flex", gap: 2 }}>
            <button className="icon-btn" onClick={onToggleTheme} title="切换明暗主题">
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <button className="icon-btn" onClick={onOpenCliInspector} title="CLI 与配置检查">
              <Settings size={14} />
            </button>
          </div>
        </div>

        <button className="primary-btn" onClick={onAddProject} style={{ width: "100%" }}>
          <FolderPlus size={14} />
          打开项目文件夹 (Project)
        </button>

        <div className="search-box">
          <Search size={13} color="var(--text-muted)" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索会话或项目..."
          />
        </div>
      </div>

      <div className="sidebar-scroll">
        {projects.length === 0 ? (
          <div style={{ padding: "20px 10px", textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
            尚未添加工作区项目。点击上方按钮选择一个本地代码仓库开始使用。
          </div>
        ) : (
          projects.map((proj) => {
            const projThreads = threads
              .filter((t) => t.projectId === proj.id)
              .filter(
                (t) =>
                  !query ||
                  t.title.toLowerCase().includes(query) ||
                  proj.name.toLowerCase().includes(query)
              )
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

            return (
              <div key={proj.id} className="project-group">
                <div className="project-header" title={proj.path}>
                  <div className="project-name">
                    <span>{proj.name}</span>
                  </div>
                  <div className="project-actions">
                    <button
                      className="icon-btn"
                      onClick={() => onCreateThread(proj.id)}
                      title="新建对话线程"
                    >
                      <MessageSquarePlus size={13} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => {
                        setWtErr(null);
                        setWtBranch(`feat/task-${Math.floor(Math.random() * 900 + 100)}`);
                        setWtTargetProject(proj);
                      }}
                      title="新建隔离 Git Worktree 并行线程"
                    >
                      <GitBranch size={13} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => onRemoveProject(proj.id)}
                      title="移除项目"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {projThreads.map((th) => {
                  const isActive = th.id === activeThreadId;
                  const isRunning = runningThreadIds.has(th.id);
                  return (
                    <div
                      key={th.id}
                      className={`thread-item ${isActive ? "active" : ""}`}
                      onClick={() => onSelectThread(th.id)}
                    >
                      <div className="thread-meta">
                        <div className="thread-title">{th.title}</div>
                        <div className="thread-sub">
                          {isRunning && <Loader2 size={11} className="spin" color="var(--accent)" />}
                          {th.isWorktree && <span className="worktree-pill">worktree</span>}
                          <span>{th.mode}</span>
                          <span>· {th.messages.length} 条</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 1 }} onClick={(e) => e.stopPropagation()}>
                        <button
                          className="icon-btn"
                          onClick={() => onForkThread(th)}
                          title="分叉此会话 (Fork)"
                        >
                          <GitFork size={12} />
                        </button>
                        <button
                          className="icon-btn"
                          onClick={() => onDeleteThread(th.id)}
                          title="删除线程"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <div
          className="cli-status-chip"
          onClick={onOpenUpdateModal}
          style={
            updateInfo?.hasUpdate
              ? { borderColor: "var(--accent)", background: "var(--accent-soft)" }
              : undefined
          }
          title="检查客户端在线升级 (GitHub Releases)"
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <Sparkles size={12} color={updateInfo?.hasUpdate ? "var(--accent)" : "var(--text-muted)"} />
            <span>
              {updateInfo?.hasUpdate
                ? `发现新版本 v${updateInfo.latestVersion} · 点击升级`
                : `CodexAgy v${appVersion} · 在线升级`}
            </span>
          </div>
        </div>

        <div
          className="cli-status-chip"
          onClick={() => (cliStatus?.installed ? onOpenCliInspector() : onOpenSetupModal())}
          title="查看官方 Antigravity CLI 状态"
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <span
              className={`dot ${
                !cliStatus?.installed ? "err" : cliStatus.authenticated ? "ok" : "warn"
              }`}
            />
            <span>
              {cliStatus?.installing
                ? "正在安装 agy CLI..."
                : !cliStatus?.installed
                  ? "未安装 agy CLI"
                  : cliStatus.authenticated
                    ? "agy CLI 已就绪"
                    : "agy 已安装 · 待登录"}
            </span>
          </div>
          <span style={{ color: "var(--text-muted)", fontFamily: "var(--font-mono)", fontSize: 10.5 }}>
            {cliStatus?.version ? cliStatus.version.split(" ").slice(-1)[0] : "检查"}
          </span>
        </div>
      </div>

      {wtTargetProject && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 460 }}>
            <strong style={{ fontSize: 14 }}>创建 Git Worktree 并行线程</strong>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              为项目 <code>{wtTargetProject.name}</code> 创建一个隔离的 Git Worktree 目录，互不干扰地并行修改代码（对应 Codex App Worktree 模式）。
            </div>
            <input
              value={wtBranch}
              onChange={(e) => setWtBranch(e.target.value)}
              placeholder="分支名，例如 feat/auth-fix"
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-strong)",
                background: "var(--bg-app)",
              }}
            />
            {wtErr && <div className="error-box">{wtErr}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button className="secondary-btn" onClick={() => setWtTargetProject(null)}>
                取消
              </button>
              <button className="primary-btn" disabled={wtBusy} onClick={submitWorktree}>
                {wtBusy ? <Loader2 size={13} className="spin" /> : <GitBranch size={13} />}
                创建并打开线程
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
