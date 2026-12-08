import React from "react";
import { CheckCircle2, Download, Loader2, Terminal, X } from "lucide-react";
import type { CliStatus, InstallLogEvent } from "../types";

interface Props {
  open: boolean;
  installing: boolean;
  installError: string | null;
  logs: InstallLogEvent[];
  cliStatus: CliStatus | null;
  onRetryInstall: () => void;
  onLaunchLogin: () => void;
  onClose: () => void;
}

export const CliSetupModal: React.FC<Props> = ({
  open,
  installing,
  installError,
  logs,
  cliStatus,
  onRetryInstall,
  onLaunchLogin,
  onClose,
}) => {
  if (!open) return null;

  const isInstalled = Boolean(cliStatus?.installed);

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {installing ? (
              <Loader2 size={18} className="spin" color="var(--accent-blue)" />
            ) : isInstalled ? (
              <CheckCircle2 size={18} color="var(--accent)" />
            ) : (
              <Download size={18} color="var(--warn)" />
            )}
            <strong style={{ fontSize: 15 }}>
              {installing
                ? "正在自动安装官方 Antigravity CLI (agy)..."
                : isInstalled
                  ? "官方 Antigravity CLI 已安装就绪"
                  : "Antigravity CLI 自动安装"}
            </strong>
          </div>
          {!installing && (
            <button className="icon-btn" onClick={onClose} title="关闭">
              <X size={16} />
            </button>
          )}
        </div>

        <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
          本客户端底层 100% 调用 Google 官方原版 <code>agy</code> CLI 执行所有对话与工具流。
          {cliStatus?.binaryPath && (
            <div style={{ marginTop: 4, fontFamily: "var(--font-mono)", fontSize: 11.5 }}>
              路径: {cliStatus.binaryPath}
              {cliStatus.version ? ` · 版本: ${cliStatus.version}` : ""}
            </div>
          )}
        </div>

        <div className="log-terminal">
          {logs.length === 0
            ? "等待官方安装脚本输出..."
            : logs.map((l, idx) => (
                <div
                  key={idx}
                  style={{
                    color:
                      l.stream === "error" || l.stream === "stderr"
                        ? "var(--warn)"
                        : l.stream === "info"
                          ? "var(--accent-blue)"
                          : "var(--text-primary)",
                  }}
                >
                  {l.line}
                </div>
              ))}
        </div>

        {installError && <div className="error-box">{installError}</div>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {!installing && !isInstalled && (
            <button className="primary-btn" onClick={onRetryInstall}>
              <Download size={14} />
              重新运行官方安装脚本
            </button>
          )}
          {isInstalled && !cliStatus?.authenticated && (
            <button className="primary-btn" onClick={onLaunchLogin}>
              <Terminal size={14} />
              打开终端完成官方登录
            </button>
          )}
          {!installing && (
            <button className="secondary-btn" onClick={onClose}>
              {isInstalled ? "进入客户端" : "稍后处理"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
