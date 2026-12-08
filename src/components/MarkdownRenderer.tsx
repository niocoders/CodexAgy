import React, { useState } from "react";
import { Check, Copy } from "lucide-react";

interface Props {
  content: string;
}

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code key={idx} className="md-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard denial
    }
  };

  return (
    <div className="md-code-wrap">
      <div className="md-code-head">
        <span>{lang || "text"}</span>
        <button className="icon-btn" onClick={handleCopy} title="复制代码">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export const MarkdownRenderer: React.FC<Props> = ({ content }) => {
  if (!content) return null;

  const segments: Array<{ type: "text" | "code"; lang?: string; body: string }> = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", body: content.slice(lastIndex, match.index) });
    }
    segments.push({ type: "code", lang: match[1], body: match[2].replace(/\n$/, "") });
    lastIndex = fenceRegex.lastIndex;
  }
  if (lastIndex < content.length) {
    segments.push({ type: "text", body: content.slice(lastIndex) });
  }

  return (
    <div className="md-body">
      {segments.map((seg, i) => {
        if (seg.type === "code") {
          return <CodeBlock key={i} lang={seg.lang ?? ""} code={seg.body} />;
        }
        const blocks = seg.body.split(/\r?\n\r?\n/);
        return blocks.map((block, bi) => {
          const trimmed = block.trim();
          if (!trimmed) return null;
          const lines = trimmed.split(/\r?\n/);
          if (lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
            return (
              <ul key={`${i}-${bi}`}>
                {lines.map((l, li) => (
                  <li key={li}>{renderInline(l.trim().replace(/^[-*]\s+/, ""))}</li>
                ))}
              </ul>
            );
          }
          if (lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
            return (
              <ol key={`${i}-${bi}`}>
                {lines.map((l, li) => (
                  <li key={li}>{renderInline(l.trim().replace(/^\d+\.\s+/, ""))}</li>
                ))}
              </ol>
            );
          }
          if (lines.length === 1 && /^#{1,3}\s+/.test(trimmed)) {
            const level = trimmed.match(/^#+/)?.[0].length ?? 2;
            const text = trimmed.replace(/^#+\s+/, "");
            if (level === 1) return <h1 key={`${i}-${bi}`}>{renderInline(text)}</h1>;
            if (level === 2) return <h2 key={`${i}-${bi}`}>{renderInline(text)}</h2>;
            return <h3 key={`${i}-${bi}`}>{renderInline(text)}</h3>;
          }
          return (
            <p key={`${i}-${bi}`} style={{ whiteSpace: "pre-wrap" }}>
              {renderInline(trimmed)}
            </p>
          );
        });
      })}
    </div>
  );
};
