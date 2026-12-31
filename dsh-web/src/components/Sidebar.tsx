import { useEffect, useMemo, useRef, useState } from "react";
import { qp, type AgentInfo, type ChatGroup, type ChatSpec } from "../api/qwenpaw";
import { formatTime } from "../lib/format";
import { agentDisplayName } from "../lib/labels";
import {
  IconPlus,
  IconSidebar,
  IconFolder,
  IconClock,
  IconBook,
  IconPlug,
  IconPuzzle,
  IconCpu,
  IconBot,
  IconChart,
  IconWrench,
  IconTrash,
  IconSun,
  IconMoon,
  IconSearch,
  IconX,
  IconTerminal,
  IconChevronRight,
  IconChevronDown,
  IconCheck,
  IconGear,
} from "./Icons";

export type PageKey =
  | "chat"
  | "more"
  | "files"
  | "terminal"
  | "git"
  | "groups"
  | "import"
  | "cron"
  | "heartbeat"
  | "modes"
  | "memory"
  | "skills"
  | "skillpool"
  | "plugins"
  | "pluginmarket"
  | "mcp"
  | "channels"
  | "access"
  | "pawapps"
  | "acp"
  | "env"
  | "models"
  | "agents"
  | "usage"
  | "backup"
  | "community"
  | "account"
  | "hub"
  | "settings";

interface SidebarProps {
  agents: AgentInfo[];
  agentId: string;
  onAgentChange: (id: string) => void;
  chats: ChatSpec[];
  activeChatId: string | null;
  onSelectChat: (id: string) => void;
  onNewChat: () => void;
  onDeleteChat: (id: string) => void;
  page: PageKey;
  onPage: (page: PageKey) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  version: string;
  onNavigate?: () => void;
  onRefreshChats?: () => void;
}

/** Top-level pinned entries, mirroring the dsh sidebar's small primary list. */
const PRIMARY_PAGES: Array<{ key: PageKey; label: string; icon: React.ReactNode }> = [
  { key: "plugins", label: "插件", icon: <IconPuzzle size={17} /> },
  { key: "pluginmarket", label: "插件市场", icon: <IconPlug size={17} /> },
  { key: "cron", label: "自动化任务", icon: <IconClock size={17} /> },
  { key: "skills", label: "技能", icon: <IconBook size={17} /> },
];

const SYSTEM_GROUPS: ChatGroup[] = [
  { id: "default", name: "未分组", order: 0, kind: "default" },
  { id: "cron", name: "定时任务对话", order: 1, kind: "cron" },
  { id: "subagents", name: "与子智能体的对话", order: 2, kind: "subagents" },
];

function isArchived(chat: ChatSpec): boolean {
  return !!(chat.archived || chat.archived_at);
}

function chatSource(chat: ChatSpec): string {
  return (chat as any).source || "chat";
}

function resolveGroupId(chat: ChatSpec): string {
  const gid = (chat as any).group_id || (chat as any).groupId;
  if (gid) return String(gid);
  const src = chatSource(chat);
  if (src === "cron") return "cron";
  if (src === "subagent") return "subagents";
  return "default";
}

function normalizeGroupName(group: ChatGroup): string {
  if (group.kind === "default" || group.id === "default") {
    if (!group.name || group.name === "Uncategorized" || group.name === "未分组") return "未分组";
  }
  if (group.kind === "cron" || group.id === "cron") return "定时任务对话";
  if (group.kind === "subagents" || group.id === "subagents") return "与子智能体的对话";
  return group.name || group.id;
}

function sortGroups(groups: ChatGroup[]): ChatGroup[] {
  return [...groups].sort((a, b) => {
    const aSystem = a.kind === "cron" || a.kind === "subagents" || a.id === "cron" || a.id === "subagents";
    const bSystem = b.kind === "cron" || b.kind === "subagents" || b.id === "cron" || b.id === "subagents";
    if (aSystem !== bSystem) return aSystem ? 1 : -1;
    if (aSystem && bSystem) {
      const rank = (g: ChatGroup) => (g.kind === "subagents" || g.id === "subagents" ? 1 : 0);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
    }
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return (a.order ?? 99) - (b.order ?? 99);
  });
}

function sortChats(chats: ChatSpec[]): ChatSpec[] {
  return [...chats].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    const ta = Date.parse(a.updated_at || a.created_at || "") || 0;
    const tb = Date.parse(b.updated_at || b.created_at || "") || 0;
    return tb - ta;
  });
}

function groupIcon(group: ChatGroup): React.ReactNode {
  if (group.kind === "cron" || group.id === "cron") return <IconClock size={14} />;
  if (group.kind === "subagents" || group.id === "subagents") return <IconBot size={14} />;
  return <IconFolder size={14} />;
}

export function Sidebar(props: SidebarProps) {
  const {
    agents,
    agentId,
    onAgentChange,
    chats,
    activeChatId,
    onSelectChat,
    onNewChat,
    onDeleteChat,
    page,
    onPage,
    collapsed,
    onToggleCollapse,
    theme,
    onToggleTheme,
    version,
    onNavigate,
  } = props;
  const [filter, setFilter] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [msgResults, setMsgResults] = useState<Array<{ chat: ChatSpec; snippet: string }>>([]);
  const [searching, setSearching] = useState(false);
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [archivedOpen, setArchivedOpen] = useState(false);
  const msgCacheRef = useRef(new Map<string, ChatSpec[]>());

  useEffect(() => {
    let cancelled = false;
    qp.listChatGroups()
      .then((list) => {
        if (cancelled) return;
        const merged = new Map<string, ChatGroup>();
        for (const g of SYSTEM_GROUPS) merged.set(g.id, g);
        for (const g of Array.isArray(list) ? list : []) merged.set(g.id, g);
        setGroups(sortGroups([...merged.values()].map((g) => ({ ...g, name: normalizeGroupName(g) }))));
      })
      .catch(() => {
        if (!cancelled) setGroups(SYSTEM_GROUPS);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  const activeChats = useMemo(() => chats.filter((c) => !isArchived(c)), [chats]);
  const archivedChats = useMemo(() => sortChats(chats.filter((c) => isArchived(c))), [chats]);

  const filterLower = filter.trim().toLowerCase();
  const titleMatched = useMemo(() => {
    if (!filterLower) return activeChats;
    return activeChats.filter((c) => (c.name || "").toLowerCase().includes(filterLower));
  }, [activeChats, filterLower]);

  useEffect(() => {
    const q = filter.trim();
    if (q.length < 2) {
      setMsgResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      const ql = q.toLowerCase();
      const list = activeChats.slice(0, 30);
      const slots: Array<{ chat: ChatSpec; snippet: string } | null> = new Array(list.length).fill(null);
      let cursor = 0;
      const worker = async () => {
        while (!cancelled) {
          const idx = cursor;
          cursor += 1;
          if (idx >= list.length) return;
          const chat = list[idx];
          try {
            let messages = msgCacheRef.current.get(chat.id);
            if (!messages) {
              const hist = await qp.getChat(chat.id);
              messages = (hist.messages || []) as unknown as ChatSpec[];
              msgCacheRef.current.set(chat.id, messages);
            }
            for (const msg of messages || []) {
              const content: any = (msg as any).content;
              const text =
                typeof content === "string"
                  ? content
                  : Array.isArray(content)
                    ? content
                        .map((b: any) =>
                          b && typeof b === "object" ? b.text || b.refusal || "" : "",
                        )
                        .join("")
                    : "";
              const pos = text.toLowerCase().indexOf(ql);
              if (pos >= 0) {
                slots[idx] = {
                  chat,
                  snippet: text.slice(Math.max(0, pos - 30), pos + q.length + 50),
                };
                break;
              }
            }
          } catch {
            /* skip unreadable chat */
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, list.length) }, () => worker()));
      if (cancelled) return;
      setMsgResults(
        slots.filter((x): x is { chat: ChatSpec; snippet: string } => x !== null).slice(0, 20),
      );
      setSearching(false);
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filter, activeChats]);

  useEffect(() => {
    msgCacheRef.current.clear();
  }, [chats]);

  const grouped = useMemo(() => {
    const buckets = new Map<string, ChatSpec[]>();
    for (const chat of titleMatched) {
      const gid = resolveGroupId(chat);
      const bucket = buckets.get(gid) || [];
      bucket.push(chat);
      buckets.set(gid, bucket);
    }
    const allGroups = groups.length ? groups : SYSTEM_GROUPS;
    const known = new Set(allGroups.map((g) => g.id));
    const rows: Array<{ group: ChatGroup; chats: ChatSpec[] }> = [];
    for (const group of allGroups) {
      const list = buckets.get(group.id);
      if (!list?.length && group.kind !== "default" && group.id !== "default") continue;
      rows.push({ group, chats: sortChats(list || []) });
    }
    for (const [gid, list] of buckets) {
      if (!known.has(gid)) {
        const def = rows.find((r) => r.group.id === "default");
        if (def) def.chats = sortChats([...def.chats, ...list]);
      }
    }
    return rows;
  }, [groups, titleMatched]);

  async function archiveChat(chat: ChatSpec) {
    try {
      await qp.archiveChat(chat.id);
      msgCacheRef.current.delete(chat.id);
      props.onRefreshChats?.();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function unarchiveChat(chat: ChatSpec) {
    try {
      await qp.unarchiveChat(chat.id);
      props.onRefreshChats?.();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  function goPage(next: PageKey) {
    onPage(next);
    onNavigate?.();
  }

  function openChat(id: string) {
    onSelectChat(id);
    onPage("chat");
    onNavigate?.();
  }

  function startNewChat() {
    onNewChat();
    onNavigate?.();
  }

  function renderChatRow(chat: ChatSpec, archived = false) {
    const running = chat.status === "running";
    const active = chat.id === activeChatId && page === "chat";
    return (
      <div
        key={chat.id}
        className={`sb-chat-row ${active ? "active" : ""}`}
        onClick={() => openChat(chat.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter") {
            openChat(chat.id);
          } else if (e.key === " ") {
            e.preventDefault();
            openChat(chat.id);
          }
        }}
        role="button"
        tabIndex={0}
        title={chat.name || "未命名会话"}
      >
        <span className={`sb-dot ${running ? "running" : ""}`} />
        <span className="sb-chat-title">{chat.name || "未命名会话"}</span>
        {running ? (
          <span className="badge ok" style={{ height: 16, fontSize: 10 }}>运行中</span>
        ) : (
          <span className="sb-chat-time">{formatTime(chat.updated_at || chat.created_at)}</span>
        )}
        <span className="sb-chat-actions">
          {archived ? (
            <button
              className="sb-chat-del"
              title="取消归档"
              onClick={(e) => {
                e.stopPropagation();
                void unarchiveChat(chat);
              }}
            >
              <IconFolder size={14} />
            </button>
          ) : (
            <button
              className="sb-chat-del"
              title="归档"
              onClick={(e) => {
                e.stopPropagation();
                void archiveChat(chat);
              }}
            >
              <IconFolder size={14} />
            </button>
          )}
          <button
            className="sb-chat-del"
            title="删除会话"
            onClick={(e) => {
              e.stopPropagation();
              if (window.confirm(`删除会话「${chat.name || "未命名会话"}」？`)) {
                onDeleteChat(chat.id);
              }
            }}
          >
            <IconTrash size={14} />
          </button>
        </span>
      </div>
    );
  }

  if (collapsed) {
    return (
      <div className="sb-root sb-collapsed">
        <button className="sb-icon-btn" onClick={onToggleCollapse} title="展开侧边栏">
          <IconSidebar size={18} />
        </button>
        <button className="sb-icon-btn" onClick={startNewChat} title="新会话">
          <IconPlus size={18} />
        </button>
        {PRIMARY_PAGES.map((item) => (
          <button
            key={item.key}
            className={`sb-icon-btn ${page === item.key ? "active" : ""}`}
            onClick={() => goPage(item.key)}
            title={item.label}
          >
            {item.icon}
          </button>
        ))}
        <button
          className={`sb-icon-btn ${page === "more" ? "active" : ""}`}
          onClick={() => goPage("more")}
          title="更多"
        >
          <span style={{ fontSize: 18, lineHeight: 1 }}>⋯</span>
        </button>
        <div style={{ flex: 1 }} />
        <button className="sb-icon-btn" onClick={onToggleTheme} title="切换主题">
          {theme === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />}
        </button>
      </div>
    );
  }

  return (
    <div className="sb-root">
      <div className="sb-top">
        <div className="sb-brand">
          <span className="sb-brand-mark">Q</span>
          <span>QwenPaw</span>
        </div>
        <button className="sb-icon-btn" onClick={onToggleCollapse} title="收起侧边栏">
          <IconSidebar size={17} />
        </button>
      </div>

      <button className="sb-new-btn" onClick={startNewChat}>
        <IconPlus size={17} />
        <span>新会话</span>
      </button>

      <div className="sb-primary">
        {PRIMARY_PAGES.map((item) => (
          <button
            key={item.key}
            className={`sb-primary-row ${page === item.key ? "active" : ""}`}
            onClick={() => goPage(item.key)}
          >
            <span className="sb-primary-icon">{item.icon}</span>
            <span className="sb-primary-label">{item.label}</span>
          </button>
        ))}
        <button
          className={`sb-primary-row ${page === "more" ? "active" : ""}`}
          onClick={() => goPage("more")}
        >
          <span className="sb-primary-icon"><span style={{ fontSize: 17, lineHeight: 1 }}>⋯</span></span>
          <span className="sb-primary-label">更多</span>
        </button>
      </div>

      <div className="sb-scroll">
        <div className="sb-section-head">
          <span className="sb-section-title">历史对话</span>
          <span className="sb-head-actions">
            <button
              className={`sb-head-icon ${searchOpen ? "active" : ""}`}
              title="搜索会话或消息"
              onClick={() => {
                setSearchOpen((v) => !v);
                if (searchOpen) setFilter("");
              }}
            >
              <IconSearch size={14} />
            </button>
            <button className="sb-head-icon" title="新会话" onClick={startNewChat}>
              <IconPlus size={14} />
            </button>
          </span>
        </div>

        {searchOpen ? (
          <div style={{ padding: "0 4px 6px", display: "flex", gap: 4 }}>
            <input
              className="input"
              style={{ height: 30, fontSize: 13 }}
              placeholder="搜索会话或消息…"
              value={filter}
              autoFocus
              onChange={(e) => setFilter(e.target.value)}
            />
            <button
              className="sb-head-icon"
              onClick={() => {
                setSearchOpen(false);
                setFilter("");
              }}
            >
              <IconX size={14} />
            </button>
          </div>
        ) : null}

        {filter.trim().length >= 2 ? (
          <>
            <div className="sb-section-label" style={{ paddingTop: 4, fontSize: 11.5, fontWeight: 400 }}>
              消息匹配{searching ? "（搜索中…）" : `（${msgResults.length}）`}
            </div>
            {!searching && msgResults.length === 0 ? (
              <div style={{ padding: "4px 10px", fontSize: 12 }} className="muted">
                没有匹配的消息
              </div>
            ) : null}
            {msgResults.map((r, idx) => (
              <div
                key={`${r.chat.id}-${idx}`}
                className="sb-chat-row"
                style={{ height: "auto", padding: "6px 10px", alignItems: "flex-start", flexDirection: "column", gap: 2 }}
                onClick={() => openChat(r.chat.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    openChat(r.chat.id);
                  } else if (e.key === " ") {
                    e.preventDefault();
                    openChat(r.chat.id);
                  }
                }}
                role="button"
                tabIndex={0}
                title={r.snippet}
              >
                <span className="sb-chat-title" style={{ width: "100%" }}>
                  {r.chat.name || "未命名会话"}
                </span>
                <span className="muted" style={{ fontSize: 11.5, whiteSpace: "normal", lineHeight: 1.4 }}>
                  …{r.snippet}…
                </span>
              </div>
            ))}
          </>
        ) : null}

        {grouped.map(({ group, chats: list }) => {
          const isCollapsed = collapsedGroups[group.id] ?? false;
          return (
            <div key={group.id} className="sb-group">
              <button
                className={`sb-group-head ${group.kind === "cron" || group.kind === "subagents" ? "system" : ""}`}
                onClick={() => setCollapsedGroups((prev) => ({ ...prev, [group.id]: !isCollapsed }))}
              >
                <span className="sb-group-chev">
                  {isCollapsed ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}
                </span>
                <span className="sb-group-icon">{groupIcon(group)}</span>
                <span className="sb-group-name">{group.name}</span>
                <span className="sb-group-count">{list.length}</span>
              </button>
              {!isCollapsed ? (
                <div className="sb-group-body">
                  {list.length === 0 ? (
                    <div style={{ padding: "2px 28px 6px", fontSize: 12 }} className="muted">
                      暂无会话
                    </div>
                  ) : (
                    list.map((chat) => renderChatRow(chat))
                  )}
                </div>
              ) : null}
            </div>
          );
        })}

        {archivedChats.length > 0 ? (
          <div className="sb-group sb-archived">
            <button
              className="sb-group-head archived"
              onClick={() => setArchivedOpen((v) => !v)}
            >
              <span className="sb-group-chev">
                {archivedOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
              </span>
              <span className="sb-group-icon"><IconFolder size={14} /></span>
              <span className="sb-group-name">已归档</span>
              <span className="sb-group-count">{archivedChats.length}</span>
            </button>
            {archivedOpen ? (
              <div className="sb-group-body">
                {archivedChats.map((chat) => renderChatRow(chat, true))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="sb-section-head" style={{ marginTop: 12 }}>
          <span className="sb-section-title">工作区</span>
          <span className="sb-head-actions">
            <button
              className="sb-head-icon"
              title="搜索会话或消息"
              onClick={() => setSearchOpen(true)}
            >
              <IconSearch size={14} />
            </button>
            <button className="sb-head-icon" title="设置" onClick={() => goPage("more")}>
              <IconWrench size={14} />
            </button>
            <button className="sb-head-icon" title="工作区文件" onClick={() => goPage("files")}>
              <IconFolder size={14} />
            </button>
          </span>
        </div>

        {agents.map((agent) => {
          const active = agent.id === agentId;
          return (
            <button
              key={agent.id}
              className={`sb-workspace-row ${active ? "active" : ""}`}
              onClick={() => {
                onAgentChange(agent.id);
                onNavigate?.();
              }}
              title={agent.description || agentDisplayName(agent) || agent.id}
            >
              <span className="sb-workspace-icon"><IconFolder size={15} /></span>
              <span className="sb-workspace-name">{agentDisplayName(agent) || agent.id}</span>
              {active ? <span className="sb-workspace-check"><IconCheck size={14} /></span> : null}
            </button>
          );
        })}
      </div>

      <div className="sb-foot">
        <button className="sb-foot-more" onClick={() => goPage("settings")} title="设置">
          <IconGear size={15} /> 设置
        </button>
        <span className="sb-foot-spacer" />
        <span className="sb-foot-version">v{version || "—"}</span>
        <button className="sb-icon-btn" onClick={onToggleTheme} title="切换主题">
          {theme === "dark" ? <IconSun size={16} /> : <IconMoon size={16} />}
        </button>
      </div>
    </div>
  );
}
