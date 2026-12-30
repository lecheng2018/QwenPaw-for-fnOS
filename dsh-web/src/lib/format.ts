import { Marked, type Tokens } from "marked";
import DOMPurify from "dompurify";
import { escapeHtml, highlightCode, languageInfo } from "./highlight";

/**
 * Markdown renderer: GFM + line breaks, with ccweb-style code blocks
 * (header showing the language + a copy button, syntax-highlighted body).
 */
const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code(token: Tokens.Code) {
      const text = String(token.text ?? "").replace(/\n$/, "");
      const info = languageInfo(token.lang);
      const result = highlightCode(text, token.lang);
      const langClass = info.id ? ` language-${escapeHtml(info.id)}` : "";
      const label = escapeHtml(result.label || "text");
      return (
        `<div class="chat-code-block">` +
        `<div class="chat-code-head">` +
        `<span class="chat-code-lang">${label}</span>` +
        `<button type="button" class="chat-code-copy" data-copy-code="1">复制代码</button>` +
        `</div>` +
        `<pre class="chat-code code-scroll"><code class="hljs${langClass}">${result.html}</code></pre>` +
        `</div>\n`
      );
    },
  },
});

const SUMMARY_BLOCK_RE = /⟦([\s\S]*?)⟧/g;

interface TurnSummaryData {
  title: string;
  rows: Array<{ label: string; value: string }>;
}

/**
 * QwenPaw agents often end an answer with a compact ⟦标题｜要点｜要点⟧
 * block (pipe-separated, single line). Parsed into a structured card so it
 * does not show up as a wall of text.
 */
function parseTurnSummary(raw: string): TurnSummaryData | null {
  const text = raw.trim();
  if (!text) return null;
  const sep = text.includes("｜") ? "｜" : text.includes("|") ? "|" : null;
  if (!sep) return null;
  const parts = text
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  const [title, ...rest] = parts;
  const rows = rest.map((seg) => {
    const m = seg.match(/^([^：:]{1,14})[：:]\s*([\s\S]+)$/);
    if (m) return { label: m[1].trim(), value: m[2].trim() };
    return { label: "", value: seg };
  });
  return { title, rows };
}

function turnSummaryHtml(data: TurnSummaryData, open: boolean): string {
  const rowsHtml = data.rows
    .map(
      (row) =>
        `<div class="ts-row">` +
        (row.label ? `<span class="ts-label">${escapeHtml(row.label)}</span>` : "") +
        `<span class="ts-val">${escapeHtml(row.value)}</span>` +
        `</div>`,
    )
    .join("");
  return (
    `<details class="turn-summary"${open ? " open" : ""}>` +
    `<summary>` +
    `<span class="ts-icon" aria-hidden="true">≡</span>` +
    `<span class="ts-title">本轮摘要</span>` +
    `<span class="ts-count">${data.rows.length} 项</span>` +
    `<span class="ts-hint">点击展开</span>` +
    `</summary>` +
    `<div class="ts-body">` +
    `<div class="ts-head">${escapeHtml(data.title)}</div>` +
    rowsHtml +
    `</div>` +
    `</details>`
  );
}

/** Render assistant markdown to sanitized HTML. */
export function renderMarkdown(source: string): string {
  if (!source) return "";
  const summaries: TurnSummaryData[] = [];
  // Leave fenced code blocks untouched so ⟦…⟧ inside code stays literal.
  const segments = source.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g);
  const prepared = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // fenced code block
      return seg.replace(SUMMARY_BLOCK_RE, (match, inner: string) => {
        const data = parseTurnSummary(inner);
        if (!data) return match;
        const id = summaries.length;
        summaries.push(data);
        return `\n\n@@QPSUMMARY_${id}@@\n\n`;
      });
    })
    .join("");
  // A message that consists only of a summary card starts expanded.
  const hasOtherContent =
    prepared
      .replace(/@@QPSUMMARY_\d+@@/g, "")
      .replace(SUMMARY_BLOCK_RE, "")
      .trim().length > 0;
  const openByDefault = summaries.length > 0 && !hasOtherContent;
  let html = md.parse(prepared, { async: false }) as string;
  html = html.replace(
    /<p>@@QPSUMMARY_(\d+)@@<\/p>|@@QPSUMMARY_(\d+)@@/g,
    (_m, a: string | undefined, b: string | undefined) => {
      const item = summaries[Number(a ?? b)];
      return item ? turnSummaryHtml(item, openByDefault) : "";
    },
  );
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ["target", "rel", "data-copy-code", "open"],
    USE_PROFILES: { html: true },
  });
}

/** Copy text to the clipboard with a fallback for non-secure LAN origins. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function formatTime(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("zh-CN", {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
  });
}

export function relativeDay(iso?: string | null): string {
  if (!iso) return "更早";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "更早";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor(
    (startOfToday.getTime() -
      new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) /
      86400000,
  );
  if (diffDays <= 0) return "今天";
  if (diffDays === 1) return "昨天";
  if (diffDays < 7) return "7 天内";
  if (diffDays < 30) return "30 天内";
  return "更早";
}

export function formatBytes(n?: number | null): string {
  if (n === undefined || n === null) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatNumber(n?: number | null): string {
  if (n === undefined || n === null) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}
