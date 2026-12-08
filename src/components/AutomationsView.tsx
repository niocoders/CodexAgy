import React, { useState } from "react";
import { Clock, Play, Plus, Trash2 } from "lucide-react";
import type { I18nStrings, ResolvedLang } from "../i18n";
import type { AutomationRecord, ProjectRecord } from "../types";

interface Props {
  lang: ResolvedLang;
  t: I18nStrings;
  projects: ProjectRecord[];
  automations: AutomationRecord[];
  onSaveAutomations: (next: AutomationRecord[]) => void;
  onRunAutomation: (auto: AutomationRecord) => void;
}

const PRESETS = [
  {
    name: "每日代码缺陷与安全扫描",
    prompt: "扫描当前仓库最近提交的代码与核心模块，检查潜在安全漏洞、空指针/竞态风险及未处理的错误，输出简洁的修复清单。",
    intervalMinutes: 1440,
  },
  {
    name: "测试套件与类型检查守护",
    prompt: "运行当前项目的构建、静态检查与单元测试，若存在失败项请定位根因并给出最小化修复补丁。",
    intervalMinutes: 60,
  },
  {
    name: "未提交改动 Code Review",
    prompt: "检查当前工作区的 Git diff，从边界条件、性能与可维护性角度做一轮严格的代码审查。",
    intervalMinutes: 0,
  },
];

export const AutomationsView: React.FC<Props> = ({
  lang,
  t,
  projects,
  automations,
  onSaveAutomations,
  onRunAutomation,
}) => {
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [prompt, setPrompt] = useState("");
  const [intervalMinutes, setIntervalMinutes] = useState(60);

  const effectiveProjectId = projectId || projects[0]?.id || "";

  const handleCreate = () => {
    if (!name.trim() || !prompt.trim() || !effectiveProjectId) return;
    const item: AutomationRecord = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
      projectId: effectiveProjectId,
      name: name.trim(),
      prompt: prompt.trim(),
      intervalMinutes,
      enabled: true,
      lastRunAt: null,
      lastResultSummary: null,
    };
    onSaveAutomations([item, ...automations]);
    setName("");
    setPrompt("");
  };

  return (
    <div className="view-page">
      <div className="view-container">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>{t.autoTitle}</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 4 }}>
              {t.autoDesc}
            </div>
          </div>
        </div>

        <div className="codex-card">
          <strong style={{ fontSize: 13.5 }}>{t.autoCreateTitle}</strong>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.autoNamePlaceholder}
              style={{
                flex: 1,
                minWidth: 200,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-app)",
              }}
            />
            <select
              className="pill-select"
              value={effectiveProjectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              {projects.length === 0 ? (
                <option value="">{t.selectFolder}</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
            <select
              className="pill-select"
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(Number(e.target.value))}
            >
              <option value={0}>{lang === "zh" ? "仅手动触发" : "Manual only"}</option>
              <option value={30}>{lang === "zh" ? "每 30 分钟" : "Every 30m"}</option>
              <option value={60}>{lang === "zh" ? "每小时" : "Hourly"}</option>
              <option value={360}>{lang === "zh" ? "每 6 小时" : "Every 6h"}</option>
              <option value={1440}>{lang === "zh" ? "每天一次" : "Daily"}</option>
            </select>
          </div>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            placeholder={t.autoPromptPlaceholder}
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-app)",
              resize: "vertical",
            }}
          />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {PRESETS.map((pr) => (
                <button
                  key={pr.name}
                  className="starter-pill"
                  onClick={() => {
                    setName(pr.name);
                    setPrompt(pr.prompt);
                    setIntervalMinutes(pr.intervalMinutes);
                  }}
                >
                  + {pr.name}
                </button>
              ))}
            </div>
            <button
              className="primary-btn"
              disabled={!name.trim() || !prompt.trim() || !effectiveProjectId}
              onClick={handleCreate}
            >
              <Plus size={13} />
              {t.autoSaveBtn}
            </button>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {automations.length === 0 ? (
            <div className="codex-card" style={{ color: "var(--text-muted)", fontSize: 12.5 }}>
              {t.autoEmpty}
            </div>
          ) : (
            automations.map((auto) => {
              const proj = projects.find((p) => p.id === auto.projectId);
              return (
                <div key={auto.id} className="codex-card">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{auto.name}</div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)", display: "flex", gap: 10, marginTop: 2 }}>
                        <span>项目: {proj?.name ?? "未找到"}</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <Clock size={11} />
                          {auto.intervalMinutes === 0 ? "手动触发" : `每 ${auto.intervalMinutes} 分钟`}
                        </span>
                        {auto.lastRunAt && (
                          <span>上次运行: {new Date(auto.lastRunAt).toLocaleString()}</span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={auto.enabled}
                          onChange={(e) =>
                            onSaveAutomations(
                              automations.map((a) =>
                                a.id === auto.id ? { ...a, enabled: e.target.checked } : a
                              )
                            )
                          }
                        />
                        {t.autoEnabled}
                      </label>
                      <button
                        className="primary-btn"
                        disabled={!proj}
                        onClick={() => onRunAutomation(auto)}
                        style={{ padding: "5px 11px" }}
                      >
                        <Play size={12} />
                        {t.autoRunNow}
                      </button>
                      <button
                        className="icon-btn"
                        onClick={() =>
                          onSaveAutomations(automations.filter((a) => a.id !== auto.id))
                        }
                        title="删除"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                    {auto.prompt}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
