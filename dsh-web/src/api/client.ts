/**
 * QwenPaw HTTP client for the dsh-style web frontend.
 *
 * Works at the origin root and under a QWENPAW_BASE_PATH deployment prefix:
 * the backend injects `<meta name="qwenpaw-base-path">` (see
 * src/qwenpaw/app/base_path.py) and windows.__qpBase as a legacy fallback.
 */

const TOKEN_KEY = "qwenpaw_auth_token";
const AGENT_KEY = ["qp", "active", "agent"].join(".");

declare global {
  interface Window {
    __qpBase?: string;
  }
}

export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

/* --------------------------------------------------------- unauthorized */

let lastUnauthorizedAt = 0;

/**
 * Fire the shell-level "session expired" event for a failed response.
 * Callers may pass every non-OK response; the helper filters to 401 and
 * collapses bursts (multiple parallel requests failing at once) so the
 * login screen is triggered once instead of once per failing request.
 * Other status codes are ignored — existing error handling is untouched.
 */
export function notifyUnauthorized(response: Response): void {
  if (response.status !== 401 || typeof window === "undefined") return;
  const now = Date.now();
  if (now - lastUnauthorizedAt < 2000) return;
  lastUnauthorizedAt = now;
  // Let the shell present the login screen instead of leaving stale errors.
  window.dispatchEvent(new CustomEvent("qwenpaw:unauthorized"));
}

export function getBasePath(): string {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="qwenpaw-base-path"]',
  );
  const metaValue = meta?.content?.trim();
  const base =
    metaValue || (typeof window !== "undefined" ? window.__qpBase : "") || "";
  if (!base || base === "/") return "";
  return base.replace(/\/+$/, "");
}

export function getApiToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setApiToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore storage failures */
  }
}

export function getActiveAgentId(): string | null {
  try {
    return localStorage.getItem(AGENT_KEY) || null;
  } catch {
    return null;
  }
}

export function setActiveAgentId(id: string | null): void {
  try {
    if (id) localStorage.setItem(AGENT_KEY, id);
    else localStorage.removeItem(AGENT_KEY);
  } catch {
    /* ignore */
  }
}

export function apiUrl(path: string): string {
  const base = getBasePath();
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${base}${p.startsWith("/api") ? "" : "/api"}${p}`;
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = getApiToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const agentId = getActiveAgentId();
  if (agentId) headers["X-Agent-Id"] = agentId;
  return headers;
}

export interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  rawBody?: BodyInit;
  /** Skip JSON parsing and return the Response. */
  raw?: boolean;
  /** In-memory GET cache TTL in ms (any mutating request clears the cache). */
  cacheTtl?: number;
}

/* ------------------------------------------------------------------ cache */

interface CacheEntry {
  expires: number;
  data: unknown;
}

const getCache = new Map<string, CacheEntry>();

/** Drop all cached GET responses (called automatically after mutations). */
export function clearApiCache(prefix?: string): void {
  if (!prefix) {
    getCache.clear();
    return;
  }
  for (const key of [...getCache.keys()]) {
    if (key.includes(prefix)) getCache.delete(key);
  }
}

export async function request<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { body, rawBody, raw, headers: extraHeaders, cacheTtl, ...rest } = options;
  const method = (rest.method || "GET").toUpperCase();
  const cacheKey =
    method === "GET" && cacheTtl && cacheTtl > 0
      ? `${apiUrl(path)}|${getActiveAgentId() || ""}`
      : null;
  if (cacheKey) {
    const hit = getCache.get(cacheKey);
    if (hit && hit.expires > Date.now()) return hit.data as T;
    if (hit) getCache.delete(cacheKey);
  }
  if (method !== "GET" && !rest.signal) clearApiCache();
  const headers = authHeaders({
    Accept: "application/json",
    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...((extraHeaders as Record<string, string>) || {}),
  });
  let response: Response;
  // Default timeouts: GET keeps 45s; non-GET, non-streaming requests get 30s.
  // Streaming (raw) responses and caller-provided signals are left untouched.
  const timeoutMs =
    !rest.signal &&
    !raw &&
    typeof AbortSignal !== "undefined" &&
    "timeout" in AbortSignal
      ? method === "GET"
        ? 45000
        : 30000
      : 0;
  const timeoutSignal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
  try {
    response = await fetch(apiUrl(path), {
      ...rest,
      headers,
      signal: rest.signal || timeoutSignal,
      body:
        rawBody !== undefined
          ? rawBody
          : body !== undefined
            ? JSON.stringify(body)
            : undefined,
    });
  } catch (err) {
    if (rest.signal?.aborted) throw err;
    throw new ApiError(0, `网络错误：${(err as Error).message}`);
  }
  if (raw) return response as unknown as T;
  const text = await response.text();
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  notifyUnauthorized(response);
  if (!response.ok) {
    if (cacheKey) getCache.delete(cacheKey);
    let message = `HTTP ${response.status}`;
    if (parsed && typeof parsed === "object") {
      const detail = (parsed as { detail?: unknown }).detail;
      if (typeof detail === "string") message = detail;
      else if (detail && typeof detail === "object") {
        const d = detail as { message?: string; msg?: string };
        if (typeof d.message === "string") message = d.message;
        else if (typeof d.msg === "string") message = d.msg;
        else message = JSON.stringify(detail);
      } else if (typeof (parsed as { error?: unknown }).error === "string") {
        message = (parsed as { error: string }).error;
      }
    } else if (typeof parsed === "string" && parsed.trim()) {
      message = parsed.slice(0, 300);
    }
    throw new ApiError(response.status, message, parsed);
  }
  if (cacheKey) getCache.set(cacheKey, { expires: Date.now() + cacheTtl!, data: parsed });
  return parsed as T;
}

/** Parse an SSE response body, emitting each JSON `data:` payload. */
export async function readSse(
  response: Response,
  onEvent: (payload: any) => void,
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";

  const emitBlock = (block: string) => {
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (!rawLine.startsWith("data:")) continue;
      dataLines.push(rawLine.slice(5).replace(/^ /, ""));
    }
    if (!dataLines.length) return;
    const data = dataLines.join("\n").trim();
    if (!data || data === "[DONE]") return;
    try {
      onEvent(JSON.parse(data));
    } catch {
      onEvent({ type: "raw", text: data });
    }
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Normalize CRLF once per chunk so blank-line framing works for both.
      let sep: number;
      while ((sep = buffer.search(/\r?\n\r?\n/)) !== -1) {
        const match = buffer.slice(sep).match(/^\r?\n\r?\n/)![0];
        emitBlock(buffer.slice(0, sep));
        buffer = buffer.slice(sep + match.length);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) emitBlock(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}
