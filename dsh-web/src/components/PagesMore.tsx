import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PageKey } from "./Sidebar";
import { apiUrl, authHeaders, getApiToken, request, setApiToken } from "../api/client";
import { qp } from "../api/qwenpaw";
import { formatBytes, formatTime } from "../lib/format";
import { backupDisplayName, backupPhaseLabel, backupStatusLabel } from "../lib/labels";
import { uid } from "../lib/uuid";
import { PageHeader, Toggle, requestJson, useLoad } from "./Pages";
import {
  IconRefresh,
  IconTrash,
  IconPlay,
  IconX,
  IconCheck,
  IconTerminal,
  IconChevronDown,
  IconChevronRight,
} from "./Icons";

function errorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (/terminal requires authentication/i.test(text)) {
    return "终端功能需要开启访问认证（QWENPAW_AUTH_ENABLED）后才能使用";
  }
  return text;
}

/* ================================================================ terminal */

export function TerminalPage({ chatId }: { chatId: string | null }) {
  const groupRef = useRef<string>(chatId || uid());
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<any>(null);
  const fitRef = useRef<any>(null);
  const activeIdRef = useRef<string | null>(null);
  const cursorRef = useRef(0);
  const [terminals, setTerminals] = useState<any[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exited, setExited] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [statusEnabled, setStatusEnabled] = useState<boolean | null>(null);

  const sendRaw = useCallback(async (data: string) => {
    const id = activeIdRef.current;
    if (!id) return;
    try {
      await request(
        `/terminals/${groupRef.current}/${encodeURIComponent(id)}/input`,
        { method: "POST", body: { data } },
      );
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  // Initialise xterm once.
  useEffect(() => {
    let disposed = false;
    let term: any = null;
    let fit: any = null;
    let observer: ResizeObserver | null = null;
    (async () => {
      try {
        const [{ Terminal }, { FitAddon }] = await Promise.all([
          import("@xterm/xterm"),
          import("@xterm/addon-fit"),
          import("@xterm/xterm/css/xterm.css"),
        ]);
        if (disposed || !containerRef.current) return;
        term = new Terminal({
          fontSize: 12.5,
          fontFamily:
            "'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, 'Liberation Mono', Menlo, Courier, monospace",
          cursorBlink: true,
          convertEol: false,
          theme: { background: "#0f1115", foreground: "#e6e6e6", cursor: "#e6e6e6" },
        });
        fit = new FitAddon();
        term.loadAddon(fit);
        term.open(containerRef.current);
        try {
          const helperTextarea = containerRef.current.querySelector("textarea");
          if (helperTextarea) helperTextarea.setAttribute("aria-label", "终端输入");
        } catch {
          /* ignore */
        }
        try {
          fit.fit();
        } catch {
          /* container not measured yet */
        }
        term.onData((data: string) => void sendRaw(data));
        termRef.current = term;
        fitRef.current = fit;
        observer = new ResizeObserver(() => {
          try {
            fit?.fit();
            const id = activeIdRef.current;
            if (id && term?.rows && term?.cols) {
              request(
                `/terminals/${groupRef.current}/${encodeURIComponent(id)}/resize`,
                { method: "POST", body: { rows: term.rows, cols: term.cols } },
              ).catch(() => undefined);
            }
          } catch {
            /* ignore */
          }
        });
        observer.observe(containerRef.current);
      } catch (err) {
        setError(errorText(err));
      }
    })();
    return () => {
      disposed = true;
      observer?.disconnect();
      try {
        term?.dispose();
      } catch {
        /* ignore */
      }
      termRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Esc 键退出全屏。
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  const loadList = useCallback(async () => {
    try {
      const status = await request<{ enabled?: boolean }>("/terminals/status").catch(
        () => null,
      );
      setStatusEnabled(status ? status.enabled !== false : true);
      const list = await request<any[]>(`/terminals/${groupRef.current}`);
      const items = Array.isArray(list) ? list : [];
      setTerminals(items);
      setActiveId((cur) => {
        const ids = new Set(items.map((t: any) => String(t.id || t.terminal_id)));
        if (cur && ids.has(String(cur))) return cur;
        const first = items[0]?.id ?? items[0]?.terminal_id ?? null;
        return first != null ? String(first) : null;
      });
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    groupRef.current = chatId || groupRef.current;
    cursorRef.current = 0;
    void loadList();
  }, [chatId, loadList]);

  useEffect(() => {
    activeIdRef.current = activeId;
    cursorRef.current = 0;
    setExited(false);
    try {
      termRef.current?.reset();
      fitRef.current?.fit();
    } catch {
      /* ignore */
    }
  }, [activeId]);

  async function createTerminal() {
    try {
      const created = await request<any>(`/terminals/${groupRef.current}`, {
        method: "POST",
      });
      const id = created?.id || created?.terminal_id;
      await loadList();
      if (id) setActiveId(id);
    } catch (err) {
      setError(errorText(err));
    }
  }

  useEffect(() => {
    if (!activeId) return;
    let stopped = false;
    const tick = async () => {
      let failures = 0;
      while (!stopped) {
        try {
          const res = await request<{
            data?: string;
            cursor?: number;
            reset?: boolean;
            exited?: boolean;
          }>(
            `/terminals/${groupRef.current}/${encodeURIComponent(activeId)}/output?after=${cursorRef.current}`,
          );
          if (stopped) return;
          failures = 0;
          if (res?.reset) {
            try {
              termRef.current?.reset();
            } catch {
              /* ignore */
            }
          }
          if (res?.data) termRef.current?.write(res.data);
          cursorRef.current =
            typeof res?.cursor === "number" ? res.cursor : cursorRef.current;
          if (res?.exited) {
            setExited(true);
            termRef.current?.write("\r\n\x1b[90m[进程已退出]\x1b[0m\r\n");
            return;
          }
          if (!res?.data) {
            // 无新输出时等待 250ms，避免忙循环打满请求。
            await new Promise((r) => setTimeout(r, 250));
          }
        } catch (err) {
          if (stopped) return;
          setError(errorText(err));
          failures += 1;
          // 失败后等待重试（首次 1000ms，连续失败逐步退避至 10s），不永久停止。
          await new Promise((r) => setTimeout(r, Math.min(1000 * failures, 10000)));
          if (stopped) return;
        }
      }
    };
    void tick();
    return () => {
      stopped = true;
    };
  }, [activeId]);

  async function closeTerminal(id: string) {
    try {
      await request(`/terminals/${groupRef.current}/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (activeId === id) setActiveId(null);
      await loadList();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className={`page ${fullscreen ? "terminal-fullscreen" : ""}`}>
      <PageHeader title="终端" subtitle={`xterm.js 真实 shell · 分组 ${groupRef.current}`}>
        <button className="btn" aria-pressed={fullscreen} onClick={() => setFullscreen((v) => !v)}>
          {fullscreen ? "退出全屏" : "全屏"}
        </button>
        <button className="btn" onClick={() => void loadList()}>
          <IconRefresh size={15} /> 刷新
        </button>
        <button className="btn primary" onClick={() => void createTerminal()}>
          <IconTerminal size={15} /> 新建终端
        </button>
      </PageHeader>
      <div className="page-body" style={{ display: "flex", flexDirection: "column", gap: 10, padding: fullscreen ? 12 : undefined }}>
        {error ? <div className="chat-error">{error}</div> : null}
        {statusEnabled === false ? (
          <div className="muted" style={{ fontSize: 13 }}>
            当前 QwenPaw 未开启认证（QWENPAW_AUTH_ENABLED），终端接口不可用。
          </div>
        ) : null}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {terminals.map((t) => {
            const id = t.id || t.terminal_id;
            return (
              <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <button
                  className={`btn small ${activeId === id ? "primary" : ""}`}
                  onClick={() => {
                    setActiveId(id);
                    request(
                      `/terminals/${groupRef.current}/${encodeURIComponent(id)}/resize`,
                      {
                        method: "POST",
                        body: {
                          rows: termRef.current?.rows || 24,
                          cols: termRef.current?.cols || 80,
                        },
                      },
                    ).catch(() => undefined);
                  }}
                >
                  {t.title || String(id).slice(0, 8)}
                </button>
                <button className="icon-btn" title="关闭终端" onClick={() => void closeTerminal(id)}>
                  <IconX size={13} />
                </button>
              </span>
            );
          })}
          {!terminals.length ? (
            <span className="muted" style={{ fontSize: 13 }}>还没有终端，点击「新建终端」创建一个 shell。</span>
          ) : null}
        </div>
        <div
          ref={containerRef}
          role="log"
          aria-label="终端输出"
          style={{
            flex: 1,
            minHeight: 300,
            padding: 6,
            borderRadius: "var(--dsw-radius-md)",
            background: "#0f1115",
            overflow: "hidden",
          }}
        />
        {exited ? <div className="badge">终端已退出</div> : null}
      </div>
    </div>
  );
}

/* ===================================================================== git */

// 明确的 diff 视图类型：file diff 与 commit diff 走不同接口，不能复用同一个字符串状态。
type DiffView =
  | { kind: "file"; path: string; staged?: boolean }
  | { kind: "commit"; sha: string };

export function GitPage({ chatId }: { chatId: string | null }) {
  const [status, setStatus] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [log, setLog] = useState<any[]>([]);
  const [diff, setDiff] = useState<string>("");
  const [diffView, setDiffView] = useState<DiffView | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checkpoints, setCheckpoints] = useState<any>(null);
  const [cpAuto, setCpAuto] = useState(false);
  const [cpName, setCpName] = useState("");
  const [cpGraph, setCpGraph] = useState<any>(null);
  const [cpMsg, setCpMsg] = useState<string | null>(null);
  const [cpIncludeMemory, setCpIncludeMemory] = useState(true);
  const [cpIncludeFiles, setCpIncludeFiles] = useState(true);
  const [cpFilesFilter, setCpFilesFilter] = useState("");

  const headers = useMemo(
    () => (chatId ? { "X-Chat-Id": chatId } : undefined),
    [chatId],
  );

  const reload = useCallback(async () => {
    setError(null);
    try {
      const st = await request<any>("/workspace/git/status", { headers });
      setStatus(st);
      const br = await request<any[]>("/workspace/git/branches", { headers }).catch(() => []);
      setBranches(Array.isArray(br) ? br : []);
      const lg = await request<any[]>("/workspace/git/log?limit=20", { headers }).catch(() => []);
      setLog(Array.isArray(lg) ? lg : []);
      const cpStatus = await request<any>("/workspace/checkpoints/status").catch(() => null);
      setCheckpoints(cpStatus);
      setCpAuto(!!cpStatus?.auto_enabled);
      const graph = await request<any>("/workspace/checkpoints/graph?limit=100").catch(() => null);
      setCpGraph(graph);
    } catch (err) {
      setError(errorText(err));
    }
  }, [headers]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function viewDiff(view: DiffView) {
    setDiffView(view);
    try {
      const res = await request<{ diff?: string }>(
        view.kind === "file"
          ? `/workspace/git/diff?path=${encodeURIComponent(view.path)}${view.staged ? "&staged=true" : ""}`
          : `/workspace/git/commit-diff?commit_hash=${encodeURIComponent(view.sha)}`,
        { headers },
      );
      setDiff(res?.diff || "");
    } catch (err) {
      setError(errorText(err));
    }
  }

  // 返回是否成功：调用方（如提交按钮）据此决定是否清空输入。
  async function action(path: string, body?: unknown): Promise<boolean> {
    try {
      await request(path, { method: "POST", body: body ?? {}, headers });
      await reload();
      // 仅文件 diff 需要随工作区变化重拉；commit diff 不随 action 变化，保持原视图。
      if (diffView?.kind === "file") {
        try {
          const res = await request<{ diff?: string }>(
            `/workspace/git/diff?path=${encodeURIComponent(diffView.path)}${diffView.staged ? "&staged=true" : ""}`,
            { headers },
          );
          setDiff(res?.diff || "");
        } catch {
          // 文件可能已被丢弃/取消暂存，diff 不再可用
          setDiff("");
        }
      }
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  }

  const changes: any[] = status?.changes || [];

  return (
    <div className="page">
      <PageHeader
        title="Git 与检查点"
        subtitle={status ? `分支 ${status.branch} · ahead ${status.ahead ?? 0} / behind ${status.behind ?? 0}` : "工作区仓库"}
      >
        <button className="btn" onClick={() => void reload()}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {error ? <div className="chat-error">{error}</div> : null}

          <h3 style={{ fontSize: 14, fontWeight: 500, margin: "0 0 8px" }}>变更文件（{changes.length}）</h3>
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {changes.length === 0 ? (
              <div className="empty-state">工作区干净</div>
            ) : (
              changes.map((file) => (
                <div className="list-row" key={`${file.path}-${file.staged}`}>
                  <div className="list-main" style={{ cursor: "pointer" }} onClick={() => void viewDiff({ kind: "file", path: file.path, staged: !!file.staged })}>
                    <div className="list-title">
                      <span className="badge">{file.status || "M"}</span>
                      <span className="name" style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12.5 }}>
                        {file.path}
                      </span>
                      {file.staged ? <span className="badge ok">已暂存</span> : null}
                    </div>
                  </div>
                  <div className="list-side">
                    {file.staged ? (
                      <button className="btn small" onClick={() => void action("/workspace/git/unstage", { paths: [file.path] })}>
                        取消暂存
                      </button>
                    ) : (
                      <>
                        <button className="btn small" onClick={() => void action("/workspace/git/stage", { paths: [file.path] })}>
                          暂存
                        </button>
                        <button
                          className="btn small danger"
                          onClick={() => {
                            if (!window.confirm("确认丢弃该文件的未提交修改？此操作不可撤销")) return;
                            void action("/workspace/git/discard", { paths: [file.path] });
                          }}
                        >
                          丢弃
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div style={{ display: "flex", gap: 8, margin: "10px 0 0" }}>
            <input
              className="input"
              placeholder="提交信息"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <button
              className="btn primary"
              disabled={!message.trim() || !changes.some((c) => c.staged)}
              onClick={() => {
                // action 失败时不清空提交信息，保留用户输入
                void action("/workspace/git/commit", { message }).then((ok) => {
                  if (ok) setMessage("");
                });
              }}
            >
              提交已暂存
            </button>
          </div>

          {diffView ? (
            <div className="card" style={{ marginTop: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}>
                  {diffView.kind === "commit" ? `commit ${diffView.sha.slice(0, 8)}` : diffView.path}
                </span>
                <div style={{ flex: 1 }} />
                <button
                  className="icon-btn"
                  onClick={() => {
                    setDiffView(null);
                    setDiff("");
                  }}
                >
                  <IconX size={14} />
                </button>
              </div>
              <pre style={{ margin: 0, maxHeight: 340, overflow: "auto", fontFamily: "var(--ds-font-family-code)", fontSize: 12, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
                {diff || "（无 diff）"}
              </pre>
            </div>
          ) : null}

          <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>分支（{branches.length}）</h3>
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {branches.length === 0 ? <div className="empty-state">暂无分支信息</div> : null}
            {branches.map((b) => (
              <div className="list-row" key={b.name}>
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{b.name}</span>
                    {b.current ? <span className="badge ok">当前</span> : null}
                    {b.remote ? <span className="badge">remote</span> : null}
                  </div>
                </div>
                <div className="list-side">
                  {!b.current ? (
                    <button className="btn small" onClick={() => void action("/workspace/git/checkout", { branch: b.name })}>
                      切换
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>最近提交</h3>
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {log.length === 0 ? <div className="empty-state">暂无提交</div> : null}
            {log.map((c) => (
              <div className="list-row" key={c.hash}>
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{c.message}</span>
                  </div>
                  <div className="list-meta">
                    {String(c.hash || "").slice(0, 8)} · {c.author} · {formatTime(c.date)}
                  </div>
                </div>
                <div className="list-side">
                  <button
                    className="btn small ghost"
                    onClick={() => void viewDiff({ kind: "commit", sha: String(c.hash) })}
                  >
                    查看
                  </button>
                </div>
              </div>
            ))}
          </div>

          <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>检查点（Checkpoints）</h3>
          <div className="card">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 13 }}>自动快照</span>
              <Toggle
                on={cpAuto}
                onChange={(next) => {
                  request("/workspace/checkpoints/auto", { method: "PATCH", body: { enabled: next } })
                    .then(() => setCpAuto(next))
                    .catch((err) => setError(errorText(err)));
                }}
              />
              <span className="muted" style={{ fontSize: 12 }}>
                {checkpoints?.has_checkpoints ? "已有检查点" : "暂无检查点"}
              </span>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <input
                className="input"
                placeholder="检查点名称"
                value={cpName}
                onChange={(e) => setCpName(e.target.value)}
              />
              <button
                className="btn"
                disabled={!chatId}
                title={chatId ? "" : "请先打开一个会话"}
                onClick={() => {
                  if (!chatId) return;
                  request("/workspace/checkpoints/snapshot", {
                    method: "POST",
                    body: { session_id: chatId, user_id: "default", channel: "console", name: cpName || "manual" },
                  })
                    .then(() => {
                      setCpName("");
                      void reload();
                    })
                    .catch((err) => setError(errorText(err)));
                }}
              >
                创建快照
              </button>
            </div>
            <div style={{ display: "flex", gap: 12, marginTop: 10, flexWrap: "wrap", alignItems: "center", fontSize: 12.5 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <input type="checkbox" checked={cpIncludeMemory} onChange={(e) => setCpIncludeMemory(e.target.checked)} />
                包含记忆
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <input type="checkbox" checked={cpIncludeFiles} onChange={(e) => setCpIncludeFiles(e.target.checked)} />
                包含文件
              </label>
              <input
                className="input"
                style={{ height: 30, fontSize: 12.5, maxWidth: 280 }}
                placeholder="仅恢复指定文件（逗号分隔相对路径，留空=全部）"
                value={cpFilesFilter}
                onChange={(e) => setCpFilesFilter(e.target.value)}
              />
            </div>
            {cpMsg ? <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{cpMsg}</div> : null}
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button
                className="btn small"
                onClick={async () => {
                  try {
                    const res = await request<any>("/workspace/checkpoints/gc/preview", {
                      method: "POST",
                      body: {},
                    });
                    setCpMsg(`GC 预览：${JSON.stringify(res).slice(0, 300)}`);
                  } catch (err) {
                    setCpMsg(`GC 预览失败：${errorText(err)}`);
                  }
                }}
              >
                GC 预览
              </button>
              <button
                className="btn small"
                onClick={async () => {
                  if (!window.confirm("执行检查点 GC？会清理过期快照。")) return;
                  try {
                    const res = await request<any>("/workspace/checkpoints/gc", {
                      method: "POST",
                      body: {},
                    });
                    setCpMsg(`GC 执行：${JSON.stringify(res).slice(0, 300)}`);
                    void reload();
                  } catch (err) {
                    setCpMsg(`GC 失败：${errorText(err)}`);
                  }
                }}
              >
                执行 GC
              </button>
            </div>
            {cpGraph && (cpGraph.nodes || []).length ? (
              <div style={{ marginTop: 12 }}>
                <div className="tool-label">
                  检查点图（{cpGraph.summary?.total ?? (cpGraph.nodes || []).length} 个）
                </div>
                {(cpGraph.nodes || []).slice(0, 30).map((node: any) => (
                  <div className="list-row" key={node.ref || node.commit}>
                    <div className="list-main">
                      <div className="list-title">
                        <span className="badge">{node.kind || "cp"}</span>
                        <span className="name">{node.name || node.subject || node.ref}</span>
                        {node.is_head ? <span className="badge ok">HEAD</span> : null}
                      </div>
                      <div className="list-meta">
                        {node.commit || node.sha} · {formatTime(node.timestamp_ms ? new Date(node.timestamp_ms).toISOString() : "")}
                      </div>
                    </div>
                    <div className="list-side">
                      <button
                        className="btn small ghost"
                        onClick={async () => {
                          try {
                            const res = await request<any>("/workspace/checkpoints/restore/preview", {
                              method: "POST",
                              body: {
                                commit: node.commit || node.sha || node.ref,
                                session_id: chatId || node.session_id || "",
                                user_id: node.user_id || "default",
                                channel: node.channel || "console",
                                include_memory: cpIncludeMemory,
                                include_files: cpIncludeFiles,
                                ...(cpFilesFilter.trim()
                                  ? { files: cpFilesFilter.split(",").map((v) => v.trim()).filter(Boolean) }
                                  : {}),
                              },
                            });
                            setCpMsg(`恢复预览：${JSON.stringify(res).slice(0, 300)}`);
                          } catch (err) {
                            setCpMsg(`恢复预览失败：${errorText(err)}`);
                          }
                        }}
                      >
                        预览恢复
                      </button>
                      <button
                        className="btn small"
                        onClick={async () => {
                          if (!window.confirm(`恢复到检查点 ${node.name || node.commit}？会覆盖当前工作区文件。`)) return;
                          try {
                            await request("/workspace/checkpoints/restore", {
                              method: "POST",
                              body: {
                                commit: node.commit || node.sha || node.ref,
                                session_id: chatId || node.session_id || "",
                                user_id: node.user_id || "default",
                                channel: node.channel || "console",
                                include_memory: cpIncludeMemory,
                                include_files: cpIncludeFiles,
                                ...(cpFilesFilter.trim()
                                  ? { files: cpFilesFilter.split(",").map((v) => v.trim()).filter(Boolean) }
                                  : {}),
                              },
                            });
                            setCpMsg("已恢复检查点");
                            void reload();
                          } catch (err) {
                            setCpMsg(`恢复失败：${errorText(err)}`);
                          }
                        }}
                      >
                        恢复
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ================================================================ channels */

const ZH_LABELS: Record<string, string> = {
  "Enabled": "启用", "Bot Prefix": "机器人前缀", "Show Tool Calls": "显示工具调用",
  "Show Tool Results": "显示工具结果", "Tool Call Max Length": "工具调用最大长度",
  "Tool Result Max Length": "工具结果最大长度", "Show Thinking": "显示思考过程",
  "Dm Policy": "私聊策略", "Group Policy": "群聊策略", "Allow From": "允许来源",
  "Deny Message": "拒绝提示语", "Require Mention": "需要 @ 提及", "No Text Debounce": "关闭文本防抖",
  "Access Control Dm": "私聊访问控制", "Access Control Group": "群聊访问控制",
  "Dm Disabled": "禁用私聊", "Group Disabled": "禁用群聊", "Db Path": "数据库路径",
  "Poll Sec": "轮询间隔（秒）", "Media Dir": "媒体目录", "Max Decoded Size": "最大解码大小",
  "Bot Token": "机器人 Token", "Http Proxy": "HTTP 代理", "Http Proxy Auth": "HTTP 代理认证",
  "Accept Bot Messages": "接受机器人消息", "Streaming Enabled": "流式输出",
  "Client Id": "Client ID", "Client Secret": "Client Secret", "Message Type": "消息类型",
  "Cron Message Type": "定时任务消息类型", "Card Template Id": "卡片模板 ID",
  "Card Template Key": "卡片模板 Key", "Robot Code": "机器人编码", "Card Auto Layout": "卡片自动布局",
  "At Sender On Reply": "回复时 @ 发送者", "Share Session In Group": "群聊共享会话",
  "Endpoint": "接口地址", "App Id": "App ID", "App Secret": "App Secret", "Encrypt Key": "加密密钥",
  "Verification Token": "校验 Token", "Domain": "域名", "Ignore Mention All": "忽略 @所有人",
  "Auto Collapse Thinking": "自动折叠思考过程", "Markdown Enabled": "启用 Markdown",
  "Max Reconnect Attempts": "最大重连次数", "Ack Message": "确认回复", "Base Url": "Base URL",
  "Show Typing": "显示输入状态", "Url": "URL", "Thread Follow Without Mention": "无需 @ 的线程跟随",
  "Host": "主机", "Port": "端口", "Transport": "传输方式", "Clean Session": "清理会话",
  "Qos": "QoS", "Username": "用户名", "Password": "密码", "Subscribe Topic": "订阅主题",
  "Publish Topic": "发布主题", "Tls Enabled": "启用 TLS", "Tls Ca Certs": "TLS CA 证书",
  "Tls Certfile": "TLS 证书文件", "Tls Keyfile": "TLS 密钥文件", "Homeserver": "Homeserver",
  "User Id": "用户 ID", "Access Token": "访问令牌", "Group Allow From": "群组允许来源",
  "Groups": "群组列表", "Encryption": "加密", "Vision Enabled": "视觉能力",
  "History Limit": "历史消息上限", "Device Name": "设备名称", "Sync Timeout Ms": "同步超时（毫秒）",
  "Mention Pill In Body": "正文中使用 @ 提及", "Outbound Structured Mentions": "结构化 @ 提及",
  "Twilio Account Sid": "Twilio Account SID", "Twilio Auth Token": "Twilio Auth Token",
  "Phone Number": "电话号码", "Phone Number Sid": "电话号码 SID", "Tts Provider": "语音合成提供商",
  "Tts Voice": "语音音色", "Stt Provider": "语音识别提供商", "Language": "语言",
  "Welcome Greeting": "欢迎语", "Sip Mode": "SIP 模式", "Sip Host": "SIP 主机",
  "Sip Port": "SIP 端口", "Sip Username": "SIP 用户名", "Sip Password": "SIP 密码",
  "Sip Server": "SIP 服务器", "Sip Transport": "SIP 传输", "Rtp Port Low": "RTP 起始端口",
  "Rtp Port High": "RTP 结束端口", "Dashscope Api Key": "DashScope API Key",
  "Call Timeout": "通话超时", "Livekit Url": "LiveKit URL", "Livekit Api Key": "LiveKit API Key",
  "Livekit Api Secret": "LiveKit API Secret", "Livekit Sip Trunk Id": "LiveKit SIP Trunk ID",
  "Livekit Room Name": "LiveKit 房间名", "Livekit Output Sample Rate": "LiveKit 输出采样率",
  "Max Concurrent Calls": "最大并发通话", "Bot Id": "机器人 ID", "Secret": "密钥",
  "Ws Url": "WebSocket URL", "Welcome Text": "欢迎文本", "Ak": "Access Key", "Sk": "Secret Key",
  "Agent Id": "智能体 ID", "Task Timeout Ms": "任务超时（毫秒）", "Streaming Replies": "流式回复",
  "Api Domain": "API 域名", "Bot Token File": "机器人 Token 文件", "Message Merge Enabled": "消息合并",
  "Message Merge Delay Ms": "消息合并延迟（毫秒）", "App Token": "App Token", "Proxy": "代理",
  "Ws Host": "WS 主机", "Ws Port": "WS 端口", "Media Base64": "媒体使用 Base64",
  "Media Base64 Max Mb": "Base64 最大体积（MB）", "Media Download Max Mb": "媒体下载最大体积（MB）",
  "App ID": "App ID", "App Password": "App Password", "Tenant ID": "Tenant ID",
  "HTTP Host": "HTTP 主机", "HTTP Port": "HTTP 端口", "Console": "控制台", "console": "控制台",
  "open": "开放", "allowlist": "白名单", "pairing": "配对", "mention": "需要 @", "all": "全部",
  "none": "无", "off": "关闭", "on": "开启", "default": "默认", "custom": "自定义",
};

function localized(value: unknown): string {
  let out = "";
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") out = String(value);
  else if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of ["zh-CN", "zh", "en-US", "en"]) {
      if (typeof obj[key] === "string") { out = obj[key] as string; break; }
    }
    if (!out) {
      for (const v of Object.values(obj)) {
        if (typeof v === "string") { out = v; break; }
      }
    }
  }
  return ZH_LABELS[out] || out;
}

const CHANNEL_NAMES_ZH: Record<string, string> = {
  console: "控制台", qq: "QQ", wechat: "微信", dingtalk: "钉钉", feishu: "飞书",
  telegram: "Telegram", discord: "Discord", slack: "Slack", wecom: "企业微信",
  matrix: "Matrix", mattermost: "Mattermost", mqtt: "MQTT", imessage: "iMessage",
  onebot: "OneBot", voice: "语音", sip: "SIP 电话", xiaoyi: "小艺",
  yuanbao: "腾讯元宝", azure_bot: "Azure Bot",
};

function channelNameZh(name: string): string {
  return CHANNEL_NAMES_ZH[name.toLowerCase()] || name;
}

export function ChannelsPage() {
  const { data, loading, error, reload } = useLoad(() =>
    request<Record<string, any>>("/config/channels"),
  );
  const [selected, setSelected] = useState<string>("");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState<string | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  // draft 是否存在未保存修改：为 true 时 reload 不覆盖用户草稿
  const dirtyRef = useRef(false);
  // 上一次同步进 draft 的渠道名，用于区分「首次进入/切换渠道」与「数据刷新」
  const syncedSelectedRef = useRef("");
  const mountedRef = useRef(true);
  // 扫码轮询序号：取消/卸载/切换渠道/重新发起都会使旧循环失效
  const qrSeqRef = useRef(0);
  const [schemas, setSchemas] = useState<Record<string, any>>({});
  const [view, setView] = useState<"form" | "json">("form");
  const [msgOpen, setMsgOpen] = useState(false);
  const [msgChannel, setMsgChannel] = useState("");
  const [msgUser, setMsgUser] = useState("");
  const [msgSession, setMsgSession] = useState("");
  const [msgText, setMsgText] = useState("");
  const [msgSending, setMsgSending] = useState(false);
  const [msgResult, setMsgResult] = useState<string | null>(null);

  useEffect(() => {
    request<Record<string, any>>("/config/channels/schemas")
      .then((res) => setSchemas(res || {}))
      .catch(() => setSchemas({}));
  }, []);

  // 组件卸载时使所有在途扫码轮询失效，防止卸载后继续 setState。
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      qrSeqRef.current += 1;
    };
  }, []);

  const fields: any[] = schemas?.[selected]?.config_fields || [];
  const selectedSchema = schemas?.[selected];
  const repairInfo = selectedSchema?.repair;
  const updateInfo = selectedSchema?.update;

  async function refreshSchemas() {
    try {
      const res = await request<Record<string, any>>("/config/channels/schemas");
      setSchemas(res || {});
    } catch {
      /* ignore */
    }
  }

  async function applyChannelRepair() {
    if (!repairInfo) return;
    setBusy(true);
    try {
      if (repairInfo.action === "install") {
        if (!repairInfo.source) throw new Error("缺少插件安装源");
        await request("/plugins/install", { method: "POST", body: { source: repairInfo.source, force: false } });
      } else if (repairInfo.action === "repair") {
        await request(`/plugins/${encodeURIComponent(repairInfo.plugin_id)}/repair-dependencies`, { method: "POST" });
      } else {
        await request(`/plugins/${encodeURIComponent(repairInfo.plugin_id)}/enabled`, {
          method: "POST",
          body: { enabled: true },
        });
      }
      setMessage(`渠道插件 ${repairInfo.plugin_id} 已${repairInfo.action === "install" ? "安装" : repairInfo.action === "repair" ? "修复" : "启用"}`);
      await refreshSchemas();
      reload();
    } catch (err) {
      setMessage(`修复失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function applyChannelUpdate() {
    if (!updateInfo) return;
    setBusy(true);
    try {
      await request("/plugins/install", { method: "POST", body: { source: updateInfo.source, force: true } });
      setMessage(`渠道插件已更新到 ${updateInfo.version}`);
      await refreshSchemas();
      reload();
    } catch (err) {
      setMessage(`更新失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }
  const parsedDraft = useMemo<Record<string, any>>(() => {
    try {
      const obj = JSON.parse(draft);
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  }, [draft]);

  // 记录 draft 解析错误：解析失败时禁止表单以空对象覆盖原始 JSON。
  const draftParseError = useMemo(() => {
    try {
      JSON.parse(draft);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }, [draft]);

  function setField(name: string, value: unknown) {
    if (draftParseError !== null) {
      setMessage("当前 JSON 无法解析，请先在 JSON 视图修正后再使用表单");
      return;
    }
    const next = { ...parsedDraft, [name]: value };
    setDraft(JSON.stringify(next, null, 2));
    dirtyRef.current = true;
  }

  async function startQr() {
    if (!selected) return;
    // 递增序号，使仍在跑的旧轮询循环失效，避免重复启动多个循环
    const seq = ++qrSeqRef.current;
    setBusy(true);
    setQrStatus("正在获取二维码…");
    try {
      const res = await request<any>(
        `/config/channels/${encodeURIComponent(selected)}/qrcode`,
      );
      if (seq !== qrSeqRef.current || !mountedRef.current) return;
      const img = res?.qrcode_img || res?.image || null;
      const token = res?.poll_token || res?.token || null;
      setQrImage(img);
      setQrToken(token);
      setQrStatus("等待扫码…");
      if (token) void pollQr(selected, token, seq);
    } catch (err) {
      if (seq === qrSeqRef.current && mountedRef.current) {
        setQrStatus(`获取二维码失败：${errorText(err)}`);
      }
    } finally {
      if (seq === qrSeqRef.current) setBusy(false);
    }
  }

  async function pollQr(name: string, token: string, seq: number) {
    for (let i = 0; i < 30; i += 1) {
      await new Promise((r) => setTimeout(r, 2500));
      // 本循环已被作废（取消/卸载/切换渠道/重新发起）或组件已卸载 → 直接退出
      if (seq !== qrSeqRef.current || !mountedRef.current || selectedRef.current !== name) return;
      try {
        const st = await request<any>(
          `/config/channels/${encodeURIComponent(name)}/qrcode/status?token=${encodeURIComponent(token)}`,
        );
        if (seq !== qrSeqRef.current || !mountedRef.current) return;
        const status = String(st?.status || "");
        const creds = st?.credentials;
        setQrStatus(`状态：${status}${creds && Object.keys(creds).length ? " · 已获取凭据" : ""}`);
        if (["pending", "waiting", "scanned", "scaning", "new"].includes(status.toLowerCase())) continue;
        if (creds && Object.keys(creds).length) {
          let mergedJson: string | null = null;
          let mergedObj: Record<string, any> | null = null;
          try {
            mergedObj = { ...JSON.parse(draftRef.current), ...creds };
            mergedJson = JSON.stringify(mergedObj, null, 2);
          } catch {
            mergedJson = null;
          }
          if (mergedJson) {
            setDraft(mergedJson);
            // 扫码合并属于程序化更新，同样视为未保存草稿
            dirtyRef.current = true;
          }
          if (mergedJson && window.confirm("扫码成功，是否立即保存该渠道配置？")) {
            try {
              await request(`/config/channels/${encodeURIComponent(name)}`, {
                method: "PUT",
                body: mergedObj,
              });
              setMessage("扫码成功，已保存配置");
              dirtyRef.current = false;
              reload();
            } catch (err) {
              setMessage(`扫码成功但保存失败：${errorText(err)}`);
            }
          } else if (mergedJson) {
            setMessage("扫码成功，凭据已合并到配置，请点击保存");
          }
        }
        break;
      } catch (err) {
        if (seq !== qrSeqRef.current || !mountedRef.current) return;
        setQrStatus(`查询失败：${errorText(err)}`);
        break;
      }
    }
  }

  async function cancelQr() {
    // 递增序号使在途轮询循环失效，避免取消后继续 setQrStatus
    qrSeqRef.current += 1;
    try {
      if (selected && qrToken) {
        await request(
          `/config/channels/${encodeURIComponent(selected)}/qrcode?token=${encodeURIComponent(qrToken)}`,
          { method: "DELETE" },
        );
      }
    } catch {
      /* ignore */
    }
    setQrImage(null);
    setQrToken(null);
    setQrStatus(null);
  }

  const channels = data || {};
  const names = useMemo(() => Object.keys(channels).sort(), [channels]);
  const enabledNames = useMemo(
    () => names.filter((n) => !!channels[n]?.enabled),
    [names, channels],
  );
  const disabledNames = useMemo(
    () => names.filter((n) => !channels[n]?.enabled),
    [names, channels],
  );
  const [showDisabled, setShowDisabled] = useState(false);
  const channelLabel = (name: string) =>
    channelNameZh(name) || localized(schemas?.[name]?.label);

  useEffect(() => {
    if (names.length && (!selected || !names.includes(selected))) {
      setSelected(enabledNames[0] || names[0]);
    }
  }, [names, enabledNames, selected]);

  useEffect(() => {
    if (selected && channels[selected] !== undefined) {
      if (dirtyRef.current && syncedSelectedRef.current === selected) {
        // 数据被刷新但用户有未保存修改 → 保留草稿，仅提示
        setMessage("配置已刷新，当前草稿未覆盖");
      } else {
        // 首次进入该渠道、刚切换渠道、或无未保存修改 → 正常同步
        setDraft(JSON.stringify(channels[selected], null, 2));
        dirtyRef.current = false;
      }
      syncedSelectedRef.current = selected;
    }
  }, [selected, channels]);

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const parsed = JSON.parse(draft);
      await request(`/config/channels/${encodeURIComponent(selected)}`, {
        method: "PUT",
        body: parsed,
      });
      setMessage("已保存");
      // 保存成功后草稿即服务端状态，清 dirty 让 reload 回填最新配置
      dirtyRef.current = false;
      reload();
    } catch (err) {
      setMessage(`保存失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function sendProactiveMessage() {
    setMsgResult(null);
    if (!msgChannel || !msgUser.trim() || !msgSession.trim() || !msgText.trim()) {
      setMsgResult("请填写渠道、目标用户 ID、目标会话 ID 与消息内容");
      return;
    }
    setMsgSending(true);
    try {
      const res = await request<{ success?: boolean; message?: string }>("/messages/send", {
        method: "POST",
        body: {
          channel: msgChannel,
          target_user: msgUser.trim(),
          target_session: msgSession.trim(),
          text: msgText,
        },
      });
      if (res?.success === false) {
        setMsgResult(`发送失败：${res.message || "未知错误"}`);
      } else {
        setMsgResult(res?.message ? `已发送：${res.message}` : "已发送");
        setMsgText("");
      }
    } catch (err) {
      setMsgResult(`发送失败：${errorText(err)}`);
    } finally {
      setMsgSending(false);
    }
  }

  async function restart() {
    setBusy(true);
    try {
      await request(`/config/channels/${encodeURIComponent(selected)}/restart`, {
        method: "POST",
      });
      setMessage("已重启");
    } catch (err) {
      setMessage(`重启失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function health() {
    try {
      const res = await request<unknown>(
        `/config/channels/${encodeURIComponent(selected)}/health`,
      );
      setMessage(`健康检查：${JSON.stringify(res)}`);
    } catch (err) {
      setMessage(`健康检查失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="渠道" subtitle="钉钉 / 飞书 / 微信 / Discord / Telegram 等消息渠道配置">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {!loading && names.length === 0 ? <div className="empty-state">没有渠道配置</div> : null}
          <div className="channels-layout">
            <div className="channels-nav">
              {enabledNames.map((name) => (
                <button
                  key={name}
                  className={`channels-nav-item ${selected === name ? "active" : ""}`}
                  onClick={() => {
                    setSelected(name);
                    setMessage(null);
                  }}
                  title={channelLabel(name)}
                >
                  <span className="sb-row-label">{channelLabel(name)}</span>
                  <span className="badge ok">启用</span>
                </button>
              ))}
              {disabledNames.length ? (
                <button
                  className="collapsed-head channels-collapse-head"
                  onClick={() => setShowDisabled((v) => !v)}
                >
                  <span className="chev">{showDisabled ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}</span>
                  <span>未启用（{disabledNames.length}）</span>
                </button>
              ) : null}
              {showDisabled
                ? disabledNames.map((name) => (
                    <button
                      key={name}
                      className={`channels-nav-item ${selected === name ? "active" : ""}`}
                      onClick={() => {
                        setSelected(name);
                        setMessage(null);
                      }}
                      title={channelLabel(name)}
                    >
                      <span className="sb-row-label">{channelLabel(name)}</span>
                      <span className="badge">停用</span>
                    </button>
                  ))
                : null}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              {selected ? (
                <>
                  {repairInfo ? (
                    <div className="card channel-banner">
                      <span className="badge warn">渠道插件需要{repairInfo.action === "install" ? "安装" : repairInfo.action === "repair" ? "修复依赖" : "启用"}：{repairInfo.plugin_id}</span>
                      <button className="btn small primary" disabled={busy} onClick={() => void applyChannelRepair()}>
                        立即处理
                      </button>
                      {selectedSchema?.diagnostic ? <span className="muted" style={{ fontSize: 12 }}>{selectedSchema.diagnostic}</span> : null}
                    </div>
                  ) : null}
                  {updateInfo ? (
                    <div className="card channel-banner">
                      <span className="badge">插件可更新 {updateInfo.installed_version} → {updateInfo.version}</span>
                      <button className="btn small primary" disabled={busy} onClick={() => void applyChannelUpdate()}>
                        更新插件
                      </button>
                    </div>
                  ) : null}
                  <div className="channel-toolbar">
                    <button className="btn primary" disabled={busy} onClick={() => void save()}>
                      <IconCheck size={14} /> 保存
                    </button>
                    <button className="btn" disabled={busy} onClick={() => void restart()}>
                      <IconPlay size={14} /> 重启
                    </button>
                    <button className="btn" disabled={busy} onClick={() => void health()}>
                      健康检查
                    </button>
                    <button className="btn" disabled={busy} onClick={() => void startQr()}>
                      扫码登录
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          const parsed = JSON.parse(draft);
                          const res = await request<any>(
                            `/config/channels/${encodeURIComponent(selected)}/conflict-check`,
                            { method: "POST", body: parsed },
                          );
                          setMessage(`冲突检查：${JSON.stringify(res).slice(0, 240)}`);
                        } catch (err) {
                          setMessage(`冲突检查失败：${errorText(err)}`);
                        }
                      }}
                    >
                      冲突检查
                    </button>
                    <span className="toolbar-spacer" />
                    {fields.length ? (
                      <>
                        <button className={`btn small ${view === "form" ? "primary" : ""}`} onClick={() => setView("form")}>表单</button>
                        <button className={`btn small ${view === "json" ? "primary" : ""}`} onClick={() => setView("json")}>JSON</button>
                      </>
                    ) : null}
                    <button
                      className={`btn small ${msgOpen ? "primary" : ""}`}
                      onClick={() => {
                        setMsgOpen((v) => {
                          const next = !v;
                          if (next) {
                            setMsgChannel((cur) => cur || selected);
                            setMsgResult(null);
                          }
                          return next;
                        });
                      }}
                    >
                      主动发消息
                    </button>
                    {message ? <span className="muted" style={{ fontSize: 12.5 }}>{message}</span> : null}
                  </div>
                  {msgOpen ? (
                    <div className="card" style={{ marginBottom: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                      <div className="card-title" style={{ margin: 0 }}>主动发送消息（/api/messages/send）</div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        通过已配置的渠道向指定用户与会话推送一条文本消息，常用于通知、测试或定时提醒。
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 8 }}>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">渠道</span>
                          <select className="input" style={{ height: 32 }} value={msgChannel || selected} onChange={(e) => setMsgChannel(e.target.value)}>
                            {names.map((name) => (
                              <option key={name} value={name}>{channelLabel(name)}</option>
                            ))}
                          </select>
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">目标用户 ID（target_user）</span>
                          <input className="input" style={{ height: 32 }} value={msgUser} onChange={(e) => setMsgUser(e.target.value)} placeholder="例如 QQ 号或用户 ID" />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">目标会话 ID（target_session）</span>
                          <input className="input" style={{ height: 32 }} value={msgSession} onChange={(e) => setMsgSession(e.target.value)} placeholder="session_id" />
                        </label>
                      </div>
                      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                        <span className="muted">消息内容</span>
                        <textarea
                          className="input"
                          style={{ height: 80, padding: 8, fontSize: 13, resize: "vertical" }}
                          value={msgText}
                          onChange={(e) => setMsgText(e.target.value)}
                          placeholder="输入要发送的文本…"
                        />
                      </label>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <button className="btn primary small" disabled={msgSending} onClick={() => void sendProactiveMessage()}>
                          {msgSending ? "发送中…" : "发送消息"}
                        </button>
                        <button className="btn small" disabled={msgSending} onClick={() => { setMsgOpen(false); setMsgResult(null); }}>收起</button>
                        {msgResult ? <span className="muted" style={{ fontSize: 12.5 }}>{msgResult}</span> : null}
                      </div>
                    </div>
                  ) : null}
                  {qrStatus ? (
                    <div className="card" style={{ marginBottom: 10, display: "flex", gap: 12, alignItems: "center" }}>
                      {qrImage ? (
                        <img
                          src={qrImage.startsWith("data:") || qrImage.startsWith("http") ? qrImage : `data:image/png;base64,${qrImage}`}
                          alt="二维码"
                          style={{ width: 140, height: 140, borderRadius: 8, background: "#fff", objectFit: "contain" }}
                        />
                      ) : null}
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <div style={{ fontSize: 13 }}>扫码登录 · {channelLabel(selected)}</div>
                        <div className="muted" style={{ fontSize: 12.5 }}>{qrStatus}</div>
                        <div>
                          <button className="btn small" onClick={() => void cancelQr()}>取消二维码</button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {view === "form" && fields.length ? (
                    <div className="card channel-form-grid">
                      {draftParseError ? (
                        <div
                          className="chat-error"
                          style={{ gridColumn: "1 / -1", marginBottom: 8, fontSize: 12.5 }}
                        >
                          当前 JSON 无法解析（{draftParseError}），请先切换到「JSON」视图修正后再使用表单。
                        </div>
                      ) : null}
                      {fields.map((field) => {
                        const value = parsedDraft[field.name];
                        return (
                          <label key={field.name} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                            <span className="muted">
                              {localized(field.label) || field.name}
                              {field.required ? " *" : ""}
                            </span>
                            {field.type === "switch" ? (
                              <Toggle
                                on={!!value}
                                onChange={(next) => setField(field.name, next)}
                              />
                            ) : field.type === "select" ? (
                              <select
                                className="input"
                                style={{ height: 32, fontSize: 13 }}
                                value={value ?? ""}
                                onChange={(e) => setField(field.name, e.target.value)}
                              >
                                {(field.options || []).map((opt: any) => (
                                  <option key={localized(opt) || String(opt)} value={localized(opt) || String(opt)}>
                                    {localized(opt) || String(opt)}
                                  </option>
                                ))}
                              </select>
                            ) : field.type === "number" ? (
                              <input
                                className="input"
                                style={{ height: 32, fontSize: 13 }}
                                type="number"
                                value={value ?? ""}
                                onChange={(e) =>
                                  setField(field.name, e.target.value === "" ? null : Number(e.target.value))
                                }
                              />
                            ) : field.type === "json" ? (
                              <textarea
                                className="input"
                                style={{ height: 70, padding: 8, fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}
                                defaultValue={JSON.stringify(value ?? field.default ?? null)}
                                key={`${selected}-${field.name}-${JSON.stringify(value)}`}
                                onBlur={(e) => {
                                  try {
                                    setField(field.name, JSON.parse(e.target.value));
                                  } catch {
                                    setMessage(`${localized(field.label) || field.name} 不是合法 JSON`);
                                  }
                                }}
                              />
                            ) : (
                              <input
                                className="input"
                                style={{ height: 32, fontSize: 13 }}
                                value={Array.isArray(value) ? value.join(",") : value ?? ""}
                                onChange={(e) =>
                                  setField(
                                    field.name,
                                    field.json_type === "array" || Array.isArray(value)
                                      ? e.target.value.split(",").map((v) => v.trim()).filter(Boolean)
                                      : e.target.value,
                                  )
                                }
                              />
                            )}
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <textarea
                      className="input"
                      style={{ height: 420, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12.5, lineHeight: 1.5, resize: "vertical" }}
                      value={draft}
                      spellCheck={false}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        dirtyRef.current = true;
                      }}
                    />
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ========================================================= access control */

interface AclUserRecord {
  remark: string;
  username: string;
}

function aclEntries(raw: any): Array<[string, AclUserRecord]> {
  if (!raw || typeof raw !== "object") return [];
  return Object.entries(raw).map(([userId, info]) => {
    if (typeof info === "string") return [userId, { remark: info, username: "" }];
    const rec = info && typeof info === "object" ? (info as Record<string, any>) : {};
    return [
      userId,
      {
        remark: String(rec.remark || ""),
        username: String(rec.username || ""),
      },
    ];
  });
}

function aclTimestampText(ts: unknown): string {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const ms = n > 1e12 ? n : n * 1000;
  try {
    return formatTime(new Date(ms).toISOString());
  } catch {
    return "";
  }
}

export function AccessControlPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const [acls, channels] = await Promise.all([
      request<Record<string, any>>("/access-control").catch(() => ({})),
      request<Record<string, any>>("/config/channels").catch(() => ({})),
    ]);
    return {
      acls: acls && typeof acls === "object" && !Array.isArray(acls) ? acls : {},
      channels: channels && typeof channels === "object" && !Array.isArray(channels) ? channels : {},
    };
  });
  const acls: Record<string, any> = data?.acls || {};
  const channels: Record<string, any> = data?.channels || {};
  const channelList = useMemo(() => {
    const keys = new Set<string>([...Object.keys(acls), ...Object.keys(channels)]);
    return [...keys].sort((a, b) => {
      const ae = channels[a]?.enabled ? 0 : 1;
      const be = channels[b]?.enabled ? 0 : 1;
      if (ae !== be) return ae - be;
      return a.localeCompare(b);
    });
  }, [acls, channels]);
  const [selected, setSelected] = useState("");
  useEffect(() => {
    if (channelList.length && !channelList.includes(selected)) setSelected(channelList[0]);
  }, [channelList, selected]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addList, setAddList] = useState<"whitelist" | "blacklist">("whitelist");
  const [addForm, setAddForm] = useState({ user_id: "", username: "", remark: "" });
  const [edit, setEdit] = useState<{ list: string; user_id: string; username: string; remark: string } | null>(null);

  const acl = acls[selected] || {};
  const pendingList: any[] = Array.isArray(acl.pending) ? acl.pending : [];
  const whitelist = aclEntries(acl.whitelist);
  const blacklist = aclEntries(acl.blacklist);
  const channelCfg = channels[selected] || {};

  async function runAction(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage(label);
      reload();
    } catch (err) {
      setMessage(`操作失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  function entryFor(userId: string, info?: Partial<AclUserRecord>) {
    return {
      channel: selected,
      user_id: userId,
      username: info?.username || "",
      remark: info?.remark || "",
    };
  }

  async function approvePending(entry: any) {
    await runAction("已批准并加入白名单", async () => {
      await requestJson("/access-control/pending/approve", {
        method: "POST",
        body: { entries: [{ ...entryFor(String(entry.user_id), { username: entry.username, remark: entry.remark }), channel: entry.channel || selected }] },
      });
    });
  }

  async function denyPending(entry: any) {
    await runAction("已拒绝并加入黑名单", async () => {
      await requestJson("/access-control/pending/deny", {
        method: "POST",
        body: { entries: [{ ...entryFor(String(entry.user_id), { username: entry.username, remark: entry.remark }), channel: entry.channel || selected }] },
      });
    });
  }

  async function dismissPending(entry: any) {
    await runAction("已忽略待审批请求", async () => {
      await requestJson("/access-control/pending/dismiss", {
        method: "POST",
        body: { entries: [{ channel: entry.channel || selected, user_id: String(entry.user_id) }] },
      });
    });
  }

  async function addEntry() {
    const userId = addForm.user_id.trim();
    if (!userId) {
      setMessage("请输入用户 ID");
      return;
    }
    await runAction(addList === "whitelist" ? "已加入白名单" : "已加入黑名单", async () => {
      await requestJson(`/access-control/${addList}/add`, {
        method: "POST",
        body: {
          entries: [
            {
              channel: selected,
              user_id: userId,
              username: addForm.username.trim(),
              remark: addForm.remark.trim(),
            },
          ],
        },
      });
      setAddForm({ user_id: "", username: "", remark: "" });
    });
  }

  async function removeEntry(list: "whitelist" | "blacklist", userId: string) {
    if (!window.confirm(`从${list === "whitelist" ? "白名单" : "黑名单"}移除用户 ${userId}？`)) return;
    await runAction("已移除用户", async () => {
      await requestJson(`/access-control/${list}/remove`, {
        method: "POST",
        body: { entries: [{ channel: selected, user_id: userId }] },
      });
      if (edit && edit.list === list && edit.user_id === userId) setEdit(null);
    });
  }

  async function moveEntry(list: "whitelist" | "blacklist", userId: string, info: AclUserRecord) {
    const target = list === "whitelist" ? "blacklist" : "whitelist";
    await runAction(`已移入${target === "whitelist" ? "白名单" : "黑名单"}`, async () => {
      await requestJson(`/access-control/${target}/add`, {
        method: "POST",
        body: { entries: [entryFor(userId, info)] },
      });
      await requestJson(`/access-control/${list}/remove`, {
        method: "POST",
        body: { entries: [{ channel: selected, user_id: userId }] },
      });
      if (edit && edit.user_id === userId) setEdit(null);
    });
  }

  async function saveEdit() {
    if (!edit) return;
    await runAction("已更新用户信息", async () => {
      await requestJson("/access-control/username", {
        method: "POST",
        body: { channel: selected, user_id: edit.user_id, username: edit.username.trim() },
      });
      await requestJson("/access-control/remark", {
        method: "POST",
        body: { channel: selected, user_id: edit.user_id, remark: edit.remark.trim() },
      });
      setEdit(null);
    });
  }

  function renderList(list: "whitelist" | "blacklist", entries: Array<[string, AclUserRecord]>, title: string) {
    return (
      <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
        <div className="card-title" style={{ margin: "6px 0" }}>{title}（{entries.length}）</div>
        {entries.length === 0 ? <div className="muted" style={{ fontSize: 12.5, padding: "6px 0" }}>暂无用户</div> : null}
        {entries.map(([userId, info]) => {
          const editing = edit && edit.list === list && edit.user_id === userId;
          if (editing && edit) {
            return (
              <div className="list-row" key={userId}>
                <div className="list-main" style={{ gap: 6 }}>
                  <input
                    className="input"
                    style={{ height: 30, maxWidth: 240 }}
                    placeholder="用户名（可选）"
                    value={edit.username}
                    onChange={(e) => setEdit({ ...edit, username: e.target.value })}
                  />
                  <input
                    className="input"
                    style={{ height: 30, maxWidth: 300 }}
                    placeholder="备注（可选）"
                    value={edit.remark}
                    onChange={(e) => setEdit({ ...edit, remark: e.target.value })}
                  />
                  <div className="list-meta" style={{ fontFamily: "var(--ds-font-family-code)" }}>用户 ID：{userId}</div>
                </div>
                <div className="list-side">
                  <button className="btn small primary" disabled={busy} onClick={() => void saveEdit()}>保存</button>
                  <button className="btn small" disabled={busy} onClick={() => setEdit(null)}>取消</button>
                </div>
              </div>
            );
          }
          return (
            <div className="list-row" key={userId}>
              <div className="list-main">
                <div className="list-title">
                  <span className="name">{info.username || userId}</span>
                  {info.remark ? <span className="badge">{info.remark}</span> : null}
                </div>
                <div className="list-meta">
                  用户 ID：<span style={{ fontFamily: "var(--ds-font-family-code)" }}>{userId}</span>
                  {info.username ? ` · 用户名：${info.username}` : ""}
                  {info.remark ? ` · 备注：${info.remark}` : ""}
                </div>
              </div>
              <div className="list-side">
                <button
                  className="btn small ghost"
                  disabled={busy}
                  onClick={() => setEdit({ list, user_id: userId, username: info.username, remark: info.remark })}
                >
                  编辑
                </button>
                <button className="btn small ghost" disabled={busy} onClick={() => void moveEntry(list, userId, info)}>
                  移入{list === "whitelist" ? "黑名单" : "白名单"}
                </button>
                <button className="btn small ghost danger" disabled={busy} onClick={() => void removeEntry(list, userId)}>
                  <IconTrash size={13} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title="访问控制" subtitle="渠道用户白名单、黑名单与待审批请求（/api/access-control）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {!loading && channelList.length === 0 ? <div className="empty-state">没有渠道配置</div> : null}
          {channelList.length ? (
            <>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                {channelList.map((name) => {
                  const c = acls[name] || {};
                  const pendingCount = Array.isArray(c.pending) ? c.pending.length : 0;
                  const whiteCount = Object.keys(c.whitelist || {}).length;
                  const blackCount = Object.keys(c.blacklist || {}).length;
                  return (
                    <button
                      key={name}
                      className={`btn small ${selected === name ? "primary" : ""}`}
                      onClick={() => {
                        setSelected(name);
                        setMessage(null);
                        setEdit(null);
                      }}
                    >
                      {channelNameZh(name)}
                      {pendingCount ? ` · 待审批 ${pendingCount}` : ""}
                      {whiteCount ? ` · 白名单 ${whiteCount}` : ""}
                      {blackCount ? ` · 黑名单 ${blackCount}` : ""}
                    </button>
                  );
                })}
              </div>
              <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
                当前渠道：{channelNameZh(selected)} · 私聊访问控制：{channelCfg.access_control_dm ? "已开启" : "未开启"}
                {" · "}群聊访问控制：{channelCfg.access_control_group ? "已开启" : "未开启"}
                {!channelCfg.access_control_dm && !channelCfg.access_control_group
                  ? "（可在「渠道」页的渠道配置中开启 access_control_dm / access_control_group；开启后新用户的消息会进入待审批列表）"
                  : ""}
              </div>

              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "0 0 8px" }}>待审批（{pendingList.length}）</h3>
              <div className="card" style={{ paddingTop: 4, paddingBottom: 4, marginBottom: 12 }}>
                {pendingList.length === 0 ? <div className="muted" style={{ fontSize: 12.5, padding: "6px 0" }}>暂无待审批用户</div> : null}
                {pendingList.map((entry, idx) => {
                  const userId = String(entry.user_id ?? entry.userId ?? "");
                  const key = `${entry.channel || selected}-${userId}-${entry.timestamp ?? idx}`;
                  return (
                    <div className="list-row" key={key}>
                      <div className="list-main">
                        <div className="list-title">
                          <span className="name">{entry.username || userId || "未知用户"}</span>
                          {userId ? <span className="badge" style={{ fontFamily: "var(--ds-font-family-code)" }}>{userId}</span> : null}
                          {entry.remark ? <span className="badge">{entry.remark}</span> : null}
                        </div>
                        <div className="list-desc">{entry.first_message ? `首次消息：${String(entry.first_message).slice(0, 200)}` : "（无消息预览）"}</div>
                        <div className="list-meta">
                          {channelNameZh(entry.channel || selected)}
                          {entry.timestamp ? ` · ${aclTimestampText(entry.timestamp)}` : ""}
                        </div>
                      </div>
                      <div className="list-side">
                        <button className="btn small primary" disabled={busy} onClick={() => void approvePending(entry)}>
                          批准（加入白名单）
                        </button>
                        <button className="btn small" disabled={busy} onClick={() => void denyPending(entry)}>
                          拒绝（加入黑名单）
                        </button>
                        <button className="btn small ghost" disabled={busy} onClick={() => void dismissPending(entry)}>
                          忽略
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "0 0 8px" }}>添加用户到 {channelNameZh(selected)}</h3>
              <div className="card" style={{ marginBottom: 12, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">名单</span>
                  <select
                    className="input"
                    style={{ height: 32, width: 110 }}
                    value={addList}
                    onChange={(e) => setAddList(e.target.value as "whitelist" | "blacklist")}
                  >
                    <option value="whitelist">白名单</option>
                    <option value="blacklist">黑名单</option>
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">用户 ID *</span>
                  <input
                    className="input"
                    style={{ height: 32, width: 180 }}
                    value={addForm.user_id}
                    placeholder="渠道用户 ID"
                    onChange={(e) => setAddForm({ ...addForm, user_id: e.target.value })}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">用户名（可选）</span>
                  <input
                    className="input"
                    style={{ height: 32, width: 150 }}
                    value={addForm.username}
                    placeholder="显示名称"
                    onChange={(e) => setAddForm({ ...addForm, username: e.target.value })}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">备注（可选）</span>
                  <input
                    className="input"
                    style={{ height: 32, width: 180 }}
                    value={addForm.remark}
                    placeholder="备注信息"
                    onChange={(e) => setAddForm({ ...addForm, remark: e.target.value })}
                  />
                </label>
                <button className="btn primary small" disabled={busy} onClick={() => void addEntry()}>添加</button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12 }}>
                {renderList("whitelist", whitelist, "白名单")}
                {renderList("blacklist", blacklist, "黑名单")}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ================================================================== memory */

const MEMORY_SCOPE_ZH: Record<string, string> = {
  all: "全部索引",
  bm25: "关键词（BM25）",
  embedding: "向量嵌入",
  tag: "标签索引",
};

const MEMORY_WORKER_ZH: Record<string, string> = {
  idle: "空闲",
  running: "运行中",
  busy: "忙碌",
  starting: "启动中",
  stopped: "已停止",
  stopping: "停止中",
  error: "异常",
  failed: "失败",
};

const MEMORY_TASK_STATUS_ZH: Record<string, string> = {
  completed: "已完成",
  success: "已完成",
  running: "运行中",
  processing: "处理中",
  queued: "排队中",
  pending: "等待中",
  failed: "失败",
  error: "失败",
  cancelled: "已取消",
  canceled: "已取消",
  skipped: "已跳过",
};

const MEMORY_TRIGGER_ZH: Record<string, string> = {
  new: "新消息触发",
  auto: "自动记忆",
  automatic: "自动记忆",
  manual: "手动触发",
  schedule: "定时触发",
  scheduled: "定时触发",
  cron: "定时触发",
  interval: "周期触发",
};

const MEMORY_COMPONENT_ZH: Record<string, string> = {
  embedding_store: "向量存储",
  file_graph: "文件图谱",
  file_store: "文件存储",
  keyword_index: "关键词索引",
};

// 记忆文件路径安全校验：只允许工作区相对路径。
// 拒绝绝对路径（以 / 或 \ 开头，或 Windows 盘符 C:\ / C:/ 形式），
// 并拒绝任何包含 .. 路径段的路径（防止 ../.. 目录穿越）。
function isSafeMemoryPath(p: string): boolean {
  if (!p) return false;
  if (p.startsWith("/") || p.startsWith("\\")) return false;
  if (/^[A-Za-z]:/.test(p)) return false;
  return !p.split(/[/\\]/).some((seg) => seg === "..");
}

export function MemoryPage({ agentId }: { agentId: string }) {
  const { data, loading, error, reload } = useLoad(async () => {
    const [files, runtime, status] = await Promise.all([
      request<any[]>("/workspace/memory").catch(() => []),
      request<any>(`/agents/${encodeURIComponent(agentId)}/memory/runtime-status`).catch(() => null),
      request<any>(`/agents/${encodeURIComponent(agentId)}/memory/status`).catch(() => null),
    ]);
    return {
      files: Array.isArray(files) ? files : [],
      runtime,
      status,
    };
  }, [agentId]);
  const [selected, setSelected] = useState<string>("");
  const [content, setContent] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [scope, setScope] = useState("all");
  const [busy, setBusy] = useState(false);
  // 打开记忆文件的序号，用于丢弃过期读取结果（切换 agent / 快速切换文件时）。
  const memoryOpenSeqRef = useRef(0);
  const memorySelectedRef = useRef<string>("");
  const files = data?.files || [];
  const runtime = data?.runtime;
  const memStatus = data?.status;

  function memoryFilePath(file: any): string {
    // The API expects the workspace-relative filename; file.path may be absolute.
    // 非法路径（绝对路径 / .. 穿越）一律返回空串，由调用方拦截并提示。
    const p = String(file?.filename || file?.path || "");
    return isSafeMemoryPath(p) ? p : "";
  }

  async function open(file: any) {
    const path = memoryFilePath(file);
    if (!path || !isSafeMemoryPath(path)) {
      setMessage("非法记忆文件路径");
      return;
    }
    const seq = ++memoryOpenSeqRef.current;
    memorySelectedRef.current = path;
    setSelected(path);
    setMessage(null);
    try {
      const res = await request<{ content?: string }>(
        `/workspace/memory/${encodeURIComponent(path)}`,
      );
      // 仅当本次请求仍是最新一次、且当前选中文件仍匹配时才写入内容，过期结果直接丢弃。
      if (seq !== memoryOpenSeqRef.current || memorySelectedRef.current !== path) return;
      setContent(res?.content || "");
    } catch (err) {
      if (seq !== memoryOpenSeqRef.current || memorySelectedRef.current !== path) return;
      setMessage(`读取失败：${errorText(err)}`);
    }
  }

  async function save() {
    if (!selected) return;
    if (!isSafeMemoryPath(selected)) {
      setMessage("非法记忆文件路径");
      return;
    }
    try {
      await request(`/workspace/memory/${encodeURIComponent(selected)}`, {
        method: "PUT",
        body: { content },
      });
      setMessage("已保存");
      reload();
    } catch (err) {
      setMessage(`保存失败：${errorText(err)}`);
    }
  }

  async function reindex() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await request<any>(
        `/agents/${encodeURIComponent(agentId)}/memory/reindex?scope=${encodeURIComponent(scope)}`,
        { method: "POST" },
      );
      const scopeLabel = MEMORY_SCOPE_ZH[scope] || scope;
      const ok = res?.success === true || res?.status === "completed";
      setMessage(
        ok
          ? `重建索引（${scopeLabel}）已完成`
          : `重建索引（${scopeLabel}）失败：status=${String(res?.status ?? "—")}，success=${String(res?.success ?? "—")}`,
      );
      reload();
    } catch (err) {
      setMessage(`重建失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function undoReindex() {
    if (!window.confirm("撤销待处理的嵌入索引重建，恢复到上一次有效的嵌入配置？")) return;
    setBusy(true);
    setMessage(null);
    try {
      await request(`/agents/${encodeURIComponent(agentId)}/memory/reindex/undo`, { method: "POST" });
      setMessage("已撤销待处理的嵌入重建");
      reload();
    } catch (err) {
      setMessage(`撤销失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  const worker = runtime?.worker || {};
  const autoMemory = runtime?.auto_memory || {};
  const tasks: any[] = Array.isArray(runtime?.tasks) ? runtime.tasks : [];
  const components: Record<string, any> = memStatus?.components || {};

  return (
    <div className="page">
      <PageHeader title="记忆" subtitle="ReMe 驱动的本地 Markdown 记忆，可读可编辑">
        <select
          className="input"
          style={{ height: 30, width: 150, fontSize: 12.5 }}
          value={scope}
          title="重建索引范围"
          onChange={(e) => setScope(e.target.value)}
        >
          {Object.entries(MEMORY_SCOPE_ZH).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
        <button className="btn" disabled={busy || !!runtime?.reindexing} onClick={() => void reindex()}>
          重建索引
        </button>
        {runtime?.embedding_reindex_undo_available ? (
          <button className="btn" disabled={busy} onClick={() => void undoReindex()}>
            撤销嵌入重建
          </button>
        ) : null}
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}

          {runtime ? (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title" style={{ marginBottom: 6 }}>记忆引擎状态（/agents/{agentId}/memory/runtime-status）</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
                <span className={`badge ${worker.status === "running" || worker.status === "busy" ? "ok" : worker.status === "error" || worker.status === "failed" ? "err" : ""}`}>
                  工作线程：{MEMORY_WORKER_ZH[String(worker.status || "")] || String(worker.status || "未知")}
                </span>
                <span className="badge">队列 {worker.queue_pending ?? 0}</span>
                <span className="badge">运行中任务 {worker.tasks_running ?? 0}</span>
                <span className={`badge ${autoMemory.enabled ? "ok" : ""}`}>
                  自动记忆：{autoMemory.enabled ? "已开启" : "未开启"}
                  {autoMemory.enabled ? `（间隔 ${autoMemory.interval ?? "—"}）` : ""}
                </span>
                {runtime.reindexing ? <span className="badge warn">索引重建中</span> : null}
                {runtime.embedding_reindex_required ? <span className="badge warn">嵌入索引待重建</span> : null}
                {runtime.embedding_reindex_undo_available ? <span className="badge">可撤销嵌入重建</span> : null}
              </div>
              {runtime.recent?.last_error ? (
                <div className="chat-error" style={{ fontSize: 12, marginBottom: 6 }}>最近错误：{runtime.recent.last_error}</div>
              ) : null}
              {tasks.length ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {tasks.slice(0, 5).map((task) => (
                    <div key={task.task_id || `${task.queued_at}-${task.status}`} style={{ fontSize: 12, lineHeight: 1.5 }}>
                      <span className={`badge ${task.status === "completed" || task.status === "success" ? "ok" : task.status === "failed" || task.status === "error" ? "err" : ""}`}>
                        {MEMORY_TASK_STATUS_ZH[String(task.status || "")] || task.status || "—"}
                      </span>{" "}
                      <span className="muted">
                        {task.task_id || "任务"} · {MEMORY_TRIGGER_ZH[String(task.trigger || "")] || task.trigger || "触发"}
                        {task.message_count !== undefined ? ` · ${task.message_count} 条消息` : ""}
                        {task.finished_at || task.queued_at ? ` · ${formatTime(task.finished_at || task.queued_at)}` : ""}
                      </span>
                      {task.error ? <span className="chat-error"> · {task.error}</span> : null}
                      {task.result ? (
                        <div className="muted" style={{ fontSize: 11.5 }} title={String(task.result)}>
                          {String(task.result).slice(0, 180)}{String(task.result).length > 180 ? "…" : ""}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted" style={{ fontSize: 12 }}>暂无记忆任务记录</div>
              )}
            </div>
          ) : null}

          {memStatus ? (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title" style={{ marginBottom: 6 }}>记忆存储占用（/agents/{agentId}/memory/status）</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                <span className="badge">组件总计 {memStatus.components_total || "—"}</span>
                <span className="badge">进程内存 {memStatus.process_rss || "—"}</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 6 }}>
                {Object.entries(components).map(([comp, value]) => {
                  const entries = (value && typeof value === "object" ? Object.entries(value) : [["", value]]) as Array<[string, any]>;
                  return (
                    <div key={comp} style={{ fontSize: 12 }}>
                      <div className="muted">{MEMORY_COMPONENT_ZH[comp] || comp}</div>
                      {entries.map(([name, info]: [string, any]) => (
                        <div key={name}>
                          {name ? <span className="muted">{name === "default" ? "默认" : name}：</span> : null}
                          {info && typeof info === "object" ? info.human || formatBytes(info.bytes || 0) : String(info ?? "—")}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <div style={{ width: 240, flex: "none", maxHeight: 520, overflow: "auto" }}>
              {files.map((file) => {
                const path = memoryFilePath(file);
                return (
                  <button
                    key={path}
                    className={`sb-row ${selected === path ? "active" : ""}`}
                    onClick={() => void open(file)}
                    title={file.path || path}
                  >
                    <span className="sb-row-label">{file.filename || path}</span>
                    <span className="list-meta">{file.size ? formatBytes(file.size) : ""}</span>
                  </button>
                );
              })}
              {!loading && files.length === 0 ? <div className="empty-state">暂无记忆文件</div> : null}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              {selected ? (
                <>
                  <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                    <button className="btn primary" onClick={() => void save()}>
                      <IconCheck size={14} /> 保存
                    </button>
                    {message ? <span className="muted" style={{ fontSize: 12.5, alignSelf: "center" }}>{message}</span> : null}
                  </div>
                  <textarea
                    className="input"
                    style={{ height: 440, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12.5, lineHeight: 1.55, resize: "vertical" }}
                    value={content}
                    spellCheck={false}
                    onChange={(e) => setContent(e.target.value)}
                  />
                </>
              ) : (
                <div className="empty-state">选择左侧记忆文件查看或编辑</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* =============================================================== heartbeat */

export function HeartbeatPage() {
  const { data, loading, error, reload } = useLoad(() =>
    request<Record<string, any>>("/config/heartbeat"),
  );
  const [draft, setDraft] = useState<Record<string, any>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (data && !ready) {
      setDraft({ ...data });
      setReady(true);
    }
  }, [data, ready]);

  async function save() {
    try {
      await request("/config/heartbeat", { method: "PUT", body: draft });
      setMessage("已保存");
      reload();
    } catch (err) {
      setMessage(`保存失败：${errorText(err)}`);
    }
  }

  async function runNow() {
    try {
      await request("/config/heartbeat/run", { method: "POST" });
      setMessage("已触发一次心跳");
    } catch (err) {
      setMessage(`触发失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="心跳" subtitle="定时自检与摘要（/api/config/heartbeat）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {!loading && data ? (
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 13 }}>启用心跳</span>
                <Toggle
                  on={!!draft.enabled}
                  onChange={(next) => setDraft((d) => ({ ...d, enabled: next }))}
                />
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
<span className="muted">执行间隔（every，如 30m）</span>
                <input
                  className="input"
                  value={String(draft.every ?? "")}
                  onChange={(e) => setDraft((d) => ({ ...d, every: e.target.value }))}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                <span className="muted">投递目标（target，如 main / last）</span>
                <input
                  className="input"
                  value={String(draft.target ?? "")}
                  onChange={(e) => setDraft((d) => ({ ...d, target: e.target.value }))}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                <span className="muted">超时秒数（timeoutSeconds）</span>
                <input
                  className="input"
                  type="number"
                  value={Number(draft.timeoutSeconds ?? 0)}
                  onChange={(e) => setDraft((d) => ({ ...d, timeoutSeconds: Number(e.target.value) }))}
                />
              </label>
              <details>
                <summary className="muted" style={{ cursor: "pointer", fontSize: 12 }}>完整配置 JSON</summary>
                <pre style={{ margin: "6px 0 0", fontSize: 12, fontFamily: "var(--ds-font-family-code)", whiteSpace: "pre-wrap" }}>
                  {JSON.stringify(data, null, 2)}
                </pre>
              </details>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button className="btn primary" onClick={() => void save()}>
                  <IconCheck size={14} /> 保存
                </button>
                <button className="btn" onClick={() => void runNow()}>
                  <IconPlay size={14} /> 立即执行
                </button>
                {message ? <span className="muted" style={{ fontSize: 12.5 }}>{message}</span> : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* =================================================================== modes */

const LOOP_META_ZH: Record<string, { name: string; desc: string }> = {
  default: { name: "默认循环", desc: "标准带安全防护的智能体循环" },
  mission: { name: "任务模式", desc: "持续推进的多步骤长期任务" },
  goal: { name: "目标模式", desc: "设定目标并持续执行直到完成" },
  coding: { name: "编码模式", desc: "面向代码工作区的编码模式" },
  custom: { name: "自定义循环", desc: "自定义 Gate 流程" },
};

const LOOP_DESC_ZH: Record<string, string> = {
  "The standard guarded agent loop.": "标准的受控智能体循环。",
  "Run a persistent multi-step mission.": "运行结构化、可持续的多步任务。",
  "Set a goal and work until it is done.": "持续推进一个具体且可验证的目标。",
};

function loopTitle(loop: any): string {
  const id = String(loop.id || loop.name || "");
  const i18n = loop.name_i18n || null;
  const zh = i18n && (i18n["zh-CN"] || i18n.zh);
  if (zh) return String(zh);
  const known = LOOP_META_ZH[id.split(":")[0]];
  if (known && (loop.name === loop.id || !loop.name)) return known.name;
  if (loop.name && loop.name !== loop.id) {
    return String(loop.name).replace(/ Copy$/, " 副本");
  }
  return known?.name || id || "循环模式";
}

function loopDesc(loop: any): string {
  const id = String(loop.id || loop.name || "");
  const i18n = loop.description_i18n || null;
  const zh = i18n && (i18n["zh-CN"] || i18n.zh);
  if (zh) return String(zh);
  const desc = String(loop.description || "");
  if (LOOP_DESC_ZH[desc]) return LOOP_DESC_ZH[desc];
  const known = LOOP_META_ZH[id.split(":")[0]];
  if (known && (!desc || /^[A-Za-z0-9 .,'-]+$/.test(desc))) return known.desc;
  return desc || known?.desc || "";
}

function loopStateZh(state?: string): string {
  const map: Record<string, string> = {
    idle: "空闲",
    running: "运行中",
    awaiting_user: "等待用户回复",
    starting: "启动中",
  };
  return map[String(state || "")] || String(state || "空闲");
}

function loopErrZh(err: unknown): string {
  const raw = errorText(err);
  const map: Record<string, string> = {
    "Mode ID already exists": "模式 ID 已存在",
    "Slash command exists": "斜杠命令已被占用",
    "Mode name exists": "模式名称已存在",
    "Mode ID cannot change": "模式 ID 不可修改",
    "Custom mode not found": "未找到该自定义模式",
    "Enabled custom modes require an enabled gate": "启用自定义模式至少需要一个启用的 Gate",
    "Gate instance IDs must be unique": "Gate 实例 ID 不能重复",
    "Gate types cannot be repeated": "同一 Gate 类型不能重复启用",
    "At least one token limit is required": "至少需要设置一项 Token 上限",
    "At least one tool call limit is required": "至少需要设置一项工具调用限制",
    "At least one token limit is required.": "至少需要设置一项 Token 上限",
  };
  if (map[raw]) return map[raw];
  if (/^Unknown built-in gate type/i.test(raw)) return `未知的内置 Gate 类型：${raw.replace(/^Unknown built-in gate type:?\s*/i, "")}`;
  if (/both claim exclusive group/i.test(raw)) return "同一互斥组中的 Gate 不能同时启用";
  return raw;
}

const GATE_META_ZH: Record<string, { title: string; description: string; category: string }> = {
  iteration: { title: "迭代次数上限", description: "达到指定循环次数后停止。", category: "限制" },
  doom_loop: { title: "重复检测保护", description: "检测重复的工具调用并切换策略。", category: "安全" },
  token_budget: { title: "Token 用量预算", description: "限制提示词与回复的 Token 用量。", category: "限制" },
  timeout: { title: "循环时长上限", description: "超过指定时长后，在下一个循环边界停止。", category: "限制" },
  tool_call_budget: { title: "工具调用预算", description: "限制总调用次数与单个工具的调用次数。", category: "限制" },
  qualitative_rubric: { title: "定性完成度检查", description: "用自然语言标准检查不含工具调用的文本回复。", category: "质量" },
  completion_rubric: { title: "完成信号检查", description: "检查不含工具调用的文本回复中是否出现完成信号。", category: "质量" },
};

const GATE_CATEGORY_ZH: Record<string, string> = {
  limits: "限制",
  safety: "安全",
  quality: "质量",
  budget: "预算",
  cost: "成本",
};

const GATE_PARAM_ZH: Record<string, string> = {
  max_iterations: "最大迭代次数",
  window_size: "检测窗口大小",
  similarity_threshold: "相似度阈值",
  stages: "升级阶段",
  max_total_tokens: "总 Token 上限",
  max_prompt_tokens: "输入 Token 上限",
  max_completion_tokens: "输出 Token 上限",
  max_seconds: "最大时长（秒）",
  max_calls: "最大调用次数",
  per_tool: "按工具限制",
  use_decision_model: "使用决策模型",
  rubric: "评估标准",
  max_evaluations: "最大评估次数",
  prompt: "检查提示词",
  completion_signal: "完成信号",
  after: "连续重复次数",
  action: "触发动作",
};

interface GateDraft {
  id: string;
  type: string;
  enabled: boolean;
  params: Record<string, any>;
}

interface CustomModeDraft {
  id: string;
  name: string;
  description: string;
  slash_command: string;
  enabled: boolean;
  gates: GateDraft[];
}

function gateTitle(gate: any): string {
  return GATE_META_ZH[String(gate?.type || "")]?.title || String(gate?.title || gate?.type || "Gate");
}

function gateDesc(gate: any): string {
  return GATE_META_ZH[String(gate?.type || "")]?.description || String(gate?.description || "");
}

function gateCategoryZh(gate: any): string {
  const type = String(gate?.type || "");
  if (GATE_META_ZH[type]?.category) return GATE_META_ZH[type].category;
  return GATE_CATEGORY_ZH[String(gate?.category || "")] || String(gate?.category || "");
}

function gateParamTypes(prop: any): string[] {
  if (Array.isArray(prop?.anyOf)) {
    return prop.anyOf.map((x: any) => String(x?.type || "")).filter((t: string) => t && t !== "null");
  }
  if (Array.isArray(prop?.oneOf)) {
    return prop.oneOf.map((x: any) => String(x?.type || "")).filter((t: string) => t && t !== "null");
  }
  if (Array.isArray(prop?.type)) return prop.type.filter((t: string) => t !== "null");
  return prop?.type ? [String(prop.type)] : ["string"];
}

const GATE_DEFAULT_TEXT_ZH: Record<string, string> = {
  "Verify the task before stopping. Continue if work remains.":
    "在停止前验证任务；如果仍有未完成的工作就继续。",
  "Treat the task as complete only when every explicit user requirement has been addressed. If any requirement remains, the task is incomplete and work must continue until it is addressed.":
    "只有当所有明确的用户需求都已处理完毕时，才将任务视为完成；如果仍有需求未满足，则任务尚未完成，必须继续处理直到满足为止。",
};

function defaultParamsForGate(gate: any): Record<string, any> {
  const out: Record<string, any> = {};
  const props = gate?.schema?.properties || {};
  for (const [key, prop] of Object.entries<any>(props)) {
    if (Object.prototype.hasOwnProperty.call(prop || {}, "default")) {
      const val = prop.default;
      if (val !== null && val !== undefined) {
        out[key] =
          typeof val === "string"
            ? GATE_DEFAULT_TEXT_ZH[val] || val
            : typeof val === "object"
              ? JSON.parse(JSON.stringify(val))
              : val;
      }
    }
  }
  if (gate?.type === "doom_loop" && !out.stages) {
    out.stages = [
      { after: 3, action: "modify_prompt", prompt: "改变策略，不要重复相同的操作。" },
      { after: 5, action: "stop", prompt: "重复操作没有取得进展，已停止。" },
    ];
  }
  return out;
}

export function ModesPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const [advisor, coding, loops, loopsStatus, custom, gates] = await Promise.all([
      request<any>("/advisor-mode").catch(() => null),
      request<any>("/coding-mode").catch(() => null),
      request<any[]>("/loops").catch(() => []),
      request<any>("/loops/status").catch(() => null),
      request<any[]>("/loops/custom").catch(() => []),
      request<any[]>("/loops/gates/catalog").catch(() => []),
    ]);
    return {
      advisor,
      coding,
      loops: Array.isArray(loops) ? loops : [],
      loopsStatus,
      custom: Array.isArray(custom) ? custom : [],
      gates: Array.isArray(gates) ? gates : [],
    };
  });
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editor, setEditor] = useState<{ mode: "new" | "edit"; originalId: string; draft: CustomModeDraft } | null>(null);
  const [addGateType, setAddGateType] = useState("");

  async function updateAdvisor(patch: Record<string, unknown>) {
    try {
      await request("/advisor-mode", { method: "POST", body: patch });
      setMessage("顾问模式已更新");
      reload();
    } catch (err) {
      setMessage(`更新失败：${errorText(err)}`);
    }
  }

  async function toggleCoding(enabled: boolean) {
    try {
      await request("/coding-mode", { method: "POST", body: { enabled } });
      setMessage(enabled ? "编码模式已开启" : "编码模式已关闭");
      reload();
    } catch (err) {
      setMessage(`更新失败：${errorText(err)}`);
    }
  }

  const advisor = data?.advisor;
  const coding = data?.coding;
  const loops: any[] = data?.loops || [];
  const customModes: any[] = data?.custom || [];
  const gatesCatalog: any[] = data?.gates || [];
  const displayLoops = useMemo(() => {
    // Custom modes come from /loops/custom (authoritative config) so edits and
    // deletions show immediately even while the backend workspace is reloading;
    // the /loops catalog can briefly lag behind scheduled agent reloads.
    const list = loops.filter(
      (l) => l.source !== "custom" && !String(l.id || "").startsWith("custom:"),
    );
    for (const cfg of customModes) {
      list.push({
        id: `custom:${cfg.id}`,
        name: cfg.name,
        slash_command: cfg.slash_command,
        description: cfg.description,
        source: "custom",
        enabled: cfg.enabled,
        gate_count: Array.isArray(cfg.gates) ? cfg.gates.length : 0,
      });
    }
    return list;
  }, [loops, customModes]);
  const gateMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const g of gatesCatalog) m.set(String(g.type), g);
    return m;
  }, [gatesCatalog]);

  function customModeForLoop(loop: any): any | null {
    const rawId = String(loop?.id || "");
    const modeId = rawId.startsWith("custom:") ? rawId.slice(7) : rawId;
    return customModes.find((m) => String(m.id) === modeId) || null;
  }

  function openNewEditor() {
    setEditor({
      mode: "new",
      originalId: "",
      draft: { id: "", name: "", description: "", slash_command: "", enabled: true, gates: [] },
    });
    setAddGateType("");
    setMessage(null);
  }

  function openEditEditor(loop: any) {
    const cfg = customModeForLoop(loop);
    if (!cfg) {
      setMessage("未找到该自定义模式的配置");
      return;
    }
    setEditor({
      mode: "edit",
      originalId: String(cfg.id),
      draft: {
        id: String(cfg.id || ""),
        name: String(cfg.name || ""),
        description: String(cfg.description || ""),
        slash_command: String(cfg.slash_command || ""),
        enabled: !!cfg.enabled,
        gates: (Array.isArray(cfg.gates) ? cfg.gates : []).map((g: any) => ({
          id: String(g.id || ""),
          type: String(g.type || ""),
          enabled: g.enabled !== false,
          params: g.params && typeof g.params === "object" ? JSON.parse(JSON.stringify(g.params)) : {},
        })),
      },
    });
    setAddGateType("");
    setMessage(null);
  }

  function patchDraft(patch: Partial<CustomModeDraft>) {
    setEditor((prev) => (prev ? { ...prev, draft: { ...prev.draft, ...patch } } : prev));
  }

  function addGate(type: string) {
    if (!type || !editor) return;
    const gate = gateMap.get(type) || gatesCatalog.find((g) => g.type === type);
    if (!gate) return;
    if (editor.draft.gates.length >= 20) {
      setMessage("最多只能添加 20 个 Gate");
      return;
    }
    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const id = `${type}-${suffix}`.slice(0, 64);
    const draftGate: GateDraft = {
      id,
      type,
      enabled: true,
      params: defaultParamsForGate(gate),
    };
    patchDraft({ gates: [...editor.draft.gates, draftGate] });
  }

  function updateGate(gateId: string, updater: (gate: GateDraft) => GateDraft) {
    setEditor((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        draft: {
          ...prev.draft,
          gates: prev.draft.gates.map((g) => (g.id === gateId ? updater(g) : g)),
        },
      };
    });
  }

  function updateGateParam(gateId: string, name: string, value: any, remove = false) {
    updateGate(gateId, (g) => {
      const params = { ...g.params };
      if (remove) delete params[name];
      else params[name] = value;
      return { ...g, params };
    });
  }

  async function saveEditor() {
    if (!editor) return;
    const d = editor.draft;
    const id = d.id.trim();
    const name = d.name.trim();
    const cmd = d.slash_command.trim();
    if (!id || !name || !cmd) {
      setMessage("请填写模式 ID、显示名称与斜杠命令");
      return;
    }
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) {
      setMessage("模式 ID 只能包含小写字母、数字、连字符与下划线，且以字母或数字开头");
      return;
    }
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(cmd)) {
      setMessage("斜杠命令只能包含小写字母、数字、连字符与下划线，且以字母或数字开头");
      return;
    }
    const seenGateIds = new Set<string>();
    const seenEnabledTypes = new Set<string>();
    for (const g of d.gates) {
      if (!g.id || seenGateIds.has(g.id)) {
        setMessage("Gate 实例 ID 不能重复");
        return;
      }
      seenGateIds.add(g.id);
      if (g.enabled) {
        if (seenEnabledTypes.has(g.type)) {
          setMessage(`Gate 类型「${gateTitle({ type: g.type })}」不能重复启用`);
          return;
        }
        seenEnabledTypes.add(g.type);
      }
    }
    if (d.enabled && !d.gates.some((g) => g.enabled)) {
      setMessage("启用自定义模式至少需要一个启用的 Gate");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const body = {
        id,
        name,
        description: d.description.trim(),
        slash_command: cmd,
        enabled: d.enabled,
        gates: d.gates.map((g) => ({
          id: g.id,
          type: g.type,
          enabled: g.enabled,
          params: g.params || {},
        })),
      };
      if (editor.mode === "new") {
        await requestJson("/loops/custom", { method: "POST", body });
        setMessage("已创建自定义 Loop 模式");
      } else {
        await requestJson(`/loops/custom/${encodeURIComponent(editor.originalId)}`, { method: "PUT", body });
        setMessage("已更新自定义 Loop 模式");
      }
      setEditor(null);
      reload();
    } catch (err) {
      setMessage(`保存失败：${loopErrZh(err)}`);
    } finally {
      setSaving(false);
    }
  }

  async function duplicateMode(loop: any) {
    const cfg = customModeForLoop(loop);
    if (!cfg) return;
    try {
      await requestJson(`/loops/custom/${encodeURIComponent(String(cfg.id))}/duplicate`, { method: "POST" });
      setMessage("已复制自定义 Loop 模式");
      reload();
    } catch (err) {
      setMessage(`复制失败：${loopErrZh(err)}`);
    }
  }

  async function deleteMode(loop: any) {
    const cfg = customModeForLoop(loop);
    if (!cfg) return;
    if (!window.confirm(`删除自定义 Loop 模式「${loopTitle(loop)}」？`)) return;
    try {
      await requestJson(`/loops/custom/${encodeURIComponent(String(cfg.id))}`, { method: "DELETE" });
      setMessage("已删除自定义 Loop 模式");
      reload();
    } catch (err) {
      setMessage(`删除失败：${loopErrZh(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="运行模式" subtitle="顾问（Advisor）/ 编码（Coding）/ Loop 模式与状态">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}

          {advisor ? (
            <>
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "0 0 8px" }}>顾问模式（Advisor）</h3>
              <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>启用顾问模式</span>
                  <Toggle on={!!advisor.enabled} onChange={(v) => void updateAdvisor({ enabled: v })} />
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>先制定计划（plan_enabled）</span>
                  <Toggle on={!!advisor.plan_enabled} onChange={(v) => void updateAdvisor({ plan_enabled: v })} />
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>允许追问（followup_enabled）</span>
                  <Toggle on={!!advisor.followup_enabled} onChange={(v) => void updateAdvisor({ followup_enabled: v })} />
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>按需咨询（on_demand_enabled）</span>
                  <Toggle on={!!advisor.on_demand_enabled} onChange={(v) => void updateAdvisor({ on_demand_enabled: v })} />
                </div>
                <dl className="kv">
                  <dt>顾问模型</dt>
                  <dd>{advisor.advisor_model ? `${advisor.advisor_model.provider_id} / ${advisor.advisor_model.model}` : "默认"}</dd>
                  <dt>执行模型（Worker）</dt>
                  <dd>{advisor.worker_model ? `${advisor.worker_model.provider_id} / ${advisor.worker_model.model}` : "沿用主模型"}</dd>
                  <dt>最大咨询次数</dt>
                  <dd>{advisor.max_consults}</dd>
                </dl>
              </div>
            </>
          ) : null}

          {coding ? (
            <>
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>编码模式（Coding）</h3>
              <div className="card">
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>启用编码模式（切换后后端会重新加载智能体）</span>
                  <Toggle on={!!coding.enabled} onChange={(v) => void toggleCoding(v)} />
                </div>
              </div>
            </>
          ) : null}

          {data?.loopsStatus ? (
            <div className="card" style={{ marginTop: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span className="tool-label" style={{ margin: 0 }}>Loop 运行状态</span>
                <span className={`badge ${data.loopsStatus.state === "running" ? "ok" : data.loopsStatus.state === "awaiting_user" ? "warn" : ""}`}>
                  {loopStateZh(data.loopsStatus.state)}
                </span>
                {data.loopsStatus.mode ? (
                  <span className="muted" style={{ fontSize: 12.5 }}>当前模式：{loopTitle(data.loopsStatus.mode)}</span>
                ) : null}
              </div>
              <details style={{ marginTop: 6 }}>
                <summary className="muted" style={{ cursor: "pointer", fontSize: 12 }}>查看原始状态 JSON</summary>
                <pre style={{ margin: "6px 0 0", fontSize: 12, fontFamily: "var(--ds-font-family-code)", whiteSpace: "pre-wrap" }}>
                  {JSON.stringify(data.loopsStatus, null, 2)}
                </pre>
              </details>
            </div>
          ) : null}

          <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "22px 0 8px" }}>
            <h3 style={{ fontSize: 14, fontWeight: 500, margin: 0 }}>Loop 模式（{displayLoops.length}）</h3>
            <div style={{ flex: 1 }} />
            <button className="btn small primary" onClick={openNewEditor}>新建自定义模式</button>
          </div>

          {editor ? (
            <div className="card" style={{ marginBottom: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="card-title" style={{ margin: 0 }}>
                {editor.mode === "new" ? "新建自定义 Loop 模式" : `编辑自定义 Loop 模式 · ${editor.draft.name || editor.originalId}`}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">模式 ID（小写字母、数字、-、_）</span>
                  <input
                    className="input"
                    style={{ height: 32 }}
                    value={editor.draft.id}
                    disabled={editor.mode === "edit"}
                    placeholder="例如 quality-first"
                    onChange={(e) => patchDraft({ id: e.target.value })}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">显示名称</span>
                  <input
                    className="input"
                    style={{ height: 32 }}
                    value={editor.draft.name}
                    placeholder="例如 质量优先"
                    onChange={(e) => patchDraft({ name: e.target.value })}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">斜杠命令（无需输入 /）</span>
                  <input
                    className="input"
                    style={{ height: 32 }}
                    value={editor.draft.slash_command}
                    placeholder="例如 quality"
                    onChange={(e) => patchDraft({ slash_command: e.target.value })}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                  <span className="muted">启用</span>
                  <div style={{ display: "flex", alignItems: "center", height: 32 }}>
                    <Toggle on={editor.draft.enabled} onChange={(v) => patchDraft({ enabled: v })} />
                  </div>
                </label>
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                <span className="muted">描述</span>
                <textarea
                  className="input"
                  style={{ height: 60, padding: 8, fontSize: 12.5, resize: "vertical" }}
                  value={editor.draft.description}
                  placeholder="说明该模式的工作方式（可选）"
                  onChange={(e) => patchDraft({ description: e.target.value })}
                />
              </label>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span className="tool-label" style={{ margin: 0 }}>Gate 流程（{editor.draft.gates.length}/20）</span>
                <div style={{ flex: 1 }} />
                <select
                  className="input"
                  style={{ height: 30, width: 220, fontSize: 12.5 }}
                  value={addGateType}
                  onChange={(e) => {
                    const type = e.target.value;
                    setAddGateType(type);
                    if (type) {
                      addGate(type);
                      setAddGateType("");
                    }
                  }}
                >
                  <option value="">添加 Gate…</option>
                  {gatesCatalog.map((g) => (
                    <option key={g.type} value={g.type}>
                      {gateTitle(g)}（{g.type}）
                    </option>
                  ))}
                </select>
              </div>

              {editor.draft.gates.length === 0 ? (
                <div className="muted" style={{ fontSize: 12.5 }}>还没有 Gate，请从右上方选择一个 Gate 添加到流程中。</div>
              ) : (
                editor.draft.gates.map((g, idx) => {
                  const gateInfo = gateMap.get(g.type) || gatesCatalog.find((x) => x.type === g.type);
                  const props = gateInfo?.schema?.properties || {};
                  const keys = Object.keys(props);
                  return (
                    <div key={g.id} className="card" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span className="name" style={{ fontWeight: 500 }}>{idx + 1}. {gateTitle(gateInfo || { type: g.type })}</span>
                        <span className="list-meta" style={{ fontFamily: "var(--ds-font-family-code)" }}>{g.id}</span>
                        {gateInfo?.cost === "model_call" ? <span className="badge warn">消耗模型调用</span> : null}
                        {gateInfo?.exclusive_group ? <span className="badge">互斥组：{gateInfo.exclusive_group}</span> : null}
                        <div style={{ flex: 1 }} />
                        <label className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}>
                          启用
                          <Toggle
                            on={g.enabled}
                            onChange={(v) => updateGate(g.id, (cur) => ({ ...cur, enabled: v }))}
                          />
                        </label>
                        <button
                          className="btn small ghost danger"
                          onClick={() => patchDraft({ gates: editor.draft.gates.filter((x) => x.id !== g.id) })}
                        >
                          移除
                        </button>
                      </div>
                      {keys.length === 0 ? (
                        <div className="muted" style={{ fontSize: 12 }}>该 Gate 没有可配置参数。</div>
                      ) : (
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
                          {keys.map((key) => {
                            const prop = props[key] || {};
                            const types = gateParamTypes(prop);
                            const type = types[0] || "string";
                            const label = GATE_PARAM_ZH[key] || prop.title || key;
                            const value = g.params?.[key];
                            if (type === "boolean") {
                              return (
                                <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                                  <span className="muted">{label}</span>
                                  <div style={{ display: "flex", alignItems: "center", height: 32 }}>
                                    <Toggle
                                      on={!!value}
                                      onChange={(v) => updateGateParam(g.id, key, v)}
                                    />
                                  </div>
                                </label>
                              );
                            }
                            if (type === "integer" || type === "number") {
                              return (
                                <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                                  <span className="muted">{label}</span>
                                  <input
                                    className="input"
                                    style={{ height: 32 }}
                                    type="number"
                                    min={typeof prop.minimum === "number" ? prop.minimum : undefined}
                                    max={typeof prop.maximum === "number" ? prop.maximum : undefined}
                                    step={type === "integer" ? 1 : "any"}
                                    value={value ?? ""}
                                    placeholder={prop.default !== undefined && prop.default !== null ? `默认 ${prop.default}` : ""}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      if (raw === "") updateGateParam(g.id, key, undefined, true);
                                      else updateGateParam(g.id, key, Number(raw));
                                    }}
                                  />
                                </label>
                              );
                            }
                            if (type === "array" || type === "object") {
                              const placeholder = type === "array" ? "JSON 数组，如 []" : 'JSON 对象，如 {"tool": 5}';
                              return (
                                <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, gridColumn: "1 / -1" }}>
                                  <span className="muted">{label}（JSON）</span>
                                  <textarea
                                    className="input"
                                    style={{ height: 64, padding: 8, fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}
                                    key={`${g.id}-${key}-${JSON.stringify(value ?? null)}`}
                                    defaultValue={value !== undefined ? JSON.stringify(value, null, 2) : ""}
                                    placeholder={placeholder}
                                    onBlur={(e) => {
                                      const raw = e.target.value.trim();
                                      if (!raw) {
                                        updateGateParam(g.id, key, undefined, true);
                                        return;
                                      }
                                      try {
                                        updateGateParam(g.id, key, JSON.parse(raw));
                                      } catch {
                                        setMessage(`${label} 不是合法 JSON`);
                                      }
                                    }}
                                  />
                                </label>
                              );
                            }
                            if (key === "rubric" || key === "prompt") {
                              return (
                                <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, gridColumn: "1 / -1" }}>
                                  <span className="muted">{label}</span>
                                  <textarea
                                    className="input"
                                    style={{ height: 72, padding: 8, fontSize: 12.5, resize: "vertical" }}
                                    value={value ?? ""}
                                    onChange={(e) => updateGateParam(g.id, key, e.target.value)}
                                  />
                                </label>
                              );
                            }
                            return (
                              <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                                <span className="muted">{label}</span>
                                <input
                                  className="input"
                                  style={{ height: 32 }}
                                  value={value ?? ""}
                                  placeholder={prop.default !== undefined ? String(prop.default) : ""}
                                  onChange={(e) => updateGateParam(g.id, key, e.target.value)}
                                />
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn primary small" disabled={saving} onClick={() => void saveEditor()}>
                  <IconCheck size={13} /> {saving ? "保存中…" : "保存模式"}
                </button>
                <button className="btn small" disabled={saving} onClick={() => setEditor(null)}>取消</button>
              </div>
            </div>
          ) : null}

          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {displayLoops.length === 0 ? <div className="empty-state">暂无 Loop 模式数据</div> : null}
            {displayLoops.map((loop, idx) => {
              const isCustom = loop.source === "custom" || String(loop.id || "").startsWith("custom:");
              const cfg = isCustom ? customModeForLoop(loop) : null;
              const enabled = cfg && typeof cfg.enabled === "boolean" ? cfg.enabled : loop.enabled;
              return (
                <div className="list-row" key={loop.id || loop.name || idx}>
                  <div className="list-main">
                    <div className="list-title">
                      <span className="name">{loopTitle(loop)}</span>
                      {loop.slash_command ? <span className="badge">/{loop.slash_command}</span> : null}
                      {loop.builtin || loop.source === "builtin" ? <span className="badge">内置</span> : null}
                      {isCustom ? <span className="badge">自定义</span> : null}
                      {loop.source === "plugin" ? <span className="badge">插件</span> : null}
                      {enabled !== undefined ? (
                        enabled ? <span className="badge ok">启用</span> : <span className="badge">停用</span>
                      ) : null}
                    </div>
                    <div className="list-desc">{loopDesc(loop)}</div>
                  </div>
                  {isCustom ? (
                    <div className="list-side">
                      <button className="btn small ghost" onClick={() => openEditEditor(loop)}>编辑</button>
                      <button className="btn small ghost" onClick={() => void duplicateMode(loop)}>复制</button>
                      <button className="btn small ghost danger" onClick={() => void deleteMode(loop)}>
                        <IconTrash size={13} />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <details style={{ marginTop: 14 }}>
            <summary className="muted" style={{ cursor: "pointer", fontSize: 12.5 }}>
              可用 Gate 目录说明（{gatesCatalog.length}）· /api/loops/gates/catalog
            </summary>
            <div className="card" style={{ paddingTop: 4, paddingBottom: 4, marginTop: 8 }}>
              {gatesCatalog.length === 0 ? <div className="empty-state">暂无 Gate 目录数据</div> : null}
              {gatesCatalog.map((g) => (
                <div className="list-row" key={g.type}>
                  <div className="list-main">
                    <div className="list-title">
                      <span className="name">{gateTitle(g)}</span>
                      <span className="badge">{g.type}</span>
                      {gateCategoryZh(g) ? <span className="badge">{gateCategoryZh(g)}</span> : null}
                      {g.cost === "model_call" ? <span className="badge warn">消耗模型调用</span> : null}
                      {g.exclusive_group ? <span className="badge">互斥组：{g.exclusive_group}</span> : null}
                    </div>
                    <div className="list-desc">{gateDesc(g)}</div>
                    <div className="list-meta">
                      参数：{Object.keys(g.schema?.properties || {}).map((k) => GATE_PARAM_ZH[k] || k).join("、") || "无"}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}

/* ===================================================================== acp */

export function AcpPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const [config, runtime] = await Promise.all([
      request<any>("/config/acp").catch(() => null),
      request<any>("/config/acp/node-runtime").catch(() => null),
    ]);
    return { config, runtime };
  });
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (data?.config && !initialized) {
      setDraft(JSON.stringify(data.config, null, 2));
      setInitialized(true);
    }
  }, [data, initialized]);

  async function save() {
    try {
      const parsed = JSON.parse(draft);
      await request("/config/acp", { method: "PUT", body: parsed });
      setMessage("已保存");
      reload();
    } catch (err) {
      setMessage(`保存失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="ACP 集成" subtitle="Agent Communication Protocol（/api/config/acp）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {initialized ? (
            <>
              <div style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
                <button className="btn primary" onClick={() => void save()}>
                  <IconCheck size={14} /> 保存
                </button>
                {message ? <span className="muted" style={{ fontSize: 12.5 }}>{message}</span> : null}
              </div>
              <textarea
                className="input"
                style={{ height: 360, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12.5, lineHeight: 1.5, resize: "vertical" }}
                value={draft}
                spellCheck={false}
                onChange={(e) => setDraft(e.target.value)}
              />
            </>
          ) : !loading ? (
            <div className="empty-state">无法读取 ACP 配置</div>
          ) : null}
          {data?.runtime ? (
            <div className="card" style={{ marginTop: 12 }}>
              <div className="tool-label">Node 运行时状态</div>
              <pre style={{ margin: 0, fontSize: 12, fontFamily: "var(--ds-font-family-code)", whiteSpace: "pre-wrap" }}>
                {JSON.stringify(data.runtime, null, 2)}
              </pre>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ============================================================= environment */

export function EnvPage() {
  const { data, setData, loading, error, reload } = useLoad(() =>
    request<Array<{ key: string; value: string }>>("/envs"),
  );
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const envs = Array.isArray(data) ? data : [];

  async function saveOne(key: string, value: string): Promise<boolean> {
    try {
      const next = await request<Array<{ key: string; value: string }>>("/envs", {
        method: "PATCH",
        body: { [key]: value },
      });
      setData(Array.isArray(next) ? next : envs);
      setMessage(`已保存 ${key}`);
      return true;
    } catch (err) {
      setMessage(`保存失败：${errorText(err)}`);
      return false;
    }
  }

  async function removeOne(key: string) {
    try {
      const next = await request<Array<{ key: string; value: string }>>(
        `/envs/${encodeURIComponent(key)}`,
        { method: "DELETE" },
      );
      setData(Array.isArray(next) ? next : envs.filter((e) => e.key !== key));
      setMessage(`已删除 ${key}`);
    } catch (err) {
      setMessage(`删除失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="环境变量" subtitle="工具与技能所需的 API Key / 环境变量（/api/envs）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {envs.length === 0 ? <div className="empty-state">没有自定义环境变量</div> : null}
            {envs.map((env) => (
              <EnvRow key={env.key} envKey={env.key} value={env.value} onSave={saveOne} onDelete={removeOne} />
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <input
              className="input"
              placeholder="变量名，如 TAVILY_API_KEY"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
            />
            <input
              className="input"
              placeholder="值"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
            />
            <button
              className="btn primary"
              disabled={!newKey.trim()}
              onClick={() => {
                // 仅在请求成功后清空输入；失败时保留用户已填写的内容
                void saveOne(newKey.trim(), newValue).then((ok) => {
                  if (ok) {
                    setNewKey("");
                    setNewValue("");
                  }
                });
              }}
            >
              添加
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function EnvRow({
  envKey,
  value,
  onSave,
  onDelete,
}: {
  envKey: string;
  value: string;
  onSave: (key: string, value: string) => void;
  onDelete: (key: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="list-row">
      <div className="list-main">
        <div className="list-title" style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12.5 }}>
          {envKey}
        </div>
      </div>
      <div className="list-side" style={{ flex: 1, justifyContent: "flex-end" }}>
        <input
          className="input"
          style={{ maxWidth: 360, height: 30, fontSize: 12.5 }}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button className="btn small" disabled={draft === value} onClick={() => onSave(envKey, draft)}>
          保存
        </button>
        <button className="btn small ghost danger" onClick={() => onDelete(envKey)}>
          <IconTrash size={13} />
        </button>
      </div>
    </div>
  );
}

/* ================================================================== backup */

export function BackupPage() {
  const { data, loading, error, reload } = useLoad(() =>
    request<any[]>("/backups"),
  );
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<any>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const backups = Array.isArray(data) ? data : [];

  const [jobEvents, setJobEvents] = useState<string[]>([]);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const job = await request<any>("/backups/jobs/active");
        if (!stop) setActiveJob(job || null);
      } catch {
        /* no active job */
      }
    };
    void tick();
    const timer = window.setInterval(tick, 2000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  // 活跃任务切换（新 job_id 出现）时清空旧任务的事件流，避免混入新任务。
  useEffect(() => {
    setJobEvents([]);
  }, [activeJob?.job_id || activeJob?.id]);

  // Subscribe to the backup job SSE progress stream while a job is active.
  useEffect(() => {
    const jobId = activeJob?.job_id || activeJob?.id;
    const status = String(activeJob?.status || "");
    if (!jobId || ["completed", "failed", "cancelled"].includes(status)) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(apiUrl(`/backups/jobs/${encodeURIComponent(jobId)}/events`), {
          headers: authHeaders(),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data) continue;
            setJobEvents((prev) => [...prev.slice(-49), data]);
            try {
              const parsed = JSON.parse(data);
              const snap = parsed.snapshot || parsed;
              if (snap && (snap.job_id || snap.status)) setActiveJob((prev: any) => ({ ...(prev || {}), ...snap }));
            } catch {
              /* keep raw line */
            }
          }
        }
      } catch {
        /* stream aborted or unavailable */
      }
    })();
    return () => controller.abort();
  }, [activeJob?.job_id, activeJob?.status]);

  const [trustMode, setTrustMode] = useState<"" | "legacy" | "foreign">("");

  async function importZip(files: FileList | null) {
    if (!files || !files.length) return;
    const file = files[0];
    try {
      const send = async (extra: Record<string, string> = {}) => {
        const fd = new FormData();
        if (file) fd.append("file", file);
        for (const [k, v] of Object.entries(extra)) fd.append(k, v);
        return fetch(apiUrl("/backups/import"), {
          method: "POST",
          headers: authHeaders(),
          body: fd,
        });
      };
      let res = await send(trustMode ? { trust_mode: trustMode } : {});
      if (res.status === 409) {
        const body = await res.json().catch(() => ({}));
        const token = body?.pending_token || body?.detail?.pending_token;
        const existing = body?.existing || body?.detail?.existing || body;
        if (!token) {
          throw new Error(`导入冲突：${JSON.stringify(body).slice(0, 200)}`);
        }
        const ok = window.confirm(
          `备份已存在（${existing?.name || existing?.id || "同名 ID"}），是否覆盖？`,
        );
        if (!ok) {
          setMessage("已取消覆盖导入");
          return;
        }
        res = await send({ pending_token: token });
      }
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      setMessage("备份已导入");
      reload();
    } catch (err) {
      setMessage(`导入失败：${errorText(err)}`);
    }
  }

  async function create() {
    try {
      await request("/backups/jobs", {
        method: "POST",
        body: {
          name: name.trim() || `backup-${new Date().toISOString().slice(0, 19)}`,
          description: "",
          scope: {
            include_agents: true,
            include_global_config: true,
            include_secrets: true,
            include_skill_pool: true,
          },
          agents: [],
        },
      });
      setName("");
      setMessage("备份任务已创建");
      reload();
    } catch (err) {
      setMessage(`创建失败：${errorText(err)}`);
    }
  }

  async function remove(id: string) {
    try {
      await request("/backups/delete", { method: "POST", body: { ids: [id] } });
      setMessage("已删除");
      reload();
    } catch (err) {
      setMessage(`删除失败：${errorText(err)}`);
    }
  }

  const [restoreTarget, setRestoreTarget] = useState<any>(null);
  const [restoreDetail, setRestoreDetail] = useState<any>(null);
  const [restoreAgents, setRestoreAgents] = useState<Record<string, boolean>>({});
  const [restoreGlobal, setRestoreGlobal] = useState(true);
  const [restoreSecrets, setRestoreSecrets] = useState(false);
  const [restoreSkillPool, setRestoreSkillPool] = useState(true);

  async function openRestore(b: any) {
    setRestoreTarget(b);
    setRestoreDetail(null);
    setMessage(null);
    try {
      const detail = await request<any>(`/backups/${encodeURIComponent(b.id)}`);
      setRestoreDetail(detail);
      const agents: Record<string, boolean> = {};
      for (const key of Object.keys(detail?.workspace_stats || {})) agents[key] = true;
      setRestoreAgents(agents);
      const scope = b.scope || {};
      setRestoreGlobal(scope.include_global_config !== false);
      setRestoreSecrets(!!scope.include_secrets);
      setRestoreSkillPool(scope.include_skill_pool !== false);
    } catch (err) {
      setMessage(`读取备份详情失败：${errorText(err)}`);
    }
  }

  async function downloadBackup(b: any) {
    try {
      const res = await fetch(apiUrl(`/backups/${encodeURIComponent(b.id)}/export`), {
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${b.name || b.id}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMessage(`导出失败：${errorText(err)}`);
    }
  }

  async function confirmRestore() {
    if (!window.confirm("确认恢复备份并覆盖当前数据？此操作不可撤销")) return;
    const b = restoreTarget;
    if (!b) return;
    const stats: Record<string, any> = restoreDetail?.workspace_stats || {};
    const allKeys = Object.keys(stats);
    const selected = allKeys.filter((k) => restoreAgents[k]);
    try {
      await request(`/backups/${encodeURIComponent(b.id)}/restore`, {
        method: "POST",
        body: {
          include_agents: selected.length > 0,
          agent_ids: selected,
          include_global_config: restoreGlobal,
          include_secrets: restoreSecrets,
          include_skill_pool: restoreSkillPool,
          mode: selected.length === allKeys.length ? "full" : "custom",
          preserve_local_protected_config: false,
        },
      });
      setMessage("已恢复");
      setRestoreTarget(null);
      reload();
    } catch (err) {
      setMessage(`恢复失败：${errorText(err)}`);
    }
  }

  const activeJobStatus = String(activeJob?.status || "");
  // 已完成 / 失败 / 取消的任务不再视为「进行中」。
  const activeJobFinished = ["completed", "failed", "cancelled"].includes(activeJobStatus);

  return (
    <div className="page">
      <PageHeader title="备份与恢复" subtitle="工作区 / 全局配置 / 密钥 / 技能池归档（/api/backups）">
        <select
          className="input"
          style={{ height: 30, fontSize: 12.5, width: 130 }}
          value={trustMode}
          title="导入信任模式"
          onChange={(e) => setTrustMode(e.target.value as any)}
        >
          <option value="">默认信任模式</option>
          <option value="legacy">兼容旧版（legacy）</option>
          <option value="foreign">外部来源（foreign）</option>
        </select>
        <input
          ref={uploadRef}
          type="file"
          accept=".zip"
          style={{ display: "none" }}
          onChange={(e) => {
            void importZip(e.target.files);
            e.target.value = "";
          }}
        />
        <button className="btn" onClick={() => uploadRef.current?.click()}>导入备份 Zip</button>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {activeJob ? (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title">{activeJobFinished ? "备份任务" : "进行中的备份任务"}</div>
              <div className="list-meta">
                {activeJob.job_id || activeJob.id} · 状态 {backupStatusLabel(activeJob.status) || "—"} · 阶段 {backupPhaseLabel(activeJob.phase) || "—"}
                {typeof activeJob.percent === "number"
                  ? ` · 进度 ${activeJob.percent}%`
                  : typeof activeJob.progress === "number"
                    ? ` · 进度 ${Math.round(activeJob.progress * 100)}%`
                    : ""}
              </div>
              <pre style={{ margin: "6px 0 0", maxHeight: 160, overflow: "auto", fontSize: 11.5, fontFamily: "var(--ds-font-family-code)", whiteSpace: "pre-wrap" }}>
                {JSON.stringify(activeJob, null, 2)}
              </pre>
              {jobEvents.length ? (
                <pre style={{ margin: "6px 0 0", maxHeight: 120, overflow: "auto", fontSize: 11, fontFamily: "var(--ds-font-family-code)", whiteSpace: "pre-wrap" }}>
                  {jobEvents.slice(-10).join("\n")}
                </pre>
              ) : null}
            </div>
          ) : null}
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            <input
              className="input"
              placeholder="备份名称（可选）"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button className="btn primary" onClick={() => void create()}>
              新建备份
            </button>
          </div>
          {restoreTarget ? (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title">恢复备份 · {backupDisplayName(restoreTarget.name) || restoreTarget.id}</div>
              {!restoreDetail ? (
                <div className="muted" style={{ fontSize: 12.5 }}>读取备份详情…</div>
              ) : (
                <>
                  <div className="tool-label">选择要恢复的智能体工作区</div>
                  {Object.keys(restoreDetail.workspace_stats || {}).length === 0 ? (
                    <div className="muted" style={{ fontSize: 12.5 }}>该备份不含智能体工作区</div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      {Object.entries(restoreDetail.workspace_stats || {}).map(([aid, info]: [string, any]) => (
                        <label key={aid} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
                          <input
                            type="checkbox"
                            checked={!!restoreAgents[aid]}
                            onChange={(e) => setRestoreAgents((prev) => ({ ...prev, [aid]: e.target.checked }))}
                          />
                          <span>{info?.name || aid}</span>
                          <span className="muted">
                            ({info?.files ?? 0} 个文件 · {formatBytes(info?.size ?? 0)})
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 14, marginTop: 10, flexWrap: "wrap", fontSize: 12.5 }}>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <input type="checkbox" checked={restoreGlobal} onChange={(e) => setRestoreGlobal(e.target.checked)} />
                      全局配置
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <input type="checkbox" checked={restoreSecrets} onChange={(e) => setRestoreSecrets(e.target.checked)} />
                      密钥
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <input type="checkbox" checked={restoreSkillPool} onChange={(e) => setRestoreSkillPool(e.target.checked)} />
                      技能池
                    </label>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button className="btn primary small" onClick={() => void confirmRestore()}>
                      确认恢复（覆盖当前数据）
                    </button>
                    <button className="btn small" onClick={() => setRestoreTarget(null)}>取消</button>
                  </div>
                </>
              )}
            </div>
          ) : null}
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {backups.length === 0 ? <div className="empty-state">暂无备份</div> : null}
            {backups.map((b) => (
              <div className="list-row" key={b.id}>
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{backupDisplayName(b.name) || b.id}</span>
                    <span className="badge">{b.agent_count ?? 0} 个智能体</span>
                  </div>
                  <div className="list-meta">
                    {b.id} · {formatTime(b.created_at)}
                  </div>
                  <div className="list-desc">{b.description || ""}</div>
                </div>
                <div className="list-side">
                  <button className="btn small ghost" onClick={() => void downloadBackup(b)}>
                    导出
                  </button>
                  <button className="btn small" onClick={() => void openRestore(b)}>
                    恢复
                  </button>
                  <button className="btn small ghost danger" onClick={() => void remove(b.id)}>
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* =============================================================== community */

export function CommunityPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const [conn, posts] = await Promise.all([
      request<any>("/community/connection").catch(() => null),
      request<any>("/community/posts?limit=20").catch((err) => ({ error: errorText(err) })),
    ]);
    return { conn, posts };
  });
  const [detail, setDetail] = useState<any>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [postTitle, setPostTitle] = useState("");
  const [postBody, setPostBody] = useState("");
  const [postType, setPostType] = useState("discussion");
  const [comment, setComment] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const mediaRef = useRef<HTMLInputElement | null>(null);
  const accountId: string | undefined = data?.conn?.account?.id;
  const posts: any[] = Array.isArray(data?.posts)
    ? data.posts
    : data?.posts?.posts || data?.posts?.items || [];

  async function loadDrafts() {
    try {
      const res = await request<any>("/community/drafts");
      const list = Array.isArray(res) ? res : res?.drafts || res?.items || [];
      setDrafts(Array.isArray(list) ? list : []);
    } catch {
      setDrafts([]);
    }
  }

  useEffect(() => {
    if (data) void loadDrafts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  async function publish() {
    if (!accountId) {
      setMessage("请先连接社区账号后再发帖");
      return;
    }
    if (!postTitle.trim() || !postBody.trim()) {
      setMessage("标题和正文必填");
      return;
    }
    try {
      await request("/community/posts", {
        method: "POST",
        body: {
          title: postTitle.trim(),
          content: postBody,
          article_type: postType,
          account_id: accountId,
          ...(draftId ? { draft_id: draftId } : {}),
          ...(mediaIds.length ? { media_ids: mediaIds } : {}),
        },
      });
      setPostTitle("");
      setPostBody("");
      setDraftId(null);
      setMediaIds([]);
      setMessage("帖子已发布");
      void loadDrafts();
      reload();
    } catch (err) {
      setMessage(`发布失败：${errorText(err)}`);
    }
  }

  async function saveDraft() {
    if (!accountId) {
      setMessage("请先连接社区账号后再保存草稿");
      return;
    }
    try {
      const res = await request<any>("/community/drafts", {
        method: "PUT",
        body: {
          account_id: accountId,
          draft_id: draftId || undefined,
          title: postTitle.trim(),
          content: postBody,
          article_type: postType,
        },
      });
      if (res?.id) setDraftId(res.id);
      setMessage("草稿已保存");
      void loadDrafts();
    } catch (err) {
      setMessage(`保存草稿失败：${errorText(err)}`);
    }
  }

  async function deleteDraft(id: string) {
    if (!window.confirm("删除该草稿？")) return;
    try {
      await request(`/community/drafts/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (draftId === id) setDraftId(null);
      void loadDrafts();
    } catch (err) {
      setMessage(`删除草稿失败：${errorText(err)}`);
    }
  }

  async function uploadMedia(files: FileList | null) {
    if (!files || !files.length) return;
    if (!accountId) {
      setMessage("请先连接社区账号后再上传图片");
      return;
    }
    const fd = new FormData();
    fd.append("file", files[0]);
    try {
      const res = await fetch(
        apiUrl(`/community/media?purpose=body&account_id=${encodeURIComponent(accountId)}`),
        { method: "POST", headers: authHeaders(), body: fd },
      );
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      const parsed = JSON.parse(text);
      const mediaId = parsed.media_id || parsed.id;
      const url = parsed.url || parsed.media_url || parsed.image_url || "";
      if (mediaId) setMediaIds((prev) => [...prev, String(mediaId)]);
      if (url) setPostBody((prev) => `${prev}\n\n![image](${url})`);
      setMessage("图片已上传并插入正文");
    } catch (err) {
      setMessage(`上传图片失败：${errorText(err)}`);
    }
  }

  async function sendComment(postId: string) {
    if (!accountId) {
      setMessage("请先连接社区账号后再评论");
      return;
    }
    if (!comment.trim()) return;
    try {
      await request(`/community/posts/${encodeURIComponent(postId)}/comments`, {
        method: "POST",
        body: {
          account_id: accountId,
          content: comment.trim(),
          kind: "comment",
          parent_id: null,
        },
      });
      setComment("");
      setMessage("评论已发布");
      await openPost(postId);
    } catch (err) {
      setMessage(`评论失败：${errorText(err)}`);
    }
  }

  async function openPost(id: string) {
    try {
      const post = await request<any>(`/community/posts/${encodeURIComponent(id)}`);
      setDetail(post);
    } catch (err) {
      setMessage(`读取失败：${errorText(err)}`);
    }
  }

  async function like(id: string) {
    try {
      await request(`/community/posts/${encodeURIComponent(id)}/interactions/like`, {
        method: "POST",
      });
      setMessage("已点赞");
      reload();
    } catch (err) {
      setMessage(`点赞失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="社区" subtitle="QwenPaw 社区帖子与反馈（/api/community）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {data?.posts?.error ? (
            <div className="chat-error">社区接口：{data.posts.error}</div>
          ) : null}
          <div className="card" style={{ marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="card-title">发布新帖</div>
            <div className="muted" style={{ fontSize: 12 }}>
              社区连接状态：{data?.conn?.status || "未知"}
              {accountId ? ` · 账号 ${accountId}` : " · 未连接社区账号"}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="input" placeholder="标题" value={postTitle} onChange={(e) => setPostTitle(e.target.value)} />
              <select className="input" style={{ width: 160 }} value={postType} onChange={(e) => setPostType(e.target.value)}>
                <option value="question">问题</option>
                <option value="work_share">作品分享</option>
                <option value="app_case">应用案例</option>
                <option value="beginner_tutorial">新手教程</option>
                <option value="discussion">讨论</option>
              </select>
            </div>
            <textarea
              className="input"
              style={{ minHeight: 90, padding: 10, resize: "vertical" }}
              placeholder="正文（Markdown）"
              value={postBody}
              onChange={(e) => setPostBody(e.target.value)}
            />
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button className="btn primary" onClick={() => void publish()}>发布</button>
              <button className="btn" onClick={() => void saveDraft()}>保存草稿</button>
              <input
                ref={mediaRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  void uploadMedia(e.target.files);
                  e.target.value = "";
                }}
              />
              <button className="btn" onClick={() => mediaRef.current?.click()}>上传图片</button>
              {draftId ? <span className="badge">编辑草稿 {draftId.slice(0, 8)}</span> : null}
              {mediaIds.length ? <span className="badge">{mediaIds.length} 张图片</span> : null}
            </div>
          </div>
          {drafts.length ? (
            <div className="card" style={{ marginBottom: 12 }}>
              <div className="card-title">我的草稿（{drafts.length}）</div>
              {drafts.map((d: any) => (
                <div className="list-row" key={d.id}>
                  <div className="list-main">
                    <div className="list-title">
                      <span className="name">{d.title || "（无标题草稿）"}</span>
                      {d.article_type ? <span className="badge">{d.article_type}</span> : null}
                    </div>
                  </div>
                  <div className="list-side">
                    <button
                      className="btn small"
                      onClick={() => {
                        setDraftId(d.id);
                        setPostTitle(d.title || "");
                        setPostBody(d.content || "");
                        if (d.article_type) setPostType(d.article_type);
                      }}
                    >
                      编辑
                    </button>
                    <button className="btn small ghost danger" onClick={() => void deleteDraft(d.id)}>删除</button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {posts.length === 0 ? <div className="empty-state">暂无帖子（或未连接社区账号）</div> : null}
            {posts.map((p, idx) => (
              <div className="list-row" key={p.id || idx}>
                <div className="list-main" style={{ cursor: "pointer" }} onClick={() => p.id && void openPost(p.id)}>
                  <div className="list-title">
                    <span className="name">{p.title || p.id || "帖子"}</span>
                    {p.category ? <span className="badge">{p.category}</span> : null}
                  </div>
                  <div className="list-desc">{p.body || p.content || p.summary || ""}</div>
                  <div className="list-meta">
                    {p.author || p.username || ""} {p.created_at ? `· ${formatTime(p.created_at)}` : ""}
                  </div>
                </div>
                <div className="list-side">
                  {p.id ? (
                    <button className="btn small ghost" onClick={() => void like(p.id)}>
                      👍 {p.likes ?? p.like_count ?? ""}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {detail ? (
            <div className="card" style={{ marginTop: 12 }}>
              <div className="card-title">{detail.title || detail.id}</div>
              <div className="list-desc" style={{ whiteSpace: "pre-wrap" }}>{detail.body || detail.content || ""}</div>
              {Array.isArray(detail.comments) ? (
                <div style={{ marginTop: 10 }}>
                  {detail.comments.map((c: any, i: number) => (
                    <div key={c.id || i} className="list-row">
                      <div className="list-main">
                        <div className="list-title">
                          <span>{c.author || c.username || "评论"}</span>
                          {c.is_accepted || c.accepted ? <span className="badge ok">已采纳</span> : null}
                        </div>
                        <div className="list-desc">{c.body || c.content || ""}</div>
                      </div>
                      {c.id ? (
                        <div className="list-side">
                          <button
                            className="btn small ghost"
                            onClick={() =>
                              request(`/community/comments/${encodeURIComponent(c.id)}/like`, { method: "POST" })
                                .then(() => openPost(detail.id))
                                .catch((err) => setMessage(errorText(err)))
                            }
                          >
                            👍 {c.like_count ?? c.likes ?? ""}
                          </button>
                          <button
                            className="btn small ghost"
                            onClick={() =>
                              request(
                                `/community/posts/${encodeURIComponent(detail.id)}/comments/${encodeURIComponent(c.id)}/accept`,
                                { method: c.is_accepted || c.accepted ? "DELETE" : "POST" },
                              )
                                .then(() => openPost(detail.id))
                                .catch((err) => setMessage(errorText(err)))
                            }
                          >
                            {c.is_accepted || c.accepted ? "取消采纳" : "采纳"}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {detail.id ? (
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <input
                    className="input"
                    placeholder="写评论…"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void sendComment(detail.id);
                    }}
                  />
                  <button className="btn primary" onClick={() => void sendComment(detail.id)}>评论</button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ================================================================= pawapps */

function isSafeHttpUrl(url: unknown): boolean {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

export function PawAppsPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const res = await request<any>("/pawapps").catch((err) => ({ error: errorText(err) }));
    return res;
  });
  const [embed, setEmbed] = useState<any>(null);
  const apps: any[] = data?.apps || [];

  async function remove(id: string) {
    if (!window.confirm(`删除应用 ${id}？`)) return;
    try {
      await request(`/pawapps/${encodeURIComponent(id)}`, { method: "DELETE" });
      reload();
    } catch (err) {
      alert(errorText(err));
    }
  }

  return (
    <div className="page">
      <PageHeader title="PawApp 应用" subtitle="已安装的应用中心插件（/api/pawapps）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {data?.error ? <div className="chat-error">{data.error}</div> : null}
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {apps.length === 0 ? <div className="empty-state">暂无 PawApp 应用</div> : null}
            {apps.map((app) => (
              <div className="list-row" key={app.id}>
                <div className="list-main">
                  <div className="list-title">
                    <span>{app.icon || "🧩"}</span>
                    <span className="name">{app.name || app.id}</span>
                    {app.version ? <span className="badge">v{app.version}</span> : null}
                    {app.status ? <span className="badge ok">{app.status}</span> : null}
                  </div>
                  <div className="list-desc">{app.description || ""}</div>
                  <div className="list-meta">{app.id}{app.category ? ` · ${app.category}` : ""}</div>
                </div>
                <div className="list-side">
                  {app.entry_page ? (
                    <>
                      <button className="btn small primary" onClick={() => setEmbed(app)}>内嵌打开</button>
                      <a
                        className="btn small ghost"
                        href={apiUrl(`/pawapps/${encodeURIComponent(app.id)}/static/${app.entry_page}`)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        新标签打开
                      </a>
                    </>
                  ) : null}
                  {app.home_page && isSafeHttpUrl(app.home_page) ? (
                    <a className="btn small ghost" href={app.home_page} target="_blank" rel="noreferrer">
                      主页
                    </a>
                  ) : null}
                  <button className="btn small ghost danger" onClick={() => void remove(app.id)}>
                    <IconTrash size={13} /> 删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {embed ? (
        <div className="pawapp-embed">
          <div className="pawapp-embed-head">
            <span className="page-title">{embed.name || embed.id}</span>
            <div className="page-header-spacer" />
            <button className="btn small" onClick={() => setEmbed(null)}>关闭</button>
          </div>
          <iframe
            title={embed.name || embed.id}
            src={apiUrl(`/pawapps/${encodeURIComponent(embed.id)}/static/${embed.entry_page || "index.html"}`)}
            style={{ flex: 1, width: "100%", border: "none", background: "#fff" }}
          />
        </div>
      ) : null}
    </div>
  );
}

/* =============================================================== skills pool */

export function SkillsPoolPage() {
  const { data, loading, error, reload } = useLoad(() =>
    request<any[]>("/skills/pool"),
  );
  const [message, setMessage] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hubQuery, setHubQuery] = useState("");
  const [hubItems, setHubItems] = useState<any[]>([]);
  const [hubLoading, setHubLoading] = useState(false);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const skills = Array.isArray(data) ? data : [];

  async function searchHub() {
    if (!hubQuery.trim()) return;
    setHubLoading(true);
    setMessage(null);
    try {
      const res = await request<any[]>(
        `/skills/hub/search?q=${encodeURIComponent(hubQuery.trim())}&limit=20`,
      );
      setHubItems(Array.isArray(res) ? res : []);
    } catch (err) {
      setMessage(`Hub 搜索失败：${errorText(err)}`);
      setHubItems([]);
    } finally {
      setHubLoading(false);
    }
  }

  async function installFromHub(item: any) {
    const bundle = item.source_url || item.bundle_url || item.slug;
    if (!bundle) {
      setMessage("该条目缺少可安装地址");
      return;
    }
    try {
      const res = await request<any>("/skills/hub/install/start", {
        method: "POST",
        body: { bundle_url: bundle, target_name: item.slug || item.name },
      });
      setMessage(`已提交安装任务：${res.task_id || ""}（${res.status || "pending"}）`);
      setTimeout(() => reload(), 1500);
    } catch (err) {
      setMessage(`安装失败：${errorText(err)}`);
    }
  }

  async function uploadZip(files: FileList | null) {
    if (!files || !files.length) return;
    const fd = new FormData();
    fd.append("file", files[0]);
    try {
      const res = await fetch(apiUrl("/skills/pool/upload"), {
        method: "POST",
        headers: authHeaders(),
        body: fd,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      setMessage("技能包已上传");
      reload();
    } catch (err) {
      setMessage(`上传失败：${errorText(err)}`);
    }
  }
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s: any) => String(s.name || "").toLowerCase().includes(q));
  }, [skills, query]);

  async function remove(name: string) {
    if (!window.confirm(`从技能池删除 ${name}？`)) return;
    try {
      await request(`/skills/pool/${encodeURIComponent(name)}`, { method: "DELETE" });
      setMessage(`已删除 ${name}`);
      reload();
    } catch (err) {
      setMessage(`删除失败：${errorText(err)}`);
    }
  }

  async function refresh() {
    try {
      await request("/skills/pool/refresh", { method: "POST" });
      setMessage("已刷新技能池");
      reload();
    } catch (err) {
      setMessage(`刷新失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="技能池" subtitle={`共 ${skills.length} 个技能 · /api/skills/pool`}>
        <input
          className="input"
          style={{ width: 180, height: 30, fontSize: 13 }}
          placeholder="搜索技能池"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <input
          ref={uploadRef}
          type="file"
          accept=".zip"
          style={{ display: "none" }}
          onChange={(e) => {
            void uploadZip(e.target.files);
            e.target.value = "";
          }}
        />
        <button className="btn" onClick={() => uploadRef.current?.click()}>
          上传 Zip
        </button>
        <button className="btn" onClick={() => void refresh()}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input
              className="input"
              placeholder="从 Hub 搜索技能（关键词）"
              value={hubQuery}
              onChange={(e) => setHubQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void searchHub();
              }}
            />
            <button className="btn" disabled={hubLoading} onClick={() => void searchHub()}>
              {hubLoading ? "搜索中…" : "搜索 Hub"}
            </button>
          </div>
          {hubItems.length ? (
            <div className="card" style={{ paddingTop: 4, paddingBottom: 4, marginBottom: 12 }}>
              {hubItems.map((item, idx) => (
                <div className="list-row" key={item.slug || item.name || idx}>
                  <div className="list-main">
                    <div className="list-title">
                      <span className="name">{item.name || item.slug}</span>
                      {item.version ? <span className="badge">v{item.version}</span> : null}
                    </div>
                    <div className="list-desc">{item.description || ""}</div>
                  </div>
                  <div className="list-side">
                    <button className="btn small primary" onClick={() => void installFromHub(item)}>
                      安装
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {!loading && filtered.length === 0 ? <div className="empty-state">技能池为空</div> : null}
            {filtered.map((skill: any) => (
              <div className="list-row" key={skill.name}>
                <div className="list-main">
                  <div className="list-title">
                    <span>{skill.emoji || "🧩"}</span>
                    <span className="name">{skill.name}</span>
                    {skill.source ? <span className="badge">{skill.source}</span> : null}
                    {skill.version_text ? <span className="badge">v{skill.version_text}</span> : null}
                  </div>
                  <div className="list-desc">{skill.description || ""}</div>
                </div>
                <div className="list-side">
                  <button className="btn small ghost danger" onClick={() => void remove(skill.name)}>
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================ plugin market */

export function PluginMarketPage() {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [sortBy, setSortBy] = useState("");
  const [featured, setFeatured] = useState(false);
  const [trending, setTrending] = useState(false);
  const pageSize = 30;

  const search = useCallback(
    async (q: string, pageNumber = 1, sort = sortBy, feat = featured, trend = trending) => {
      setLoading(true);
      setMessage(null);
      try {
        const params = new URLSearchParams({
          page_number: String(pageNumber),
          page_size: String(pageSize),
        });
        if (q) params.set("search", q);
        if (sort) params.set("sort_by", sort);
        if (feat) params.set("is_featured", "true");
        if (trend) params.set("is_trending", "true");
        const res = await request<any>(`/plugins/market/search?${params.toString()}`);
        const payload = res?.data ?? res;
        const list = Array.isArray(payload)
          ? payload
          : payload?.plugins || payload?.items || res?.plugins || [];
        setItems(list);
        setTotal(Number(payload?.total ?? res?.total ?? list.length ?? 0));
        setPage(pageNumber);
      } catch (err) {
        setMessage(`搜索失败：${errorText(err)}`);
        setItems([]);
      } finally {
        setLoading(false);
        setSearched(true);
      }
    },
    [sortBy, featured, trending],
  );

  useEffect(() => {
    void search("", 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function install(source: string) {
    try {
      await request("/plugins/install", { method: "POST", body: { source, force: false } });
      setMessage(`已安装 ${source}`);
      void search(query);
    } catch (err) {
      setMessage(`安装失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="插件市场" subtitle="搜索并安装官方/社区插件（/api/plugins/market/search）">
        <select
          className="input"
          style={{ width: 130, height: 30, fontSize: 12.5 }}
          value={sortBy}
          onChange={(e) => {
            setSortBy(e.target.value);
            void search(query, 1, e.target.value, featured, trending);
          }}
        >
          <option value="">默认排序</option>
          <option value="downloads">下载量</option>
          <option value="updated_at">最近更新</option>
          <option value="created_at">最新发布</option>
        </select>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12.5 }} className="muted">
          <input type="checkbox" checked={featured} onChange={(e) => { setFeatured(e.target.checked); void search(query, 1, sortBy, e.target.checked, trending); }} />
          精选
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12.5 }} className="muted">
          <input type="checkbox" checked={trending} onChange={(e) => { setTrending(e.target.checked); void search(query, 1, sortBy, featured, e.target.checked); }} />
          热门
        </label>
        <input
          className="input"
          style={{ width: 200, height: 30, fontSize: 13 }}
          placeholder="搜索插件…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void search(query, 1);
          }}
        />
        <button className="btn" onClick={() => void search(query, 1)}>
          搜索
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {searched && !loading && items.length === 0 ? <div className="empty-state">没有搜索结果</div> : null}
          {total > 0 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <span className="muted" style={{ fontSize: 12.5 }}>
                共 {total} 个 · 第 {page} / {Math.max(1, Math.ceil(total / pageSize))} 页
              </span>
              <button className="btn small" disabled={page <= 1 || loading} onClick={() => void search(query, page - 1)}>上一页</button>
              <button className="btn small" disabled={page * pageSize >= total || loading} onClick={() => void search(query, page + 1)}>下一页</button>
            </div>
          ) : null}
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {items.map((item, idx) => {
              const source = item.source || item.package || item.id || item.name;
              return (
                <div className="list-row" key={item.id || item.package || idx}>
                  <div className="list-main">
                    <div className="list-title">
                      <span className="name">{item.display_name || item.name || item.id}</span>
                      {item.version ? <span className="badge">v{item.version}</span> : null}
                      {item.category ? <span className="badge">{item.category}</span> : null}
                    </div>
                    <div className="list-desc">{item.description || item.summary || ""}</div>
                    <div className="list-meta">{source}</div>
                  </div>
                  <div className="list-side">
                    {source ? (
                      <button className="btn small primary" onClick={() => void install(String(source))}>
                        安装
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================ chat groups */

function isSystemGroup(g: any): boolean {
  return ["default", "cron", "subagents"].includes(String(g.id)) || ["default", "cron", "subagents"].includes(String(g.kind));
}

function groupName(g: any): string {
  const mapped: Record<string, string> = {
    default: "未分组",
    cron: "定时任务对话",
    subagents: "与子智能体的对话",
    Uncategorized: "未分组",
    "Scheduled tasks": "定时任务对话",
    Subagents: "与子智能体的对话",
  };
  return mapped[g.id] || mapped[g.kind] || mapped[g.name] || g.name || g.id;
}

function groupKindLabel(g: any): string {
  if (isSystemGroup(g)) return "系统分组";
  return "自定义分组";
}

export function GroupsPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const [groups, chats] = await Promise.all([
      request<any[]>("/chats/groups"),
      request<any[]>("/chats?limit=200"),
    ]);
    return {
      groups: Array.isArray(groups) ? groups : [],
      chats: Array.isArray(chats) ? chats : [],
    };
  });
  const [message, setMessage] = useState<string | null>(null);
  const groups: any[] = data?.groups || [];
  const chats: any[] = data?.chats || [];

  async function createGroup() {
    const name = window.prompt("新分组名称");
    if (!name || !name.trim()) return;
    try {
      await request("/chats/groups", { method: "POST", body: { name: name.trim() } });
      setMessage(`已创建分组 ${name.trim()}`);
      reload();
    } catch (err) {
      setMessage(`创建失败：${errorText(err)}`);
    }
  }

  async function renameGroup(group: any) {
    const name = window.prompt("重命名分组", groupName(group));
    if (!name || !name.trim()) return;
    try {
      await request(`/chats/groups/${encodeURIComponent(group.id)}`, {
        method: "PUT",
        body: { name: name.trim() },
      });
      setMessage("已重命名");
      reload();
    } catch (err) {
      setMessage(`重命名失败：${errorText(err)}`);
    }
  }

  async function deleteGroup(group: any) {
    if (!window.confirm(`删除分组「${groupName(group)}」？`)) return;
    try {
      await request(`/chats/groups/${encodeURIComponent(group.id)}`, { method: "DELETE" });
      setMessage("已删除分组");
      reload();
    } catch (err) {
      setMessage(`删除失败：${errorText(err)}`);
    }
  }

  async function assign(chat: any, groupId: string) {
    try {
      await request(`/chats/${encodeURIComponent(chat.id)}`, {
        method: "PUT",
        body: { group_id: groupId },
      });
      setMessage("已调整分组");
      reload();
    } catch (err) {
      setMessage(`调整失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="会话分组" subtitle={`${groups.length} 个分组 · ${chats.length} 个会话`}>
        <button className="btn primary" onClick={() => void createGroup()}>新建分组</button>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {groups.length === 0 ? <div className="empty-state">还没有分组</div> : null}
            {groups.map((g) => (
              <div className="list-row" key={g.id}>
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{groupName(g)}</span>
                    {g.pinned ? <span className="badge">置顶</span> : null}
                    <span className="badge">{groupKindLabel(g)}</span>
                  </div>
                  <div className="list-meta">{isSystemGroup(g) ? "系统分组" : `分组 ID：${g.id}`}</div>
                </div>
                <div className="list-side">
                  <button className="btn small ghost" onClick={() => void renameGroup(g)}>重命名</button>
                  <button className="btn small ghost danger" onClick={() => void deleteGroup(g)}>
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>会话归属</h3>
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {chats.map((c) => (
              <div className="list-row" key={c.id}>
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{c.name || "未命名会话"}</span>
                    {c.archived ? <span className="badge">已归档</span> : null}
                  </div>
                  <div className="list-meta">{c.id}</div>
                </div>
                <div className="list-side">
                  <select
                    className="input"
                    style={{ height: 30, fontSize: 12.5, maxWidth: 180 }}
                    value={c.group_id || ""}
                    onChange={(e) => void assign(c, e.target.value)}
                  >
                    <option value="">未分组</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>{groupName(g)}</option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== import */

export function ImportPage({ agentId }: { agentId: string }) {
  const base = `/agents/${encodeURIComponent(agentId)}/portability/imports`;
  const { data, loading, error, reload } = useLoad(async () => {
    const [sources, current] = await Promise.all([
      request<any[]>(`${base}/sources`).catch(() => []),
      request<any>(`${base}/jobs/current`).catch(() => null),
    ]);
    return { sources: Array.isArray(sources) ? sources : [], current };
  });
  const [job, setJob] = useState<any>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState<string | null>(null);
  const sources: any[] = data?.sources || [];

  useEffect(() => {
    if (data?.current && !job) setJob(data.current);
  }, [data, job]);

  // Poll the current job while active.
  useEffect(() => {
    if (!job?.job_id) return;
    if (job.state === "completed" || job.state === "failed" || job.state === "completed_with_issues") return;
    const timer = window.setInterval(async () => {
      try {
        const next = await request<any>(`${base}/jobs/${encodeURIComponent(job.job_id)}`);
        setJob(next);
      } catch {
        /* ignore */
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [job?.job_id, job?.state]);

  async function scan() {
    const chosen = sources.filter((s) => selected[s.source]).map((s) => s.source);
    if (!chosen.length) {
      setMessage("请先勾选要导入的来源（Codex / Qoder）");
      return;
    }
    try {
      const created = await request<any>(`${base}/jobs`, {
        method: "POST",
        body: { sources: chosen },
      });
      setJob(created);
      setMessage("已开始扫描");
    } catch (err) {
      setMessage(`扫描失败：${errorText(err)}`);
    }
  }

  async function startImport() {
    if (!job?.job_id) return;
    const selections: Record<string, any> = {};
    for (const provider of job.providers || []) {
      const choice = provider.selection || {};
      selections[provider.source] = {
        sessions: choice.sessions !== false,
        memory: (provider.assets || []).filter((a: any) => a.asset_type === "memory").map((a: any) => a.source_id),
        cron: (provider.assets || []).filter((a: any) => a.asset_type === "cron").map((a: any) => a.source_id),
        skills: (provider.assets || []).filter((a: any) => a.asset_type === "skill").map((a: any) => a.source_id),
        mcp: (provider.assets || []).filter((a: any) => a.asset_type === "mcp").map((a: any) => a.source_id),
        plugins: (provider.assets || []).filter((a: any) => a.asset_type === "plugin").map((a: any) => a.source_id),
      };
    }
    try {
      const next = await request<any>(`${base}/jobs/${encodeURIComponent(job.job_id)}/start`, {
        method: "POST",
        body: { selections, allow_plugin_execution: false },
      });
      setJob(next);
      setMessage("已开始导入");
    } catch (err) {
      setMessage(`导入失败：${errorText(err)}`);
    }
  }

  async function cancelImport() {
    if (!job?.job_id) return;
    try {
      const next = await request<any>(`${base}/jobs/${encodeURIComponent(job.job_id)}/cancel`, {
        method: "POST",
      });
      setJob(next);
    } catch (err) {
      setMessage(`取消失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="从 Codex / Qoder 导入" subtitle={`智能体 ${agentId} · /agents/{id}/portability/imports`}>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}

          <h3 style={{ fontSize: 14, fontWeight: 500, margin: "0 0 8px" }}>可导入来源</h3>
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {sources.length === 0 ? <div className="empty-state">没有可用来源</div> : null}
            {sources.map((s) => (
              <div className="list-row" key={s.source}>
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{s.name || s.source}</span>
                    <span className={`badge ${s.plugin_state === "available" ? "ok" : "warn"}`}>
                      {s.plugin_state === "available"
                        ? "插件可用"
                        : s.plugin_state === "missing"
                          ? "插件未安装"
                          : s.plugin_state === "disabled"
                            ? "插件已停用"
                            : s.plugin_state === "failed"
                              ? "插件加载失败"
                              : `插件 ${s.plugin_state}`}
                    </span>
                    {s.detected ? <span className="badge ok">检测到本地数据</span> : <span className="badge">未检测到</span>}
                  </div>
                  <div className="list-meta">{s.plugin_id}</div>
                </div>
                <div className="list-side">
                  <Toggle
                    on={!!selected[s.source]}
                    onChange={(next) => setSelected((prev) => ({ ...prev, [s.source]: next }))}
                  />
                </div>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button className="btn primary" onClick={() => void scan()}>开始扫描</button>
            {job && job.state === "awaiting_selection" ? (
              <button className="btn primary" onClick={() => void startImport()}>开始导入所选内容</button>
            ) : null}
            {job && (job.state === "running" || job.state === "scanning") ? (
              <button className="btn" onClick={() => void cancelImport()}>取消</button>
            ) : null}
            {job ? <span className="badge">任务状态：{job.state}</span> : null}
          </div>

          {job ? (
            <>
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>任务快照（{job.job_id}）</h3>
              <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
                {(job.providers || []).map((p: any) => (
                  <div className="list-row" key={p.source}>
                    <div className="list-main">
                      <div className="list-title">
                        <span className="name">{p.source}</span>
                        <span className="badge">{p.state}</span>
                      </div>
                      <div className="list-meta">
                        会话 {p.sessions_processed ?? 0}/{p.sessions_total ?? 0} · 已导入 {p.sessions_imported ?? 0}
                      </div>
                      {(p.assets || []).length ? (
                        <div className="list-desc">
                          {(p.assets || []).map((a: any) => `${a.asset_type}:${a.name || a.source_id}(${a.state})`).join(" · ")}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
                {(job.logs || []).length ? (
                  <pre style={{ margin: 0, maxHeight: 200, overflow: "auto", fontFamily: "var(--ds-font-family-code)", fontSize: 11.5, whiteSpace: "pre-wrap" }}>
                    {(job.logs || []).slice(-30).join("\n")}
                  </pre>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}


/* ================================================================== account */

export function AccountPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const [status, verify] = await Promise.all([
      request<any>("/auth/status").catch(() => null),
      request<any>("/auth/verify").catch(() => null),
    ]);
    return { status, verify };
  });
  const [message, setMessage] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");
  const status = data?.status;

  async function login() {
    try {
      const res = await request<{ token: string; username: string }>("/auth/login", {
        method: "POST",
        body: { username: username.trim(), password },
      });
      setApiToken(res.token);
      setMessage(`已登录为 ${res.username}`);
      setPassword("");
      reload();
    } catch (err) {
      setMessage(`登录失败：${errorText(err)}`);
    }
  }

  async function register() {
    try {
      const res = await request<{ token?: string; username?: string }>("/auth/register", {
        method: "POST",
        body: {
          username: username.trim(),
          password,
          ...(invite.trim() ? { invite_code: invite.trim() } : {}),
        },
      });
      if (res?.token) setApiToken(res.token);
      setMessage("注册成功");
      setPassword("");
      reload();
    } catch (err) {
      setMessage(`注册失败：${errorText(err)}`);
    }
  }

  async function updateProfile() {
    const current = window.prompt("当前密码");
    if (current === null) return;
    const newUsername = window.prompt("新用户名（留空表示不修改）", status ? "" : "") || "";
    const newPassword = window.prompt("新密码（留空表示不修改）") || "";
    if (!newUsername && !newPassword) return;
    try {
      await request("/auth/update-profile", {
        method: "POST",
        body: {
          current_password: current,
          ...(newUsername ? { new_username: newUsername } : {}),
          ...(newPassword ? { new_password: newPassword } : {}),
        },
      });
      setMessage("资料已更新，请重新登录");
      setApiToken("");
      reload();
    } catch (err) {
      setMessage(`更新失败：${errorText(err)}`);
    }
  }

  async function revokeCurrent() {
    try {
      await request("/auth/revoke-token", { method: "POST", body: {} });
      setApiToken("");
      setMessage("当前令牌已撤销");
      window.location.reload();
    } catch (err) {
      setMessage(`撤销失败：${errorText(err)}`);
    }
  }

  async function revokeAll() {
    if (!window.confirm("撤销全部令牌？所有已登录设备都会被登出。")) return;
    try {
      await request("/auth/revoke-all-tokens", { method: "POST", body: {} });
      setApiToken("");
      setMessage("全部令牌已撤销");
      window.location.reload();
    } catch (err) {
      setMessage(`撤销失败：${errorText(err)}`);
    }
  }

  const loggedIn = !!data?.verify?.username;
  const hasUsers = !!status?.has_users;
  const enabled = !!status?.enabled;

  return (
    <div className="page">
      <PageHeader title="账号与安全" subtitle="登录、注册、令牌与资料（/api/auth/*）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          <div className="card" style={{ marginBottom: 12 }}>
            <dl className="kv">
              <dt>认证开关</dt>
              <dd>{status ? (enabled ? "已开启" : "未开启（本地免认证）") : "未知"}</dd>
              <dt>已注册用户</dt>
              <dd>{status ? (hasUsers ? "是" : "否（可注册首个账号）") : "—"}</dd>
              <dt>当前登录用户</dt>
              <dd>{loggedIn ? data?.verify?.username : getApiToken() ? "（令牌无效）" : "未登录"}</dd>
              <dt>部署类型</dt>
              <dd>{status?.deployment_type || "—"}</dd>
              <dt>开放注册</dt>
              <dd>{status?.registration_enabled === undefined ? "—" : status.registration_enabled ? "是" : "否"}</dd>
            </dl>
          </div>

          <div className="card" style={{ marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="card-title">{!hasUsers && enabled ? "注册首个账号" : "登录"}</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="input" style={{ maxWidth: 200 }} placeholder="用户名" value={username} onChange={(e) => setUsername(e.target.value)} />
              <input className="input" style={{ maxWidth: 200 }} type="password" placeholder="密码" value={password} onChange={(e) => setPassword(e.target.value)} />
              {!hasUsers && enabled ? (
                <input className="input" style={{ maxWidth: 160 }} placeholder="邀请码（可选）" value={invite} onChange={(e) => setInvite(e.target.value)} />
              ) : null}
              {!hasUsers && enabled ? (
                <button className="btn primary" onClick={() => void register()}>注册</button>
              ) : null}
              <button className="btn" onClick={() => void login()}>登录</button>
            </div>
          </div>

          <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn" onClick={() => void updateProfile()}>修改用户名 / 密码</button>
            <button className="btn" onClick={() => void revokeCurrent()}>撤销当前令牌</button>
            <button className="btn danger" onClick={() => void revokeAll()}>撤销全部令牌</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================== hub console */

function JsonList({ data }: { data: any }) {
  if (data && typeof data === "object" && data.__error) {
    return <div className="chat-error">{String(data.__error)}</div>;
  }
  const rows: any[] | null = Array.isArray(data)
    ? data
    : data && Array.isArray(data.items)
      ? data.items
      : data && Array.isArray(data.users)
        ? data.users
        : data && Array.isArray(data.events)
          ? data.events
          : null;
  if (rows) {
    return (
      <>
        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>共 {rows.length} 条</div>
        {rows.length === 0 ? <div className="muted" style={{ fontSize: 12.5 }}>暂无数据</div> : null}
        {rows.map((row: any, idx: number) => (
          <div className="list-row" key={row.id || row.user_id || row.runtime_id || idx}>
            <div className="list-main">
              <div className="list-title">
                <span className="name">{row.name || row.username || row.title || row.id || row.action || "记录"}</span>
                {row.status ? <span className="badge">{String(row.status)}</span> : null}
                {row.role ? <span className="badge">{String(row.role)}</span> : null}
              </div>
              <div className="list-meta" style={{ wordBreak: "break-word" }}>{JSON.stringify(row).slice(0, 220)}</div>
            </div>
          </div>
        ))}
      </>
    );
  }
  return (
    <pre style={{ margin: 0, maxHeight: 420, overflow: "auto", fontFamily: "var(--ds-font-family-code)", fontSize: 11.5, whiteSpace: "pre-wrap" }}>
      {JSON.stringify(data, null, 2)}
    </pre>
  );
}

export function HubPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const probe = await request<any>("/hub/healthz").catch((err) => ({
      __error: errorText(err),
    }));
    if (probe?.__error) {
      const reason = probe.__error === "Not Found" ? "未找到 Hub 接口（404 Not Found）" : probe.__error;
      return { available: false, reason };
    }
    const [health, me, runtimes, overview] = await Promise.all([
      Promise.resolve(probe),
      request<any>("/hub/me").catch(() => null),
      request<any>("/hub/runtimes?page=1&page_size=50").catch(() => null),
      request<any>("/hub/admin/overview").catch(() => null),
    ]);
    return { available: true, health, me, runtimes, overview };
  });
  const [message, setMessage] = useState<string | null>(null);
  const runtimes: any[] = data?.runtimes?.items || data?.runtimes?.runtimes || [];
  const [tab, setTab] = useState<
    "overview" | "runtimes" | "users" | "audit" | "credentials" | "images" | "settings"
  >("overview");
  const [tabData, setTabData] = useState<any>(null);
  const [tabLoading, setTabLoading] = useState(false);
  const [newUser, setNewUser] = useState({ username: "", password: "", role: "user" });
  const [credForm, setCredForm] = useState({ scope: "global", name: "", value: "" });
  const [pullRef, setPullRef] = useState("");
  const [newRuntimeId, setNewRuntimeId] = useState("");
  const [autoStart, setAutoStart] = useState(false);
  const [settingsRev, setSettingsRev] = useState<number | null>(null);
  const [settingsDraft, setSettingsDraft] = useState("");
  // openTab 竞态防护：每次切 tab 递增，请求返回时仅最新 seq 才允许 setState
  const tabSeqRef = useRef(0);

  const HUB_TABS: Array<[typeof tab, string, string]> = [
    ["overview", "概览", "/hub/admin/overview"],
    ["runtimes", "运行时", "/hub/runtimes?page=1&page_size=50"],
    ["users", "用户", "/hub/admin/users?page=1&page_size=50"],
    ["audit", "审计", "/hub/admin/audit?page=1&page_size=50"],
    ["credentials", "凭据", "/hub/credentials?page=1&page_size=50"],
    ["images", "镜像", "/hub/images"],
    ["settings", "设置", "/hub/admin/settings"],
  ];

  async function openTab(next: typeof tab) {
    const seq = ++tabSeqRef.current;
    setTab(next);
    setTabData(null);
    setTabLoading(false);
    if (!data?.available) return;
    const entry = HUB_TABS.find(([key]) => key === next);
    if (!entry || next === "overview" || next === "runtimes") {
      setTabData(next === "overview" ? data?.overview : data?.runtimes);
      return;
    }
    setTabLoading(true);
    try {
      const res = await request<any>(entry[2]);
      // 期间用户又切了 tab → 本次结果已过期，丢弃
      if (seq !== tabSeqRef.current) return;
      setTabData(res);
    } catch (err) {
      if (seq !== tabSeqRef.current) return;
      setTabData({ __error: errorText(err) });
    } finally {
      if (seq === tabSeqRef.current) setTabLoading(false);
    }
  }

  useEffect(() => {
    if (data?.available) void openTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.available]);

  useEffect(() => {
    if (tab === "settings" && tabData && typeof tabData === "object") {
      setSettingsRev(typeof tabData.revision === "number" ? tabData.revision : 0);
      setSettingsDraft(JSON.stringify(tabData.config ?? tabData, null, 2));
    }
  }, [tab, tabData]);

  // 返回是否成功：调用方据此决定是否清空表单输入；失败时保留用户输入。
  async function hubCall(path: string, method: string, body?: unknown, okMsg?: string): Promise<boolean> {
    try {
      await requestJson(path, { method, body });
      setMessage(okMsg || "操作成功");
      await openTab(tab);
      return true;
    } catch (err) {
      setMessage(`操作失败：${errorText(err)}`);
      return false;
    }
  }

  async function changeHubPassword() {
    const pw = window.prompt("Hub 账号新密码");
    if (!pw) return;
    try {
      await requestJson("/hub/me/password", { method: "POST", body: { new_password: pw } });
      setMessage("Hub 密码已修改");
    } catch (err) {
      setMessage(`修改失败：${errorText(err)}`);
    }
  }

  async function runtimeAction(id: string, action: "start" | "stop" | "restart") {
    try {
      const path =
        action === "restart"
          ? `/hub/runtimes/${encodeURIComponent(id)}/rebuild`
          : `/hub/runtimes/${encodeURIComponent(id)}/${action}`;
      await requestJson(path, { method: "POST" });
      setMessage(`运行时 ${id} 操作已提交`);
      reload();
    } catch (err) {
      setMessage(`操作失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="Hub 控制台" subtitle="多用户控制面（qwenpaw hub 提供，/api/hub/*）">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">连接 Hub…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {data && !data.available ? (
            <div className="card">
              <div className="card-title">当前实例不是 Hub 控制台</div>
              <div className="card-desc">
                /api/hub/healthz 探测失败：{data.reason}。Hub 多用户控制台由独立进程 <code>qwenpaw hub</code> 提供；
                以 Hub 模式运行后，本页面会自动显示健康状态、Runtime 列表、用户与审计概览。
              </div>
            </div>
          ) : null}
          {data?.available ? (
            <>
              <div className="card" style={{ marginBottom: 12 }}>
                <div className="card-title">Hub 状态</div>
                <dl className="kv">
                  <dt>健康检查</dt>
                  <dd>{JSON.stringify(data.health).slice(0, 200)}</dd>
                  <dt>当前用户</dt>
                  <dd>{data.me ? JSON.stringify(data.me).slice(0, 200) : "—"}</dd>
                  <dt>概览</dt>
                  <dd>{data.overview ? JSON.stringify(data.overview).slice(0, 300) : "—"}</dd>
                </dl>
                <div style={{ marginTop: 8 }}>
                  <button className="btn small" onClick={() => void changeHubPassword()}>修改 Hub 密码</button>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
                {HUB_TABS.map(([key, label]) => (
                  <button
                    key={key}
                    className={`btn small ${tab === key ? "primary" : ""}`}
                    onClick={() => void openTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="card">
                {tabLoading ? <div className="empty-state">加载中…</div> : null}
                {tab === "runtimes" ? (
                  <>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
                      <input
                        className="input"
                        style={{ maxWidth: 220, height: 32 }}
                        placeholder="新运行时 ID"
                        value={newRuntimeId}
                        onChange={(e) => setNewRuntimeId(e.target.value)}
                      />
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12.5 }} className="muted">
                        <input type="checkbox" checked={autoStart} onChange={(e) => setAutoStart(e.target.checked)} />
                        创建后自动启动
                      </label>
                      <button
                        className="btn primary small"
                        disabled={!newRuntimeId.trim()}
                        onClick={() =>
                          void hubCall(
                            "/hub/runtimes",
                            "POST",
                            { runtime_id: newRuntimeId.trim(), auto_start: autoStart },
                            `已创建 runtime ${newRuntimeId.trim()}`,
                          ).then((ok) => {
                            if (ok) setNewRuntimeId("");
                          })
                        }
                      >
                        创建运行时
                      </button>
                    </div>
                    <div className="card-title">运行时（{runtimes.length}）</div>
                    {runtimes.length === 0 ? <div className="muted" style={{ fontSize: 12.5 }}>暂无运行时</div> : null}
                    {runtimes.map((rt: any, idx: number) => {
                      const id = rt.id || rt.runtime_id || rt.name || String(idx);
                      return (
                        <div className="list-row" key={id}>
                          <div className="list-main">
                            <div className="list-title">
                              <span className="name">{rt.name || id}</span>
                              {rt.status ? <span className="badge">{rt.status}</span> : null}
                            </div>
                            <div className="list-meta">{JSON.stringify(rt).slice(0, 160)}</div>
                          </div>
                          <div className="list-side">
                            <button className="btn small" onClick={() => void runtimeAction(id, "start")}>启动</button>
                            <button className="btn small" onClick={() => void runtimeAction(id, "stop")}>停止</button>
                            <button className="btn small ghost" onClick={() => void runtimeAction(id, "restart")}>重建</button>
                            <button
                              className="btn small ghost danger"
                              onClick={() => {
                                if (window.confirm(`删除 runtime ${id}？`)) {
                                  void hubCall(`/hub/runtimes/${encodeURIComponent(id)}`, "DELETE", undefined, `已删除运行时 ${id}`);
                                }
                              }}
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </>
                ) : null}
                {tab === "users" ? (
                  <>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                      <input className="input" style={{ maxWidth: 160, height: 32 }} placeholder="用户名" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} />
                      <input className="input" style={{ maxWidth: 160, height: 32 }} type="password" placeholder="密码" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} />
                      <select className="input" style={{ maxWidth: 120, height: 32 }} value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
                        <option value="user">user</option>
                        <option value="admin">admin</option>
                      </select>
                      <button
                        className="btn primary small"
                        disabled={!newUser.username.trim() || !newUser.password}
                        onClick={() =>
                          void hubCall("/hub/admin/users", "POST", newUser, `已创建用户 ${newUser.username}`).then((ok) => {
                            if (ok) setNewUser({ username: "", password: "", role: "user" });
                          })
                        }
                      >
                        创建用户
                      </button>
                    </div>
                    {(tabData?.items || []).map((u: any) => (
                      <div className="list-row" key={u.user_id || u.id}>
                        <div className="list-main">
                          <div className="list-title">
                            <span className="name">{u.username || u.user_id}</span>
                            <span className="badge">{u.role || "user"}</span>
                            {u.disabled ? <span className="badge err">已禁用</span> : <span className="badge ok">启用</span>}
                          </div>
                          <div className="list-meta">{u.user_id || u.id}</div>
                        </div>
                        <div className="list-side">
                          <button className="btn small" onClick={() => void hubCall(`/hub/admin/users/${encodeURIComponent(u.user_id || u.id)}`, "PATCH", { disabled: !u.disabled })}>
                            {u.disabled ? "启用" : "禁用"}
                          </button>
                          <button className="btn small ghost" onClick={() => void hubCall(`/hub/admin/users/${encodeURIComponent(u.user_id || u.id)}`, "PATCH", { role: u.role === "admin" ? "user" : "admin" })}>
                            {u.role === "admin" ? "降为用户" : "设为管理员"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </>
                ) : null}
                {tab === "credentials" ? (
                  <>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                      <input className="input" style={{ maxWidth: 120, height: 32 }} placeholder="scope" value={credForm.scope} onChange={(e) => setCredForm({ ...credForm, scope: e.target.value })} />
                      <input className="input" style={{ maxWidth: 160, height: 32 }} placeholder="name" value={credForm.name} onChange={(e) => setCredForm({ ...credForm, name: e.target.value })} />
                      <input className="input" style={{ maxWidth: 200, height: 32 }} type="password" placeholder="value" value={credForm.value} onChange={(e) => setCredForm({ ...credForm, value: e.target.value })} />
                      <button
                        className="btn primary small"
                        disabled={!credForm.scope.trim() || !credForm.name.trim()}
                        onClick={() =>
                          void hubCall("/hub/credentials", "PUT", credForm, "凭据已保存").then((ok) => {
                            if (ok) setCredForm({ ...credForm, name: "", value: "" });
                          })
                        }
                      >
                        保存凭据
                      </button>
                    </div>
                    {(tabData?.items || []).map((c: any, idx: number) => (
                      <div className="list-row" key={`${c.scope}-${c.name}-${idx}`}>
                        <div className="list-main">
                          <div className="list-title">
                            <span className="name">{c.name}</span>
                            <span className="badge">{c.scope}</span>
                          </div>
                          <div className="list-meta">{c.updated_at || c.created_at || ""}</div>
                        </div>
                        <div className="list-side">
                          <button
                            className="btn small ghost danger"
                            onClick={() =>
                              void hubCall(
                                `/hub/credentials/${encodeURIComponent(c.scope)}/${encodeURIComponent(c.name)}`,
                                "DELETE",
                                undefined,
                                `已删除凭据 ${c.name}`,
                              )
                            }
                          >
                            删除
                          </button>
                        </div>
                      </div>
                    ))}
                  </>
                ) : null}
                {tab === "images" ? (
                  <>
                    <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                      <input className="input" placeholder="镜像引用，如 agentscope/qwenpaw:latest" value={pullRef} onChange={(e) => setPullRef(e.target.value)} />
                      <button
                        className="btn primary small"
                        disabled={!pullRef.trim()}
                        onClick={() => {
                          // 拉取成功后再清空输入；失败保留镜像引用
                          void hubCall("/hub/images/pulls", "POST", { reference: pullRef.trim() }, "已开始拉取镜像").then((ok) => {
                            if (ok) setPullRef("");
                          });
                        }}
                      >
                        拉取镜像
                      </button>
                    </div>
                    {tabData ? <JsonList data={tabData} /> : null}
                  </>
                ) : null}
                {tab === "settings" ? (
                  <>
                    <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>revision {settingsRev ?? "—"}</div>
                    <textarea
                      className="input"
                      style={{ width: "100%", height: 260, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12, lineHeight: 1.5 }}
                      value={settingsDraft}
                      spellCheck={false}
                      onChange={(e) => setSettingsDraft(e.target.value)}
                    />
                    <div style={{ marginTop: 8 }}>
                      <button
                        className="btn primary small"
                        onClick={() => {
                          try {
                            const config = JSON.parse(settingsDraft);
                            void hubCall("/hub/admin/settings", "PUT", { revision: settingsRev ?? 0, config }, "设置已保存");
                          } catch (err) {
                            setMessage(`JSON 解析失败：${errorText(err)}`);
                          }
                        }}
                      >
                        保存设置
                      </button>
                    </div>
                  </>
                ) : null}
                {tab === "audit" && tabData ? <JsonList data={tabData} /> : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}


/* =================================================================== more */

interface MoreItem {
  page: PageKey;
  label: string;
  desc: string;
}

const MORE_GROUPS: Array<{ title: string; items: MoreItem[] }> = [
  {
    title: "工作区",
    items: [
      { page: "files", label: "文件", desc: "浏览、编辑与上传工作区文件" },
      { page: "groups", label: "会话分组", desc: "管理自定义分组与会话归属" },
      { page: "import", label: "从 Codex/Qoder 导入", desc: "迁移聊天记录、技能与配置" },
      { page: "terminal", label: "终端", desc: "xterm 真实 shell 会话" },
      { page: "git", label: "Git 与检查点", desc: "变更、提交与工作区快照" },
    ],
  },
  {
    title: "自动化",
    items: [
      { page: "cron", label: "定时任务", desc: "Cron 计划任务管理" },
      { page: "heartbeat", label: "心跳", desc: "定时自检与摘要" },
      { page: "modes", label: "运行模式", desc: "顾问 / 编码 / 自定义 Loop 模式" },
      { page: "memory", label: "记忆", desc: "查看与编辑本地 Markdown 记忆" },
    ],
  },
  {
    title: "扩展",
    items: [
      { page: "skills", label: "技能", desc: "当前智能体的技能开关" },
      { page: "skillpool", label: "技能池", desc: "技能池与 Hub 安装" },
      { page: "plugins", label: "插件", desc: "已安装插件的配置与启停" },
      { page: "pluginmarket", label: "插件市场", desc: "搜索与安装插件" },
      { page: "mcp", label: "MCP 服务", desc: "MCP 客户端管理" },
      { page: "channels", label: "渠道", desc: "钉钉 / 飞书 / QQ 等消息渠道" },
      { page: "access", label: "访问控制", desc: "渠道白名单、黑名单与待审批请求" },
      { page: "pawapps", label: "PawApp", desc: "应用中心插件" },
      { page: "acp", label: "ACP 集成", desc: "Agent Communication Protocol" },
      { page: "env", label: "环境变量", desc: "API Key 与运行环境变量" },
    ],
  },
  {
    title: "设置",
    items: [
      { page: "models", label: "模型", desc: "模型提供商与模型池配置" },
      { page: "agents", label: "智能体", desc: "新建、复制、启停与排序" },
      { page: "usage", label: "用量统计", desc: "Token 消耗与调用明细" },
      { page: "backup", label: "备份与恢复", desc: "归档、恢复与导入备份" },
      { page: "community", label: "社区", desc: "社区帖子、发帖与评论" },
      { page: "account", label: "账号与安全", desc: "登录、注册与令牌管理" },
      { page: "hub", label: "Hub 控制台", desc: "多用户控制面" },
      { page: "settings", label: "运行与安全", desc: "沙箱、工具守卫与运行配置" },
    ],
  },
];

export function MorePage({ onNavigate }: { onNavigate: (page: PageKey) => void }) {
  return (
    <div className="page">
      <PageHeader title="更多" subtitle="全部功能与设置入口" />
      <div className="page-body">
        <div className="page-body-inner">
          {MORE_GROUPS.map((group) => (
            <section key={group.title} className="more-group">
              <h3 className="more-group-title">{group.title}</h3>
              <div className="more-grid">
                {group.items.map((item) => (
                  <button
                    key={item.page}
                    className="more-card"
                    onClick={() => onNavigate(item.page)}
                  >
                    <span className="more-card-label">{item.label}</span>
                    <span className="more-card-desc">{item.desc}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
