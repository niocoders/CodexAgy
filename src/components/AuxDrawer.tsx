import React, { useEffect, useState } from "react";
import {
  Activity,
  Check,
  Download,
  FileCode2,
  GitCommit,
  GitCompare,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import { api } from "../api";
import type { CliStatus, GitStatusSummary, ShellExecResult, ThreadRecord } from "../types";

export type AuxTab = "changes" | "terminal" | "config" | "cli";

interface Props {
  open: boolean;
  activeTab: AuxTab;
  onChangeTab: (tab: AuxTab) => void;
  thread: ThreadRecord | null;
  cliStatus: CliStatus | null;
  customAgyPath: string;
  rawEvents: string[];
  lastCommandPreview: string | null;
  onSaveCustomAgyPath: (path: string) => Promise<void>;
  onRunAutoInstall: () => Promise<void>;
  onLaunchLogin: () => Promise<void>;
  onRefreshCliStatus: () => Promise<void>;
  onAskReviewDiff: (prompt: string) => void;
}

export const AuxDrawer: React.FC<Props> = ({
  open,
  activeTab,
  onChangeTab,
  thread,
  cliStatus,
  customAgyPath,
  rawEvents,
  lastCommandPreview,
  onSaveCustomAgyPath,
  onRunAutoInstall,
  onLaunchLogin,
  onRefreshCliStatus,
  onAskReviewDiff,
}) => {
  const [gitStatus, setGitStatus] = useState<GitStatusSummary | null>(null);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState("");
  const [commitMsg, setCommitMsg] = useState("");
  const [gitBusy, setGitBusy] = useState(false);
  const [gitErr, setGitErr] = useState<string | null>(null);

  const [shellCmd, setShellCmd] = useState("");
  const [shellHistory, setShellHistory] = useState<
    Array<{ cmd: string; res: ShellExecResult }>
  >([]);
  const [shellBusy, setShellBusy] = useState(false);

  const [agentsMd, setAgentsMd] = useState("");
  const [agentsSaved, setAgentsSaved] = useState(false);
  const [mcpText, setMcpText] = useState("");
  const [pluginsText, setPluginsText] = useState("");
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpCmd, setNewMcpCmd] = useState("");

  const [pathDraft, setPathDraft] = useState(customAgyPath);
  const [usageJson, setUsageJson] = useState<string>("");
  const [updateMsg, setUpdateMsg] = useState<string>("");

  const workspacePath = thread?.workspacePath ?? null;

  useEffect(() => {
    setPathDraft(customAgyPath);
  }, [customAgyPath]);

  const refreshGit = async () => {
    if (!workspacePath) return;
    setGitBusy(true);
    setGitErr(null);
    try {
      const st = await api.getGitStatus(workspacePath);
      setGitStatus(st);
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

  const refreshConfigTab = async () => {
    if (!workspacePath) return;
    try {
      const md = await api.readAgentsMd(workspacePath);
      setAgentsMd(md);
    } catch {
      // ignore
    }
    if (cliStatus?.installed) {
      api
        .runAgySubcommand("mcp", ["list"], workspacePath)
        .then((o) => setMcpText(o.stdout || o.stderr || "(无已配置 MCP 服务)"))
        .catch(() => {});
      api
        .runAgySubcommand("plugin", ["list"], workspacePath)
        .then((o) => setPluginsText(o.stdout || o.stderr || "(无已安装插件)"))
        .catch(() => {});
    }
  };

  useEffect(() => {
    if (!open) return;
    if (activeTab === "changes") refreshGit();
    if (activeTab === "config") refreshConfigTab();
  }, [open, activeTab, workspacePath, cliStatus?.installed]);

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
        <button
          className={`aux-tab ${activeTab === "changes" ? "active" : ""}`}
          onClick={() => onChangeTab("changes")}
        >
          <GitCompare size={13} />
          Git Diff
        </button>
        <button
          className={`aux-tab ${activeTab === "terminal" ? "active" : ""}`}
          onClick={() => onChangeTab("terminal")}
        >
          <Terminal size={13} />
          Terminal
        </button>
        <button
          className={`aux-tab ${activeTab === "config" ? "active" : ""}`}
          onClick={() => onChangeTab("config")}
        >
          <Wrench size={13} />
          MCP & AGENTS
        </button>
        <button
          className={`aux-tab ${activeTab === "cli" ? "active" : ""}`}
          onClick={() => onChangeTab("cli")}
        >
          <Activity size={13} />
          CLI & NDJSON
        </button>
      </div>

      <div className="aux-body">
        {activeTab === "changes" && (
          <>
            {!workspacePath ? (
              <div style={{ color: "var(--text-muted)" }}>请先选择项目线程查看 Git 改动。</div>
            ) : (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ fontSize: 12 }}>
                    {gitStatus?.isRepo ? (
                      <>
                        分支 <code>{gitStatus.branch || "HEAD"}</code>{" "}
                        {gitStatus.aheadBehind && (
                          <span style={{ color: "var(--text-muted)" }}>
                            ({gitStatus.aheadBehind})
                          </span>
                        )}
                      </>
                    ) : (
                      <span style={{ color: "var(--text-muted)" }}>当前目录不是 Git 仓库</span>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button className="secondary-btn" onClick={refreshGit} disabled={gitBusy}>
                      <RefreshCw size={12} className={gitBusy ? "spin" : ""} />
                      刷新
                    </button>
                    {gitStatus?.isRepo && gitStatus.files.length > 0 && (
                      <button
                        className="secondary-btn"
                        onClick={async () => {
                          await api.gitStageFiles(workspacePath, [], true);
                          await refreshGit();
                        }}
                      >
                        全部暂存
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
                        maxHeight: 165,
                        overflowY: "auto",
                        background: "var(--bg-app)",
                      }}
                    >
                      {gitStatus.files.length === 0 ? (
                        <div style={{ padding: 8, color: "var(--text-muted)", fontSize: 12 }}>
                          工作区干净，无未提交改动。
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
                            <div
                              style={{ display: "flex", gap: 2 }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                className="icon-btn"
                                title={f.staged ? "取消暂存" : "暂存文件"}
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
                                title="丢弃改动 (Revert)"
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
                      {diffText ? (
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
                      ) : (
                        <div style={{ padding: 12, color: "var(--text-muted)" }}>
                          选择上方文件以查看 Unified Diff
                        </div>
                      )}
                    </div>

                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        placeholder="输入 Commit Message..."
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
                        提交
                      </button>
                    </div>

                    {selectedFile && (
                      <button
                        className="secondary-btn"
                        onClick={() =>
                          onAskReviewDiff(
                            `请重点审查文件 @${selectedFile} 的当前 Git 改动，指出问题并建议优化方案。`
                          )
                        }
                      >
                        让 agy 审查当前选中文件 Diff
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}

        {activeTab === "terminal" && (
          <>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              工作区直连终端：{workspacePath || "未选择工作区"}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                value={shellCmd}
                disabled={!workspacePath || shellBusy}
                onChange={(e) => setShellCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") runShell();
                }}
                placeholder="输入本地命令，例如 git status / cargo test..."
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
                运行
              </button>
            </div>

            <div className="log-terminal" style={{ flex: 1, height: "auto", minHeight: 320 }}>
              {shellHistory.length === 0
                ? "在上方输入命令并在当前工作区执行。"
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

        {activeTab === "config" && (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <strong style={{ fontSize: 12.5 }}>
                <FileCode2 size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
                工作区 AGENTS.md 规则
              </strong>
              <button
                className="primary-btn"
                disabled={!workspacePath}
                onClick={async () => {
                  if (!workspacePath) return;
                  await api.writeAgentsMd(workspacePath, agentsMd);
                  setAgentsSaved(true);
                  setTimeout(() => setAgentsSaved(false), 1500);
                }}
                style={{ padding: "4px 10px" }}
              >
                {agentsSaved ? <Check size={12} /> : <Save size={12} />}
                {agentsSaved ? "已保存" : "保存 AGENTS.md"}
              </button>
            </div>
            <textarea
              value={agentsMd}
              disabled={!workspacePath}
              onChange={(e) => setAgentsMd(e.target.value)}
              rows={8}
              placeholder="在此编写项目级 AGENTS.md 指令，Antigravity CLI 会原生自动加载该文件..."
              style={{
                padding: 9,
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-code)",
                fontFamily: "var(--font-mono)",
                fontSize: 11.5,
              }}
            />

            <strong style={{ fontSize: 12.5, marginTop: 4 }}>MCP 服务管理 (`agy mcp`)</strong>
            <div style={{ display: "flex", gap: 4 }}>
              <input
                value={newMcpName}
                onChange={(e) => setNewMcpName(e.target.value)}
                placeholder="名称 (如 github)"
                style={{
                  width: 110,
                  padding: "5px 7px",
                  borderRadius: 6,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-app)",
                  fontSize: 11.5,
                }}
              />
              <input
                value={newMcpCmd}
                onChange={(e) => setNewMcpCmd(e.target.value)}
                placeholder="命令/URL (如 npx -y @modelcontextprotocol/server-filesystem)"
                style={{
                  flex: 1,
                  padding: "5px 7px",
                  borderRadius: 6,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--bg-app)",
                  fontSize: 11.5,
                }}
              />
              <button
                className="secondary-btn"
                disabled={!cliStatus?.installed || !newMcpName.trim() || !newMcpCmd.trim()}
                onClick={async () => {
                  const parts = newMcpCmd.trim().split(/\s+/);
                  await api.runAgySubcommand(
                    "mcp",
                    ["add", newMcpName.trim(), ...parts],
                    workspacePath ?? undefined
                  );
                  setNewMcpName("");
                  setNewMcpCmd("");
                  refreshConfigTab();
                }}
              >
                <Plus size={12} />
                添加
              </button>
            </div>
            <pre
              className="log-terminal"
              style={{ height: 110, margin: 0, fontSize: 11 }}
            >
              {mcpText || "点击刷新或等待加载 agy mcp list..."}
            </pre>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <strong style={{ fontSize: 12.5 }}>已安装插件 (`agy plugin list`)</strong>
              <button className="icon-btn" onClick={refreshConfigTab}>
                <RefreshCw size={12} />
              </button>
            </div>
            <pre className="log-terminal" style={{ height: 100, margin: 0, fontSize: 11 }}>
              {pluginsText || "(无)"}
            </pre>
          </>
        )}

        {activeTab === "cli" && (
          <>
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-app)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
                fontSize: 12,
              }}
            >
              <div>
                <strong>官方 CLI 状态：</strong>
                {cliStatus?.installed ? (
                  <span style={{ color: "var(--accent)" }}>已安装 ({cliStatus.version || "已就绪"})</span>
                ) : (
                  <span style={{ color: "var(--danger)" }}>未安装</span>
                )}
              </div>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, wordBreak: "break-all" }}>
                路径: {cliStatus?.binaryPath || "(未检测到)"}
              </div>
              <div>
                <strong>认证状态：</strong>
                {cliStatus?.authenticated ? (
                  <span style={{ color: "var(--accent)" }}>已认证</span>
                ) : (
                  <span style={{ color: "var(--warn)" }}>{cliStatus?.authHint}</span>
                )}
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                <button className="primary-btn" onClick={onRunAutoInstall} style={{ padding: "5px 9px" }}>
                  <Download size={12} />
                  自动安装 / 修复 agy
                </button>
                <button className="secondary-btn" onClick={onLaunchLogin}>
                  <Terminal size={12} />
                  打开登录终端
                </button>
                <button
                  className="secondary-btn"
                  disabled={!cliStatus?.installed}
                  onClick={async () => {
                    try {
                      const u = await api.getAgyUsage();
                      setUsageJson(JSON.stringify(u, null, 2));
                    } catch (e) {
                      setUsageJson(String(e));
                    }
                  }}
                >
                  查询额度 (agy usage)
                </button>
                <button
                  className="secondary-btn"
                  disabled={!cliStatus?.installed}
                  onClick={async () => {
                    try {
                      const out = await api.updateAgyCli();
                      setUpdateMsg(out.stdout || out.stderr || "检查完成");
                      await onRefreshCliStatus();
                    } catch (e) {
                      setUpdateMsg(String(e));
                    }
                  }}
                >
                  更新 CLI (agy update)
                </button>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                自定义 agy 可执行文件路径（留空则自动探测）：
              </label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  value={pathDraft}
                  onChange={(e) => setPathDraft(e.target.value)}
                  placeholder="C:\Users\...\AppData\Local\agy\bin\agy.exe"
                  style={{
                    flex: 1,
                    padding: "5px 8px",
                    borderRadius: 6,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-app)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 11.5,
                  }}
                />
                <button
                  className="secondary-btn"
                  onClick={() => onSaveCustomAgyPath(pathDraft)}
                >
                  应用
                </button>
                {pathDraft && (
                  <button
                    className="icon-btn"
                    onClick={() => {
                      setPathDraft("");
                      onSaveCustomAgyPath("");
                    }}
                    title="清除自定义路径"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>

            {updateMsg && <div className="notice-box">{updateMsg}</div>}

            {usageJson && (
              <div>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginBottom: 4 }}>
                  配额查询结果 (`agy usage --output-format json`):
                </div>
                <pre className="log-terminal" style={{ height: 110, margin: 0 }}>
                  {usageJson}
                </pre>
              </div>
            )}

            <div>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginBottom: 4 }}>
                最近一次底层执行的真实 `agy` 命令：
              </div>
              <div
                style={{
                  padding: 8,
                  borderRadius: 7,
                  background: "var(--bg-code)",
                  border: "1px solid var(--border-subtle)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 11,
                  wordBreak: "break-all",
                }}
              >
                {lastCommandPreview || "(尚未发起对话)"}
              </div>
            </div>

            <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginBottom: 4 }}>
                实时 NDJSON 事件流 (`--output-format stream-json`):
              </div>
              <div className="log-terminal" style={{ flex: 1, minHeight: 160 }}>
                {rawEvents.length === 0 ? "(等待事件流...)" : rawEvents.join("\n")}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
