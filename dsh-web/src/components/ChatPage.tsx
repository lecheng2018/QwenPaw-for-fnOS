import { flushSync } from "react-dom";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  qp,
  type AgentInfo,
  type ChatSpec,
  type PendingApproval,
  type CommandInfo,
  type ModelProvider,
  type ThinkingPreference,
  type ThinkingView,
  type LoopModeInfo,
} from "../api/qwenpaw";
import {
  appendUserMessage,
  applyStreamEvent,
  createStreamFold,
  emptyProjection,
  lastTurnIdOf,
  projectHistory,
  type ChatItem,
  type ChatProjection,
  type StreamFoldState,
  type ToolCallItem,
  type UserAttachment,
} from "../lib/chatModel";
import { copyTextToClipboard, renderMarkdown } from "../lib/format";
import { agentDisplayName, toolDisplayName } from "../lib/labels";
import { uid } from "../lib/uuid";
import {
  IconChevronDown,
  IconPlus,
  IconCpu,
  IconSend,
  IconStop,
  IconPaperclip,
  IconSidebar,
  IconChevronRight,
  IconX,
  IconRefresh,
  IconCheck,
  IconEdit,
  IconFolder,
  IconPlug,
  IconShield,
  IconEye,
  IconSpark,
  IconAlert,
  IconCircleDot,
  IconTarget,
  IconRocket,
  IconGear,
  IconTerminal,
  IconFile,
  IconSearch,
  IconWrench,
  IconArrowDown,
  IconCopy,
} from "./Icons";

const SENT_HISTORY_KEY = ["qp", "ui", "sent", "history"].join(".");
const SENT_HISTORY_MAX = 50;

function readSentHistory(): string[] {
  try {
    const raw = localStorage.getItem(SENT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && !!v.trim()).slice(-SENT_HISTORY_MAX)
      : [];
  } catch {
    return [];
  }
}

function writeSentHistory(list: string[]): void {
  try {
    localStorage.setItem(SENT_HISTORY_KEY, JSON.stringify(list.slice(-SENT_HISTORY_MAX)));
  } catch {
    /* storage unavailable */
  }
}

function formatMessageStamp(ts?: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const COMMAND_DESC_ZH: Record<string, string> = {
  advisor: "由更强模型规划并在需要时介入，日常由更便宜的模型执行",
  approval: "查看或设置工具审批模式",
  approve: "批准待审批的工具调用",
  deny: "拒绝待审批的工具调用",
  auto_memory_status: "查看自动记忆状态",
  checkpoint: "查看与管理对话检查点（自动 / 时间线 / 快照 / 恢复 / GC / 重置）",
  clear: "清空对话上下文",
  compact: "压缩对话上下文（可附带指令）",
  "cron-create": "创建或替换定时任务",
  "cron-delete": "删除定时任务",
  "cron-list": "列出定时任务",
  goal: "设定目标，智能体持续执行直到完成",
  mission: "启动任务模式：拆解、执行并验证复杂任务",
  mode: "关闭当前生效的自定义循环模式",
  model: "查看或切换 AI 模型",
  reme: "运行并查看 ReMe 记忆操作",
  "shell-local": "当前会话改用本地 shell",
  skills: "列出当前会话可用技能及其命令",
  "tool-bg": "把运行中的工具调用转入后台",
  "tool-cancel": "取消运行中的工具调用",
  tools: "列出当前会话活跃的工具调用",
  "new-mode": "自定义 Gate 流程",
};

function commandDescZh(name: string, desc?: string): string {
  return COMMAND_DESC_ZH[name] || desc || "";
}

function formatTokenTotal(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  const trim = (s: string) => (s.endsWith(".0") ? s.slice(0, -2) : s);
  if (n >= 1_000_000_000) return `${trim((n / 1_000_000_000).toFixed(1))}B`;
  if (n >= 1_000_000) return `${trim((n / 1_000_000).toFixed(1))}M`;
  if (n >= 1_000) return `${trim((n / 1_000).toFixed(1))}K`;
  return String(Math.round(n));
}

function formatCacheHitPercent(rate: number): string {
  const clamped = Math.max(0, Math.min(100, rate));
  if (clamped <= 0) return "0%";
  if (clamped >= 99.95) return "100%";
  if (clamped < 0.1) return "<0.1%";
  return `${clamped.toFixed(1).replace(/\.0$/, "")}%`;
}

function formatUsagePercent(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return "0";
  if (p < 1) return p.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  if (p < 10) return p.toFixed(1).replace(/\.0$/, "");
  return String(Math.round(p));
}

function ContextRing({ percent }: { percent: number }) {
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const dashOffset = circumference * (1 - clamped / 100);
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" className="ctx-ring">
      <circle cx="12" cy="12" r={radius} fill="none" strokeWidth="3" className="ctx-ring-track" />
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        transform="rotate(-90 12 12)"
        className="ctx-ring-value"
      />
    </svg>
  );
}

type ApprovalIconName = "eye" | "spark" | "cpu" | "shield" | "alert";

const APPROVAL_LEVELS: Array<{
  value: string;
  label: string;
  desc: string;
  icon: ApprovalIconName;
  tone?: "danger";
}> = [
  { value: "STRICT", label: "严格", desc: "每次工具调用和外部文件访问前均需审批", icon: "eye" },
  { value: "SMART", label: "智能", desc: "低风险操作自动执行，中高风险需审批", icon: "spark" },
  { value: "JEV", label: "决策模型", desc: "规则外操作由决策模型评估风险（需配置决策模型）", icon: "cpu" },
  { value: "AUTO", label: "自动", desc: "仅命中工具和文件审批规则的操作需审批（默认）", icon: "shield" },
  { value: "OFF", label: "关闭", desc: "关闭工具和文件审批", icon: "alert", tone: "danger" },
];

function ApprovalIcon({ icon, size = 15 }: { icon: ApprovalIconName; size?: number }) {
  if (icon === "eye") return <IconEye size={size} />;
  if (icon === "spark") return <IconSpark size={size} />;
  if (icon === "cpu") return <IconCpu size={size} />;
  if (icon === "alert") return <IconAlert size={size} />;
  return <IconShield size={size} />;
}

const DEFAULT_LOOP_MODE: LoopModeInfo = {
  id: "default",
  name: "default",
  slash_command: "",
  description: "The standard guarded agent loop.",
  source: "builtin",
};

const LOOP_NAME_ZH: Record<string, string> = {
  default: "默认",
  mission: "任务",
  goal: "目标",
};

const LOOP_DESC_ZH: Record<string, string> = {
  "The standard guarded agent loop.": "标准的受控智能体 Loop。",
  "Run a persistent multi-step mission.": "运行结构化、可持续的多步任务。",
  "Set a goal and work until it is done.": "持续推进一个具体且可验证的目标。",
};

function loopModeName(mode: LoopModeInfo): string {
  const i18n = mode.name_i18n || undefined;
  const zh = i18n && (i18n["zh-CN"] || i18n.zh);
  if (zh) return String(zh);
  if (LOOP_NAME_ZH[mode.id]) return LOOP_NAME_ZH[mode.id];
  return String(mode.name || mode.id).replace(/ Copy$/, " 副本");
}

function loopModeDesc(mode: LoopModeInfo): string {
  const i18n = mode.description_i18n || undefined;
  const zh = i18n && (i18n["zh-CN"] || i18n.zh);
  if (zh) return String(zh);
  const desc = String(mode.description || "");
  return LOOP_DESC_ZH[desc] || desc;
}

function loopStateLabel(state: string): string {
  if (state === "starting") return "启动中";
  if (state === "running") return "运行中";
  if (state === "awaiting_user") return "等待回复";
  return state;
}

function normalizeLoopModes(modes: LoopModeInfo[]): LoopModeInfo[] {
  const list = Array.isArray(modes) ? modes : [];
  const source = list.some((m) => m && m.id === DEFAULT_LOOP_MODE.id)
    ? list
    : [DEFAULT_LOOP_MODE, ...list];
  const seen = new Set<string>();
  const out: LoopModeInfo[] = [];
  for (const mode of source) {
    if (!mode || !mode.id || seen.has(mode.id)) continue;
    seen.add(mode.id);
    out.push(mode);
  }
  if (!out.some((m) => m.id === DEFAULT_LOOP_MODE.id)) out.unshift(DEFAULT_LOOP_MODE);
  return out;
}

function prepareLoopMessage(text: string, modes: LoopModeInfo[], selectedId: string): string {
  const mode = modes.find((m) => m.id === selectedId);
  if (!mode || mode.id === "default") return text;
  const command = String(mode.slash_command || "").trim();
  if (!command) return text;
  const trimmed = text.trimStart();
  // An explicit slash command typed by the user always wins.
  if (trimmed.startsWith("/")) return text;
  return `/${command} ${trimmed}`;
}

function LoopModeIcon({ mode, size = 16 }: { mode: LoopModeInfo; size?: number }) {
  if (mode.id === "goal") return <IconTarget size={size} />;
  if (mode.id === "mission") return <IconRocket size={size} />;
  if (mode.source === "custom") return <IconSpark size={size} />;
  if (mode.source === "plugin") return <IconPlug size={size} />;
  return <IconCircleDot size={size} />;
}
const APPROVAL_VALUES = new Set(APPROVAL_LEVELS.map((l) => l.value));

function normalizeApproval(raw: unknown): string {
  const upper = String(raw || "AUTO").toUpperCase();
  return APPROVAL_VALUES.has(upper) ? upper : "AUTO";
}

interface UploadedAttachment {
  id: string;
  name: string;
  mime: string;
  stored: string;
  previewUrl?: string;
}

interface ChatPageProps {
  agentId: string;
  agent?: AgentInfo;
  agents?: AgentInfo[];
  onAgentChange?: (id: string) => void;
  chat: ChatSpec | null;
  onChatCreated: (chat: ChatSpec) => void;
  onRefreshChats: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  onOpenModes?: () => void;
  onNewChat?: () => void;
}

function sameItem(a: ChatItem, b: ChatItem): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind === "user" && b.kind === "user") {
    return (
      a.text === b.text &&
      (a.attachments?.length || 0) === (b.attachments?.length || 0) &&
      a.ts === b.ts
    );
  }
  if (a.kind === "assistant" && b.kind === "assistant") {
    return (
      a.text === b.text &&
      a.reasoning === b.reasoning &&
      a.status === b.status &&
      a.ts === b.ts
    );
  }
  if (a.kind === "tool" && b.kind === "tool") {
    return (
      a.name === b.name &&
      a.args === b.args &&
      a.output === b.output &&
      a.status === b.status &&
      a.callId === b.callId
    );
  }
  return false;
}

/**
 * Copy the live fold into a render projection, reusing unchanged item objects
 * so React.memo skips re-rendering (and re-parsing markdown for) old messages
 * during token streaming.
 */
function snapshot(fold: StreamFoldState, prev?: ChatProjection): ChatProjection {
  const prevById = new Map<string, ChatItem>();
  if (prev) {
    for (const item of prev.items) prevById.set(item.id, item);
  }
  const items = fold.items.map((item) => {
    const old = prevById.get(item.id);
    if (old && sameItem(old, item)) return old;
    return { ...item };
  });
  return {
    items,
    usage: fold.usage,
    contextUsage: fold.contextUsage,
    error: fold.error,
    finished: fold.finished,
    responseStatus: fold.responseStatus,
    turnStartedAt: fold.turnStartedAt ?? null,
  };
}

interface HistoryCacheEntry {
  ts: number;
  history: any;
}
const historyCache = new Map<string, HistoryCacheEntry>();
const HISTORY_CACHE_TTL = 20000;

function toolIcon(name: string): React.ReactNode {
  const lower = String(name || "").toLowerCase();
  if (lower.includes("shell") || lower.includes("command") || lower.includes("exec") || lower.includes("bash")) {
    return <IconTerminal size={14} />;
  }
  if (lower.includes("write") || lower.includes("append") || lower.includes("edit") || lower.includes("replace")) {
    return <IconEdit size={14} />;
  }
  if (lower.includes("read") || lower.includes("view") || lower.includes("file")) {
    return <IconFile size={14} />;
  }
  if (lower.includes("search") || lower.includes("recall") || lower.includes("memory")) {
    return <IconSearch size={14} />;
  }
  return <IconWrench size={14} />;
}

function pathBase(raw: string): string {
  const parts = String(raw || "").split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] || String(raw || "");
}

function parseToolArgs(args: string): Record<string, unknown> | null {
  const raw = String(args || "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Human-friendly one-line summary for a collapsed tool row. */
function summarizeTool(tool: ToolCallItem): string {
  const name = String(tool.name || "").toLowerCase();
  const args = parseToolArgs(tool.args);
  const str = (key: string) => {
    const v = args?.[key];
    return typeof v === "string" ? v.trim() : "";
  };
  const clip = (value: string) => {
    const line = value.split(/\r?\n/)[0] || "";
    return line.length > 120 ? `${line.slice(0, 117)}…` : line;
  };

  if (name === "grep_search" || name.includes("grep")) {
    const pattern = str("pattern") || str("query") || str("regex") || str("text");
    const out = String(tool.output || "");
    const count = out.trim() ? out.replace(/\r?\n$/, "").split(/\r?\n/).length : 0;
    if (pattern) return `${clip(pattern)}${count ? ` ${count}匹配` : ""}`;
    return "";
  }
  if (name === "memory_search" || name.includes("memory_search")) {
    return clip(str("query") || str("text") || str("question"));
  }
  if (name === "glob_search" || name.includes("glob")) {
    return clip(str("pattern") || str("query"));
  }
  if (
    name === "read_file" ||
    name === "view_file" ||
    name.startsWith("file_tools_read") ||
    name === "write_file" ||
    name === "append_file" ||
    name === "edit_file" ||
    name === "replace_text" ||
    name.startsWith("file_tools_write") ||
    name.startsWith("file_tools_append") ||
    name.startsWith("file_tools_replace")
  ) {
    const file = str("file_path") || str("path") || str("file") || str("target_file");
    return file ? clip(pathBase(file)) : "";
  }
  if (args) {
    for (const key of ["title", "description", "command", "cmd", "query", "pattern", "url", "prompt", "file_path", "path"]) {
      const value = str(key);
      if (!value) continue;
      if (key === "file_path" || key === "path") return clip(pathBase(value));
      return clip(value);
    }
  }
  const raw = String(tool.args || "").trim();
  return raw ? clip(raw) : "";
}

function prettyArgs(args: string): string {
  const raw = String(args || "");
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function toolStatusLabel(status: string): string {
  if (status === "completed") return "";
  if (status === "failed") return "失败";
  return "运行中";
}

const TOOL_OUTPUT_MAX = 4000;

const ToolBlock = memo(function ToolBlock({ tool }: { tool: ToolCallItem }) {
  const status = toolStatusLabel(tool.status);
  const [open, setOpen] = useState(false);
  const [showAllOutput, setShowAllOutput] = useState(false);
  const [copied, setCopied] = useState<"args" | "output" | null>(null);
  const fullOutput = tool.output ?? "";
  const outputTooLong = fullOutput.length > TOOL_OUTPUT_MAX;
  const shownOutput = outputTooLong && !showAllOutput
    ? `${fullOutput.slice(0, TOOL_OUTPUT_MAX)}\n…（已截断，共 ${fullOutput.length} 字）`
    : fullOutput;
  const summary = summarizeTool(tool);
  const rawName = String(tool.name || "");
  const lowerName = rawName.toLowerCase();
  const displayName =
    lowerName === "execute_shell_command" || lowerName === "shell" || lowerName === "bash"
      ? tool.status === "completed"
        ? "已执行"
        : "执行命令"
      : toolDisplayName(rawName);

  async function copy(kind: "args" | "output") {
    const value = kind === "args" ? prettyArgs(tool.args) : fullOutput;
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    setCopied(ok ? kind : null);
    window.setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1600);
  }

  return (
    <details
      className="tool-card"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary title={tool.name || undefined}>
        <span className="chev">
          <IconChevronRight size={14} />
        </span>
        <span className="tool-icon">{toolIcon(tool.name)}</span>
        <span className="tool-name">{displayName}</span>
        {summary ? <span className="tool-summary">{summary}</span> : null}
        {status ? (
          <span className={`badge ${tool.status === "failed" ? "err" : "warn"}`}>{status}</span>
        ) : null}
      </summary>
      {open ? (
        <div className="tool-body">
          {tool.args ? (
            <div>
              <div className="tool-label-row">
                <span className="tool-label">
                  {tool.callId ? `参数 · ${tool.callId}` : "参数"}
                </span>
                <button type="button" className="tool-copy" onClick={() => void copy("args")}>
                  {copied === "args" ? "已复制" : "复制"}
                </button>
              </div>
              <pre>{prettyArgs(tool.args)}</pre>
            </div>
          ) : null}
          {tool.output !== undefined ? (
            <div>
              <div className="tool-label-row">
                <span className="tool-label">输出</span>
                <button type="button" className="tool-copy" onClick={() => void copy("output")}>
                  {copied === "output" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="tool-output">{shownOutput}</pre>
              {outputTooLong ? (
                <button className="btn small ghost md-more" onClick={() => setShowAllOutput((v) => !v)}>
                  {showAllOutput ? "收起结果" : "展开全部结果"}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </details>
  );
});

const MD_RENDER_MAX = 6000;

async function handleMarkdownClick(e: ReactMouseEvent<HTMLDivElement>) {
  const target = e.target as HTMLElement | null;
  const btn = target?.closest?.("[data-copy-code]") as HTMLButtonElement | null;
  if (!btn) {
    // Expanding a turn-summary near the bottom would grow below the fold;
    // bring the opened card into view once the toggle lands.
    const summary = target?.closest?.(
      ".turn-summary > summary, .turn-group > summary",
    ) as HTMLElement | null;
    if (summary) {
      const details = summary.parentElement;
      window.setTimeout(() => {
        if (details instanceof HTMLDetailsElement && details.open) {
          details.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
      }, 60);
    }
    return;
  }
  const block = btn.closest(".chat-code-block");
  const code = block?.querySelector("pre code")?.textContent ?? "";
  if (!code) return;
  const ok = await copyTextToClipboard(code);
  btn.textContent = ok ? "已复制" : "复制失败";
  btn.classList.toggle("copied", ok);
  window.setTimeout(() => {
    btn.textContent = "复制代码";
    btn.classList.remove("copied");
  }, 1600);
}

const MarkdownBody = memo(function MarkdownBody({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const tooLong = text.length > MD_RENDER_MAX;
  const visible = tooLong && !expanded ? text.slice(0, MD_RENDER_MAX) : text;
  const html = useMemo(() => renderMarkdown(visible), [visible]);
  return (
    <>
      <div
        className="md-body"
        onClick={handleMarkdownClick}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {tooLong ? (
        <button className="btn small ghost md-more" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "收起" : `展开全部（共 ${text.length} 字）`}
        </button>
      ) : null}
    </>
  );
});

const ReasoningRow = memo(function ReasoningRow({
  text,
  live,
  status,
}: {
  text: string;
  live?: boolean;
  status?: string;
}) {
  const [open, setOpen] = useState(false);
  const thinking = !!live && status === "in_progress";
  return (
    <details className="reason-row" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="chev">
          <IconChevronRight size={14} />
        </span>
        <span className="reason-label">
          <span className="reason-spark" aria-hidden="true">✦</span>思考
        </span>
        {thinking ? <span className="reason-state">思考中</span> : null}
      </summary>
      {open ? (
        <div className="reason-body">
          <MarkdownBody text={text} />
        </div>
      ) : null}
    </details>
  );
});

const UserMessageView = memo(function UserMessageView({
  item,
}: {
  item: Extract<ChatItem, { kind: "user" }>;
}) {
  const [copied, setCopied] = useState(false);
  const stamp = formatMessageStamp(item.ts);
  const text = item.text || "";
  async function copy() {
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }
  return (
    <div className="msg-user-row">
      {item.attachments?.length ? (
        <div className="msg-user-attachments">
          {item.attachments.map((att, idx) => (
            <span className="attachment-chip" key={idx}>
              <span className="name">{att.name || att.type}</span>
            </span>
          ))}
        </div>
      ) : null}
      {item.text ? <div className="msg-user-bubble">{item.text}</div> : null}
      {stamp || text ? (
        <div className="msg-user-meta">
          {stamp ? <span className="msg-time">{stamp}</span> : null}
          {text ? (
            <button
              type="button"
              className="msg-copy-btn"
              title={copied ? "已复制" : "复制消息"}
              aria-label={copied ? "已复制" : "复制消息"}
              onClick={() => void copy()}
            >
              {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

const MessageItemView = memo(function MessageItemView({
  item,
  streaming,
}: {
  item: ChatItem;
  streaming: boolean;
}) {
  if (item.kind === "user") {
    return <UserMessageView item={item} />;
  }
  if (item.kind === "tool") return <ToolBlock tool={item} />;
  return (
    <div className="msg-assistant">
      {item.reasoning.trim() ? (
        <ReasoningRow text={item.reasoning} live={streaming} status={item.status} />
      ) : null}
      {item.text.trim() ? <MarkdownBody text={item.text} /> : null}
      {item.status === "failed" ? <div className="badge err">生成失败</div> : null}
      {item.status === "cancelled" ? <div className="badge">已停止</div> : null}
    </div>
  );
});

function formatElapsed(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分`;
}

function formatDurationMs(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} 小时`);
  if (m > 0) parts.push(`${m} 分`);
  if (sec > 0 || parts.length === 0) parts.push(`${sec} 秒`);
  return parts.join(" ");
}

const TurnProcessGroup = memo(function TurnProcessGroup({
  items,
  finished,
  durationMs,
}: {
  items: ChatItem[];
  finished: boolean;
  durationMs?: number;
}) {
  const toolCount = items.filter((it) => it.kind === "tool").length;
  const thinkCount = items.filter(
    (it) => it.kind === "assistant" && (it.reasoning.trim().length > 0 || !it.text.trim()),
  ).length;
  const counts: string[] = [];
  if (thinkCount > 0) counts.push(`思考 ${thinkCount} 段`);
  if (toolCount > 0) counts.push(`工具调用 ${toolCount} 次`);
  const [open, setOpen] = useState(false);
  const hasDuration = !!durationMs && durationMs >= 1000;
  const summaryText = finished
    ? hasDuration
      ? `已完成，用时 ${formatDurationMs(durationMs!)}`
      : counts.length
        ? `已完成 · ${counts.join(" · ")}`
        : "已完成"
    : counts.length
      ? counts.join(" · ")
      : "处理过程";
  return (
    <details
      className="process-group turn-group"
      title={counts.join(" · ") || undefined}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <span className="tg-status">{summaryText}</span>
        <span className="tg-spacer" />
        <span className="chev">
          <IconChevronRight size={14} />
        </span>
      </summary>
      {open ? (
        <div className="process-body">
          {items.map((item, idx) => {
            if (item.kind === "assistant") {
              return (
                <div className="process-reason" key={`${item.kind}:${item.id}:${idx}`}>
                  {item.reasoning.trim() ? (
                    <ReasoningRow text={item.reasoning} live={false} status="completed" />
                  ) : null}
                  {item.text.trim() ? (
                    <div className="process-msg">
                      <MarkdownBody text={item.text} />
                    </div>
                  ) : null}
                </div>
              );
            }
            return (
              <MessageItemView
                key={`${item.kind}:${item.id}:${idx}`}
                item={item}
                streaming={false}
              />
            );
          })}
        </div>
      ) : null}
    </details>
  );
});

/**
 * Collapse a finished turn's process (thinking / tool calls / intermediate
 * progress notes) into one "已完成，用时 …" row, keeping only the final answer
 * visible — matching the ccweb transcript layout.
 */
function renderTranscript(items: ChatItem[], streaming: boolean) {
  let lastUserIndex = -1;
  items.forEach((it, i) => {
    if (it.kind === "user") lastUserIndex = i;
  });
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    if (item.kind === "user") {
      out.push(
        <MessageItemView key={`${item.kind}:${item.id}`} item={item} streaming={streaming} />,
      );
      i += 1;
      continue;
    }
    // One turn = every non-user item up to the next user message.
    let j = i;
    const turn: ChatItem[] = [];
    while (j < items.length && items[j].kind !== "user") {
      turn.push(items[j]);
      j += 1;
    }
    const live = streaming && i > lastUserIndex;
    if (live) {
      // While a reply is streaming, keep the current turn's process visible
      // so thinking / tool calls appear in real time. A compact header shows
      // how many steps the agent has executed so far (like the official web).
      const processCount = turn.filter(
        (it) => it.kind === "tool" || (it.kind === "assistant" && !it.text.trim()),
      ).length;
      if (processCount > 0) {
        out.push(
          <div className="live-process-head" key={`live-head:${turn[0].id}`}>
            <span className="live-spinner" aria-hidden="true" />
            <span>正在执行中…</span>
            <span className="live-step-count">· {processCount} 个步骤</span>
          </div>,
        );
      }
      turn.forEach((it, k) => {
        out.push(
          <MessageItemView
            key={`${it.kind}:${it.id}:${k}`}
            item={it}
            streaming={streaming}
          />,
        );
      });
      i = j;
      continue;
    }
    // The final answer is the last assistant message with visible text.
    let finalIdx = -1;
    for (let k = turn.length - 1; k >= 0; k -= 1) {
      const it = turn[k];
      if (it.kind === "assistant" && it.text.trim()) {
        finalIdx = k;
        break;
      }
    }
    const finalItem = finalIdx >= 0 ? turn[finalIdx] : null;
    const processItems = turn.filter((_, k) => k !== finalIdx);
    if (processItems.length) {
      const userBefore = i > 0 && items[i - 1].kind === "user" ? items[i - 1] : null;
      const firstTs = processItems.find((it) => it.ts)?.ts;
      const lastTs = [...processItems].reverse().find((it) => it.ts)?.ts;
      const startTs = userBefore?.ts ?? firstTs;
      const endTs = finalItem?.ts ?? lastTs ?? startTs;
      const durationMs =
        startTs && endTs && endTs > startTs ? endTs - startTs : undefined;
      out.push(
        <TurnProcessGroup
          key={`turn:${turn[0].id}:${turn.length}`}
          items={processItems}
          finished={!!finalItem}
          durationMs={durationMs}
        />,
      );
    }
    if (finalItem) {
      out.push(
        <MessageItemView
          key={`${finalItem.kind}:${finalItem.id}`}
          item={finalItem}
          streaming={false}
        />,
      );
    }
    i = j;
  }
  return out;
}

export function ChatPage(props: ChatPageProps) {
  const { agentId, agent, chat, onChatCreated, onRefreshChats, rightOpen, onToggleRight, onOpenModes, onNewChat } = props;

  const [projection, setProjection] = useState<ChatProjection>(emptyProjection);
  const [streaming, setStreaming] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [commands, setCommands] = useState<CommandInfo[]>([]);
  const [commandsLoaded, setCommandsLoaded] = useState(false);
  const [lastTurnId, setLastTurnId] = useState<string | null>(null);
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [activeModel, setActiveModel] = useState<{ provider_id: string; model: string } | null>(null);
  const [sessionModel, setSessionModel] = useState<{ provider_id: string; model: string; model_name?: string } | null>(null);
  const [pendingModel, setPendingModel] = useState<{ provider_id: string; model: string } | null>(null);
  const pendingModelRef = useRef<{ provider_id: string; model: string } | null>(null);
  const [modelBusy, setModelBusy] = useState(false);
  const [approvalDefault, setApprovalDefault] = useState<string>("AUTO");
  const [approvalLevel, setApprovalLevel] = useState<string | null>(null);
  const [decisionModelConfigured, setDecisionModelConfigured] = useState(false);
  const [thinkingView, setThinkingView] = useState<ThinkingView | null>(null);
  const [pendingThinking, setPendingThinking] = useState<ThinkingPreference | null>(null);
  const pendingThinkingRef = useRef<ThinkingPreference | null>(null);
  const [thinkingBusy, setThinkingBusy] = useState(false);
  const [budgetInput, setBudgetInput] = useState<number>(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const [approvalMenuOpen, setApprovalMenuOpen] = useState(false);
  const approvalMenuRef = useRef<HTMLDivElement | null>(null);
  const [loopModes, setLoopModes] = useState<LoopModeInfo[]>(() => normalizeLoopModes([]));
  const [loopSelectedId, setLoopSelectedId] = useState("default");
  const [loopMenuOpen, setLoopMenuOpen] = useState(false);
  const loopMenuRef = useRef<HTMLDivElement | null>(null);
  const [loopActive, setLoopActive] = useState<{ state: string; mode: LoopModeInfo } | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const usageRef = useRef<HTMLDivElement | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const smoothToBottomRef = useRef(false);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);

  const foldRef = useRef<StreamFoldState>(createStreamFold(emptyProjection()));
  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef(false);
  const activeStreamChatRef = useRef<string | null>(null);
  const chatRef = useRef<ChatSpec | null>(chat);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const touchActiveRef = useRef(false);
  const wheelUntilRef = useRef(0);
  const latestProjRef = useRef<ChatProjection>(emptyProjection());
  const flushTimerRef = useRef<number | null>(null);
  const lastFlushRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadCountRef = useRef(0);
  const localStreamStartRef = useRef<number | null>(null);
  const runTokenRef = useRef(0);
  // Monotonic token for loadOlderMessages(): lets an in-flight pagination run
  // detect that the chat switched (or a newer load started) and drop its
  // results instead of writing a stale cursor into another chat's state.
  const loadOlderSeqRef = useRef(0);
  // Latest attachments snapshot so cleanup paths (chat switch / unmount) can
  // revoke preview object URLs without needing them in effect deps.
  const attachmentsRef = useRef<UploadedAttachment[]>(attachments);
  const sentHistoryRef = useRef<string[] | null>(null);
  const inputHistoryIndexRef = useRef(-1);
  const inputHistoryDraftRef = useRef("");

  chatRef.current = chat;
  attachmentsRef.current = attachments;

  const flushNow = useCallback(() => {
    if (flushTimerRef.current !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(flushTimerRef.current);
      }
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const next = snapshot(foldRef.current, latestProjRef.current);
    latestProjRef.current = next;
    lastFlushRef.current = performance.now();
    setProjection(next);
  }, []);

  /** Coalesce rapid SSE token frames into at most ~20 UI updates/second. */
  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current !== null) return;
    const wait = Math.max(0, 50 - (performance.now() - lastFlushRef.current));
    if (wait <= 0) {
      flushTimerRef.current = requestAnimationFrame(() => {
        flushTimerRef.current = null;
        flushNow();
      });
    } else {
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        flushNow();
      }, wait);
    }
  }, [flushNow]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Never fight an active touch gesture or wheel scrolling: on iOS Safari a
    // programmatic scrollTop write during momentum scrolling causes visible
    // up/down jitter.
    if (touchActiveRef.current) return;
    if (typeof performance !== "undefined" && performance.now() < wheelUntilRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  const jumpToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    smoothToBottomRef.current = true;
    stickRef.current = true;
    setAtBottom(true);
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      window.setTimeout(() => {
        smoothToBottomRef.current = false;
      }, 700);
    } else {
      el.scrollTop = el.scrollHeight;
      smoothToBottomRef.current = false;
    }
  }, []);

  // Live elapsed counter shown while waiting for / receiving a response.
  // It is anchored to the turn's real start time (response.created_at from
  // the server / last user message timestamp), so refreshing a running chat
  // continues from the actual elapsed time instead of restarting at 0s.
  useEffect(() => {
    if (!streaming) return;
    setNowTs(Date.now());
    const timer = window.setInterval(() => setNowTs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [streaming]);
  const elapsedBase = streaming
    ? projection.turnStartedAt ?? localStreamStartRef.current
    : null;
  const streamingElapsed = elapsedBase
    ? Math.max(0, Math.floor((nowTs - elapsedBase) / 1000))
    : 0;

  // Reflect generation state in the browser tab title.
  useEffect(() => {
    const base = "QwenPaw · dsh web";
    document.title = streaming ? "● 正在生成… · QwenPaw" : base;
    return () => {
      document.title = base;
    };
  }, [streaming]);

  useEffect(() => {
    if (!stickRef.current) return;
    scrollToBottom();
  }, [projection.items, streaming, scrollToBottom]);

  useEffect(() => {
    // Any chat/agent switch invalidates an in-flight loadOlderMessages() so
    // its stale cursor can never be written into the new chat's state.
    loadOlderSeqRef.current += 1;
    // A newly created chat already has a live stream running (handleSend
    // created it and started the request); do not reset its fold here.
    if (streamingRef.current && activeStreamChatRef.current === chat?.id) return;
    stickRef.current = true;
    smoothToBottomRef.current = false;
    inputHistoryIndexRef.current = -1;
    inputHistoryDraftRef.current = "";
    setAtBottom(true);
    setError(null);
    // Release the outgoing chat's attachment preview object URLs. Duplicate
    // revokes (e.g. URLs already released by handleSend) are harmless.
    for (const att of attachmentsRef.current) {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    }
    setAttachments([]);
    setInput("");
    const ctrl = abortRef.current;
    if (ctrl) ctrl.abort();
    abortRef.current = null;
    runTokenRef.current += 1;
    streamingRef.current = false;
    localStreamStartRef.current = null;
    // Never leave the previous chat's transcript under the new title: reset
    // the fold synchronously before loading (and keep it empty on failure).
    foldRef.current = createStreamFold(emptyProjection());
    latestProjRef.current = emptyProjection();
    setProjection(emptyProjection());
    setStreaming(false);
    setApprovals([]);
    setHistoryCursor(null);
    setHistoryHasMore(false);
    setOlderError(null);
    setLastTurnId(null);

    if (!chat) {
      setLoadingHistory(false);
      return;
    }

    let cancelled = false;
    setLoadingHistory(true);
    (async () => {
      try {
        const cached = historyCache.get(chat.id);
        if (cached && Date.now() - cached.ts < HISTORY_CACHE_TTL) {
          const history = cached.history;
          if (cancelled) return;
          const proj = projectHistory(history.messages || []);
          if (history.context_state?.usage) {
            proj.usage = (history.context_state.usage.usage as Record<string, unknown>) || null;
            proj.contextUsage =
              (history.context_state.usage.context_usage as Record<string, unknown>) || null;
          }
          foldRef.current = createStreamFold(proj);
          latestProjRef.current = proj;
          setProjection(proj);
          setLoadingHistory(false);
          setHistoryCursor(history.history?.next_before || null);
          setHistoryHasMore(!!history.history?.has_more);
          setLastTurnId(lastTurnIdOf(history.messages || []));
          void refreshApprovals(chat);
          if (history.status === "running" || chat.status === "running") {
            void runStream(chat, null, null);
          }
          return;
        }
        const history = await qp.getChat(chat.id);
        historyCache.set(chat.id, { ts: Date.now(), history });
        if (cancelled) return;
        const proj = projectHistory(history.messages || []);
        setHistoryCursor(history.history?.next_before || null);
        setHistoryHasMore(!!history.history?.has_more);
        setOlderError(null);
        setLastTurnId(lastTurnIdOf(history.messages || []));
        if (history.context_state?.usage) {
          proj.usage = (history.context_state.usage.usage as Record<string, unknown>) || null;
          proj.contextUsage =
            (history.context_state.usage.context_usage as Record<string, unknown>) || null;
        }
        foldRef.current = createStreamFold(proj);
        latestProjRef.current = proj;
        setProjection(proj);
        setLoadingHistory(false);
        if (history.status === "running" || chat.status === "running") {
          void runStream(chat, null, null);
        }
      } catch (err) {
        if (cancelled) return;
        setLoadingHistory(false);
        setError((err as Error).message || "加载会话失败");
      }
    })();
    void refreshApprovals(chat);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat?.id, agentId]);

  useEffect(() => {
    return () => {
      if (flushTimerRef.current !== null) {
        if (typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(flushTimerRef.current);
        }
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      // Abort any in-flight SSE stream on unmount so it cannot keep writing
      // state after the component is gone; bump the run token too so the
      // reconnect/retry loops inside runStream bail out immediately.
      abortRef.current?.abort();
      abortRef.current = null;
      runTokenRef.current += 1;
      // Release any attachment preview object URLs still pending.
      for (const att of attachmentsRef.current) {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      }
    };
  }, []);

  // Poll approvals while a run is active.
  useEffect(() => {
    if (!streaming || !chat) return;
    const timer = window.setInterval(() => void refreshApprovals(chat), 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, chat?.id, chat?.session_id]);

  // Providers catalogue + global approval default (loaded once per agent).
  useEffect(() => {
    qp.listModels()
      .then((list) => setProviders(Array.isArray(list) ? list : []))
      .catch(() => setProviders([]));
    qp.runningConfig()
      .then((cfg) => setApprovalDefault(normalizeApproval((cfg as any)?.approval_level)))
      .catch(() => setApprovalDefault("AUTO"));
  }, [agentId]);

  // Session model & approval mode follow the active chat.
  useEffect(() => {
    let cancelled = false;
    // A brand-new chat is streaming right now: keep its pending model/approval
    // instead of overwriting them with the server's pre-turn defaults.
    if (streamingRef.current && activeStreamChatRef.current === chat?.id) return;
    if (chat?.id) {
      setPendingModel(null);
      pendingModelRef.current = null;
      // Migrate a pre-chat approval override onto the newly created chat id.
      try {
        const pendingApproval = sessionStorage.getItem("qp-pending-approval");
        if (pendingApproval && APPROVAL_VALUES.has(pendingApproval)) {
          localStorage.setItem(`approval_level-${chat.id}`, pendingApproval);
          sessionStorage.removeItem("qp-pending-approval");
        }
        const saved = localStorage.getItem(`approval_level-${chat.id}`);
        setApprovalLevel(saved && APPROVAL_VALUES.has(saved) ? saved : null);
      } catch {
        setApprovalLevel(null);
      }
      qp.getSessionThinking(chat.id)
        .then((view) => {
          if (cancelled) return;
          setDecisionModelConfigured(view.decision_model_configured === true);
          setThinkingView(view);
          setPendingThinking(null);
          pendingThinkingRef.current = null;
          if (view.provider_id && view.model) {
            setSessionModel({
              provider_id: String(view.provider_id),
              model: String(view.model),
              model_name: view.model_name ? String(view.model_name) : undefined,
            });
          } else {
            setSessionModel(null);
          }
        })
        .catch(() => {
          if (!cancelled) setSessionModel(null);
        });
    } else {
      setSessionModel(null);
      setPendingModel(null);
      pendingModelRef.current = null;
      try {
        const savedDraft = sessionStorage.getItem("qp-pending-approval");
        setApprovalLevel(savedDraft && APPROVAL_VALUES.has(savedDraft) ? savedDraft : null);
      } catch {
        setApprovalLevel(null);
      }
      qp.getActiveModels()
        .then((res) => {
          if (cancelled) return;
          if (res?.active_llm?.provider_id && res?.active_llm?.model) {
            setActiveModel({
              provider_id: String(res.active_llm.provider_id),
              model: String(res.active_llm.model),
            });
          } else {
            setActiveModel(null);
          }
          const decision = (res as any)?.default_models?.decision;
          setDecisionModelConfigured(!!decision);
        })
        .catch(() => {
          if (!cancelled) setActiveModel(null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [chat?.id, agentId]);

  // Thinking control defaults for an unsaved chat (tracks the chosen model).
  useEffect(() => {
    if (chat?.id) return;
    let cancelled = false;
    const m = pendingModel || activeModel;
    qp.thinkingDefault(m ? { provider_id: m.provider_id, model: m.model } : {})
      .then((view) => {
        if (cancelled) return;
        setThinkingView(view);
        setDecisionModelConfigured(view.decision_model_configured === true);
        setPendingThinking(null);
        pendingThinkingRef.current = null;
      })
      .catch(() => {
        if (!cancelled) setThinkingView(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    chat?.id,
    agentId,
    pendingModel?.provider_id,
    pendingModel?.model,
    activeModel?.provider_id,
    activeModel?.model,
  ]);

  // Keep the budget input in sync with the active thinking view.
  useEffect(() => {
    const ctrl = thinkingView?.control;
    const pref = pendingThinking || thinkingView?.value;
    const b = pref?.budget_tokens ?? ctrl?.budget_default ?? ctrl?.budget_min ?? 1024;
    setBudgetInput(Number(b));
  }, [thinkingView, pendingThinking]);

  const effectiveApproval = approvalLevel || approvalDefault;
  const effectiveApprovalRef = useRef(effectiveApproval);
  effectiveApprovalRef.current = effectiveApproval;

  const modelOptions = useMemo(() => {
    return providers
      .filter((p) => p.enabled !== false)
      .map((p) => {
        const map = new Map<string, string>();
        for (const m of [...((p.models as any[]) || []), ...((p.extra_models as any[]) || [])]) {
          if (!m || !m.id) continue;
          const type = String(m.model_type || "chat");
          if (type === "embedding" || type === "image" || type === "audio" || type === "video") continue;
          map.set(String(m.id), String(m.name || m.id));
        }
        return { id: p.id, name: String(p.name || p.id), models: [...map.entries()] };
      })
      .filter((p) => p.models.length > 0);
  }, [providers]);

  const currentModel = sessionModel || pendingModel || activeModel;
  const currentModelValue =
    currentModel && currentModel.provider_id && currentModel.model
      ? `${currentModel.provider_id}::${currentModel.model}`
      : "";

  // Include the current model in the list even when its provider is temporarily absent.
  const modelOptionsWithCurrent = useMemo(() => {
    if (!currentModel || !currentModel.provider_id || !currentModel.model) return modelOptions;
    const exists = modelOptions.some(
      (p) =>
        p.id === currentModel.provider_id &&
        p.models.some(([id]) => id === currentModel.model),
    );
    if (exists) return modelOptions;
    const label = `${currentModel.provider_id} · ${(currentModel as any).model_name || currentModel.model}`;
    return [...modelOptions, { id: currentModel.provider_id, name: "当前模型", models: [[currentModel.model, label]] }];
  }, [modelOptions, currentModel]);

  async function handleModelChange(value: string) {
    if (value === currentModelValue) {
      setPickerOpen(false);
      return;
    }
    setModelBusy(true);
    setError(null);
    try {
      if (!value) {
        if (chat) {
          const view = await qp.setSessionModel(chat.id, null);
          if (view.provider_id && view.model) {
            setSessionModel({ provider_id: String(view.provider_id), model: String(view.model), model_name: view.model_name ? String(view.model_name) : undefined });
          } else {
            setSessionModel(null);
          }
          if (view.control) {
            setThinkingView(view);
            setPendingThinking(null);
            pendingThinkingRef.current = null;
          }
        } else {
          setPendingModel(null);
          pendingModelRef.current = null;
        }
        setPickerOpen(false);
        return;
      }
      const [providerId, ...rest] = value.split("::");
      const modelId = rest.join("::");
      if (!providerId || !modelId) return;
      if (chat) {
        const view = await qp.setSessionModel(chat.id, { provider_id: providerId, model: modelId });
        if (view.provider_id && view.model) {
          setSessionModel({ provider_id: String(view.provider_id), model: String(view.model), model_name: view.model_name ? String(view.model_name) : undefined });
        } else {
          setSessionModel({ provider_id: providerId, model: modelId });
        }
        if (view.control) {
          setThinkingView(view);
          setPendingThinking(null);
          pendingThinkingRef.current = null;
        }
      } else {
        const next = { provider_id: providerId, model: modelId };
        setPendingModel(next);
        pendingModelRef.current = next;
      }
      setPickerOpen(false);
    } catch (err) {
      setError(`切换模型失败：${(err as Error).message}`);
    } finally {
      setModelBusy(false);
    }
  }

  function handleApprovalChange(value: string) {
    if (!APPROVAL_VALUES.has(value)) return;
    if (value === "JEV" && !decisionModelConfigured) return;
    setApprovalLevel(value);
    try {
      if (chat?.id) localStorage.setItem(`approval_level-${chat.id}`, value);
      else sessionStorage.setItem("qp-pending-approval", value);
    } catch {
      /* ignore storage failures */
    }
  }

  async function handleCompactContext() {
    if (!chat || streaming) return;
    setError(null);
    await runStream(chat, [{ type: "text", text: "/compact" }], "/compact");
  }

  const thinkingControl = thinkingView?.control;
  const thinkingPref: ThinkingPreference =
    pendingThinking || thinkingView?.value || { level: "inherit" };
  const thinkingKind = thinkingControl?.kind || "unknown";
  const isBudgetThinking = thinkingKind === "budget";
  const thinkingSupportsOff = !!thinkingControl?.supports_off;
  const thinkingLevels: string[] = isBudgetThinking
    ? ["inherit", ...(thinkingSupportsOff ? ["off"] : []), "budget"]
    : ["inherit", ...(thinkingSupportsOff ? ["off"] : []), ...((thinkingControl?.efforts as string[]) || [])];
  const thinkingCurrent = thinkingLevels.includes(thinkingPref.level || "inherit")
    ? thinkingPref.level || "inherit"
    : "inherit";
  const thinkingAvailable = !!thinkingControl && thinkingKind !== "unsupported" && thinkingKind !== "unknown" && thinkingLevels.length > 1;

  function commitThinking(pref: ThinkingPreference) {
    if (chat?.id) {
      setThinkingBusy(true);
      setError(null);
      qp.setSessionThinking(chat.id, pref)
        .then((view) => {
          setThinkingView(view);
          setPendingThinking(null);
          pendingThinkingRef.current = null;
        })
        .catch((err) => setError(`切换思考强度失败：${(err as Error).message}`))
        .finally(() => setThinkingBusy(false));
    } else {
      setPendingThinking(pref);
      pendingThinkingRef.current = pref;
    }
  }

  function handleThinkingSelect(next: string) {
    if (next !== "budget") setPickerOpen(false);
    if (next === "inherit") commitThinking({ level: "inherit", budget_tokens: null });
    else if (next === "off") commitThinking({ level: "off", budget_tokens: null });
    else if (next === "budget") {
      const ctrl = thinkingControl;
      const low = ctrl?.budget_min ?? 1;
      const high = ctrl?.budget_max ?? Math.max(low, 1024);
      const val = Math.min(high, Math.max(low, Math.round(budgetInput || ctrl?.budget_default || low)));
      setBudgetInput(val);
      commitThinking({ level: "budget", budget_tokens: val });
    } else commitThinking({ level: next, budget_tokens: null });
  }

  function commitBudgetInput() {
    if (!isBudgetThinking) return;
    const ctrl = thinkingControl;
    const low = ctrl?.budget_min ?? 1;
    const high = ctrl?.budget_max ?? Math.max(low, 1024);
    const val = Math.min(high, Math.max(low, Math.round(Number(budgetInput) || low)));
    setBudgetInput(val);
    commitThinking({ level: "budget", budget_tokens: val });
    setPickerOpen(false);
  }

  const THINKING_LABELS: Record<string, string> = {
    inherit: "默认",
    off: "关闭",
    minimal: "最低",
    low: "低",
    medium: "中",
    high: "高",
    xhigh: "很高",
    max: "最高",
    budget: "自定义",
  };

  function formatEffectiveThinking(view: ThinkingView | null): string {
    const eff = view?.effective;
    if (!eff) return "";
    const kind = view?.control?.kind;
    if (eff.level === "inherit" || !eff.level) {
      if (kind === "budget" && eff.budget_tokens) {
        const k = eff.budget_tokens >= 1024 ? `${Math.round(eff.budget_tokens / 1024)}K` : String(eff.budget_tokens);
        return ` ${k}`;
      }
      return "";
    }
    if (eff.level === "budget") {
      const b = eff.budget_tokens ?? view?.control?.budget_default ?? 0;
      const k = b >= 1024 ? `${Math.round(b / 1024)}K` : String(b);
      return ` ${k}`;
    }
    return `（${THINKING_LABELS[eff.level] || eff.level}）`;
  }

  async function refreshApprovals(current: ChatSpec | null) {
    if (!current) return;
    try {
      const res = await qp.approvalList();
      const all = res.pending_approvals || [];
      const mine = all.filter(
        (a) =>
          a.session_id === current.session_id ||
          a.root_session_id === current.session_id ||
          a.session_id === current.id,
      );
      setApprovals(mine);
    } catch {
      /* approvals endpoint is optional */
    }
  }

  async function handleApproval(action: "approve" | "deny", approval: PendingApproval) {
    try {
      await qp.approvalAction(action, approval.request_id, approval.session_id);
      if (chat) await refreshApprovals(chat);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function runStream(
    target: ChatSpec,
    content: unknown[] | null,
    userText: string | null,
    userAttachments?: UserAttachment[],
  ) {
    const fold = foldRef.current;
    const runToken = ++runTokenRef.current;
    if (userText !== null) {
      appendUserMessage(fold, userText, userAttachments);
    }
    flushNow();
    const controller = new AbortController();
    abortRef.current = controller;
    streamingRef.current = true;
    activeStreamChatRef.current = target.id;
    localStreamStartRef.current = Date.now();
    setNowTs(Date.now());
    setStreaming(true);
    setError(null);
    stickRef.current = true;
    const requestContext: Record<string, unknown> = {};
    if (effectiveApprovalRef.current) {
      requestContext.approval_level = effectiveApprovalRef.current;
    }
    const modelAtSend = pendingModelRef.current;
    if (modelAtSend) {
      requestContext.session_model = modelAtSend;
    }
    const thinkingAtSend = pendingThinkingRef.current;
    if (thinkingAtSend && thinkingAtSend.level && thinkingAtSend.level !== "inherit") {
      requestContext.session_thinking = thinkingAtSend;
    }
    // Chats can originate from other channels (QQ, cron, subagents, ...).
    // Requests must speak as that chat's own identity or the backend rejects
    // the expected_chat_id tuple / fails to resolve the reconnect session.
    const chatIdentity = {
      session_id: target.session_id,
      user_id: String((target as any).user_id || "default"),
      channel: String((target as any).channel || "console"),
    };
    const body: Record<string, unknown> = {
      input: content ? [{ role: "user", content }] : [],
      user_id: chatIdentity.user_id,
      channel: chatIdentity.channel,
      stream: true,
      session_id: target.session_id,
      expected_chat_id: target.id,
      ...(Object.keys(requestContext).length ? { request_context: requestContext } : {}),
    };
    const onEvent = (ev: any) => {
      applyStreamEvent(fold, ev);
      // fold.error may be set by an error frame
      scheduleFlush();
    };
    try {
      if (content) await qp.sendChat(body, controller.signal, onEvent);
      else await qp.reconnectChat(chatIdentity, controller.signal, onEvent);
      // Network stream ended before a terminal response: try resuming the run.
      if (!fold.finished && !controller.signal.aborted) {
        for (let attempt = 0; attempt < 2 && !fold.finished; attempt += 1) {
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          if (controller.signal.aborted || runTokenRef.current !== runToken) break;
          try {
            await qp.reconnectChat(chatIdentity, controller.signal, onEvent);
          } catch {
            /* keep trying until attempts exhausted */
          }
        }
      }
      // The stream ended without a terminal state (the reconnect loop above
      // may have swallowed errors): reconcile against the persisted history
      // on BOTH the send and reconnect paths — a silently dropped stream must
      // never leave a half answer behind without either reconciled history or
      // a visible error.
      let reconciled = false;
      if (
        !fold.finished &&
        !fold.error &&
        !controller.signal.aborted &&
        runTokenRef.current === runToken
      ) {
        try {
          const hist = await qp.getChat(target.id);
          if (runTokenRef.current === runToken && !controller.signal.aborted) {
            historyCache.set(target.id, { ts: Date.now(), history: hist });
            const proj = projectHistory(hist.messages || []);
            if (hist.context_state?.usage) {
              proj.usage = (hist.context_state.usage.usage as Record<string, unknown>) || null;
              proj.contextUsage =
                (hist.context_state.usage.context_usage as Record<string, unknown>) || null;
            }
            foldRef.current = createStreamFold(proj);
            latestProjRef.current = proj;
            setProjection(proj);
            setHistoryCursor(hist.history?.next_before || null);
            setHistoryHasMore(!!hist.history?.has_more);
            setLastTurnId(lastTurnIdOf(hist.messages || []));
            setError(null);
            // History confirms the run is no longer active server-side:
            // nothing left to flag.
            reconciled = hist.status !== "running";
          }
        } catch {
          /* keep the current projection */
        }
      }
      // Still no terminal state and not aborted: surface the silent drop so
      // the UI shows an error instead of a truncated answer. Note the fold
      // may have been replaced by the history reconciliation above, so write
      // to the live foldRef.current rather than the captured `fold`.
      const live = foldRef.current;
      if (
        runTokenRef.current === runToken &&
        !controller.signal.aborted &&
        !live.finished &&
        !live.error &&
        !reconciled
      ) {
        live.error = live.error || "连接已中断，回答可能不完整";
        scheduleFlush();
      }
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.name === "AbortError") {
        fold.error = fold.error || "已停止";
      } else {
        // Retry transient drops while the run is still active server-side.
        const transient = !e.status || e.status >= 500;
        let resumed = false;
        if (transient && !controller.signal.aborted) {
          for (let attempt = 0; attempt < 2 && !fold.finished; attempt += 1) {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            if (controller.signal.aborted || runTokenRef.current !== runToken) break;
            try {
              await qp.reconnectChat(chatIdentity, controller.signal, onEvent);
              resumed = true;
              break;
            } catch {
              /* fall through */
            }
          }
        }
        if (!resumed && !fold.finished) {
          fold.error = e.message || "发送失败";
          setError(e.message || "发送失败");
        }
      }
    } finally {
      historyCache.delete(target.id);
      // Persist a pre-chat approval override under the new chat id.
      try {
        const pendingApproval = sessionStorage.getItem("qp-pending-approval");
        if (pendingApproval && APPROVAL_VALUES.has(pendingApproval)) {
          localStorage.setItem(`approval_level-${target.id}`, pendingApproval);
          sessionStorage.removeItem("qp-pending-approval");
        }
      } catch {
        /* ignore storage failures */
      }
      // A newer run for another chat may have started while this stream was
      // winding down; only the latest run may clear the live state.
      if (runTokenRef.current === runToken) {
        flushNow();
        if (pendingModelRef.current) {
          setSessionModel({ ...pendingModelRef.current });
          setPendingModel(null);
          pendingModelRef.current = null;
        }
        setPendingThinking(null);
        pendingThinkingRef.current = null;
        streamingRef.current = false;
        // Reconcile the selector with the server's persisted session model.
        if (target?.id) {
          const targetId = target.id;
          qp.getSessionThinking(targetId)
            .then((view) => {
              if (streamingRef.current) return;
              if (view.provider_id && view.model) {
                setSessionModel({
                  provider_id: String(view.provider_id),
                  model: String(view.model),
                  model_name: view.model_name ? String(view.model_name) : undefined,
                });
              } else {
                setSessionModel(null);
              }
              setDecisionModelConfigured(view.decision_model_configured === true);
              setThinkingView(view);
            })
            .catch(() => undefined);
        }
        abortRef.current = null;
        activeStreamChatRef.current = null;
        setStreaming(false);
      }
      onRefreshChats();
    }
  }

  async function handleSend() {
    const rawText = input.trim();
    // Attachments-only sends are valid: an empty text with attachments is a
    // message too (e.g. a dropped screenshot with no caption).
    if ((!rawText && attachments.length === 0) || streaming || uploading) return;
    const text = prepareLoopMessage(rawText, loopModes, loopSelectedId);
    if (loopSelectedId !== "default") setLoopSelectedId("default");
    const content: unknown[] = [];
    if (text) content.push({ type: "text", text });
    const displayAttachments: UserAttachment[] = [];
    // Snapshot the attachments before anything async: the composer is only
    // cleared once the send is actually committed, so a failed createChat can
    // never lose the user's text, attachments, or preview URLs.
    const sentAttachments: UploadedAttachment[] = [...attachments];
    for (const att of sentAttachments) {
      if (att.mime.startsWith("image/")) {
        content.push({ type: "image", image_url: att.stored });
        displayAttachments.push({ type: "image", url: att.stored, name: att.name });
      } else {
        content.push({ type: "file", file_url: att.stored, file_name: att.name });
        displayAttachments.push({ type: "file", url: att.stored, name: att.name });
      }
    }

    let target = chat;
    if (!target) {
      try {
        const sessionId = `console:default:${uid()}`;
        const created = await qp.createChat({
          session_id: sessionId,
          user_id: "default",
          name:
            text.slice(0, 40) ||
            (sentAttachments.length > 0 ? "图片/文件" : "新会话"),
        });
        target = created;
        foldRef.current = createStreamFold(emptyProjection());
        streamingRef.current = true; // guard the chatId effect against resetting the fold
        onChatCreated(created);
      } catch (err) {
        // Restore the draft text; attachments (and their preview URLs) were
        // never touched, so nothing is lost when creation fails.
        setError((err as Error).message || "创建会话失败");
        setInput(text);
        return;
      }
    }
    // The send is committed: clear the composer and release the object-URL
    // previews only now.
    setInput("");
    inputHistoryIndexRef.current = -1;
    inputHistoryDraftRef.current = "";
    for (const att of sentAttachments) {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    }
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = "";
    if (rawText) rememberSentPrompt(rawText);
    await runStream(target, content, text, displayAttachments);
  }

  async function handleStop() {
    if (!chat) return;
    try {
      await qp.stopChat(chat.id);
    } catch (err) {
      // Server-side stop failed: surface the message but still abort locally
      // below so the UI never keeps spinning; a later send starts a fresh run.
      setError((err as Error).message);
    }
    // Local fallback: kill the client stream regardless of the stop result.
    // The AbortError path inside runStream marks the fold as stopped and its
    // finally block resets the streaming state, so the next send works
    // normally. runTokenRef is deliberately left untouched so the in-flight
    // run's finally block still owns the cleanup.
    abortRef.current?.abort();
  }

  function normalizeClipboardFile(file: File, index: number): File {
    const rawName = String(file.name || "").trim();
    const extFromMime = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
    const generic = !rawName || /^(image|blob|file)(\.[a-z0-9]+)?$/i.test(rawName);
    if (!generic) return file;
    const ts = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}-${pad(ts.getHours())}${pad(ts.getMinutes())}${pad(ts.getSeconds())}`;
    const suffix = index > 0 ? `-${index + 1}` : "";
    return new File([file], `screenshot-${stamp}${suffix}.${extFromMime}`, {
      type: file.type || "application/octet-stream",
      lastModified: file.lastModified || Date.now(),
    });
  }

  function clipboardFiles(data: DataTransfer | null): File[] {
    if (!data) return [];
    const out: File[] = [];
    const seen = new Set<string>();
    const add = (file: File | null | undefined) => {
      if (!file) return;
      const key = `${file.name}|${file.size}|${file.lastModified}|${file.type}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(file);
    };
    for (const item of Array.from(data.items || [])) {
      if (item.kind === "file") add(item.getAsFile());
    }
    for (const file of Array.from(data.files || [])) add(file);
    return out.map((file, index) => normalizeClipboardFile(file, index));
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = clipboardFiles(e.clipboardData);
    if (!files.length) return;
    // Pasted screenshots / copied files: upload them instead of inserting a
    // filename or image markup into the textarea.
    e.preventDefault();
    void uploadAttachmentFiles(files);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    // Always swallow the drop event: an unhandled drop makes the browser
    // navigate away to the dropped file, even for files we cannot use.
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    void uploadAttachmentFiles(files);
  }

  function removeAttachment(att: UploadedAttachment) {
    if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
    setAttachments((prev) => prev.filter((a) => a.id !== att.id));
  }

  async function uploadAttachmentFiles(files: File[]) {
    if (!files.length) return;
    uploadCountRef.current += 1;
    setUploading(true);
    try {
      for (const file of files) {
        try {
          const res = await qp.upload(file);
          const stored = res.stored_name || res.url || res.file_name || file.name;
          setAttachments((prev) => [
            ...prev,
            {
              id: uid(),
              name: file.name,
              mime: file.type || "application/octet-stream",
              stored,
              previewUrl: file.type.startsWith("image/")
                ? URL.createObjectURL(file)
                : undefined,
            },
          ]);
        } catch (err) {
          setError(`上传 ${file.name} 失败：${(err as Error).message}`);
        }
      }
    } finally {
      uploadCountRef.current = Math.max(0, uploadCountRef.current - 1);
      if (uploadCountRef.current === 0) setUploading(false);
    }
  }

  async function handleFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    await uploadAttachmentFiles(files);
  }

  function rememberSentPrompt(text: string) {
    const t = text.trim();
    if (!t) return;
    const prev = sentHistoryRef.current ?? readSentHistory();
    const next = prev.filter((v) => v !== t);
    next.push(t);
    const trimmed = next.slice(-SENT_HISTORY_MAX);
    sentHistoryRef.current = trimmed;
    writeSentHistory(trimmed);
  }

  function inputHistoryTexts(): string[] {
    const stored = sentHistoryRef.current ?? (sentHistoryRef.current = readSentHistory());
    const fromChat = projection.items
      .filter((it): it is Extract<ChatItem, { kind: "user" }> => it.kind === "user")
      .map((it) => String(it.text || "").trim())
      .filter(Boolean);
    const merged = [...stored, ...fromChat];
    const seen = new Set<string>();
    const out: string[] = [];
    for (let i = merged.length - 1; i >= 0; i -= 1) {
      const value = merged[i];
      if (seen.has(value)) continue;
      seen.add(value);
      out.unshift(value);
    }
    return out;
  }

  function applyHistoryInput(value: string) {
    setInput(value);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
      try {
        el.setSelectionRange(value.length, value.length);
      } catch {
        /* ignore */
      }
    });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowUp") {
      const browsing = inputHistoryIndexRef.current >= 0;
      // Only intercept when the composer is empty or already browsing history,
      // so normal multi-line cursor navigation is never stolen.
      if (!browsing && input !== "") return;
      const hist = inputHistoryTexts();
      if (!hist.length) return;
      e.preventDefault();
      if (!browsing) {
        inputHistoryDraftRef.current = input;
        inputHistoryIndexRef.current = hist.length - 1;
      } else {
        inputHistoryIndexRef.current = Math.max(0, inputHistoryIndexRef.current - 1);
      }
      applyHistoryInput(hist[inputHistoryIndexRef.current]);
      return;
    }
    if (e.key === "ArrowDown" && inputHistoryIndexRef.current >= 0) {
      const hist = inputHistoryTexts();
      e.preventDefault();
      if (!hist.length) {
        inputHistoryIndexRef.current = -1;
        applyHistoryInput(inputHistoryDraftRef.current || "");
        return;
      }
      const next = inputHistoryIndexRef.current + 1;
      if (next >= hist.length) {
        inputHistoryIndexRef.current = -1;
        applyHistoryInput(inputHistoryDraftRef.current || "");
        inputHistoryDraftRef.current = "";
      } else {
        inputHistoryIndexRef.current = next;
        applyHistoryInput(hist[next]);
      }
    }
  }

  function handleInputChange(value: string) {
    if (inputHistoryIndexRef.current >= 0) inputHistoryIndexRef.current = -1;
    setInput(value);
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    }
    if (value.startsWith("/") && !value.includes(" ") && !commandsLoaded) {
      setCommandsLoaded(true);
      qp.availableCommands()
        .then((list) => setCommands(list))
        .catch(() => setCommands([]));
    }
  }

  const commandMatches = useMemo(() => {
    if (!input.startsWith("/") || input.includes(" ")) return [];
    const prefix = input.slice(1).toLowerCase();
    return commands
      .filter((c) => c.name.toLowerCase().startsWith(prefix))
      .slice(0, 12);
  }, [input, commands]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setPickerOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (!approvalMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (approvalMenuRef.current && !approvalMenuRef.current.contains(e.target as Node)) {
        setApprovalMenuOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setApprovalMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [approvalMenuOpen]);

  // Loop mode catalog (per workspace) + current session loop status.
  useEffect(() => {
    let cancelled = false;
    qp.listLoopModes()
      .then((list) => {
        if (cancelled) return;
        const normalized = normalizeLoopModes(Array.isArray(list) ? list : []);
        setLoopModes(normalized);
        setLoopSelectedId((cur) => (normalized.some((m) => m.id === cur) ? cur : "default"));
      })
      .catch(() => {
        if (!cancelled) setLoopModes(normalizeLoopModes([]));
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  useEffect(() => {
    setLoopSelectedId("default");
    setLoopMenuOpen(false);
  }, [chat?.id]);

  useEffect(() => {
    if (!chat?.id) {
      setLoopActive(null);
      return;
    }
    let cancelled = false;
    qp.loopStatus({ chat_id: chat.id, session_id: chat.session_id })
      .then((res) => {
        if (cancelled) return;
        if (res && res.state && res.state !== "idle" && res.mode) {
          setLoopActive({ state: res.state, mode: res.mode });
        } else {
          setLoopActive(null);
        }
      })
      .catch(() => {
        if (!cancelled) setLoopActive(null);
      });
    return () => {
      cancelled = true;
    };
  }, [chat?.id, chat?.session_id, streaming]);

  useEffect(() => {
    if (!loopMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (loopMenuRef.current && !loopMenuRef.current.contains(e.target as Node)) {
        setLoopMenuOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setLoopMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [loopMenuOpen]);

  useEffect(() => {
    if (!usageOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (usageRef.current && !usageRef.current.contains(e.target as Node)) {
        setUsageOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setUsageOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [usageOpen]);

  const currentModelName = (() => {
    if (!currentModel) return "默认模型";
    for (const p of modelOptionsWithCurrent) {
      if (p.id !== currentModel.provider_id) continue;
      const hit = p.models.find(([id]) => id === currentModel.model);
      if (hit) return hit[1];
    }
    return (currentModel as any)?.model_name || currentModel.model || "默认模型";
  })();

  function thinkingOptionLabel(lv: string): string {
    if (lv === "inherit") return `默认${formatEffectiveThinking(thinkingView)}`;
    if (lv === "budget") return "自定义预算";
    if (lv === "off") return "关闭";
    return THINKING_LABELS[lv] || lv;
  }

  const thinkingSummary = !thinkingAvailable
    ? ""
    : thinkingCurrent === "inherit"
      ? "默认思考"
      : thinkingCurrent === "off"
        ? "思考关闭"
        : thinkingCurrent === "budget"
          ? `思考 ${budgetInput >= 1024 ? `${Math.round(budgetInput / 1024)}K` : budgetInput}`
          : `思考${THINKING_LABELS[thinkingCurrent] || thinkingCurrent}`;

  const items = projection.items;
  const isEmpty = items.length === 0 && !loadingHistory;
  // Live items of the current turn (after the newest user message), used for
  // the immediate "thinking" placeholder and the composer status line.
  let lastUserIndex = -1;
  items.forEach((it, idx) => {
    if (it.kind === "user") lastUserIndex = idx;
  });
  const liveItems = lastUserIndex >= 0 ? items.slice(lastUserIndex + 1) : [];
  const streamingAnswering = liveItems.some(
    (it) => it.kind === "assistant" && it.text.trim().length > 0,
  );
  const usage = projection.contextUsage as
    | { estimated_tokens?: number; max_input_length?: number; context_usage_ratio?: number }
    | null;
  const usagePercent = (() => {
    if (!usage) return null;
    if (
      typeof usage.context_usage_ratio === "number" &&
      Number.isFinite(usage.context_usage_ratio)
    ) {
      return Math.max(0, usage.context_usage_ratio);
    }
    if (usage.estimated_tokens && usage.max_input_length) {
      return (Number(usage.estimated_tokens) / Number(usage.max_input_length)) * 100;
    }
    return null;
  })();
  const totalTokens =
    Number((projection.usage as Record<string, unknown> | null)?.total_tokens) || 0;
  const usageTitle = usage
    ? `上下文 ${usage.estimated_tokens ?? 0}${
        usage.max_input_length ? ` / ${usage.max_input_length}` : ""
      } tokens${totalTokens > 0 ? ` · 累计 ${totalTokens} tokens` : ""}`
    : undefined;
  const usageStats = (() => {
    const raw = (projection.usage || {}) as Record<string, unknown>;
    const num = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const rows: Array<{ label: string; value: string; tone?: "ok" }> = [];
    const total = num(raw.total_tokens) || totalTokens;
    const input = num(raw.prompt_tokens);
    const output = num(raw.completion_tokens);
    const cacheRead = num(raw.cache_read_tokens ?? raw.session_cache_read_tokens);
    const eligible = num(
      raw.cache_eligible_input_tokens ?? raw.session_cache_eligible_input_tokens,
    );
    const cacheWrite = num(raw.cache_write_tokens);
    const rawHit = raw.cache_hit_rate ?? raw.session_cache_hit_rate;
    let hitRate: number | null =
      rawHit !== undefined && rawHit !== null && Number.isFinite(Number(rawHit))
        ? Number(rawHit)
        : null;
    if (hitRate === null && eligible > 0) hitRate = (cacheRead / eligible) * 100;
    if (total > 0) rows.push({ label: "合计", value: `${formatTokenTotal(total)} tok` });
    if (input > 0) rows.push({ label: "输入", value: formatTokenTotal(input) });
    if (output > 0) rows.push({ label: "输出", value: formatTokenTotal(output) });
    if (eligible > 0) {
      rows.push({
        label: "未命中缓存",
        value: formatTokenTotal(Math.max(0, eligible - cacheRead)),
      });
    }
    if (cacheRead > 0) rows.push({ label: "缓存读取", value: formatTokenTotal(cacheRead) });
    if (cacheWrite > 0) rows.push({ label: "缓存写入", value: formatTokenTotal(cacheWrite) });
    if (hitRate !== null) {
      rows.push({
        label: "缓存命中",
        value: formatCacheHitPercent(hitRate),
        tone: hitRate > 0 ? "ok" : undefined,
      });
    }
    return rows;
  })();

  async function loadOlderMessages() {
    if (!chat || !historyCursor || loadingOlder) return;
    // Capture the chat and bump the sequence token: if the user switches
    // chats (or starts another load) mid-pagination, the staleness checks
    // below drop this run instead of writing a stale cursor into the new
    // chat's state.
    const chatId = chat.id;
    const seq = ++loadOlderSeqRef.current;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      let cursor: string | null = historyCursor;
      let hasMore = true;
      const fold = foldRef.current;
      const existing = new Set(fold.items.map((it) => `${it.kind}:${it.id}`));
      let collected: ChatItem[] = [];
      let meaningful = 0;
      let pages = 0;
      // One backend page is capped (≈40 blocks) and can be tool-heavy; keep
      // paging until we surface a few conversation turns (or 4 pages max).
      while (cursor && hasMore && pages < 4 && meaningful < 4) {
        const page = await qp.getChatMessages(chatId, {
          before: cursor,
          limit: 100,
        });
        // Stale run (chat switched or a newer load started): discard.
        if (chatRef.current?.id !== chatId || loadOlderSeqRef.current !== seq) return;
        pages += 1;
        const olderProj = projectHistory(page.messages || []);
        const prefix = olderProj.items.filter(
          (it) => !existing.has(`${it.kind}:${it.id}`),
        );
        for (const it of prefix) existing.add(`${it.kind}:${it.id}`);
        collected = [...prefix, ...collected];
        meaningful += prefix.filter(
          (it) => it.kind === "user" || (it.kind === "assistant" && it.text.trim()),
        ).length;
        cursor = page.next_before || null;
        hasMore = !!page.has_more;
      }
      // Final staleness gate before touching any state.
      if (chatRef.current?.id !== chatId || loadOlderSeqRef.current !== seq) return;
      if (collected.length) {
        flushSync(() => {
          fold.items = [...collected, ...fold.items];
          setHistoryCursor(cursor);
          setHistoryHasMore(hasMore && !!cursor);
          flushNow();
        });
        // Older messages are inserted after the "load older" button while the
        // scroll offset stays put (overflow-anchor: none), so they appear right
        // below the button the user just clicked. Keep the reader's place.
      } else {
        setHistoryCursor(cursor);
        setHistoryHasMore(hasMore && !!cursor);
      }
      historyCache.delete(chatId);
    } catch (err) {
      if (chatRef.current?.id === chatId && loadOlderSeqRef.current === seq) {
        setOlderError((err as Error).message || "加载更早消息失败");
      }
    } finally {
      setLoadingOlder(false);
    }
  }

  async function handleForkChat() {
    if (!chat || !lastTurnId) return;
    try {
      const created = await qp.forkChat(chat.id, lastTurnId);
      onChatCreated(created);
    } catch (err) {
      setError((err as Error).message || "分叉失败");
    }
  }

  async function handleRenameChat() {
    if (!chat) return;
    const name = window.prompt("会话名称", chat.name || "");
    if (name && name.trim()) {
      try {
        await qp.updateChat(chat.id, { name: name.trim() });
        onRefreshChats();
      } catch (err) {
        setError((err as Error).message);
      }
    }
  }

  async function handleArchiveChat() {
    if (!chat) return;
    try {
      await qp.archiveChat(chat.id);
      onRefreshChats();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function handleRefreshChat() {
    if (!chat) return;
    qp.getChat(chat.id)
      .then((hist) => {
        if (streaming) return;
        const proj = projectHistory(hist.messages || []);
        foldRef.current = createStreamFold(proj);
        setProjection(proj);
        setError(null);
      })
      .catch((err) => setError((err as Error).message));
  }

  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!headerMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setHeaderMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [headerMenuOpen]);

  const approvalCurrent =
    APPROVAL_LEVELS.find((l) => l.value === effectiveApproval) || APPROVAL_LEVELS[3];
  const loopSelectedMode =
    loopModes.find((m) => m.id === loopSelectedId) || loopModes[0] || DEFAULT_LOOP_MODE;
  const loopBuiltin = loopModes.filter((m) => m.source === "builtin");
  const loopExtended = loopModes.filter((m) => m.source !== "builtin");
  const renderLoopItem = (mode: LoopModeInfo) => {
    const selected = mode.id === loopSelectedMode.id;
    return (
      <button
        key={mode.id}
        type="button"
        role="option"
        aria-selected={selected}
        className={`loop-item ${selected ? "selected" : ""}`}
        onClick={() => {
          setLoopSelectedId(mode.id);
          setLoopMenuOpen(false);
        }}
      >
        <span className="loop-item-icon">
          <LoopModeIcon mode={mode} size={16} />
        </span>
        <span className="loop-item-copy">
          <span className="loop-item-name">{loopModeName(mode)}</span>
          <span className="loop-item-desc">{loopModeDesc(mode)}</span>
        </span>
        {selected ? (
          <span className="loop-item-check">
            <IconCircleDot size={15} />
          </span>
        ) : null}
      </button>
    );
  };

  const composerNode = (
    <div className={`composer-wrap ${isEmpty ? "in-hero" : ""}`}>
      {streaming ? (
        <div className="composer-status" aria-live="polite">
          <span className="cs-spark" aria-hidden="true">✦</span>
          <span>{streamingAnswering ? "正在生成" : "正在思考"}</span>
          <span className="cs-time">已用 {formatElapsed(streamingElapsed)}</span>
        </div>
      ) : null}
      <div
        className={`composer-card${dragOver ? " drag-over" : ""}`}
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (!dragOver) setDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragOver(false);
        }}
        onDrop={handleDrop}
      >
        {commandMatches.length ? (
          <div className="command-popup">
            {commandMatches.map((cmd) => (
              <button
                key={cmd.name}
                className="command-item"
                onClick={() => {
                  setInput(`/${cmd.name} `);
                  textareaRef.current?.focus();
                }}
              >
                <span className="cmd-name">/{cmd.name}</span>
                <span className="cmd-desc">{commandDescZh(cmd.name, cmd.description)}</span>
              </button>
            ))}
          </div>
        ) : null}
        {attachments.length ? (
          <div className="composer-attachments">
            {attachments.map((att) => (
              <span className="attachment-chip" key={att.id} title={att.name}>
                {att.previewUrl ? (
                  <img className="attachment-thumb" src={att.previewUrl} alt="" />
                ) : null}
                <span className="name">{att.name}</span>
                <button title="移除附件" onClick={() => removeAttachment(att)}>
                  <IconX size={13} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={2}
          placeholder={
            streaming
              ? "正在生成回复，可点击右侧停止…"
              : "输入消息，/ 调用指令"
          }
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        />
        <div className="composer-row">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={(e) => void handleFiles(e)}
          />
          <button
            className="composer-plus"
            title="上传附件"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <IconPlus size={16} />
          </button>
          {uploading ? <span className="composer-hint">上传中…</span> : null}
          <div className="perm-picker" ref={approvalMenuRef}>
            <button
              type="button"
              className="perm-trigger"
              title="工具调用审批模式（当前会话）"
              aria-haspopup="menu"
              aria-expanded={approvalMenuOpen}
              onClick={() => setApprovalMenuOpen((v) => !v)}
            >
              <span className={`perm-trigger-icon ${approvalCurrent.tone === "danger" ? "danger" : ""}`}>
                <ApprovalIcon icon={approvalCurrent.icon} size={15} />
              </span>
              <span className="perm-label">{approvalCurrent.label}模式</span>
              <IconChevronDown size={13} />
            </button>
            {approvalMenuOpen ? (
              <div className="perm-menu" role="menu">
                {APPROVAL_LEVELS.map((level) => {
                  const selected = level.value === effectiveApproval;
                  const disabled = level.value === "JEV" && !decisionModelConfigured;
                  return (
                    <button
                      key={level.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      disabled={disabled}
                      title={level.desc}
                      className={`perm-item ${selected ? "selected" : ""} ${
                        level.tone === "danger" ? "danger" : ""
                      }`}
                      onClick={() => {
                        setApprovalMenuOpen(false);
                        handleApprovalChange(level.value);
                      }}
                    >
                      <span className="perm-item-icon">
                        <ApprovalIcon icon={level.icon} size={15} />
                      </span>
                      <span className="perm-item-label">{level.label}模式</span>
                      {selected ? (
                        <span className="perm-item-check">
                          <IconCheck size={15} />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
          {approvalLevel ? (
            <button
              type="button"
              className="perm-reset"
              title="恢复跟随全局默认审批模式"
              onClick={() => {
                setApprovalLevel(null);
                try {
                  if (chat?.id) localStorage.removeItem(`approval_level-${chat.id}`);
                  else sessionStorage.removeItem("qp-pending-approval");
                } catch {
                  /* ignore */
                }
              }}
            >
              默认
            </button>
          ) : null}
          {loopActive ? (
            <span
              className="loop-active"
              title={`${loopModeName(loopActive.mode)} · ${loopStateLabel(loopActive.state)}`}
              aria-live="polite"
            >
              <span className="loop-active-icon">
                <LoopModeIcon mode={loopActive.mode} size={14} />
              </span>
              <span className="loop-label">{loopModeName(loopActive.mode)}</span>
              <span className="loop-active-state">{loopStateLabel(loopActive.state)}</span>
            </span>
          ) : (
            <div className="loop-picker" ref={loopMenuRef}>
              <button
                type="button"
                className="loop-trigger"
                title="Loop 模式"
                aria-haspopup="listbox"
                aria-expanded={loopMenuOpen}
                onClick={() => setLoopMenuOpen((v) => !v)}
              >
                <span className="loop-trigger-icon">
                  <LoopModeIcon mode={loopSelectedMode} size={14} />
                </span>
                <span className="loop-label">{loopModeName(loopSelectedMode)}</span>
                <IconChevronDown size={13} />
              </button>
              {loopMenuOpen ? (
                <div className="loop-menu" role="listbox" aria-label="Loop 模式">
                  <div className="loop-menu-head">
                    <div>
                      <div className="loop-menu-title">Loop 模式</div>
                      <div className="loop-menu-hint">选择智能体接下来的工作方式</div>
                    </div>
                    {onOpenModes ? (
                      <button
                        type="button"
                        className="loop-settings-btn"
                        title="打开运行模式设置"
                        onClick={() => {
                          setLoopMenuOpen(false);
                          onOpenModes();
                        }}
                      >
                        <IconGear size={16} />
                      </button>
                    ) : null}
                  </div>
                  {loopBuiltin.length ? (
                    <section className="loop-group">
                      <div className="loop-group-label">内置</div>
                      {loopBuiltin.map((mode) => renderLoopItem(mode))}
                    </section>
                  ) : null}
                  {loopExtended.length ? (
                    <section className="loop-group">
                      <div className="loop-group-label">自定义与插件</div>
                      {loopExtended.map((mode) => renderLoopItem(mode))}
                    </section>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
          <span className="spacer" />
          <div className="model-picker" ref={pickerRef}>
            <button
              type="button"
              className="model-picker-btn"
              title="选择模型与思考强度"
              disabled={modelBusy || thinkingBusy}
              onClick={() => setPickerOpen((v) => !v)}
            >
              <span className="pick-spark" aria-hidden="true">✦</span>
              <span className="pick-model">{currentModelName}</span>
              {thinkingAvailable ? (
                <>
                  <span className="pick-dot">·</span>
                  <span className="pick-think">{thinkingSummary}</span>
                </>
              ) : null}
              {modelBusy || thinkingBusy ? <span className="pick-busy">…</span> : null}
              <IconChevronDown size={14} />
            </button>
            {pickerOpen ? (
              <div className="model-popover" role="menu">
                <div className="mp-section-title">模型</div>
                <div className="mp-list">
                  <button
                    type="button"
                    className={`mp-row ${currentModelValue === "" ? "selected" : ""}`}
                    onClick={() => void handleModelChange("")}
                  >
                    <span className="mp-check">{currentModelValue === "" ? <IconCheck size={14} /> : null}</span>
                    <span className="mp-label">默认（跟随智能体）</span>
                  </button>
                  {modelOptionsWithCurrent.map((provider) => (
                    <div key={provider.id}>
                      <div className="mp-provider">{provider.name}</div>
                      {provider.models.map(([mid, mname]) => {
                        const val = `${provider.id}::${mid}`;
                        const sel = val === currentModelValue;
                        return (
                          <button
                            key={val}
                            type="button"
                            className={`mp-row ${sel ? "selected" : ""}`}
                            onClick={() => void handleModelChange(val)}
                          >
                            <span className="mp-check">{sel ? <IconCheck size={14} /> : null}</span>
                            <span className="mp-label">{mname}</span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {thinkingAvailable ? (
                  <>
                    <div className="mp-divider" />
                    <div className="mp-section-title">思考强度</div>
                    <div className="mp-think-options">
                      {thinkingLevels.map((lv) => (
                        <button
                          key={lv}
                          type="button"
                          className={`mp-chip ${thinkingCurrent === lv ? "selected" : ""}`}
                          disabled={thinkingBusy}
                          onClick={() => handleThinkingSelect(lv)}
                        >
                          {thinkingOptionLabel(lv)}
                        </button>
                      ))}
                    </div>
                    {isBudgetThinking && thinkingCurrent === "budget" ? (
                      <div className="mp-budget-row">
                        <input
                          type="number"
                          className="input"
                          min={thinkingControl?.budget_min ?? 1}
                          max={thinkingControl?.budget_max ?? undefined}
                          step={1024}
                          value={budgetInput}
                          disabled={thinkingBusy}
                          onChange={(e) => setBudgetInput(Number(e.target.value))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitBudgetInput();
                            }
                          }}
                        />
                        <button type="button" className="btn small primary" onClick={commitBudgetInput}>
                          应用
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
          {streaming ? (
            <button className="composer-send stop" title="停止生成" onClick={() => void handleStop()}>
              <IconStop size={16} />
            </button>
          ) : (
            <button
              className="composer-send"
              title="发送"
              disabled={(!input.trim() && attachments.length === 0) || uploading}
              onClick={() => void handleSend()}
            >
              <IconSend size={17} />
            </button>
          )}
        </div>
      </div>
      <div className="composer-meta">
        <span className="composer-keyhint">回车发送 · Shift+回车换行</span>
        <span className="spacer" />
        {usagePercent !== null ? (
          <div className="ctx-usage-picker" ref={usageRef}>
            <button
              type="button"
              className={`ctx-usage ${
                usagePercent >= 85 ? "danger" : usagePercent >= 70 ? "warn" : ""
              }`}
              title={usageTitle}
              aria-haspopup="dialog"
              aria-expanded={usageOpen}
              onClick={() => setUsageOpen((v) => !v)}
            >
              {totalTokens > 0 ? (
                <>
                  <span className="ctx-total">{formatTokenTotal(totalTokens)}</span>
                  <span className="ctx-sep">·</span>
                </>
              ) : null}
              <ContextRing percent={usagePercent} />
              <span className="ctx-percent">{formatUsagePercent(usagePercent)}%</span>
            </button>
            {usageOpen ? (
              <div
                className={`ctx-usage-popover ${
                  usagePercent >= 85 ? "danger" : usagePercent >= 70 ? "warn" : ""
                }`}
                role="dialog"
                aria-label="上下文用量"
              >
                <div className="cu-top">
                  <span className="cu-title">上下文占用</span>
                  <span className="cu-rate">
                    {formatUsagePercent(usagePercent)}%
                  </span>
                </div>
                <div className="cu-bar">
                  <span
                    style={{
                      width: `${Math.max(0, Math.min(100, usagePercent))}%`,
                    }}
                  />
                </div>
                <div className="cu-row cu-used">
                  <span>已用</span>
                  <span>
                    {formatTokenTotal(Number(usage?.estimated_tokens) || 0)} /{" "}
                    {formatTokenTotal(Number(usage?.max_input_length) || 0)}
                  </span>
                </div>
                {usageStats.length ? (
                  <>
                    <div className="cu-divider" />
                    {usageStats.map((row) => (
                      <div className="cu-row" key={row.label}>
                        <span>{row.label}</span>
                        <span className={row.tone === "ok" ? "cu-ok" : undefined}>
                          {row.value}
                        </span>
                      </div>
                    ))}
                  </>
                ) : null}
                <div className="cu-divider" />
                <div className="cu-manage-label">上下文管理</div>
                <div className="cu-actions">
                  <button
                    type="button"
                    className="btn small"
                    disabled={!chat || streaming}
                    title={!chat ? "当前没有进行中的会话" : "发送 /compact 压缩上下文"}
                    onClick={() => {
                      setUsageOpen(false);
                      void handleCompactContext();
                    }}
                  >
                    压缩
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setUsageOpen(false);
                      onNewChat?.();
                    }}
                  >
                    新对话
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        {chat?.status === "idle" && projection.finished ? <span>已完成</span> : null}
      </div>
    </div>
  );

  // Fallback: swallow dragover/drop anywhere on the chat page so dropping a
  // file outside the composer never navigates the browser to it. The
  // composer-card handles the real drop handling.
  return (
    <div
      className="chat-root"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="chat-header">
        <div className="chat-header-title">
          <div className="chat-header-name">
            {chat ? chat.name || "新会话" : "新会话"}
          </div>
          <div className="chat-header-meta">
            <span>{agentDisplayName(agent) || agentId || "默认"}</span>
            <span className="meta-session">· {chat ? `会话 ${chat.session_id}` : "开始一段新的对话"}</span>
            {chat?.status === "running" || streaming ? (
              <>
                <span>·</span>
                <span>运行中</span>
              </>
            ) : null}
          </div>
        </div>
        <div className="chat-header-actions">
          {chat && lastTurnId ? (
            <button
              className="icon-btn header-desktop-action"
              title="从最近一轮分叉为新会话"
              onClick={() => void handleForkChat()}
            >
              <IconPlug size={16} />
            </button>
          ) : null}
          {chat ? (
            <button
              className="icon-btn header-desktop-action"
              title="重命名会话"
              onClick={() => void handleRenameChat()}
            >
              <IconEdit size={16} />
            </button>
          ) : null}
          {chat ? (
            <button
              className="icon-btn header-desktop-action"
              title="归档会话"
              onClick={() => void handleArchiveChat()}
            >
              <IconFolder size={16} />
            </button>
          ) : null}
          <button
            className="icon-btn header-desktop-action"
            title="刷新会话"
            onClick={() => handleRefreshChat()}
          >
            <IconRefresh size={17} />
          </button>
          <div className="header-more" ref={headerMenuRef}>
            <button
              className={`icon-btn header-more-btn ${headerMenuOpen ? "active" : ""}`}
              title="更多操作"
              onClick={() => setHeaderMenuOpen((v) => !v)}
            >
              <span style={{ fontSize: 18, lineHeight: 1 }}>⋯</span>
            </button>
            {headerMenuOpen ? (
              <div className="header-more-menu">
                {chat && lastTurnId ? (
                  <button
                    className="hm-item"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      void handleForkChat();
                    }}
                  >
                    <IconPlug size={15} /> 分叉为新会话
                  </button>
                ) : null}
                {chat ? (
                  <button
                    className="hm-item"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      void handleRenameChat();
                    }}
                  >
                    <IconEdit size={15} /> 重命名
                  </button>
                ) : null}
                {chat ? (
                  <button
                    className="hm-item"
                    onClick={() => {
                      setHeaderMenuOpen(false);
                      void handleArchiveChat();
                    }}
                  >
                    <IconFolder size={15} /> 归档
                  </button>
                ) : null}
                <button
                  className="hm-item"
                  onClick={() => {
                    setHeaderMenuOpen(false);
                    handleRefreshChat();
                  }}
                >
                  <IconRefresh size={15} /> 刷新会话
                </button>
              </div>
            ) : null}
          </div>
          <button
            className={`icon-btn ${rightOpen ? "active" : ""}`}
            title="右侧面板"
            onClick={onToggleRight}
          >
            <IconSidebar size={17} />
          </button>
        </div>
      </div>

      {isEmpty ? (
        <div className="chat-hero chat-hero-dsh">
          <div className="chat-hero-inner">
            <div className="hero-brand-row">
              <span className="hero-brand-mark">Q</span>
              <h1 className="hero-brand-title">QwenPaw</h1>
              <span className="hero-badge">预览版</span>
            </div>
            <p className="hero-tagline">懂你所需，伴你左右</p>
            {error || projection.error ? (
              <div className="chat-error" style={{ marginBottom: 12 }}>
                {projection.error || error}
              </div>
            ) : null}
            {composerNode}
          </div>
        </div>
      ) : (
        <>
          <div
            className={`chat-scroll${streaming ? " streaming" : ""}`}
            ref={scrollRef}
            onTouchStart={(e) => {
              if ((e.target as HTMLElement | null)?.closest?.(".scroll-bottom-btn")) return;
              // Pause auto-follow immediately, before the compositor emits its
              // first scroll event; otherwise a streaming flush yanks the view
              // back to the bottom and produces a tug-of-war bounce.
              touchActiveRef.current = true;
              smoothToBottomRef.current = false;
              stickRef.current = false;
            }}
            onTouchMove={() => {
              if (!touchActiveRef.current) return;
              const el = scrollRef.current;
              if (!el) return;
              const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              if (!near) stickRef.current = false;
              setAtBottom((prev) => (prev === near ? prev : near));
            }}
            onTouchEnd={() => {
              if (!touchActiveRef.current) return;
              touchActiveRef.current = false;
              // Let inertia / momentum settle before auto-follow may resume;
              // otherwise a release near the bottom yanks the view mid-fling.
              wheelUntilRef.current = performance.now() + 220;
              const el = scrollRef.current;
              if (!el) return;
              const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              stickRef.current = near;
              setAtBottom((prev) => (prev === near ? prev : near));
            }}
            onTouchCancel={() => {
              if (!touchActiveRef.current) return;
              touchActiveRef.current = false;
              const el = scrollRef.current;
              if (!el) return;
              const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              stickRef.current = near;
              wheelUntilRef.current = performance.now() + 220;
              setAtBottom((prev) => (prev === near ? prev : near));
            }}
            onWheel={(e) => {
              // Wheel / trackpad scrolling should not be overridden mid-gesture.
              wheelUntilRef.current = performance.now() + 180;
              if (e.deltaY < 0) {
                smoothToBottomRef.current = false;
                stickRef.current = false;
              }
            }}
            onScroll={(e) => {
              const el = e.currentTarget;
              const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              if (touchActiveRef.current) {
                if (!near) stickRef.current = false;
                setAtBottom((prev) => (prev === near ? prev : near));
                return;
              }
              if (near) smoothToBottomRef.current = false;
              if (smoothToBottomRef.current) return;
              stickRef.current = near;
              setAtBottom((prev) => (prev === near ? prev : near));
            }}
          >
            <div className="chat-column">
              {historyHasMore || loadingOlder ? (
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <button
                    className="btn small ghost older-btn"
                    disabled={loadingOlder}
                    onClick={() => void loadOlderMessages()}
                  >
                    {loadingOlder ? "加载中…" : "加载更早消息"}
                  </button>
                </div>
              ) : null}
              {olderError ? <div className="chat-error">{olderError}</div> : null}
              {loadingHistory ? (
                <div className="empty-state">正在加载会话…</div>
              ) : (
                <>
                  {renderTranscript(items, streaming)}
                </>
              )}
              {projection.error ? <div className="chat-error">{projection.error}</div> : null}
              {projection.error === "已停止" ? null : error && !projection.error ? (
                <div className="chat-error">{error}</div>
              ) : null}
              {approvals.map((approval) => (
                <div className="approval-card" key={approval.request_id}>
                  <div className="approval-head">
                    <span className="badge warn">等待审批</span>
                    <span>{approval.tool_display_name || approval.tool_name || "工具调用"}</span>
                  </div>
                  {approval.reasoning ? (
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {approval.reasoning}
                    </div>
                  ) : null}
                  {approval.findings_summary ? (
                    <div style={{ fontSize: 12.5 }}>{approval.findings_summary}</div>
                  ) : null}
                  {approval.tool_params ? (
                    <pre>{JSON.stringify(approval.tool_params, null, 2)}</pre>
                  ) : null}
                  <div className="approval-actions">
                    <button
                      className="btn primary small"
                      onClick={() => void handleApproval("approve", approval)}
                    >
                      <IconCheck size={14} /> 允许
                    </button>
                    <button
                      className="btn small danger"
                      onClick={() => void handleApproval("deny", approval)}
                    >
                      <IconX size={14} /> 拒绝
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {!atBottom ? (
              <div className="scroll-bottom-row">
                <button
                  type="button"
                  className="scroll-bottom-btn"
                  title="回到底部"
                  aria-label="回到底部"
                  onClick={jumpToBottom}
                >
                  <IconArrowDown size={18} />
                </button>
              </div>
            ) : null}
          </div>
          {composerNode}
        </>
      )}
    </div>
  );
}
