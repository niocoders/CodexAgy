import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  FolderPlus,
  GitBranch,
  GitFork,
  Loader2,
  MessageSquare,
  Pin,
  Plus,
  Settings,
  Sparkles,
  SquarePen,
  Trash2,
} from "lucide-react";
import type { I18nStrings } from "../i18n";
import type { CliStatus, ProjectRecord, ThreadRecord, UpdateInfo } from "../types";

export type CodexNavView = "threads" | "automations" | "skills";

interface Props {
  t: I18nStrings;
  activeNav: CodexNavView;
  onChangeNav: (nav: CodexNavView) => void;
  projects: ProjectRecord[];
  threads: ThreadRecord[];
  activeThreadId: string | null;
  runningThreadIds: Set<string>;
  cliStatus: CliStatus | null;
  updateInfo: UpdateInfo | null;
  onNewThreadHome: () => void;
  onAddProject: () => void;
  onRemoveProject: (projectId: string) => void;
  onCreateThread: (projectId: string, workspacePath?: string, isWorktree?: boolean) => void;
  onCreateWorktreeThread: (project: ProjectRecord, branchName: string) => Promise<void>;
  onSelectThread: (threadId: string) => void;
  onTogglePinThread: (threadId: string) => void;
  onForkThread: (thread: ThreadRecord) => void;
  onDeleteThread: (threadId: string) => void;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<Props> = ({
  t,
  activeNav,
  onChangeNav,
  projects,
  threads,
  activeThreadId,
  runningThreadIds,
  cliStatus,
  updateInfo,
  onNewThreadHome,
  onAddProject,
  onRemoveProject,
  onCreateThread,
  onCreateWorktreeThread,
  onSelectThread,
  onTogglePinThread,
  onForkThread,
  onDeleteThread,
  onOpenSettings,
}) => {
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(new Set());
  const [wtTargetProject, setWtTargetProject] = useState<ProjectRecord | null>(null);
  const [wtBranch, setWtBranch] = useState("feat/codex-task");
  const [wtBusy, setWtBusy] = useState(false);
  const [wtErr, setWtErr] = useState<string | null>(null);

  const pinnedThreads = threads
    .filter((t) => t.pinned)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const toggleCollapse = (id: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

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

  const renderThreadRow = (th: ThreadRecord) => {
    const isActive = activeNav === "threads" && th.id === activeThreadId;
    const isRunning = runningThreadIds.has(th.id);
    return (
      <div
        key={th.id}
        className={`thread-item ${isActive ? "active" : ""}`}
        onClick={() => {
          onChangeNav("threads");
          onSelectThread(th.id);
        }}
      >
        <div className="thread-meta">
          <div className="thread-title">{th.title}</div>
          <div className="thread-sub">
            {isRunning && <Loader2 size={10} className="spin" color="var(--accent)" />}
            {th.isWorktree && <span className="worktree-pill">worktree</span>}
            {th.computerUse && (
              <span style={{ color: "var(--accent)", fontSize: 10 }}>computer</span>
            )}
            <span>
              {th.messages.length} {t.msgUnit}
            </span>
          </div>
        </div>
        <div className="thread-hover-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className="icon-btn"
            onClick={() => onTogglePinThread(th.id)}
            title={th.pinned ? t.unpinThread : t.pinThread}
          >
            <Pin size={11} color={th.pinned ? "var(--accent)" : undefined} />
          </button>
          <button className="icon-btn" onClick={() => onForkThread(th)} title={t.forkThread}>
            <GitFork size={11} />
          </button>
          <button
            className="icon-btn"
            onClick={() => onDeleteThread(th.id)}
            title={t.deleteThread}
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <div className="sidebar-brand-row">
          <div className="brand-mark">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <rect x="2" y="2" width="20" height="20" rx="6" stroke="currentColor" strokeWidth="2" />
              <path d="M8 9l3.5 3L8 15" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M13 15h3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span>Codex</span>
          </div>
          <button className="icon-btn" onClick={onAddProject} title={t.addProjectTitle}>
            <FolderPlus size={14} />
          </button>
        </div>

        <button className="new-thread-btn" onClick={onNewThreadHome}>
          <SquarePen size={14} />
          <span>{t.newThread}</span>
        </button>
      </div>

      <nav className="sidebar-nav">
        <button
          className={`nav-item ${activeNav === "threads" ? "active" : ""}`}
          onClick={() => onChangeNav("threads")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <MessageSquare size={14} />
            {t.navThreads}
          </span>
        </button>
        <button
          className={`nav-item ${activeNav === "automations" ? "active" : ""}`}
          onClick={() => onChangeNav("automations")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Clock size={14} />
            {t.navAutomations}
          </span>
        </button>
        <button
          className={`nav-item ${activeNav === "skills" ? "active" : ""}`}
          onClick={() => onChangeNav("skills")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={14} />
            {t.navSkills}
          </span>
        </button>
      </nav>

      <div className="sidebar-scroll">
        {pinnedThreads.length > 0 && (
          <div className="project-group">
            <div className="sidebar-section-head">
              <span>{t.pinned}</span>
            </div>
            {pinnedThreads.map(renderThreadRow)}
          </div>
        )}

        <div className="sidebar-section-head">
          <span>{t.projects}</span>
          <button className="icon-btn" onClick={onAddProject} title={t.addProjectTitle}>
            <Plus size={12} />
          </button>
        </div>

        {projects.length === 0 ? (
          <div
            style={{
              padding: "12px 10px",
              color: "var(--text-muted)",
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            {t.noProjectsHint}
          </div>
        ) : (
          projects.map((proj) => {
            const collapsed = collapsedProjects.has(proj.id);
            const projThreads = threads
              .filter((t) => t.projectId === proj.id && !t.pinned)
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

            return (
              <div key={proj.id} className="project-group">
                <div
                  className="project-header"
                  title={proj.path}
                  onClick={() => toggleCollapse(proj.id)}
                >
                  <div className="project-name">
                    {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    <span>{proj.name}</span>
                  </div>
                  <div className="project-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="icon-btn"
                      onClick={() => {
                        onChangeNav("threads");
                        onCreateThread(proj.id);
                      }}
                      title={t.newProjectThread}
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => {
                        setWtErr(null);
                        setWtBranch(`feat/task-${Math.floor(Math.random() * 900 + 100)}`);
                        setWtTargetProject(proj);
                      }}
                      title={t.newWorktreeThread}
                    >
                      <GitBranch size={12} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => onRemoveProject(proj.id)}
                      title={t.removeProject}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                {!collapsed && projThreads.map(renderThreadRow)}
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <button className="settings-footer-btn" onClick={onOpenSettings}>
          <Settings size={15} />
          <span>{t.settings}</span>
          {updateInfo?.hasUpdate && (
            <span className="update-badge-dot" title={`${t.foundNewVersion} v${updateInfo.latestVersion}`} />
          )}
        </button>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 11,
            color: "var(--text-muted)",
            paddingRight: 4,
          }}
          title={
            !cliStatus?.installed
              ? "未检测到 agy CLI"
              : cliStatus.authenticated
                ? `agy ${cliStatus.version || ""} 已就绪`
                : "agy 待登录"
          }
        >
          <span
            className={`dot ${
              !cliStatus?.installed ? "err" : cliStatus.authenticated ? "ok" : "warn"
            }`}
          />
          <span>agy</span>
        </div>
      </div>

      {wtTargetProject && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 440 }}>
            <strong style={{ fontSize: 14 }}>{t.createWorktreeTitle}</strong>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              <code>{wtTargetProject.name}</code> · {t.createWorktreeDesc}
            </div>
            <input
              value={wtBranch}
              onChange={(e) => setWtBranch(e.target.value)}
              placeholder={t.branchPlaceholder}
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
                {t.cancel}
              </button>
              <button className="primary-btn" disabled={wtBusy} onClick={submitWorktree}>
                {wtBusy ? <Loader2 size={13} className="spin" /> : <GitBranch size={13} />}
                {t.createAndStart}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
