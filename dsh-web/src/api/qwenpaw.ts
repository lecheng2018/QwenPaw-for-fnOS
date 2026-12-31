import {
  apiUrl,
  authHeaders,
  getActiveAgentId,
  notifyUnauthorized,
  readSse,
  request,
} from "./client";

/* ------------------------------------------------------------------ types */

export interface AgentInfo {
  id: string;
  name: string;
  description?: string;
  workspace_dir?: string;
  enabled?: boolean;
  pinned?: boolean;
  backend?: string;
  backend_status?: string;
  startup_status?: string;
  model?: unknown;
  [key: string]: unknown;
}

export interface AgentDetail extends AgentInfo {
  project_dir?: string | null;
  channels?: Record<string, unknown>;
  model_settings?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ChatSpec {
  id: string;
  session_id: string;
  user_id: string;
  channel: string;
  name?: string;
  created_at?: string | null;
  updated_at?: string | null;
  last_finished_at?: string | null;
  status?: "idle" | "running" | "stopped" | string;
  pinned?: boolean;
  archived?: boolean;
  archived_at?: string | null;
  group_id?: string | null;
  meta?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface WireMessage {
  role?: string;
  content?: unknown;
  type?: string;
  id?: string;
  status?: string;
  metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface ChatHistory {
  messages: WireMessage[];
  status?: string;
  run_id?: string | null;
  context_state?: {
    generation?: number;
    usage?: {
      usage?: Record<string, unknown> | null;
      context_usage?: Record<string, unknown> | null;
    } | null;
  } | null;
  history?: {
    has_more?: boolean;
    next_before?: string | null;
    snapshot?: string | null;
  } | null;
}

export interface LoopModeInfo {
  id: string;
  name: string;
  slash_command: string;
  description: string;
  source: string;
  name_i18n?: Record<string, string> | null;
  description_i18n?: Record<string, string> | null;
}

export interface LoopModeStatus {
  state?: string;
  mode?: LoopModeInfo | null;
}

export interface ModelProvider {
  id: string;
  name: string;
  enabled?: boolean;
  base_url?: string;
  chat_model?: string;
  models?: Array<{ id?: string; name?: string; [key: string]: unknown }>;
  extra_models?: unknown[];
  model_count?: number | null;
  is_local?: boolean;
  is_custom?: boolean;
  require_api_key?: boolean;
  api_key?: string;
  [key: string]: unknown;
}

export interface CronJob {
  id: string;
  name?: string;
  enabled?: boolean;
  schedule?: unknown;
  task?: unknown;
  [key: string]: unknown;
}

export interface SkillSpec {
  name: string;
  description?: string;
  version_text?: string;
  source?: string;
  enabled?: boolean;
  emoji?: string;
  tags?: string[];
  channels?: string[];
  last_updated?: string | null;
  [key: string]: unknown;
}

export interface PluginInfo {
  id: string;
  name: string;
  version?: string;
  description?: string;
  author?: string;
  enabled?: boolean;
  loaded?: boolean;
  status?: string;
  plugin_type?: string;
  frontend_entry?: string | null;
  [key: string]: unknown;
}

export interface McpClientInfo {
  key?: string;
  name?: string;
  transport?: string;
  enabled?: boolean;
  connected?: boolean;
  status?: string;
  tools?: unknown[];
  [key: string]: unknown;
}

export interface ToolInfo {
  name: string;
  enabled?: boolean;
  description?: string;
  icon?: string;
  category?: string | null;
  source_plugin_id?: string | null;
  requires_config?: boolean;
  [key: string]: unknown;
}

export interface TreeEntry {
  name: string;
  path: string;
  kind: "file" | "directory" | string;
  size?: number | null;
  modified_at?: string | null;
  preview_kind?: string;
  [key: string]: unknown;
}

export interface DirectoryPage {
  directory?: string;
  entries: TreeEntry[];
  next_cursor?: string | null;
  has_more?: boolean;
  [key: string]: unknown;
}

export interface FileContent {
  content: string;
  path?: string;
  offset?: number;
  limit?: number;
  next_offset?: number;
  eof?: boolean;
  truncated?: boolean;
  encoding?: string;
  etag?: string;
  binary?: boolean;
  [key: string]: unknown;
}

export interface TokenUsage {
  total_prompt_tokens?: number;
  total_completion_tokens?: number;
  total_calls?: number;
  total_cache_read_tokens?: number;
  by_model?: Record<string, unknown>;
  by_date?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface PendingApproval {
  request_id: string;
  session_id: string;
  root_session_id?: string;
  agent_id?: string;
  tool_name?: string;
  tool_display_name?: string;
  severity?: string;
  findings_summary?: string;
  tool_params?: Record<string, unknown>;
  reasoning?: string;
  created_at?: number;
  timeout_seconds?: number;
  [key: string]: unknown;
}

export interface CommandInfo {
  name: string;
  description?: string;
  category?: string;
  [key: string]: unknown;
}

export interface ChatGroup {
  id: string;
  name: string;
  order?: number;
  kind?: string;
  source?: string | null;
  pinned?: boolean;
}

export interface ThinkingControlSpec {
  kind?: "unknown" | "unsupported" | "effort" | "budget" | string;
  efforts?: string[];
  supports_off?: boolean;
  budget_min?: number | null;
  budget_max?: number | null;
  budget_default?: number | null;
  wire?: string;
}

export interface ThinkingPreference {
  level: string;
  budget_tokens?: number | null;
}

export interface ThinkingView {
  model?: string | null;
  provider_id?: string | null;
  model_name?: string | null;
  model_source?: string;
  model_key?: string;
  decision_model_configured?: boolean;
  effective_max_input_length?: number | null;
  control?: ThinkingControlSpec;
  value?: ThinkingPreference;
  effective?: ThinkingPreference;
  source?: string;
  reason?: string | null;
  [key: string]: unknown;
}

export interface AuthStatus {
  enabled: boolean;
  has_users?: boolean;
  deployment_type?: string;
  registration_enabled?: boolean;
  [key: string]: unknown;
}

/* ---------------------------------------------------------------- helpers */

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/* ----------------------------------------------------------------- client */

export const qp = {
  // meta / auth
  version: () => request<{ version: string }>("/version", { cacheTtl: 60000 }),
  healthz: () =>
    request<{ status: string; agents_loaded?: string[]; uptime_seconds?: number }>(
      "/healthz",
    ),
  authStatus: () => request<AuthStatus>("/auth/status"),
  login: (username: string, password: string) =>
    request<{ token: string; username: string }>("/auth/login", {
      method: "POST",
      body: { username, password },
    }),

  // agents
  listAgents: async (): Promise<AgentInfo[]> => {
    const r = await request<any>("/agents", { cacheTtl: 30000 });
    const list = Array.isArray(r) ? r : r?.agents;
    return Array.isArray(list) ? (list as AgentInfo[]) : [];
  },
  getAgent: (id: string) => request<AgentDetail>(`/agents/${encodeURIComponent(id)}`),

  // chats
  listChats: async (_archived = false) => {
    // Ask for archived chats too; the sidebar filters them into a dedicated
    // section (some QwenPaw builds ignore include_archived entirely).
    try {
      const list = await request<ChatSpec[]>(
        `/chats?include_archived=true&limit=500`,
      );
      if (Array.isArray(list)) return list;
    } catch {
      /* fall through to legacy call */
    }
    try {
      const list = await request<ChatSpec[]>("/chats");
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },
  listChatGroups: () =>
    request<ChatGroup[]>("/chats/groups", { cacheTtl: 30000 }).catch(() => []),
  getSessionThinking: (chatId: string) =>
    request<ThinkingView>(`/chats/${encodeURIComponent(chatId)}/thinking`),
  setSessionThinking: (
    chatId: string,
    value: ThinkingPreference,
    modelKey?: string,
  ) =>
    request<ThinkingView>(
      `/chats/${encodeURIComponent(chatId)}/thinking${
        modelKey ? `?model_key=${encodeURIComponent(modelKey)}` : ""
      }`,
      { method: "PUT", body: value },
    ),
  thinkingDefault: (params: { provider_id?: string; model?: string } = {}) =>
    request<ThinkingView>(`/chats/thinking-default${qs(params)}`),
  setSessionModel: (
    chatId: string,
    model: { provider_id: string; model: string } | null,
  ) =>
    request<ThinkingView>(`/chats/${encodeURIComponent(chatId)}/model`, {
      method: "PUT",
      body: model,
    }),
  getActiveModels: () =>
    request<{
      active_llm?: { provider_id?: string; model?: string } | null;
      default_models?: Record<string, unknown>;
      effective_max_input_length?: number | null;
    }>(
      `/models/active?scope=effective${
        getActiveAgentId()
          ? `&agent_id=${encodeURIComponent(getActiveAgentId() as string)}`
          : ""
      }`,
      { cacheTtl: 10000 },
    ),
  getChat: (id: string) =>
    request<ChatHistory>(
      `/chats/${encodeURIComponent(id)}?full_history=false`,
    ),
  getChatMessages: (id: string, params: { before?: string; limit?: number } = {}) =>
    request<
      ChatHistory & {
        has_more?: boolean;
        next_before?: string | null;
        snapshot?: string | null;
      }
    >(`/chats/${encodeURIComponent(id)}/messages${qs(params)}`),
  createChat: (payload: { session_id: string; user_id: string; name?: string }) =>
    request<ChatSpec>("/chats", { method: "POST", body: payload }),
  updateChat: (
    id: string,
    patch: { name?: string; pinned?: boolean; group_id?: string },
  ) =>
    request<ChatSpec>(`/chats/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: patch,
    }),
  deleteChat: (id: string) =>
    request<{ deleted?: boolean; success?: boolean }>(
      `/chats/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    ),
  archiveChat: (id: string) =>
    request<ChatSpec>(`/chats/${encodeURIComponent(id)}/archive`, {
      method: "POST",
    }),
  unarchiveChat: (id: string) =>
    request<ChatSpec>(`/chats/${encodeURIComponent(id)}/unarchive`, {
      method: "POST",
    }),
  forkChat: (id: string, turnId: string) =>
    request<ChatSpec>(`/chats/${encodeURIComponent(id)}/fork`, {
      method: "POST",
      body: { turn_id: turnId },
    }),
  chatStatus: (id: string) =>
    request<{ status: string; run_id?: string | null }>(
      `/chats/${encodeURIComponent(id)}/status`,
    ),

  // console streaming
  sendChat: async (
    body: Record<string, unknown>,
    signal: AbortSignal,
    onEvent: (event: any) => void,
  ): Promise<{ runId: string | null }> => {
    const doPost = (payload: Record<string, unknown>) =>
      fetch(apiUrl("/console/chat"), {
        method: "POST",
        headers: authHeaders({
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
        }),
        body: JSON.stringify(payload),
        signal,
      });
    let response = await doPost(body);
    // Older QwenPaw builds reject unknown body fields (e.g. expected_chat_id).
    if (response.status === 422 && "expected_chat_id" in body) {
      const fallback = { ...body };
      delete fallback.expected_chat_id;
      response = await doPost(fallback);
    }
    if (!response.ok) {
      notifyUnauthorized(response);
      let detail = `HTTP ${response.status}`;
      try {
        const text = await response.text();
        try {
          const parsed = JSON.parse(text);
          detail =
            typeof parsed?.detail === "string"
              ? parsed.detail
              : JSON.stringify(parsed?.detail ?? parsed);
        } catch {
          if (text) detail = text.slice(0, 300);
        }
      } catch {
        /* ignore */
      }
      const err = new Error(detail) as Error & { status?: number };
      err.status = response.status;
      throw err;
    }
    const runId = response.headers.get("X-QwenPaw-Run-Id");
    await readSse(response, onEvent);
    return { runId };
  },
  reconnectChat: async (
    session: { session_id: string; user_id?: string; channel?: string },
    signal: AbortSignal,
    onEvent: (event: any) => void,
  ): Promise<{ runId: string | null }> => {
    // Same shape the official console uses: reconnect only carries the
    // chat's own identity (important for QQ / subagent / cron chats whose
    // channel and user_id are not "console"/"default") plus the replay flag.
    const response = await fetch(
      apiUrl(`/console/chat?${new URLSearchParams({ materialized_replay: "1" }).toString()}`),
      {
        method: "POST",
        headers: authHeaders({
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
        }),
        body: JSON.stringify({
          reconnect: true,
          session_id: session.session_id,
          user_id: session.user_id || "default",
          channel: session.channel || "console",
        }),
        signal,
      },
    );
    if (!response.ok) {
      notifyUnauthorized(response);
      let detail = `HTTP ${response.status}`;
      try {
        const text = await response.text();
        try {
          const parsed = JSON.parse(text);
          if (typeof parsed?.detail === "string") detail = parsed.detail;
          else if (text) detail = text.slice(0, 300);
        } catch {
          if (text) detail = text.slice(0, 300);
        }
      } catch {
        /* ignore */
      }
      const err = new Error(detail) as Error & { status?: number };
      err.status = response.status;
      throw err;
    }
    const runId = response.headers.get("X-QwenPaw-Run-Id");
    await readSse(response, onEvent);
    return { runId };
  },
  stopChat: (chatId: string) =>
    request<{ stopped: boolean }>(
      `/console/chat/stop?chat_id=${encodeURIComponent(chatId)}`,
      { method: "POST" },
    ),
  upload: async (file: File): Promise<{ url: string; file_name?: string; stored_name?: string }> => {
    const fd = new FormData();
    fd.append("file", file);
    const response = await fetch(apiUrl("/console/upload"), {
      method: "POST",
      headers: authHeaders(),
      body: fd,
    });
    if (!response.ok) {
      notifyUnauthorized(response);
      throw new Error(`上传失败：HTTP ${response.status}`);
    }
    return response.json();
  },
  pushMessages: (sessionId?: string) =>
    request<{ pending_approvals?: PendingApproval[]; messages?: unknown[] }>(
      `/console/push-messages${qs({ session_id: sessionId })}`,
    ),
  approvalList: () =>
    request<{ pending_approvals: PendingApproval[]; count?: number }>(
      "/approval/list",
    ),
  approvalAction: (
    action: "approve" | "deny",
    requestId: string,
    sessionId: string,
  ) =>
    request<{ success: boolean; message?: string }>(`/approval/${action}`, {
      method: "POST",
      body: { request_id: requestId, session_id: sessionId },
    }),
  availableCommands: () =>
    request<{ commands: CommandInfo[] }>("/workspace/commands/available").then(
      (r) => r.commands || [],
    ),

  // models
  listModels: () => request<ModelProvider[]>("/models", { cacheTtl: 30000 }),
  listLoopModes: () => request<LoopModeInfo[]>("/loops", { cacheTtl: 15000 }),
  loopStatus: (params: { chat_id?: string; session_id?: string }) =>
    request<LoopModeStatus>(`/loops/status${qs(params)}`),

  // cron
  listCronJobs: () => request<CronJob[]>("/cron/jobs", { cacheTtl: 15000 }),
  cronState: (id: string) =>
    request<{
      next_run_at?: string | null;
      last_run_at?: string | null;
      last_status?: string | null;
      last_error?: string | null;
    }>(`/cron/jobs/${encodeURIComponent(id)}/state`),
  cronHistory: (id: string) =>
    request<
      Array<{ run_at?: string; status?: string; error?: string | null; trigger?: string }>
    >(`/cron/jobs/${encodeURIComponent(id)}/history`),
  deleteCronJob: (id: string) =>
    request<void>(`/cron/jobs/${encodeURIComponent(id)}`, { method: "DELETE" }),
  pauseCronJob: (id: string) =>
    request<void>(`/cron/jobs/${encodeURIComponent(id)}/pause`, {
      method: "POST",
    }),
  resumeCronJob: (id: string) =>
    request<void>(`/cron/jobs/${encodeURIComponent(id)}/resume`, {
      method: "POST",
    }),
  runCronJob: (id: string) =>
    request<void>(`/cron/jobs/${encodeURIComponent(id)}/run`, {
      method: "POST",
    }),

  // skills
  listSkills: () => request<SkillSpec[]>("/skills", { cacheTtl: 30000 }),
  enableSkill: (name: string) =>
    request<void>(`/skills/${encodeURIComponent(name)}/enable`, { method: "POST" }),
  disableSkill: (name: string) =>
    request<void>(`/skills/${encodeURIComponent(name)}/disable`, {
      method: "POST",
    }),

  // plugins
  listPlugins: () => request<PluginInfo[]>("/plugins", { cacheTtl: 15000 }),
  setPluginEnabled: (id: string, enabled: boolean) =>
    request<unknown>(`/plugins/${encodeURIComponent(id)}/enabled`, {
      method: "POST",
      body: { enabled },
    }),

  // mcp
  listMcp: () => request<McpClientInfo[]>("/mcp", { cacheTtl: 15000 }),
  toggleMcp: (key: string) =>
    request<McpClientInfo>(`/mcp/toggle/${encodeURIComponent(key)}`, {
      method: "PATCH",
    }),

  // tools
  listTools: () => request<ToolInfo[]>("/tools", { cacheTtl: 30000 }),
  toggleTool: (name: string, enabled: boolean) =>
    request<unknown>(`/tools/${encodeURIComponent(name)}/toggle`, {
      method: "PATCH",
      body: { enabled },
    }),

  // workspace
  tree: async (path = "") => {
    const q = qs({ path, limit: 500, root: "workspace" });
    try {
      return await request<DirectoryPage>(`/workspace/tree${q}`, { cacheTtl: 4000 });
    } catch {
      // Older builds may not accept root/limit; retry with only the path.
      return request<DirectoryPage>(`/workspace/tree${qs({ path })}`, { cacheTtl: 4000 });
    }
  },
  fileContent: (path: string) =>
    request<FileContent>(
      `/workspace/file-content${qs({ path, root: "workspace", limit: 262144 })}`,
    ),
  fileDownloadUrl: (path: string) =>
    apiUrl(`/workspace/file-download${qs({ path, root: "workspace" })}`),
  saveFile: (path: string, content: string, etag?: string) =>
    request<FileContent>(
      `/workspace/file-content${qs({ path, root: "workspace" })}`,
      {
        method: "PUT",
        body: { content },
        headers: etag ? { "If-Match": etag } : undefined,
      },
    ),
  projectDirectory: () =>
    request<{ path?: string; name?: string; exists?: boolean }>(
      "/workspace/project-directory",
      { cacheTtl: 15000 },
    ),
  runningConfig: () =>
    request<Record<string, unknown>>("/workspace/running-config", { cacheTtl: 15000 }),
  tokenUsage: () => request<TokenUsage>("/token-usage", { cacheTtl: 10000 }),
  checkpointsStatus: () =>
    request<{ auto_enabled?: boolean; has_checkpoints?: boolean }>(
      "/workspace/checkpoints/status",
    ),

  // security overview (settings page)
  security: async () => {
    const [toolGuard, sandbox] = await Promise.all([
      request<Record<string, unknown>>("/config/security/tool-guard", { cacheTtl: 30000 }).catch(
        () => null,
      ),
      request<Record<string, unknown>>("/config/security/sandbox", { cacheTtl: 30000 }).catch(
        () => null,
      ),
    ]);
    return { toolGuard, sandbox };
  },

  // console inbox / notifications used for approvals during a run
  inboxEvents: () =>
    request<{ events?: unknown[]; unread_count?: number }>(
      "/console/inbox/events?limit=30",
    ).catch(() => ({ events: [] })),
};
