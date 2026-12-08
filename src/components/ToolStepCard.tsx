import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Monitor,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type { ToolStepRecord } from "../types";

interface Props {
  step: ToolStepRecord;
}

function formatComputerUseSummary(name: string, params: Record<string, unknown> | null | undefined): string {
  if (!params) return "";
  switch (name) {
    case "computer_click":
      return `${params.button ?? "left"} (${params.x}, ${params.y})`;
    case "computer_move":
      return `(${params.x}, ${params.y})`;
    case "computer_drag":
      return `(${params.x1}, ${params.y1}) → (${params.x2}, ${params.y2})`;
    case "computer_scroll":
      return `delta ${params.delta_y}`;
    case "computer_type":
      return `"${String(params.text ?? "").slice(0, 40)}"`;
    case "computer_key":
      return String(params.combo ?? "");
    case "computer_focus_window":
      return String(params.query ?? "");
    case "computer_open_app":
      return String(params.target ?? "");
    default:
      return "";
  }
}

function extractSavedPath(output: string | null | undefined): string | null {
  if (!output) return null;
  try {
    const parsed = JSON.parse(output);
    if (typeof parsed?.saved_path === "string") {
      return parsed.saved_path;
    }
  } catch {
    const match = output.match(/"saved_path"\s*:\s*"([^"]+)"/);
    if (match) return match[1].replace(/\\\\/g, "\\");
  }
  return null;
}

export const ToolStepCard: React.FC<Props> = ({ step }) => {
  const [expanded, setExpanded] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  const isDone = step.state === "DONE";
  const hasError = Boolean(step.error);
  const rawName = (step.toolName || step.stepType).replace(/^mcp_codex-computer-use_/, "");
  const isComputerTool = rawName.startsWith("computer_");

  const savedPngPath =
    isComputerTool && rawName === "computer_screenshot"
      ? extractSavedPath(step.output)
      : null;

  useEffect(() => {
    if (!savedPngPath) return;
    let active = true;
    api
      .readImageDataUrl(savedPngPath)
      .then((url) => {
        if (active) setThumbUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [savedPngPath]);

  const summaryHint = (() => {
    if (isComputerTool) {
      return formatComputerUseSummary(rawName, step.parameters);
    }
    const p = step.parameters as Record<string, unknown> | undefined | null;
    if (!p) return "";
    if (typeof p.CommandLine === "string") return p.CommandLine;
    if (typeof p.command === "string") return p.command;
    if (typeof p.Path === "string") return p.Path;
    if (typeof p.TargetFile === "string") return p.TargetFile;
    if (typeof p.path === "string") return p.path;
    return "";
  })();

  return (
    <div className="step-card">
      <div className="step-card-header" onClick={() => setExpanded((v) => !v)}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          {isComputerTool ? (
            <Monitor size={13} color="var(--accent)" />
          ) : rawName === "run_command" ? (
            <Terminal size={13} color="var(--accent-blue)" />
          ) : (
            <Wrench size={13} color="var(--text-secondary)" />
          )}
          <span style={{ fontWeight: 600, fontFamily: "var(--font-mono)", fontSize: 12 }}>
            {rawName}
          </span>
          {summaryHint && (
            <span
              style={{
                color: "var(--text-muted)",
                fontFamily: "var(--font-mono)",
                fontSize: 11,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                maxWidth: 400,
              }}
            >
              {summaryHint}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {typeof step.durationSeconds === "number" && (
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {step.durationSeconds.toFixed(2)}s
            </span>
          )}
          {!isDone ? (
            <Loader2 size={14} className="spin" color="var(--accent-blue)" />
          ) : hasError ? (
            <XCircle size={14} color="var(--danger)" />
          ) : (
            <CheckCircle2 size={14} color="var(--accent)" />
          )}
        </div>
      </div>

      {thumbUrl && (
        <div style={{ padding: "0 11px 10px" }}>
          <img src={thumbUrl} alt="Computer Use 桌面截屏" className="cu-thumb" />
        </div>
      )}

      {expanded && (
        <div className="step-card-body">
          {step.parameters && (
            <div style={{ marginBottom: 8 }}>
              <div style={{ color: "var(--text-muted)", marginBottom: 3 }}>Parameters:</div>
              <div>{JSON.stringify(step.parameters, null, 2)}</div>
            </div>
          )}
          {step.output && (
            <div style={{ marginBottom: 8 }}>
              <div style={{ color: "var(--text-muted)", marginBottom: 3 }}>Output:</div>
              <div>{step.output}</div>
            </div>
          )}
          {step.error && (
            <div style={{ color: "var(--danger)" }}>
              <div style={{ marginBottom: 3 }}>Error:</div>
              <div>{JSON.stringify(step.error, null, 2)}</div>
            </div>
          )}
          {step.subagents && (
            <div>
              <div style={{ color: "var(--text-muted)", marginBottom: 3 }}>Subagents:</div>
              <div>{JSON.stringify(step.subagents, null, 2)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
