import React, { useEffect, useState } from "react";
import { Check, Plus, RefreshCw, Save, Sparkles, Trash2 } from "lucide-react";
import { api } from "../api";
import type { CliStatus, ProjectRecord, WorkspaceSkillInfo } from "../types";

interface Props {
  projects: ProjectRecord[];
  activeProjectId: string | null;
  cliStatus: CliStatus | null;
}

export const SkillsView: React.FC<Props> = ({ projects, activeProjectId, cliStatus }) => {
  const [selectedProjId, setSelectedProjId] = useState(activeProjectId || projects[0]?.id || "");
  const proj = projects.find((p) => p.id === selectedProjId) ?? projects[0] ?? null;

  const [agentsMd, setAgentsMd] = useState("");
  const [agentsSaved, setAgentsSaved] = useState(false);
  const [skills, setSkills] = useState<WorkspaceSkillInfo[]>([]);
  const [pluginsOut, setPluginsOut] = useState("");
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newBody, setNewBody] = useState("");

  const refresh = async () => {
    if (!proj) return;
    api.readAgentsMd(proj.path).then(setAgentsMd).catch(() => setAgentsMd(""));
    api.listWorkspaceSkills(proj.path).then(setSkills).catch(() => setSkills([]));
    if (cliStatus?.installed) {
      api
        .runAgySubcommand("plugin", ["list"], proj.path)
        .then((o) => setPluginsOut(o.stdout || o.stderr || "(无已安装插件)"))
        .catch(() => {});
    }
  };

  useEffect(() => {
    if (!selectedProjId && projects[0]) {
      setSelectedProjId(projects[0].id);
    }
  }, [projects, selectedProjId]);

  useEffect(() => {
    refresh();
  }, [proj?.path, cliStatus?.installed]);

  return (
    <div className="view-page">
      <div className="view-container">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>Skills & AGENTS.md</h2>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 4 }}>
              管理仓库级 <code>AGENTS.md</code> 规范、工作区自定义技能（<code>.agents/skills/*/SKILL.md</code>）以及 <code>agy plugin</code>。
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <select
              className="pill-select"
              value={proj?.id ?? ""}
              onChange={(e) => setSelectedProjId(e.target.value)}
            >
              {projects.length === 0 ? (
                <option value="">请先添加项目</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
            <button className="secondary-btn" onClick={refresh}>
              <RefreshCw size={12} />
              刷新
            </button>
          </div>
        </div>

        <div className="codex-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <strong style={{ fontSize: 13.5 }}>仓库指令文件 (AGENTS.md)</strong>
            <button
              className="primary-btn"
              disabled={!proj}
              onClick={async () => {
                if (!proj) return;
                await api.writeAgentsMd(proj.path, agentsMd);
                setAgentsSaved(true);
                setTimeout(() => setAgentsSaved(false), 1500);
              }}
              style={{ padding: "5px 11px" }}
            >
              {agentsSaved ? <Check size={12} /> : <Save size={12} />}
              {agentsSaved ? "已保存" : "保存 AGENTS.md"}
            </button>
          </div>
          <textarea
            value={agentsMd}
            disabled={!proj}
            onChange={(e) => setAgentsMd(e.target.value)}
            rows={7}
            placeholder="编写团队编码规范、测试命令与架构约束，Antigravity CLI 会自动读取项目中的 AGENTS.md..."
            style={{
              padding: 10,
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-code)",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
            }}
          />
        </div>

        <div className="codex-card">
          <strong style={{ fontSize: 13.5 }}>工作区自定义 Skills (<code>.agents/skills/</code>)</strong>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Skill 标识（如 pr-review）"
              style={{
                width: 190,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-app)",
              }}
            />
            <input
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="一句话描述适用场景"
              style={{
                flex: 1,
                minWidth: 220,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-subtle)",
                background: "var(--bg-app)",
              }}
            />
          </div>
          <textarea
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            rows={3}
            placeholder="编写 Skill 指令正文（Markdown）..."
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--bg-app)",
            }}
          />
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              className="primary-btn"
              disabled={!proj || !newName.trim() || !newBody.trim()}
              onClick={async () => {
                if (!proj) return;
                await api.saveWorkspaceSkill(proj.path, newName, newDesc, newBody);
                setNewName("");
                setNewDesc("");
                setNewBody("");
                await refresh();
              }}
            >
              <Plus size={13} />
              创建 / 更新 Skill
            </button>
          </div>

          {skills.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
              {skills.map((sk) => (
                <div
                  key={sk.name}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-app)",
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
                      <Sparkles size={13} color="var(--accent)" />
                      <span>/{sk.name}</span>
                    </div>
                    {sk.description && (
                      <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                        {sk.description}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "var(--font-mono)", marginTop: 4 }}>
                      {sk.path}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    onClick={async () => {
                      if (!proj) return;
                      await api.deleteWorkspaceSkill(proj.path, sk.name);
                      await refresh();
                    }}
                    title="删除 Skill"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="codex-card">
          <strong style={{ fontSize: 13.5 }}>已安装 Antigravity 插件 (`agy plugin list`)</strong>
          <pre className="log-terminal" style={{ height: 120, margin: 0 }}>
            {pluginsOut || "(未检测到插件)"}
          </pre>
        </div>
      </div>
    </div>
  );
};
