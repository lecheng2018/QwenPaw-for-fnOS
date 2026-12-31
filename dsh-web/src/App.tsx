import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
} from "react";
import {
  getApiToken,
  setApiToken,
  setActiveAgentId,
  getActiveAgentId,
} from "./api/client";
import { qp, type AgentInfo, type ChatSpec } from "./api/qwenpaw";
import { Sidebar, type PageKey } from "./components/Sidebar";
import { ChatPage } from "./components/ChatPage";
import { RightDock, type RightTab } from "./components/RightDock";
function lazyNamed(loader: () => Promise<any>, name: string) {
  return lazy(() =>
    loader().then((mod) => ({
      default: mod[name] as ComponentType<any>,
    })),
  );
}
const loadPages = () => import("./components/Pages");
const loadMore = () => import("./components/PagesMore");
const AgentsPage = lazyNamed(loadPages, "AgentsPage");
const CronPage = lazyNamed(loadPages, "CronPage");
const FilesPage = lazyNamed(loadPages, "FilesPage");
const McpPage = lazyNamed(loadPages, "McpPage");
const ModelsPage = lazyNamed(loadPages, "ModelsPage");
const PluginsPage = lazyNamed(loadPages, "PluginsPage");
const SettingsPage = lazyNamed(loadPages, "SettingsPage");
const SkillsPage = lazyNamed(loadPages, "SkillsPage");
const UsagePage = lazyNamed(loadPages, "UsagePage");
const AcpPage = lazyNamed(loadMore, "AcpPage");
const BackupPage = lazyNamed(loadMore, "BackupPage");
const ChannelsPage = lazyNamed(loadMore, "ChannelsPage");
const AccessControlPage = lazyNamed(loadMore, "AccessControlPage");
const CommunityPage = lazyNamed(loadMore, "CommunityPage");
const EnvPage = lazyNamed(loadMore, "EnvPage");
const GitPage = lazyNamed(loadMore, "GitPage");
const HeartbeatPage = lazyNamed(loadMore, "HeartbeatPage");
const MemoryPage = lazyNamed(loadMore, "MemoryPage");
const ModesPage = lazyNamed(loadMore, "ModesPage");
const PawAppsPage = lazyNamed(loadMore, "PawAppsPage");
const PluginMarketPage = lazyNamed(loadMore, "PluginMarketPage");
const SkillsPoolPage = lazyNamed(loadMore, "SkillsPoolPage");
const TerminalPage = lazyNamed(loadMore, "TerminalPage");
const GroupsPage = lazyNamed(loadMore, "GroupsPage");
const ImportPage = lazyNamed(loadMore, "ImportPage");
const AccountPage = lazyNamed(loadMore, "AccountPage");
const HubPage = lazyNamed(loadMore, "HubPage");
const MorePage = lazyNamed(loadMore, "MorePage");

const THEME_KEY = ["qp", "ui", "theme"].join(".");
const ACTIVE_CHAT_KEY = ["qp", "ui", "active", "chat"].join(".");
const LAST_PAGE_KEY = ["qp", "ui", "last", "page"].join(".");

const PAGE_KEYS = new Set<string>([
  "chat",
  "more",
  "files",
  "terminal",
  "git",
  "groups",
  "import",
  "cron",
  "heartbeat",
  "modes",
  "memory",
  "skills",
  "skillpool",
  "plugins",
  "pluginmarket",
  "mcp",
  "channels",
  "access",
  "pawapps",
  "acp",
  "env",
  "models",
  "agents",
  "usage",
  "backup",
  "community",
  "account",
  "hub",
  "settings",
]);

/**
 * Restore the view the user was on before a refresh. The URL hash wins when
 * present (`#/chat/<id>`, `#/models`, ...); otherwise fall back to what we
 * remembered in localStorage. Keeping this in the hash also makes refreshing
 * (and sharing) a specific conversation work on any device/browser.
 */
function readInitialLocation(): { page: PageKey; chatId: string | null } {
  let page: PageKey = "chat";
  let chatId: string | null = null;
  let pageFromHash = false;
  let chatFromHash = false;
  try {
    const raw = window.location.hash.replace(/^#\/?/, "");
    if (raw) {
      const [head, ...rest] = raw.split("/");
      if (head === "chat") {
        pageFromHash = true;
        chatFromHash = true;
        if (rest[0]) {
          try {
            chatId = decodeURIComponent(rest[0]);
          } catch {
            chatId = rest[0];
          }
        }
      } else if (PAGE_KEYS.has(head)) {
        page = head as PageKey;
        pageFromHash = true;
      }
    }
    if (!pageFromHash) {
      const storedPage = localStorage.getItem(LAST_PAGE_KEY);
      if (storedPage && PAGE_KEYS.has(storedPage)) page = storedPage as PageKey;
    }
    if (!chatFromHash) {
      const storedChat = localStorage.getItem(ACTIVE_CHAT_KEY);
      if (storedChat) chatId = storedChat;
    }
  } catch {
    /* localStorage / malformed hash — start fresh */
  }
  return { page, chatId };
}

function initialTheme(): "light" | "dark" {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    /* ignore */
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function LoginScreen({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await qp.login(username.trim(), password);
      setApiToken(res.token);
      onDone();
    } catch (err) {
      setError((err as Error).message || "登录失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="chat-hero-logo" style={{ width: 36, height: 36, fontSize: 17, margin: 0, borderRadius: 10 }}>
            Q
          </div>
          <div>
            <h1>登录 QwenPaw</h1>
            <p>此实例已开启访问认证</p>
          </div>
        </div>
        <input
          className="input"
          placeholder="用户名"
          value={username}
          autoFocus
          onChange={(e) => setUsername(e.target.value)}
        />
        <input
          className="input"
          type="password"
          placeholder="密码"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error ? <div className="error-text">{error}</div> : null}
        <button className="btn primary" type="submit" disabled={busy || !username.trim()}>
          {busy ? "登录中…" : "登录"}
        </button>
      </form>
    </div>
  );
}

export default function App() {
  const [initialLoc] = useState(readInitialLocation);
  const [booted, setBooted] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);
  const [version, setVersion] = useState("");
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [agentId, setAgentId] = useState<string>("");
  const [chats, setChats] = useState<ChatSpec[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [activeChatId, setActiveChatId] = useState<string | null>(initialLoc.chatId);
  const [page, setPage] = useState<PageKey>(initialLoc.page);
  const [theme, setTheme] = useState<"light" | "dark">(initialTheme);
  const [collapsed, setCollapsed] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>("files");
  const [bootError, setBootError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Chat id remembered from the previous page load; validated against the
  // chat list once it arrives, then consumed.
  const pendingRestoreRef = useRef<string | null>(initialLoc.chatId);
  const lastAgentRef = useRef<string | null>(null);

  useEffect(() => {
    if (theme === "dark") document.body.setAttribute("data-ds-dark-theme", "");
    else document.body.removeAttribute("data-ds-dark-theme");
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  const loadChats = useCallback(async (): Promise<ChatSpec[]> => {
    let list: ChatSpec[] = [];
    try {
      const res = await qp.listChats();
      list = Array.isArray(res) ? res : [];
    } catch {
      list = [];
    }
    setChats(list);
    setChatsLoaded(true);
    return list;
  }, []);

  const loadAgents = useCallback(async () => {
    const list = await qp.listAgents();
    setAgents(list);
    setAgentId((current) => {
      if (current && list.some((a) => a.id === current)) return current;
      const stored = getActiveAgentId();
      if (stored && list.some((a) => a.id === stored)) return stored;
      return list[0]?.id || "";
    });
  }, []);

  const boot = useCallback(async () => {
    setBootError(null);
    try {
      const auth = await qp.authStatus().catch(() => ({ enabled: false }));
      if (auth.enabled) {
        if (!getApiToken()) {
          // Mark the boot as finished so the login screen (not the
          // "正在连接…" splash) is rendered while needLogin is true.
          setNeedLogin(true);
          setBooted(true);
          return;
        }
        try {
          await qp.healthz();
        } catch (err) {
          if ((err as { status?: number }).status === 401) {
            setNeedLogin(true);
            setBooted(true);
            return;
          }
        }
      }
      const [ver] = await Promise.all([qp.version().catch(() => ({ version: "" }))]);
      setVersion(ver.version || "");
      await loadAgents();
      await loadChats();
      setNeedLogin(false);
      setBooted(true);
    } catch (err) {
      setBootError((err as Error).message || "无法连接 QwenPaw 后端");
      setBooted(true);
    }
  }, [loadAgents, loadChats]);

  useEffect(() => {
    void boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Any 401 mid-session sends the user back to the login screen.
  useEffect(() => {
    // A 401 from an endpoint that needs auth (e.g. /terminals when auth is
    // disabled) must not kick the whole app to the login screen; confirm the
    // instance actually enables authentication first.
    const onUnauthorized = () => {
      qp.authStatus()
        .then((status) => {
          if (status && (status as any).enabled) {
            // Drop the stale token before showing the login screen so the
            // shell never retries requests with a token the server rejected.
            setApiToken("");
            setNeedLogin(true);
          }
          // Auth disabled: a 401 here is endpoint-specific; stay logged in.
        })
        .catch(() => undefined);
    };
    window.addEventListener("qwenpaw:unauthorized", onUnauthorized);
    return () => window.removeEventListener("qwenpaw:unauthorized", onUnauthorized);
  }, []);

  // Warm the lazy page chunks after first paint so navigation feels instant.
  useEffect(() => {
    if (!booted) return;
    const warm = () => {
      void loadPages();
      void loadMore();
    };
    const w = window as any;
    let idleId: number | null = null;
    let timerId: number | null = null;
    if (typeof w.requestIdleCallback === "function") {
      idleId = w.requestIdleCallback(warm, { timeout: 3000 });
    } else {
      timerId = window.setTimeout(warm, 1500);
    }
    return () => {
      if (idleId !== null && typeof w.cancelIdleCallback === "function") {
        w.cancelIdleCallback(idleId);
      }
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [booted]);

  useEffect(() => {
    if (!agentId) return;
    setActiveAgentId(agentId);
    const prevAgent = lastAgentRef.current;
    lastAgentRef.current = agentId;
    const switched = prevAgent !== null && prevAgent !== agentId;
    if (switched) {
      // The selected chat belongs to the workspace we just left.
      pendingRestoreRef.current = null;
      setActiveChatId(null);
    }
    let cancelled = false;
    void (async () => {
      const list = await loadChats();
      if (cancelled) return;
      const wanted = pendingRestoreRef.current;
      if (!wanted) return;
      pendingRestoreRef.current = null;
      if (list.some((c) => c.id === wanted)) {
        setActiveChatId(wanted);
      } else {
        setActiveChatId((current) => (current === wanted ? null : current));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId, loadChats]);

  // Keep the address bar / localStorage in sync with what is on screen so a
  // refresh (or reopening the tab) returns to the same conversation or page.
  useEffect(() => {
    if (!booted || !chatsLoaded) return;
    try {
      localStorage.setItem(LAST_PAGE_KEY, page);
      if (activeChatId) localStorage.setItem(ACTIVE_CHAT_KEY, activeChatId);
      else localStorage.removeItem(ACTIVE_CHAT_KEY);
    } catch {
      /* ignore */
    }
    const hash =
      page === "chat"
        ? activeChatId
          ? `#/chat/${encodeURIComponent(activeChatId)}`
          : "#/chat"
        : `#/${page}`;
    if (window.location.hash !== hash) {
      try {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}${hash}`,
        );
      } catch {
        window.location.hash = hash;
      }
    }
  }, [booted, chatsLoaded, page, activeChatId]);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) || null,
    [chats, activeChatId],
  );
  const activeAgent = useMemo(
    () => agents.find((a) => a.id === agentId),
    [agents, agentId],
  );

  const startNewChat = useCallback(() => {
    pendingRestoreRef.current = null;
    setActiveChatId(null);
    setPage("chat");
  }, []);

  const handleDeleteChat = useCallback(
    async (id: string) => {
      try {
        await qp.deleteChat(id);
        setChats((prev) => prev.filter((c) => c.id !== id));
        setActiveChatId((current) => (current === id ? null : current));
      } catch (err) {
        alert((err as Error).message);
      }
    },
    [],
  );

  if (!booted) {
    return (
      <div className="login-screen">
        <div className="empty-state">正在连接 QwenPaw…</div>
      </div>
    );
  }

  if (needLogin) {
    return (
      <LoginScreen
        onDone={() => {
          setNeedLogin(false);
          void boot();
        }}
      />
    );
  }

  return (
    <div
      className="app-frame"
      data-sidebar-collapsed={collapsed ? "true" : "false"}
      data-right-open={rightOpen && page === "chat" ? "true" : "false"}
      data-mobile-open={mobileNavOpen ? "true" : "false"}
    >
      {mobileNavOpen ? (
        <div className="mobile-backdrop" onClick={() => setMobileNavOpen(false)} />
      ) : null}
      {rightOpen && page === "chat" ? (
        <div
          className="mobile-backdrop right-backdrop"
          onClick={() => setRightOpen(false)}
        />
      ) : null}
      <div className="sidebar-col">
        <Sidebar
          agents={agents}
          agentId={agentId}
          onAgentChange={setAgentId}
          chats={chats}
          activeChatId={activeChatId}
          onSelectChat={(id) => {
            pendingRestoreRef.current = null;
            setActiveChatId(id);
            setPage("chat");
          }}
          onNewChat={startNewChat}
          onDeleteChat={(id) => void handleDeleteChat(id)}
          page={page}
          onPage={setPage}
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((v) => !v)}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          version={version}
          onNavigate={() => setMobileNavOpen(false)}
          onRefreshChats={() => void loadChats()}
        />
      </div>

      <div className="center-col">
        <button
          className="mobile-nav-btn"
          title="打开菜单"
          onClick={() => setMobileNavOpen(true)}
        >
          <span aria-hidden="true">☰</span>
        </button>
        {bootError ? <div className="chat-error" style={{ margin: 16 }}>{bootError}</div> : null}
        {page === "more" ? (
          <Suspense fallback={<div className="empty-state">加载中…</div>}>
            <MorePage onNavigate={setPage} />
          </Suspense>
        ) : null}
        {page === "chat" ? (
          activeChatId && !chatsLoaded ? (
            <div className="empty-state" style={{ paddingTop: 120 }}>
              正在恢复会话…
            </div>
          ) : (
            <ChatPage
              agentId={agentId}
              agent={activeAgent}
              agents={agents}
              onAgentChange={setAgentId}
              chat={activeChat}
              onChatCreated={(chat) => {
                pendingRestoreRef.current = null;
                setChats((prev) => [chat, ...prev.filter((c) => c.id !== chat.id)]);
                setActiveChatId(chat.id);
                setPage("chat");
              }}
              onRefreshChats={() => void loadChats()}
              rightOpen={rightOpen}
              onToggleRight={() => setRightOpen((v) => !v)}
              onOpenModes={() => setPage("modes")}
              onNewChat={startNewChat}
            />
          )
        ) : null}
        <Suspense fallback={<div className="empty-state">加载中…</div>}>
        {page === "files" ? <FilesPage /> : null}
        {page === "groups" ? <GroupsPage /> : null}
        {page === "import" ? <ImportPage agentId={agentId} /> : null}
        {page === "cron" ? <CronPage /> : null}
        {page === "skills" ? <SkillsPage /> : null}
        {page === "plugins" ? <PluginsPage /> : null}
        {page === "mcp" ? <McpPage /> : null}
        {page === "models" ? <ModelsPage /> : null}
        {page === "usage" ? <UsagePage /> : null}
        {page === "agents" ? (
          <AgentsPage
            agents={agents}
            agentId={agentId}
            onAgentChange={setAgentId}
            onReload={() => void loadAgents()}
          />
        ) : null}
        {page === "settings" ? <SettingsPage version={version} /> : null}
        {page === "account" ? <AccountPage /> : null}
        {page === "hub" ? <HubPage /> : null}
        {page === "terminal" ? <TerminalPage chatId={activeChatId} /> : null}
        {page === "git" ? <GitPage chatId={activeChatId} /> : null}
        {page === "channels" ? <ChannelsPage /> : null}
        {page === "access" ? <AccessControlPage /> : null}
        {page === "memory" ? <MemoryPage agentId={agentId} /> : null}
        {page === "heartbeat" ? <HeartbeatPage /> : null}
        {page === "modes" ? <ModesPage /> : null}
        {page === "acp" ? <AcpPage /> : null}
        {page === "env" ? <EnvPage /> : null}
        {page === "backup" ? <BackupPage /> : null}
        {page === "community" ? <CommunityPage /> : null}
        {page === "pawapps" ? <PawAppsPage /> : null}
        {page === "skillpool" ? <SkillsPoolPage /> : null}
        {page === "pluginmarket" ? <PluginMarketPage /> : null}
        </Suspense>
      </div>

      <div className="right-col">
        {page === "chat" ? (
          <RightDock
            tab={rightTab}
            onTab={setRightTab}
            onClose={() => setRightOpen(false)}
            chat={activeChat}
          />
        ) : null}
      </div>
    </div>
  );
}
