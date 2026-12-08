import React, { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../api";
import {
  DEFAULT_COMPUTER_USE_CONFIG,
  EXECUTION_MODES,
  type AppVersionInfo,
  type CliStatus,
  type ComputerUseConfig,
  type ExecutionMode,
  type PersistedState,
  type ScreenPreviewPayload,
  type UpdateInfo,
  type UpdateProgressEvent,
} from "../types";

export type SettingsTab = "general" | "computer_use" | "cli" | "mcp" | "updates";

interface Props {
  open: boolean;
  initialTab?: SettingsTab;
  persisted: PersistedState;
  cliStatus: CliStatus | null;
  versionInfo: AppVersionInfo | null;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  downloadingUpdate: boolean;
  updateProgress: UpdateProgressEvent | null;
  updateError: string | null;
  rawEvents: string[];
  lastCommandPreview: string | null;
  activeWorkspacePath: string | null;
  onUpdatePersisted: (patch: Partial<PersistedState>) => void;
  onSaveComputerUse: (cfg: ComputerUseConfig) => Promise<void>;
  onSaveCustomAgyPath: (path: string) => Promise<void>;
  onRunAutoInstall: () => Promise<void>;
  onLaunchLogin: () => Promise<void>;
  onRefreshCliStatus: () => Promise<void>;
  onCheckUpdate: (repoOverride?: string) => Promise<void>;
  onDownloadAndInstall: (silent: boolean) => Promise<void>;
  onClose: () => void;
}

interface QuotaBucket {
  name: string;
  pct: number;
  reset: string;
}

function parseQuotaBuckets(usage: Record<string, unknown> | null): QuotaBucket[] {
  const cmd = usage?.command as Record<string, unknown> | undefined;
  const data = cmd?.data as Record<string, unknown> | undefined;
  const groups = data?.groups as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(groups)) return [];
  const out: QuotaBucket[] = [];
  for (const g of groups) {
    const gName = String(g.name ?? "");
    const buckets = g.buckets as Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(buckets)) continue;
    for (const b of buckets) {
      const frac = typeof b.remaining_fraction === "number" ? b.remaining_fraction : null;
      if (frac === null) continue;
      out.push({
        name: `${gName} · ${String(b.name ?? "")}`,
        pct: Math.round(frac * 100),
        reset: String(b.reset_time ?? ""),
      });
    }
  }
  return out;
}

export const SettingsModal: React.FC<Props> = ({
  open,
  initialTab = "general",
  persisted,
  cliStatus,
  versionInfo,
  updateInfo,
  checkingUpdate,
  downloadingUpdate,
  updateProgress,
  updateError,
  rawEvents,
  lastCommandPreview,
  activeWorkspacePath,
  onUpdatePersisted,
  onSaveComputerUse,
  onSaveCustomAgyPath,
  onRunAutoInstall,
  onLaunchLogin,
  onRefreshCliStatus,
  onCheckUpdate,
  onDownloadAndInstall,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const cu = persisted.computerUse ?? DEFAULT_COMPUTER_USE_CONFIG;

  const [newAllowedApp, setNewAllowedApp] = useState("");
  const [preview, setPreview] = useState<ScreenPreviewPayload | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);

  const [pathDraft, setPathDraft] = useState(persisted.customAgyPath ?? "");
  const [usageData, setUsageData] = useState<Record<string, unknown> | null>(
    (cliStatus?.usageSummary as Record<string, unknown> | null) ?? null
  );
  const [updateMsg, setUpdateMsg] = useState("");

  const [mcpList, setMcpList] = useState("");
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpCmd, setNewMcpCmd] = useState("");

  const [repoDraft, setRepoDraft] = useState(
    persisted.updateRepo || versionInfo?.defaultRepo || "niocoders/CodexAgy"
  );
  const [silentInstall, setSilentInstall] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setPathDraft(persisted.customAgyPath ?? "");
      setRepoDraft(
        persisted.updateRepo || versionInfo?.defaultRepo || "niocoders/CodexAgy"
      );
      if (cliStatus?.usageSummary) {
        setUsageData(cliStatus.usageSummary);
      }
    }
  }, [open, initialTab]);

  const loadMcpList = () => {
    if (!cliStatus?.installed) return;
    api
      .runAgySubcommand("mcp", ["list"], activeWorkspacePath ?? undefined)
      .then((o) => setMcpList(o.stdout || o.stderr || "(无已配置 MCP 服务)"))
      .catch(() => {});
  };

  useEffect(() => {
    if (open && tab === "mcp") {
      loadMcpList();
    }
  }, [open, tab]);

  if (!open) return null;

  const currentVersion = versionInfo?.currentVersion || "0.2.0";
  const isWinExe = Boolean(
    updateInfo?.assetName && updateInfo.assetName.toLowerCase().endsWith(".exe")
  );
  const sizeMb =
    updateInfo && updateInfo.assetSize > 0
      ? (updateInfo.assetSize / 1_048_576).toFixed(2)
      : null;

  const quotaBuckets = parseQuotaBuckets(usageData);

  return (
    <div className="modal-backdrop">
      <div className="settings-modal">
        <div className="settings-sidebar">
          <div style={{ padding: "4px 10px 10px", fontWeight: 600, fontSize: 13 }}>
            Settings
          </div>
          <button
            className={`settings-nav-btn ${tab === "general" ? "active" : ""}`}
            onClick={() => setTab("general")}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Sliders size={14} />
              General
            </span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "computer_use" ? "active" : ""}`}
            onClick={() => setTab("computer_use")}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Monitor size={14} />
              Computer use
            </span>
            {cu.enabled && <span className="dot ok" />}
          </button>
          <button
            className={`settings-nav-btn ${tab === "cli" ? "active" : ""}`}
            onClick={() => setTab("cli")}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Activity size={14} />
              Antigravity CLI
            </span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "mcp" ? "active" : ""}`}
            onClick={() => setTab("mcp")}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Wrench size={14} />
              MCP Servers
            </span>
          </button>
          <button
            className={`settings-nav-btn ${tab === "updates" ? "active" : ""}`}
            onClick={() => setTab("updates")}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={14} />
              Updates & About
            </span>
            {updateInfo?.hasUpdate && <span className="dot ok" />}
          </button>
        </div>

        <div className="settings-content">
          <div className="settings-header">
            <strong style={{ fontSize: 14.5 }}>
              {tab === "general"
                ? "General"
                : tab === "computer_use"
                  ? "Computer use"
                  : tab === "cli"
                    ? "Antigravity CLI (agy)"
                    : tab === "mcp"
                      ? "MCP Servers"
                      : "Updates & About"}
            </strong>
            {!downloadingUpdate && (
              <button className="icon-btn" onClick={onClose} title="关闭设置">
                <X size={16} />
              </button>
            )}
          </div>

          <div className="settings-scroll">
            {tab === "general" && (
              <>
                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>界面主题 (Appearance)</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      切换深色 Codex 黑曜石主题或浅色主题
                    </div>
                  </div>
                  <select
                    className="pill-select"
                    value={persisted.theme}
                    onChange={(e) =>
                      onUpdatePersisted({ theme: e.target.value as "dark" | "light" })
                    }
                  >
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                  </select>
                </div>

                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>默认执行策略 (Default Approval Mode)</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      新建线程时的默认权限级别
                    </div>
                  </div>
                  <select
                    className="pill-select"
                    value={persisted.defaultMode}
                    onChange={(e) =>
                      onUpdatePersisted({ defaultMode: e.target.value as ExecutionMode })
                    }
                  >
                    {EXECUTION_MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>终端沙盒隔离 (--sandbox)</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      默认启用 OS 容器沙盒约束本地命令执行
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={persisted.defaultSandbox}
                    onChange={(e) =>
                      onUpdatePersisted({ defaultSandbox: e.target.checked })
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>外部编辑器 (Open in Editor)</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      点击线程顶栏 Open 时的默认外部工具
                    </div>
                  </div>
                  <select
                    className="pill-select"
                    value={persisted.preferredEditor || "code"}
                    onChange={(e) =>
                      onUpdatePersisted({ preferredEditor: e.target.value })
                    }
                  >
                    <option value="vscode">VS Code</option>
                    <option value="cursor">Cursor</option>
                    <option value="explorer">系统文件管理器</option>
                  </select>
                </div>
              </>
            )}

            {tab === "computer_use" && (
              <>
                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>启用 Computer Use 能力</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      通过内置 MCP 服务 (<code>codex-computer-use</code>) 让模型查看桌面屏幕、移动点击鼠标、输入文字与操作桌面应用。
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={cu.enabled}
                    onChange={(e) =>
                      onSaveComputerUse({ ...cu, enabled: e.target.checked })
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>控制桌面应用 (Desktop Apps)</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      允许截取桌面屏幕并发送鼠标/键盘事件（Windows 下目标应用需保持在桌面可见）。
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={cu.desktopControl}
                    disabled={!cu.enabled}
                    onChange={(e) =>
                      onSaveComputerUse({ ...cu, desktopControl: e.target.checked })
                    }
                  />
                </div>

                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>浏览器自动化 (Browser Use)</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      允许在开启 Computer Use 的线程中调用 Antigravity 原生 <code>browser_subagent</code> 操控浏览器。
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={cu.browserUse}
                    disabled={!cu.enabled}
                    onChange={(e) =>
                      onSaveComputerUse({ ...cu, browserUse: e.target.checked })
                    }
                  />
                </div>

                <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>允许操控的应用范围 (Always-Allowed Apps)</div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        选择允许操控桌面任意可见窗口，或仅限白名单内的可执行程序
                      </div>
                    </div>
                    <select
                      className="pill-select"
                      value={cu.accessMode}
                      onChange={(e) =>
                        onSaveComputerUse({
                          ...cu,
                          accessMode: e.target.value as "any" | "allowlist",
                        })
                      }
                    >
                      <option value="any">允许任意桌面应用</option>
                      <option value="allowlist">仅限白名单应用</option>
                    </select>
                  </div>

                  {cu.accessMode === "allowlist" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {cu.allowedApps.map((app) => (
                          <span
                            key={app}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              padding: "3px 8px",
                              borderRadius: 999,
                              background: "var(--bg-elevated)",
                              border: "1px solid var(--border-subtle)",
                              fontFamily: "var(--font-mono)",
                              fontSize: 11.5,
                            }}
                          >
                            {app}
                            <button
                              className="icon-btn"
                              style={{ padding: 1 }}
                              onClick={() =>
                                onSaveComputerUse({
                                  ...cu,
                                  allowedApps: cu.allowedApps.filter((a) => a !== app),
                                })
                              }
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        <input
                          value={newAllowedApp}
                          onChange={(e) => setNewAllowedApp(e.target.value)}
                          placeholder="输入进程名（例如 excel.exe）"
                          style={{
                            flex: 1,
                            padding: "5px 9px",
                            borderRadius: 7,
                            border: "1px solid var(--border-subtle)",
                            background: "var(--bg-panel)",
                            fontSize: 12,
                          }}
                        />
                        <button
                          className="secondary-btn"
                          disabled={!newAllowedApp.trim()}
                          onClick={() => {
                            const clean = newAllowedApp.trim();
                            if (!cu.allowedApps.includes(clean)) {
                              onSaveComputerUse({
                                ...cu,
                                allowedApps: [...cu.allowedApps, clean],
                              });
                            }
                            setNewAllowedApp("");
                          }}
                        >
                          <Plus size={12} />
                          添加
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>实时桌面感知自检</div>
                      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                        测试抓取当前主屏幕分辨率、可见窗口数与预览截图
                      </div>
                    </div>
                    <button
                      className="secondary-btn"
                      disabled={previewBusy}
                      onClick={async () => {
                        setPreviewBusy(true);
                        setPreviewErr(null);
                        try {
                          const p = await api.testComputerUseScreenshot();
                          setPreview(p);
                        } catch (e) {
                          setPreviewErr(String(e));
                        } finally {
                          setPreviewBusy(false);
                        }
                      }}
                    >
                      {previewBusy ? <Loader2 size={12} className="spin" /> : <Monitor size={12} />}
                      测试桌面截屏
                    </button>
                  </div>

                  {previewErr && <div className="error-box">{previewErr}</div>}

                  {preview && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginBottom: 6 }}>
                        屏幕分辨率：{preview.screenWidth}×{preview.screenHeight}（缩放至{" "}
                        {preview.imageWidth}×{preview.imageHeight}） · 可见窗口：{preview.windowCount} · 当前前台：
                        {preview.foregroundWindow || "(桌面)"}
                      </div>
                      <img src={preview.dataUrl} alt="桌面截屏预览" className="cu-thumb" />
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "cli" && (
              <>
                <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>
                        官方 Antigravity CLI：
                        {cliStatus?.installed ? (
                          <span style={{ color: "var(--accent)", marginLeft: 6 }}>
                            已安装 ({cliStatus.version || "ready"})
                          </span>
                        ) : (
                          <span style={{ color: "var(--danger)", marginLeft: 6 }}>未安装</span>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, fontFamily: "var(--font-mono)", color: "var(--text-secondary)", marginTop: 3 }}>
                        {cliStatus?.binaryPath || "(未检测到 agy 可执行文件)"}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button className="primary-btn" onClick={onRunAutoInstall} style={{ padding: "5px 10px" }}>
                        <Download size={12} />
                        安装 / 修复
                      </button>
                      <button className="secondary-btn" onClick={onLaunchLogin}>
                        <Terminal size={12} />
                        打开登录终端
                      </button>
                      <button
                        className="secondary-btn"
                        disabled={!cliStatus?.installed}
                        onClick={async () => {
                          const out = await api.updateAgyCli();
                          setUpdateMsg(out.stdout || out.stderr || "已是最新");
                          await onRefreshCliStatus();
                        }}
                      >
                        更新 CLI
                      </button>
                    </div>
                  </div>

                  {updateMsg && <div className="notice-box">{updateMsg}</div>}

                  <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                    <input
                      value={pathDraft}
                      onChange={(e) => setPathDraft(e.target.value)}
                      placeholder="自定义 agy 路径（留空自动探测）"
                      style={{
                        flex: 1,
                        padding: "6px 9px",
                        borderRadius: 7,
                        border: "1px solid var(--border-subtle)",
                        background: "var(--bg-panel)",
                        fontFamily: "var(--font-mono)",
                        fontSize: 11.5,
                      }}
                    />
                    <button className="secondary-btn" onClick={() => onSaveCustomAgyPath(pathDraft)}>
                      应用路径
                    </button>
                    {pathDraft && (
                      <button
                        className="icon-btn"
                        onClick={() => {
                          setPathDraft("");
                          onSaveCustomAgyPath("");
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>账号额度 (`agy usage`)</strong>
                    <button
                      className="secondary-btn"
                      disabled={!cliStatus?.installed}
                      onClick={async () => {
                        const u = await api.getAgyUsage();
                        setUsageData(u);
                      }}
                    >
                      <RefreshCw size={12} />
                      刷新额度
                    </button>
                  </div>
                  {quotaBuckets.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      点击右上角“刷新额度”查询当前账号剩余额度。
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {quotaBuckets.map((b) => (
                        <div key={b.name} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                            <span>{b.name}</span>
                            <span>{b.pct}%</span>
                          </div>
                          <div style={{ height: 6, borderRadius: 999, background: "var(--bg-elevated)", overflow: "hidden" }}>
                            <div style={{ width: `${b.pct}%`, height: "100%", background: "var(--accent)" }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  最近一次底层执行的真实 <code>agy</code> 命令：
                </div>
                <pre className="log-terminal" style={{ height: 54, margin: 0 }}>
                  {lastCommandPreview || "(尚未发起对话)"}
                </pre>

                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  实时 NDJSON 事件流：
                </div>
                <pre className="log-terminal" style={{ height: 130, margin: 0 }}>
                  {rawEvents.length === 0 ? "(等待事件流...)" : rawEvents.join("\n")}
                </pre>
              </>
            )}

            {tab === "mcp" && (
              <>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  管理 Antigravity CLI 全局/工作区 MCP 服务器（<code>~/.gemini/config/mcp_config.json</code>）。开启 Computer Use 后会自动托管 <code>codex-computer-use</code> 服务。
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    value={newMcpName}
                    onChange={(e) => setNewMcpName(e.target.value)}
                    placeholder="服务名称 (如 github)"
                    style={{
                      width: 140,
                      padding: "6px 9px",
                      borderRadius: 7,
                      border: "1px solid var(--border-subtle)",
                      background: "var(--bg-app)",
                    }}
                  />
                  <input
                    value={newMcpCmd}
                    onChange={(e) => setNewMcpCmd(e.target.value)}
                    placeholder="命令或 URL (如 npx -y @modelcontextprotocol/server-filesystem)"
                    style={{
                      flex: 1,
                      padding: "6px 9px",
                      borderRadius: 7,
                      border: "1px solid var(--border-subtle)",
                      background: "var(--bg-app)",
                    }}
                  />
                  <button
                    className="primary-btn"
                    disabled={!cliStatus?.installed || !newMcpName.trim() || !newMcpCmd.trim()}
                    onClick={async () => {
                      const parts = newMcpCmd.trim().split(/\s+/);
                      await api.runAgySubcommand(
                        "mcp",
                        ["add", newMcpName.trim(), ...parts],
                        activeWorkspacePath ?? undefined
                      );
                      setNewMcpName("");
                      setNewMcpCmd("");
                      loadMcpList();
                    }}
                  >
                    <Plus size={12} />
                    添加
                  </button>
                  <button className="secondary-btn" onClick={loadMcpList}>
                    <RefreshCw size={12} />
                  </button>
                </div>
                <pre className="log-terminal" style={{ height: 280, margin: 0 }}>
                  {mcpList || "加载中..."}
                </pre>
              </>
            )}

            {tab === "updates" && (
              <>
                <div className="setting-row">
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      当前版本：<code>v{currentVersion}</code>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      运行环境：{versionInfo?.platform}/{versionInfo?.arch} · 托管自 GitHub Releases
                    </div>
                  </div>
                  <button
                    className="secondary-btn"
                    disabled={checkingUpdate || downloadingUpdate}
                    onClick={() => onCheckUpdate(repoDraft)}
                  >
                    <RefreshCw size={12} className={checkingUpdate ? "spin" : ""} />
                    {checkingUpdate ? "检查中..." : "检查最新版本"}
                  </button>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <label style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    GitHub 更新仓库 (owner/repo)：
                  </label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      value={repoDraft}
                      onChange={(e) => setRepoDraft(e.target.value)}
                      style={{
                        flex: 1,
                        padding: "7px 10px",
                        borderRadius: 8,
                        border: "1px solid var(--border-subtle)",
                        background: "var(--bg-app)",
                        fontFamily: "var(--font-mono)",
                        fontSize: 12,
                      }}
                    />
                    <button
                      className="secondary-btn"
                      disabled={checkingUpdate || downloadingUpdate || !repoDraft.trim()}
                      onClick={() => {
                        const clean = repoDraft.trim();
                        onUpdatePersisted({ updateRepo: clean });
                        onCheckUpdate(clean);
                      }}
                    >
                      应用并检查
                    </button>
                  </div>
                </div>

                {updateInfo && (
                  <div
                    style={{
                      padding: "12px 14px",
                      borderRadius: 10,
                      border: `1px solid ${
                        updateInfo.hasUpdate ? "var(--accent)" : "var(--border-subtle)"
                      }`,
                      background: updateInfo.hasUpdate ? "var(--accent-soft)" : "var(--bg-app)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600 }}>
                        {updateInfo.hasUpdate ? (
                          <>
                            <Download size={15} color="var(--accent)" />
                            <span>发现新版本 v{updateInfo.latestVersion}</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 size={15} color="var(--accent)" />
                            <span>
                              {updateInfo.assetUrl
                                ? `当前已是最新版本 (v${updateInfo.latestVersion})`
                                : updateInfo.releaseName}
                            </span>
                          </>
                        )}
                      </div>
                      {updateInfo.releaseUrl && (
                        <button
                          className="icon-btn"
                          onClick={async () => {
                            await navigator.clipboard.writeText(updateInfo.releaseUrl);
                            setCopiedUrl(true);
                            setTimeout(() => setCopiedUrl(false), 1500);
                          }}
                        >
                          <Copy size={12} />
                          <span>{copiedUrl ? "已复制链接" : "复制 Release 链接"}</span>
                        </button>
                      )}
                    </div>

                    {updateInfo.assetName && (
                      <div style={{ fontSize: 12, fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>
                        适配安装包: {updateInfo.assetName}
                        {sizeMb ? ` (${sizeMb} MB)` : ""}
                      </div>
                    )}

                    {updateInfo.notes && (
                      <pre className="log-terminal" style={{ height: 110, margin: 0 }}>
                        {updateInfo.notes}
                      </pre>
                    )}
                  </div>
                )}

                {isWinExe && updateInfo?.hasUpdate && (
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={silentInstall}
                      disabled={downloadingUpdate}
                      onChange={(e) => setSilentInstall(e.target.checked)}
                    />
                    静默快速安装并自动重启 (Windows NSIS `/S`)
                  </label>
                )}

                {updateProgress && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                      <span>{updateProgress.message}</span>
                      <span>{updateProgress.percent}%</span>
                    </div>
                    <div style={{ height: 7, borderRadius: 999, background: "var(--bg-app)", overflow: "hidden" }}>
                      <div style={{ width: `${updateProgress.percent}%`, height: "100%", background: "var(--accent)" }} />
                    </div>
                  </div>
                )}

                {updateError && <div className="error-box">{updateError}</div>}

                {updateInfo?.hasUpdate && updateInfo.assetUrl && (
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button
                      className="primary-btn"
                      disabled={downloadingUpdate}
                      onClick={() => onDownloadAndInstall(silentInstall)}
                    >
                      {downloadingUpdate ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
                      {downloadingUpdate ? "正在下载并准备升级..." : "一键下载并在线升级"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
