import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import type { ToolStepRecord } from "../types";

interface Props {
  step: ToolStepRecord;
}

export const ToolStepCard: React.FC<Props> = ({ step }) => {
  const [expanded, setExpanded] = useState(false);

  const isDone = step.state === "DONE";
  const hasError = Boolean(step.error);
  const title = step.toolName || step.stepType;

  const summaryHint = (() => {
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
          {step.toolName === "run_command" ? (
            <Terminal size={13} color="var(--accent-blue)" />
          ) : (
            <Wrench size={13} color="var(--text-secondary)" />
          )}
          <span style={{ fontWeight: 600, fontFamily: "var(--font-mono)", fontSize: 12 }}>
            {title}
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
                maxWidth: 420,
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
