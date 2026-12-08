import React, { useState } from "react";
import {
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import type { AppVersionInfo, UpdateInfo, UpdateProgressEvent } from "../types";

interface Props {
  open: boolean;
  versionInfo: AppVersionInfo | null;
  updateRepo: string;
  updateInfo: UpdateInfo | null;
  checking: boolean;
  downloading: boolean;
  progress: UpdateProgressEvent | null;
  error: string | null;
  onChangeRepo: (repo: string) => void;
  onCheckUpdate: (repoOverride?: string) => Promise<void>;
  onDownloadAndInstall: (silent: boolean) => Promise<void>;
  onClose: () => void;
}

export const UpdateModal: React.FC<Props> = ({
  open,
  versionInfo,
  updateRepo,
  updateInfo,
  checking,
  downloading,
  progress,
  error,
  onChangeRepo,
  onCheckUpdate,
  onDownloadAndInstall,
  onClose,
}) => {
  const [repoDraft, setRepoDraft] = useState(updateRepo);
  const [silentInstall, setSilentInstall] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (!open) return null;

  const currentVersion = versionInfo?.currentVersion || "0.1.0";
  const isWinExe = Boolean(
    updateInfo?.assetName && updateInfo.assetName.toLowerCase().endsWith(".exe")
  );
  const sizeMb =
    updateInfo && updateInfo.assetSize > 0
      ? (updateInfo.assetSize / 1_048_576).toFixed(2)
      : null;

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={18} color="var(--accent)" />
            <strong style={{ fontSize: 15 }}>版本与 GitHub 在线升级</strong>
          </div>
          {!downloading && (
            <button className="icon-btn" onClick={onClose} title="关闭">
              <X size={16} />
            </button>
          )}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 12px",
            borderRadius: 8,
            background: "var(--bg-app)",
            border: "1px solid var(--border-subtle)",
            fontSize: 12.5,
          }}
        >
          <div>
            当前版本：<code>v{currentVersion}</code>
            {versionInfo && (
              <span style={{ color: "var(--text-muted)", marginLeft: 8 }}>
                ({versionInfo.platform}/{versionInfo.arch})
              </span>
            )}
          </div>
          <button
            className="secondary-btn"
            disabled={checking || downloading}
            onClick={() => onCheckUpdate(repoDraft)}
          >
            <RefreshCw size={12} className={checking ? "spin" : ""} />
            {checking ? "检查中..." : "检查最新版本"}
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <label style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
            GitHub 托管仓库 (owner/repo)：
          </label>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              value={repoDraft}
              onChange={(e) => setRepoDraft(e.target.value)}
              placeholder="niocoders/CodexAgy"
              style={{
                flex: 1,
                padding: "6px 9px",
                borderRadius: 7,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-app)",
                fontFamily: "var(--font-mono)",
                fontSize: 12,
              }}
            />
            <button
              className="secondary-btn"
              disabled={checking || downloading || !repoDraft.trim()}
              onClick={() => {
                const clean = repoDraft.trim();
                onChangeRepo(clean);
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
              padding: "10px 12px",
              borderRadius: 9,
              border: `1px solid ${
                updateInfo.hasUpdate ? "var(--accent)" : "var(--border-subtle)"
              }`,
              background: updateInfo.hasUpdate ? "var(--accent-soft)" : "var(--bg-app)",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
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
                  title={updateInfo.releaseUrl}
                >
                  <Copy size={12} />
                  <span>{copiedUrl ? "已复制链接" : "复制 Release 链接"}</span>
                </button>
              )}
            </div>

            {updateInfo.assetName && (
              <div style={{ fontSize: 12, color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
                适配安装包: {updateInfo.assetName}
                {sizeMb ? ` (${sizeMb} MB)` : ""}
              </div>
            )}

            {updateInfo.notes && (
              <pre
                className="log-terminal"
                style={{ height: 110, margin: 0, fontSize: 11.5 }}
              >
                {updateInfo.notes}
              </pre>
            )}
          </div>
        )}

        {isWinExe && updateInfo?.hasUpdate && (
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color: "var(--text-secondary)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={silentInstall}
              disabled={downloading}
              onChange={(e) => setSilentInstall(e.target.checked)}
            />
            静默快速安装并自动重启 (Windows NSIS `/S`)
          </label>
        )}

        {progress && (
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
              <span>{progress.message}</span>
              <span>{progress.percent}%</span>
            </div>
            <div
              style={{
                height: 7,
                borderRadius: 999,
                background: "var(--bg-app)",
                overflow: "hidden",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div
                style={{
                  width: `${progress.percent}%`,
                  height: "100%",
                  background: "var(--accent)",
                  transition: "width 0.2s ease",
                }}
              />
            </div>
          </div>
        )}

        {error && <div className="error-box">{error}</div>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {!downloading && (
            <button className="secondary-btn" onClick={onClose}>
              关闭
            </button>
          )}
          {updateInfo?.hasUpdate && updateInfo.assetUrl && (
            <button
              className="primary-btn"
              disabled={downloading}
              onClick={() => onDownloadAndInstall(silentInstall)}
            >
              {downloading ? (
                <Loader2 size={13} className="spin" />
              ) : (
                <Download size={13} />
              )}
              {downloading ? "正在下载并准备升级..." : "一键下载并在线升级"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
