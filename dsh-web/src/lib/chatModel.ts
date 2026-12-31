/**
 * Chat projection layer.
 *
 * QwenPaw's `/api/console/chat` emits AgentScope-style SSE events:
 *   - { object: "response", status: "created" | "in_progress" | "completed" | "failed" | "cancelled", ... }
 *   - { object: "message", id, type: "message" | "reasoning" | "tool_call" | "tool_call_output" | ..., role, status, content }
 *   - { object: "content", type: "text" | "data", msg_id, delta, text | data }
 *   - { type: "turn_usage", usage, context_usage }
 *   - { type: "rate_limited", error, alternatives }
 *
 * The dsh-style transcript is a flat ordered list of items (user bubbles,
 * assistant messages, tool-call rows). This module folds history messages and
 * live SSE frames into that single shape.
 */

export interface ToolCallItem {
  kind: "tool";
  id: string;
  msgId?: string;
  callId?: string;
  name: string;
  args: string;
  output?: string;
  status: string;
  ts?: number;
}

export interface AssistantItem {
  kind: "assistant";
  id: string;
  msgId: string;
  text: string;
  reasoning: string;
  status: string;
  ts?: number;
}

export interface UserAttachment {
  type: string;
  url?: string;
  name?: string;
}

export interface UserItem {
  kind: "user";
  id: string;
  text: string;
  attachments?: UserAttachment[];
  ts?: number;
}

export type ChatItem = UserItem | AssistantItem | ToolCallItem;

export interface ChatProjection {
  items: ChatItem[];
  usage: Record<string, unknown> | null;
  contextUsage: Record<string, unknown> | null;
  error: string | null;
  /** True once a terminal `response` status was observed. */
  finished: boolean;
  responseStatus: string | null;
  /** Wall-clock start of the current/last turn (ms), used for the live "已用" timer. */
  turnStartedAt?: number | null;
}

export function emptyProjection(): ChatProjection {
  return {
    items: [],
    usage: null,
    contextUsage: null,
    error: null,
    finished: false,
    responseStatus: null,
    turnStartedAt: null,
  };
}

/* ------------------------------------------------------------ block utils */

function blocksOf(content: unknown): any[] {
  if (Array.isArray(content)) return content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (content && typeof content === "object") return [content];
  return [];
}

export function textOfContent(content: unknown): string {
  return blocksOf(content)
    .map((b) => {
      if (!b || typeof b !== "object") return "";
      if (b.type === "text" || b.type === "input_text" || b.type === "output_text")
        return String(b.text ?? "");
      if (b.type === "refusal") return String(b.refusal ?? "");
      // Some OpenAI-compatible backends emit content-like blocks without an
      // explicit `type` (e.g. reasoning payloads); keep their text readable.
      if (typeof b.text === "string" && !b.type) return b.text;
      return "";
    })
    .filter(Boolean)
    .join("");
}

function attachmentsOf(content: unknown): UserAttachment[] {
  const out: UserAttachment[] = [];
  for (const b of blocksOf(content)) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "image" && b.image_url)
      out.push({ type: "image", url: String(b.image_url) });
    else if (b.type === "video" && b.video_url)
      out.push({ type: "video", url: String(b.video_url) });
    else if (b.type === "file")
      out.push({
        type: "file",
        url: b.file_url ? String(b.file_url) : undefined,
        name: b.file_name || b.filename || "file",
      });
    else if (b.type === "audio")
      out.push({ type: "audio", url: b.data ? String(b.data) : undefined });
  }
  return out;
}

const REASONING_TYPES = new Set(["reasoning", "thinking", "thought"]);

const TOOL_CALL_TYPES = new Set([
  "tool_call",
  "function_call",
  "mcp_tool_call",
  "plugin_call",
  "tool_use",
  "web_search_call",
]);
const TOOL_OUTPUT_TYPES = new Set([
  "tool_call_output",
  "function_call_output",
  "mcp_tool_call_output",
  "plugin_call_output",
  "tool_result",
]);

/* --------------------------------------------------------- history folding */

function tsOfMessage(m: Record<string, any>): number | undefined {
  const md = m.metadata && typeof m.metadata === "object" ? m.metadata : null;
  const raw = md?.timestamp || md?.finished_at || m.created_at || m.updated_at;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw) {
    const t = Date.parse(raw);
    if (!Number.isNaN(t)) return t;
  }
  return undefined;
}

/** Newest forkable turn boundary carried in message metadata. */
export function lastTurnIdOf(messages: unknown[]): string | null {
  let turn: string | null = null;
  if (!Array.isArray(messages)) return null;
  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const m = raw as Record<string, any>;
    const meta = m.metadata;
    const pos =
      meta && typeof meta === "object" ? meta.qwenpaw_transcript_position : null;
    if (pos && typeof pos.turn_id === "string") turn = pos.turn_id;
    if (typeof m.turn_id === "string") turn = m.turn_id;
  }
  return turn;
}

export function projectHistory(messages: unknown[]): ChatProjection {
  const proj = emptyProjection();
  if (!Array.isArray(messages)) return proj;
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;
  const findTool = (callId?: string, msgId?: string): ToolCallItem | undefined => {
    for (let i = proj.items.length - 1; i >= 0; i -= 1) {
      const it = proj.items[i];
      if (it.kind !== "tool") continue;
      if (msgId && it.msgId === msgId) return it;
      if (callId && it.callId === callId) return it;
    }
    return undefined;
  };
  const upsertTool = (
    msgId: string | undefined,
    data: Record<string, unknown>,
    ts?: number,
  ) => {
    const callId = data.call_id ? String(data.call_id) : undefined;
    let tool = findTool(callId, msgId);
    if (!tool) {
      tool = {
        kind: "tool",
        id: msgId || callId || nextId("tool"),
        msgId,
        callId,
        name: String(data.name || ""),
        args: String(data.arguments ?? ""),
        status: "completed",
        ...(ts ? { ts } : {}),
      };
      proj.items.push(tool);
      return tool;
    }
    if (msgId) tool.msgId = msgId;
    if (callId) tool.callId = callId;
    if (data.name) tool.name = String(data.name);
    if (data.arguments !== undefined)
      tool.args = String(data.arguments);
    if (!tool.ts && ts) tool.ts = ts;
    return tool;
  };

  // Reasoning is attached to the assistant message that precedes it, but
  // never across a user turn boundary.
  let lastAssistant: AssistantItem | null = null;
  let lastUserTs: number | null = null;

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const m = raw as Record<string, any>;
    const role = String(m.role || "");
    const type = String(m.type || "message");
    const blocks = blocksOf(m.content);
    const msgId = String(m.id || nextId("msg"));
    const ts = tsOfMessage(m);

    if (role === "user") {
      const text = textOfContent(m.content);
      const attachments = attachmentsOf(m.content);
      proj.items.push({
        kind: "user",
        id: msgId,
        text,
        ...(attachments.length ? { attachments } : {}),
        ...(ts ? { ts } : {}),
      });
      lastAssistant = null;
      if (ts) lastUserTs = ts;
      continue;
    }

    if (role === "tool" || TOOL_OUTPUT_TYPES.has(type)) {
      let handled = false;
      for (const b of blocks) {
        const data = b && typeof b === "object" ? (b.data ?? b) : null;
        if (data && typeof data === "object" && "call_id" in data) {
          const tool = upsertTool(msgId, data as Record<string, unknown>, ts);
          if ((data as any).output !== undefined)
            tool.output = String((data as any).output ?? "");
          tool.status = "completed";
          handled = true;
        }
      }
      if (!handled) {
        const tool = upsertTool(msgId, {
          call_id: m.call_id || msgId,
          name: m.name || "工具",
          output: textOfContent(m.content),
        }, ts);
        tool.output = textOfContent(m.content);
      }
      continue;
    }

    if (TOOL_CALL_TYPES.has(type)) {
      for (const b of blocks) {
        const data = b && typeof b === "object" ? b.data : null;
        if (data && typeof data === "object") {
          const tool = upsertTool(msgId, data as Record<string, unknown>, ts);
          tool.status = String(m.status || "in_progress");
        }
      }
      if (!blocks.some((b) => b && typeof b === "object" && b.data)) {
        const tool = upsertTool(msgId, {
          name: m.name || "工具",
          arguments: "",
        }, ts);
        tool.status = String(m.status || "in_progress");
      }
      continue;
    }

    if (role === "assistant" || role === "system") {
      const text = textOfContent(m.content);
      const isReasoning =
        REASONING_TYPES.has(type) ||
        blocks.some(
          (b) => b && typeof b === "object" && REASONING_TYPES.has(String(b.type || "")),
        );
      if (isReasoning) {
        if (lastAssistant) {
          lastAssistant.reasoning = [lastAssistant.reasoning, text]
            .filter(Boolean)
            .join("\n");
        } else {
          const item: AssistantItem = {
            kind: "assistant",
            id: msgId,
            msgId,
            text: "",
            reasoning: text,
            status: "completed",
            ...(ts ? { ts } : {}),
          };
          proj.items.push(item);
          lastAssistant = item;
        }
        continue;
      }
      // data blocks inside an assistant message may carry tool calls
      for (const b of blocks) {
        const data = b && typeof b === "object" ? b.data : null;
        if (data && typeof data === "object" && (data.name || data.call_id)) {
          const tool = upsertTool(msgId, data as Record<string, unknown>, ts);
          tool.status = "completed";
        }
      }
      if (text || type === "message") {
        const item: AssistantItem = {
          kind: "assistant",
          id: msgId,
          msgId,
          text,
          reasoning: "",
          status: String(m.status || "completed"),
          ...(ts ? { ts } : {}),
        };
        proj.items.push(item);
        lastAssistant = item;
      }
    }
  }
  // Best-effort fallback for a running chat loaded from history before the
  // reconnect replay supplies the authoritative response.created_at.
  proj.turnStartedAt = lastUserTs;
  return proj;
}

/* ------------------------------------------------------------ live folding */

export interface StreamFoldState extends ChatProjection {
  messageKinds: Record<string, "message" | "reasoning" | "tool">;
}

export function createStreamFold(initial: ChatProjection): StreamFoldState {
  return {
    ...initial,
    items: initial.items.map((i) => ({ ...i })),
    messageKinds: {},
  };
}

function findItem(state: StreamFoldState, msgId: string): ChatItem | undefined {
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const it = state.items[i];
    if (it.kind === "assistant" && it.msgId === msgId) return it;
    if (it.kind === "tool" && it.msgId === msgId) return it;
    if (it.kind === "user" && it.id === msgId) return it;
  }
  return undefined;
}

export function appendUserMessage(
  state: StreamFoldState,
  text: string,
  attachments?: UserAttachment[],
): void {
  state.items.push({
    kind: "user",
    id: `local-user-${Date.now()}`,
    text,
    ...(attachments?.length ? { attachments } : {}),
    ts: Date.now(),
  });
  // Start a fresh elapsed timer immediately on send; otherwise the composer
  // inherits the previous turn's turnStartedAt until response.created_at arrives.
  state.turnStartedAt = Date.now();
  state.finished = false;
  state.error = null;
  state.responseStatus = null;
}

function toolForMessage(state: StreamFoldState, msgId: string): ToolCallItem {
  const existing = findItem(state, msgId);
  if (existing && existing.kind === "tool") return existing;
  const tool: ToolCallItem = {
    kind: "tool",
    id: msgId,
    msgId,
    name: "",
    args: "",
    status: "in_progress",
    ts: Date.now(),
  };
  state.items.push(tool);
  return tool;
}

function toolByCallId(state: StreamFoldState, callId: string): ToolCallItem | undefined {
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const it = state.items[i];
    if (it.kind === "tool" && it.callId === callId) return it;
  }
  return undefined;
}

export function applyStreamEvent(state: StreamFoldState, ev: any): void {
  if (!ev || typeof ev !== "object") return;

  if (ev.type === "turn_usage") {
    state.usage = ev.usage ?? null;
    state.contextUsage = ev.context_usage ?? null;
    return;
  }
  if (ev.type === "rate_limited") {
    state.error = String(ev.error || "触发限流，请稍后重试");
    state.finished = true;
    state.responseStatus = "failed";
    return;
  }
  if (ev.object === "response") {
    const status = String(ev.status || "");
    state.responseStatus = status;
    if (ev.created_at) {
      const started = typeof ev.created_at === "number" ? ev.created_at : Date.parse(String(ev.created_at));
      if (!Number.isNaN(started)) state.turnStartedAt = started;
    }
    if (status === "completed" || status === "failed" || status === "cancelled") {
      state.finished = true;
      for (const item of state.items) {
        if (item.kind === "assistant" && item.status === "in_progress") {
          item.status = status;
        }
      }
      // A terminal response may carry the complete output list; use it only
      // when the stream body never produced assistant text (some backends
      // emit only the summary).
      const hasAssistantText = state.items.some(
        (i) => i.kind === "assistant" && i.text.trim().length > 0,
      );
      if (!hasAssistantText && Array.isArray(ev.output)) {
        const fromOutput = projectHistory(ev.output);
        for (const item of fromOutput.items) {
          if (item.kind === "assistant" && item.text.trim())
            state.items.push(item);
        }
      }
      if (ev.error) {
        if (typeof ev.error === "string") state.error = ev.error;
        else if (typeof ev.error === "object")
          state.error = String((ev.error as any).message || JSON.stringify(ev.error));
      }
      if (status === "cancelled") state.error = "已停止";
    }
    if (Array.isArray(ev.output) && status === "completed") {
      // Attach any final tool outputs that were not delivered separately.
      for (const out of ev.output) {
        applyStreamEvent(state, out);
      }
    }
    return;
  }

  if (ev.object === "message") {
    const msgId = String(ev.id || `msg-${Date.now()}`);
    const type = String(ev.type || "message");
    const role = String(ev.role || "");
    const status = String(ev.status || "in_progress");
    const blocks = blocksOf(ev.content);
    const text = textOfContent(ev.content);

    if (role === "user") return;

    if (TOOL_CALL_TYPES.has(type)) {
      state.messageKinds[msgId] = "tool";
      const tool = toolForMessage(state, msgId);
      tool.status = status;
      for (const b of blocks) {
        const data = b && typeof b === "object" ? b.data : null;
        if (data && typeof data === "object") {
          if (data.name) tool.name = String(data.name);
          if (data.arguments !== undefined) tool.args = String(data.arguments);
          if (data.call_id) tool.callId = String(data.call_id);
        }
      }
      return;
    }

    if (TOOL_OUTPUT_TYPES.has(type) || role === "tool") {
      for (const b of blocks) {
        const data = b && typeof b === "object" ? b.data : null;
        if (data && typeof data === "object") {
          const callId = data.call_id ? String(data.call_id) : undefined;
          let tool = callId ? toolByCallId(state, callId) : undefined;
          if (!tool) {
            tool = toolForMessage(state, msgId);
            if (callId) tool.callId = callId;
          }
          if (data.name) tool.name = String(data.name);
          if (data.output !== undefined) tool.output = String(data.output ?? "");
          tool.status = "completed";
        }
      }
      if (!blocks.length) {
        const tool = toolForMessage(state, msgId);
        tool.output = text || tool.output;
        tool.status = "completed";
      }
      return;
    }

    if (
      REASONING_TYPES.has(type) ||
      blocks.some((b) => b && typeof b === "object" && REASONING_TYPES.has(String(b.type || "")))
    ) {
      state.messageKinds[msgId] = "reasoning";
      const existing = findItem(state, msgId);
      if (existing && existing.kind === "assistant") {
        // A terminal response re-emits completed reasoning messages; never
        // copy that text into the visible answer body.
        // If content deltas arrived before the message-typed reasoning event,
        // they were provisionally stored as answer text; move them into the
        // collapsed reasoning bucket instead of exposing them in the body.
        if (existing.text) {
          if (!existing.reasoning.trim()) existing.reasoning = existing.text;
          existing.text = "";
        }
        if (text && !existing.reasoning.trim()) existing.reasoning = text;
        existing.status = status;
      } else {
        state.items.push({
          kind: "assistant",
          id: msgId,
          msgId,
          text: "",
          reasoning: text,
          status,
          ts: Date.now(),
        });
      }
      return;
    }

    // plain assistant message or progress/result card
    state.messageKinds[msgId] = "message";
    let item = findItem(state, msgId);
    if (!item || item.kind !== "assistant") {
      item = {
        kind: "assistant",
        id: msgId,
        msgId,
        text: "",
        reasoning: "",
        status,
        ts: Date.now(),
      };
      state.items.push(item);
    }
    const assistant = item as AssistantItem;
    if (text) assistant.text = text;
    assistant.status = status;
    if (status === "completed" || status === "failed" || status === "cancelled") {
      assistant.ts = Date.now();
    }
    for (const b of blocks) {
      const data = b && typeof b === "object" ? b.data : null;
      if (data && typeof data === "object" && (data.name || data.call_id)) {
        const toolId = `${msgId}:tool`;
        const tool = toolForMessage(state, toolId);
        if (data.name) tool.name = String(data.name);
        if (data.arguments !== undefined) tool.args = String(data.arguments);
        if (data.call_id) tool.callId = String(data.call_id);
      }
    }
    return;
  }

  if (ev.object === "content") {
    const msgId = String(ev.msg_id || "");
    if (!msgId) return;
    const kind = REASONING_TYPES.has(String(ev.type || ""))
      ? "reasoning"
      : state.messageKinds[msgId] || "message";
    if (kind === "reasoning") {
      const item = findItem(state, msgId) as AssistantItem | undefined;
      if (item && item.kind === "assistant") {
        item.reasoning = ev.delta === false && ev.text !== undefined
          ? String(ev.text)
          : item.reasoning + String(ev.text ?? "");
      }
      return;
    }
    if (kind === "tool" || ev.type === "data") {
      const tool = toolForMessage(state, msgId);
      if (ev.type === "data" && ev.data && typeof ev.data === "object") {
        const data = ev.data as Record<string, unknown>;
        if (data.name) tool.name = String(data.name);
        if (data.arguments !== undefined) tool.args = String(data.arguments);
        if (data.call_id) tool.callId = String(data.call_id);
      } else if (ev.type === "text" && ev.text) {
        tool.args += String(ev.text);
      }
      return;
    }
    if (ev.type === "text") {
      let item = findItem(state, msgId) as AssistantItem | undefined;
      if (!item || item.kind !== "assistant") {
        item = {
          kind: "assistant",
          id: msgId,
          msgId,
          text: "",
          reasoning: "",
          status: "in_progress",
          ts: Date.now(),
        };
        state.items.push(item);
      }
      item.text = ev.delta === false && ev.text !== undefined
        ? String(ev.text)
        : item.text + String(ev.text ?? "");
    }
    return;
  }

  // Direct error envelopes
  if (typeof ev.error === "string" && !ev.object) {
    state.error = ev.error;
  }
}

/* ---------------------------------------------------------------- helpers */

export function lastAssistantText(items: ChatItem[]): string {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const it = items[i];
    if (it.kind === "assistant" && it.text.trim()) return it.text;
  }
  return "";
}

export function collectTools(items: ChatItem[]): ToolCallItem[] {
  return items.filter((i): i is ToolCallItem => i.kind === "tool");
}
