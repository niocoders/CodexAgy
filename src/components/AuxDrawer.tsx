import React, { useEffect, useMemo, useState } from "react";
import {
  Columns2,
  GitCommit,
  GitCompare,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows2,
  Send,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../api";
import type { I18nStrings } from "../i18n";
import type { GitStatusSummary, ShellExecResult, ThreadRecord } from "../types";

export type AuxTab = "changes" | "terminal";

interface Props {
  t: I18nStrings;
  open: boolean;
  activeTab: AuxTab;
  onChangeTab: (tab: AuxTab) => void;
  onClose: () => void;
  thread: ThreadRecord | null;
  onAskReviewDiff: (prompt: string) => void;
  onStatusCountChange?: (count: number) => void;
}

interface SplitRow {
  left: string;
  right: string;
  leftType: "ctx" | "del" | "hunk" | "empty";
  rightType: "ctx" | "add" | "hunk" | "empty";
}

function buildSplitRows(diffText: string): SplitRow[] {
  const rows: SplitRow[] = [];
  const lines = diffText.split(/\r?\n/);
  let delBuf: string[] = [];
  let addBuf: string[] = [];

  const flush = () => {
    const maxLen = Math.max(delBuf.length, addBuf.length);
    for (let i = 0; i < maxLen; i++) {
      const l = delBuf[i];
      const r = addBuf[i];
      rows.push({
        left: l ?? "",
        right: r ?? "",
        leftType: l !== undefined ? "del" : "empty",
        rightType: r !== undefined ? "add" : "empty",
      });
    }
    delBuf = [];
    addBuf = [];
  };

  for (const line of lines) {
    if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("diff ")) {
      continue;
    }
    if (line.startsWith("@@")) {
      flush();
      rows.push({ left: line, right: line, leftType: "hunk", rightType: "hunk" });
    } else if (line.startsWith("-")) {
      delBuf.push(line.slice(1));
    } else if (line.startsWith("+")) {
      addBuf.push(line.slice(1));
    } else {
      flush();
      const ctx = line.startsWith(" ") ? line.slice(1) : line;
      rows.push({ left: ctx, right: ctx, leftType: "ctx", rightType: "ctx" });
    }
  }
  flush();
  return rows;
}

export const AuxDrawer: React.FC<Props> = ({
  t,
  open,
  activeTab,
  onChangeTab,
  onClose,
  thread,
  onAskReviewDiff,
  onStatusCountChange,
}) => {
  const [gitStatus, setGitStatus] = useState<GitStatusSummary | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState("");
  const [diffMode, setDiffMode] = useState<"unified" | "split">("unified");
  const [commitMsg, setCommitMsg] = useState("");
  const [reviseNote, setReviseNote] = useState("");
  const [gitBusy, setGitBusy] = useState(false);
  const [gitErr, setGitErr] = useState<string | null>(null);

  const [shellCmd, setShellCmd] = useState("");
  const [shellHistory, setShellHistory] = useState<
    Array<{ cmd: string; res: ShellExecResult }>
  >([]);
  const [shellBusy, setShellBusy] = useState(false);

  const workspacePath = thread?.workspacePath ?? null;

  const refreshGit = async () => {
    if (!workspacePath) {
      onStatusCountChange?.(0);
      return;
    }
    setGitBusy(true);
    setGitErr(null);
    try {
      const st = await api.getGitStatus(workspacePath);
      setGitStatus(st);
      onStatusCountChange?.(st.isRepo ? st.files.length : 0);
      if (st.isRepo) {
        const target =
          selectedFile && st.files.some((f) => f.path === selectedFile)
            ? selectedFile
            : st.files[0]?.path ?? null;
        setSelectedFile(target);
        const diff = await api.getGitDiff(workspacePath, target ?? undefined, false);
        setDiffText(diff);
      } else {
        setDiffText("");
      }
    } catch (e) {
      setGitErr(String(e));
    } finally {
      setGitBusy(false);
    }
  };

  useEffect(() => {
    refreshGit();
  }, [workspacePath, thread?.messages.length]);

  useEffect(() => {
    if (open && activeTab === "changes") {
      refreshGit();
    }
  }, [open, activeTab]);

  const splitRows = useMemo(
    () => (diffMode === "split" && diffText ? buildSplitRows(diffText) : []),
    [diffMode, diffText]
  );

  if (!open) return null;

  const selectFileDiff = async (filePath: string, staged: boolean) => {
    if (!workspacePath) return;
    setSelectedFile(filePath);
    try {
      const diff = await api.getGitDiff(workspacePath, filePath, staged);
      setDiffText(diff || "(无文本差异)");
    } catch (e) {
      setDiffText(String(e));
    }
  };

  const runShell = async () => {
    if (!workspacePath || !shellCmd.trim() || shellBusy) return;
    const cmd = shellCmd.trim();
    setShellCmd("");
    setShellBusy(true);
    try {
      const res = await api.runWorkspaceShell(workspacePath, cmd);
      setShellHistory((prev) => [...prev, { cmd, res }]);
    } catch (e) {
      setShellHistory((prev) => [
        ...prev,
        {
          cmd,
          res: { stdout: "", stderr: String(e), exitCode: 1, durationMs: 0 },
        },
      ]);
    } finally {
      setShellBusy(false);
    }
  };

  return (
    <aside className="aux-drawer">
      <div className="aux-tabs">
        <div style={{ display: "flex", gap: 4 }}>
          <button
            className={`aux-tab ${activeTab === "changes" ? "active" : ""}`}
            onClick={() => onChangeTab("changes")}
          >
            <GitCompare size={13} />
            {t.changesBtn} {gitStatus?.files.length ? `(${gitStatus.files.length})` : ""}
          </button>
          <button
            className={`aux-tab ${activeTab === "terminal" ? "active" : ""}`}
            onClick={() => onChangeTab("terminal")}
          >
            <Terminal size={13} />
            {t.terminalTab}
          </button>
        </div>
        <button className="icon-btn" onClick={onClose} title={t.closePanel}>
          <X size={15} />
        </button>
      </div>

      <div className="aux-body">
        {activeTab === "changes" && (
          <>
            {!workspacePath ? (
              <div style={{ color: "var(--text-muted)" }}>{t.noWorkspaceGit}</div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ fontSize: 12 }}>
                    {gitStatus?.isRepo ? (
                      <>
                        <code>{gitStatus.branch || "HEAD"}</code>{" "}
                        {gitStatus.aheadBehind && (
                          <span style={{ color: "var(--text-muted)" }}>
                            ({gitStatus.aheadBehind})
                          </span>
                        )}
                      </>
                    ) : (
                      <span style={{ color: "var(--text-muted)" }}>{t.notGitRepo}</span>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      className="icon-btn"
                      onClick={() =>
                        setDiffMode((m) => (m === "unified" ? "split" : "unified"))
                      }
                      title={diffMode === "unified" ? "Split diff" : "Unified diff"}
                    >
                      {diffMode === "unified" ? <Columns2 size={13} /> : <Rows2 size={13} />}
                    </button>
                    <button className="secondary-btn" onClick={refreshGit} disabled={gitBusy}>
                      <RefreshCw size={12} className={gitBusy ? "spin" : ""} />
                      {t.refresh}
                    </button>
                    {gitStatus?.isRepo && gitStatus.files.length > 0 && (
                      <button
                        className="secondary-btn"
                        onClick={async () => {
                          await api.gitStageFiles(workspacePath, [], true);
                          await refreshGit();
                        }}
                      >
                        {t.stageAll}
                      </button>
                    )}
                  </div>
                </div>

                {gitErr && <div className="error-box">{gitErr}</div>}

                {gitStatus?.isRepo && (
                  <>
                    <div
                      style={{
                        border: "1px solid var(--border-subtle)",
                        borderRadius: 8,
                        padding: 6,
                        maxHeight: 155,
                        overflowY: "auto",
                        background: "var(--bg-app)",
                      }}
                    >
                      {gitStatus.files.length === 0 ? (
                        <div style={{ padding: 8, color: "var(--text-muted)", fontSize: 12 }}>
                          {t.cleanRepo}
                        </div>
                      ) : (
                        gitStatus.files.map((f) => (
                          <div
                            key={`${f.path}-${f.statusCode}`}
                            className={`file-row ${selectedFile === f.path ? "active" : ""}`}
                            onClick={() => selectFileDiff(f.path, f.staged && !f.unstaged)}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                              <span
                                style={{
                                  fontFamily: "var(--font-mono)",
                                  fontSize: 11,
                                  color: f.untracked
                                    ? "var(--accent)"
                                    : f.staged
                                      ? "var(--accent-blue)"
                                      : "var(--warn)",
                                }}
                              >
                                {f.statusCode}
                              </span>
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                  fontFamily: "var(--font-mono)",
                                  fontSize: 11.5,
                                }}
                              >
                                {f.path}
                              </span>
                            </div>
                            <div style={{ display: "flex", gap: 2 }} onClick={(e) => e.stopPropagation()}>
                              <button
                                className="icon-btn"
                                title={f.staged ? "取消暂存" : "暂存"}
                                onClick={async () => {
                                  await api.gitStageFiles(
                                    workspacePath,
                                    [f.path],
                                    !f.staged || f.unstaged
                                  );
                                  await refreshGit();
                                }}
                              >
                                <Plus size={12} />
                              </button>
                              <button
                                className="icon-btn"
                                title="撤销改动"
                                onClick={async () => {
                                  await api.gitDiscardFile(workspacePath, f.path, f.statusCode);
                                  await refreshGit();
                                }}
                              >
                                <RotateCcw size={12} />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="diff-viewer">
                      {!diffText ? (
                        <div style={{ padding: 12, color: "var(--text-muted)" }}>
                          {t.selectFileDiff}
                        </div>
                      ) : diffMode === "split" ? (
                        <div className="diff-split-grid">
                          {splitRows.map((row, idx) => (
                            <React.Fragment key={idx}>
                              <div
                                className={`diff-split-cell left ${
                                  row.leftType === "del"
                                    ? "diff-line del"
                                    : row.leftType === "hunk"
                                      ? "diff-line hunk"
                                      : ""
                                }`}
                              >
                                {row.left || " "}
                              </div>
                              <div
                                className={`diff-split-cell ${
                                  row.rightType === "add"
                                    ? "diff-line add"
                                    : row.rightType === "hunk"
                                      ? "diff-line hunk"
                                      : ""
                                }`}
                              >
                                {row.right || " "}
                              </div>
                            </React.Fragment>
                          ))}
                        </div>
                      ) : (
                        diffText.split(/\r?\n/).map((line, i) => {
                          let cls = "diff-line";
                          if (line.startsWith("+") && !line.startsWith("+++")) cls += " add";
                          else if (line.startsWith("-") && !line.startsWith("---")) cls += " del";
                          else if (line.startsWith("@@")) cls += " hunk";
                          return (
                            <div key={i} className={cls}>
                              {line || " "}
                            </div>
                          );
                        })
                      )}
                    </div>

                    {selectedFile && (
                      <div style={{ display: "flex", gap: 6 }}>
                        <input
                          value={reviseNote}
                          onChange={(e) => setReviseNote(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && reviseNote.trim()) {
                              onAskReviewDiff(
                                `针对 @${selectedFile} 的当前修改，请按以下要求调整：${reviseNote.trim()}`
                              );
                              setReviseNote("");
                            }
                          }}
                          placeholder={t.revisePlaceholder}
                          style={{
                            flex: 1,
                            padding: "6px 9px",
                            borderRadius: 7,
                            border: "1px solid var(--border-subtle)",
                            background: "var(--bg-app)",
                            fontSize: 12,
                          }}
                        />
                        <button
                          className="secondary-btn"
                          disabled={!reviseNote.trim()}
                          onClick={() => {
                            onAskReviewDiff(
                              `针对 @${selectedFile} 的当前修改，请按以下要求调整：${reviseNote.trim()}`
                            );
                            setReviseNote("");
                          }}
                        >
                          <Send size={12} />
                        </button>
                      </div>
                    )}

                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        placeholder={t.commitPlaceholder}
                        style={{
                          flex: 1,
                          padding: "6px 9px",
                          borderRadius: 7,
                          border: "1px solid var(--border-subtle)",
                          background: "var(--bg-app)",
                          fontSize: 12,
                        }}
                      />
                      <button
                        className="primary-btn"
                        disabled={!commitMsg.trim()}
                        onClick={async () => {
                          setGitErr(null);
                          try {
                            await api.gitCommitChanges(workspacePath, commitMsg);
                            setCommitMsg("");
                            await refreshGit();
                          } catch (e) {
                            setGitErr(String(e));
                          }
                        }}
                      >
                        <GitCommit size={13} />
                        {t.commitBtn}
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </>
        )}

        {activeTab === "terminal" && (
          <>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              {t.workspaceTerminal}: {workspacePath || "-"}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                value={shellCmd}
                disabled={!workspacePath || shellBusy}
                onChange={(e) => setShellCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") runShell();
                }}
                placeholder={t.terminalPlaceholder}
                style={{
                  flex: 1,
                  padding: "7px 9px",
                  borderRadius: 7,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-app)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 12,
                }}
              />
              <button className="primary-btn" disabled={!workspacePath || shellBusy} onClick={runShell}>
                {t.runBtn}
              </button>
            </div>

            <div className="log-terminal" style={{ flex: 1, height: "auto", minHeight: 340 }}>
              {shellHistory.length === 0
                ? t.terminalEmpty
                : shellHistory.map((item, idx) => (
                    <div key={idx} style={{ marginBottom: 12 }}>
                      <div style={{ color: "var(--accent)", fontWeight: 600 }}>
                        $ {item.cmd} (exit {item.res.exitCode} · {item.res.durationMs}ms)
                      </div>
                      {item.res.stdout && <div>{item.res.stdout}</div>}
                      {item.res.stderr && (
                        <div style={{ color: "var(--warn)" }}>{item.res.stderr}</div>
                      )}
                    </div>
                  ))}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
