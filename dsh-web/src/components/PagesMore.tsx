import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PageKey } from "./Sidebar";
import { apiUrl, authHeaders, getApiToken, request, setApiToken } from "../api/client";
import { qp } from "../api/qwenpaw";
import { formatBytes, formatTime } from "../lib/format";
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
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadList = useCallback(async () => {
    try {
      const status = await request<{ enabled?: boolean }>("/terminals/status").catch(
        () => null,
      );
      setStatusEnabled(status ? status.enabled !== false : true);
      const list = await request<any[]>(`/terminals/${groupRef.current}`);
      const items = Array.isArray(list) ? list : [];
      setTerminals(items);
      setActiveId((cur) => cur || items[0]?.id || items[0]?.terminal_id || null);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    groupRef.current = chatId || groupRef.current;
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
        } catch (err) {
          if (!stopped) setError(errorText(err));
          return;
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
        <button className="btn" onClick={() => setFullscreen((v) => !v)}>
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

export function GitPage({ chatId }: { chatId: string | null }) {
  const [status, setStatus] = useState<any>(null);
  const [branches, setBranches] = useState<any[]>([]);
  const [log, setLog] = useState<any[]>([]);
  const [diff, setDiff] = useState<string>("");
  const [diffPath, setDiffPath] = useState<string>("");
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

  async function viewDiff(file: any) {
    setDiffPath(file.path);
    try {
      const res = await request<{ diff?: string }>(
        `/workspace/git/diff?path=${encodeURIComponent(file.path)}${file.staged ? "&staged=true" : ""}`,
        { headers },
      );
      setDiff(res?.diff || "");
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function action(path: string, body?: unknown) {
    try {
      await request(path, { method: "POST", body: body ?? {}, headers });
      await reload();
      if (diffPath) await viewDiff({ path: diffPath });
    } catch (err) {
      setError(errorText(err));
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
                  <div className="list-main" style={{ cursor: "pointer" }} onClick={() => void viewDiff(file)}>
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
                        <button className="btn small danger" onClick={() => void action("/workspace/git/discard", { paths: [file.path] })}>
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
                void action("/workspace/git/commit", { message }).then(() => setMessage(""));
              }}
            >
              提交已暂存
            </button>
          </div>

          {diffPath ? (
            <div className="card" style={{ marginTop: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}>{diffPath}</span>
                <div style={{ flex: 1 }} />
                <button className="icon-btn" onClick={() => setDiffPath("")}>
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
                    onClick={() => {
                      setDiffPath(`commit ${String(c.hash).slice(0, 8)}`);
                      request<{ diff?: string }>(
                        `/workspace/git/commit-diff?commit_hash=${encodeURIComponent(c.hash)}`,
                        { headers },
                      )
                        .then((r) => setDiff(r?.diff || ""))
                        .catch((err) => setError(errorText(err)));
                    }}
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
  const [schemas, setSchemas] = useState<Record<string, any>>({});
  const [view, setView] = useState<"form" | "json">("form");

  useEffect(() => {
    request<Record<string, any>>("/config/channels/schemas")
      .then((res) => setSchemas(res || {}))
      .catch(() => setSchemas({}));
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

  function setField(name: string, value: unknown) {
    const next = { ...parsedDraft, [name]: value };
    setDraft(JSON.stringify(next, null, 2));
  }

  async function startQr() {
    if (!selected) return;
    setBusy(true);
    setQrStatus("正在获取二维码…");
    try {
      const res = await request<any>(
        `/config/channels/${encodeURIComponent(selected)}/qrcode`,
      );
      const img = res?.qrcode_img || res?.image || null;
      const token = res?.poll_token || res?.token || null;
      setQrImage(img);
      setQrToken(token);
      setQrStatus("等待扫码…");
      if (token) void pollQr(selected, token);
    } catch (err) {
      setQrStatus(`获取二维码失败：${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function pollQr(name: string, token: string) {
    for (let i = 0; i < 30; i += 1) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        const st = await request<any>(
          `/config/channels/${encodeURIComponent(name)}/qrcode/status?token=${encodeURIComponent(token)}`,
        );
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
          if (mergedJson) setDraft(mergedJson);
          if (mergedJson && window.confirm("扫码成功，是否立即保存该渠道配置？")) {
            try {
              await request(`/config/channels/${encodeURIComponent(name)}`, {
                method: "PUT",
                body: mergedObj,
              });
              setMessage("扫码成功，已保存配置");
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
        setQrStatus(`查询失败：${errorText(err)}`);
        break;
      }
    }
  }

  async function cancelQr() {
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
    localized(schemas?.[name]?.label) || channelNameZh(name);

  useEffect(() => {
    if (names.length && (!selected || !names.includes(selected))) {
      setSelected(enabledNames[0] || names[0]);
    }
  }, [names, enabledNames, selected]);

  useEffect(() => {
    if (selected && channels[selected] !== undefined) {
      setDraft(JSON.stringify(channels[selected], null, 2));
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
      reload();
    } catch (err) {
      setMessage(`保存失败：${errorText(err)}`);
    } finally {
      setBusy(false);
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
                    {message ? <span className="muted" style={{ fontSize: 12.5 }}>{message}</span> : null}
                  </div>
                  {qrStatus ? (
                    <div className="card" style={{ marginBottom: 10, display: "flex", gap: 12, alignItems: "center" }}>
                      {qrImage ? (
                        <img
                          src={qrImage.startsWith("data:") || qrImage.startsWith("http") ? qrImage : `data:image/png;base64,${qrImage}`}
                          alt="QR"
                          style={{ width: 140, height: 140, borderRadius: 8, background: "#fff", objectFit: "contain" }}
                        />
                      ) : null}
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <div style={{ fontSize: 13 }}>扫码登录 · {selected}</div>
                        <div className="muted" style={{ fontSize: 12.5 }}>{qrStatus}</div>
                        <div>
                          <button className="btn small" onClick={() => void cancelQr()}>取消二维码</button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {view === "form" && fields.length ? (
                    <div className="card channel-form-grid">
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
                      onChange={(e) => setDraft(e.target.value)}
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

/* ================================================================== memory */

export function MemoryPage({ agentId }: { agentId: string }) {
  const { data, loading, error, reload } = useLoad(() =>
    request<any[]>("/workspace/memory"),
  );
  const [selected, setSelected] = useState<string>("");
  const [content, setContent] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const files = Array.isArray(data) ? data : [];

  async function open(file: any) {
    const path = file.path || file.filename;
    setSelected(path);
    setMessage(null);
    try {
      const res = await request<{ content?: string }>(
        `/workspace/memory/${encodeURIComponent(path)}`,
      );
      setContent(res?.content || "");
    } catch (err) {
      setMessage(`读取失败：${errorText(err)}`);
    }
  }

  async function save() {
    if (!selected) return;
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
    try {
      const res = await request(`/agents/${encodeURIComponent(agentId)}/memory/reindex?scope=all`, {
        method: "POST",
      });
      setMessage(`重建索引：${JSON.stringify(res)}`);
    } catch (err) {
      setMessage(`重建失败：${errorText(err)}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="记忆" subtitle="ReMe 驱动的本地 Markdown 记忆，可读可编辑">
        <button className="btn" onClick={() => void reindex()}>
          重建索引
        </button>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <div style={{ width: 240, flex: "none", maxHeight: 520, overflow: "auto" }}>
              {files.map((file) => {
                const path = file.path || file.filename;
                return (
                  <button
                    key={path}
                    className={`sb-row ${selected === path ? "active" : ""}`}
                    onClick={() => void open(file)}
                    title={path}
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
  coding: { name: "编码模式", desc: "面向代码工作区的 Coding 模式" },
  custom: { name: "自定义循环", desc: "自定义 Gate 流程" },
};

function loopTitle(loop: any): string {
  const id = String(loop.id || loop.name || "");
  const known = LOOP_META_ZH[id.split(":")[0]];
  if (known && (loop.name === loop.id || !loop.name)) return known.name;
  if (loop.name && loop.name !== loop.id) return String(loop.name);
  return known?.name || id || "循环模式";
}

function loopDesc(loop: any): string {
  const id = String(loop.id || loop.name || "");
  const desc = String(loop.description || "");
  const known = LOOP_META_ZH[id.split(":")[0]];
  if (known && (!desc || desc === "The standard guarded agent loop." || /^[A-Za-z0-9 .,'-]+$/.test(desc))) {
    return known.desc;
  }
  return desc;
}

export function ModesPage() {
  const { data, loading, error, reload } = useLoad(async () => {
    const [advisor, coding, loops, loopsStatus] = await Promise.all([
      request<any>("/advisor-mode").catch(() => null),
      request<any>("/coding-mode").catch(() => null),
      request<any[]>("/loops").catch(() => []),
      request<any>("/loops/status").catch(() => null),
    ]);
    return {
      advisor,
      coding,
      loops: Array.isArray(loops) ? loops : [],
      loopsStatus,
    };
  });
  const [message, setMessage] = useState<string | null>(null);

  async function updateAdvisor(patch: Record<string, unknown>) {
    try {
      await request("/advisor-mode", { method: "POST", body: patch });
      setMessage("Advisor 模式已更新");
      reload();
    } catch (err) {
      setMessage(`更新失败：${errorText(err)}`);
    }
  }

  async function toggleCoding(enabled: boolean) {
    try {
      await request("/coding-mode", { method: "POST", body: { enabled } });
      setMessage(enabled ? "Coding 模式已开启" : "Coding 模式已关闭");
      reload();
    } catch (err) {
      setMessage(`更新失败：${errorText(err)}`);
    }
  }

  const advisor = data?.advisor;
  const coding = data?.coding;
  const loops: any[] = data?.loops || [];

  return (
    <div className="page">
      <PageHeader title="运行模式" subtitle="Advisor / Coding / Loop 模式与状态">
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
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "0 0 8px" }}>Advisor 模式</h3>
              <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>启用 Advisor</span>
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
                  <dt>Advisor 模型</dt>
                  <dd>{advisor.advisor_model ? `${advisor.advisor_model.provider_id} / ${advisor.advisor_model.model}` : "默认"}</dd>
                  <dt>Worker 模型</dt>
                  <dd>{advisor.worker_model ? `${advisor.worker_model.provider_id} / ${advisor.worker_model.model}` : "沿用主模型"}</dd>
                  <dt>最大咨询次数</dt>
                  <dd>{advisor.max_consults}</dd>
                </dl>
              </div>
            </>
          ) : null}

          {coding ? (
            <>
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>Coding 模式</h3>
              <div className="card">
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13 }}>启用 Coding 模式（切换后后端会重载智能体）</span>
                  <Toggle on={!!coding.enabled} onChange={(v) => void toggleCoding(v)} />
                </div>
              </div>
            </>
          ) : null}

          <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>Loop 模式（{loops.length}）</h3>
          <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {loops.length === 0 ? <div className="empty-state">暂无 Loop 模式数据</div> : null}
            {loops.map((loop, idx) => (
              <div className="list-row" key={loop.id || loop.name || idx}>
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{loopTitle(loop)}</span>
                    {loop.enabled !== undefined ? (
                      loop.enabled ? <span className="badge ok">启用</span> : <span className="badge">停用</span>
                    ) : null}
                    {loop.builtin ? <span className="badge">内置</span> : null}
                  </div>
                  <div className="list-desc">{loopDesc(loop)}</div>
                </div>
              </div>
            ))}
          </div>
          {data?.loopsStatus ? (
            <div className="card" style={{ marginTop: 10 }}>
              <div className="tool-label">Loop 状态</div>
              <pre style={{ margin: 0, fontSize: 12, fontFamily: "var(--ds-font-family-code)", whiteSpace: "pre-wrap" }}>
                {JSON.stringify(data.loopsStatus, null, 2)}
              </pre>
            </div>
          ) : null}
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

  async function saveOne(key: string, value: string) {
    try {
      const next = await request<Array<{ key: string; value: string }>>("/envs", {
        method: "PATCH",
        body: { [key]: value },
      });
      setData(Array.isArray(next) ? next : envs);
      setMessage(`已保存 ${key}`);
    } catch (err) {
      setMessage(`保存失败：${errorText(err)}`);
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
                void saveOne(newKey.trim(), newValue);
                setNewKey("");
                setNewValue("");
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

  async function confirmRestore() {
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
              <div className="card-title">进行中的备份任务</div>
              <div className="list-meta">
                {activeJob.job_id || activeJob.id} · 状态 {activeJob.status} · 阶段 {activeJob.phase || "—"}
                {typeof activeJob.progress === "number" ? ` · 进度 ${Math.round(activeJob.progress * 100)}%` : ""}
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
              <div className="card-title">恢复备份 · {restoreTarget.name || restoreTarget.id}</div>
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
                    <span className="name">{b.name || b.id}</span>
                    <span className="badge">{b.agent_count ?? 0} 个智能体</span>
                  </div>
                  <div className="list-meta">
                    {b.id} · {formatTime(b.created_at)}
                  </div>
                  <div className="list-desc">{b.description || ""}</div>
                </div>
                <div className="list-side">
                  <a
                    className="btn small ghost"
                    href={apiUrl(`/backups/${encodeURIComponent(b.id)}/export`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    导出
                  </a>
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
                  {app.home_page ? (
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
    if (probe?.__error) return { available: false, reason: probe.__error };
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
    setTab(next);
    setTabData(null);
    if (!data?.available) return;
    const entry = HUB_TABS.find(([key]) => key === next);
    if (!entry || next === "overview" || next === "runtimes") {
      setTabData(next === "overview" ? data?.overview : data?.runtimes);
      return;
    }
    setTabLoading(true);
    try {
      const res = await request<any>(entry[2]);
      setTabData(res);
    } catch (err) {
      setTabData({ __error: errorText(err) });
    } finally {
      setTabLoading(false);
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

  async function hubCall(path: string, method: string, body?: unknown, okMsg?: string) {
    try {
      await requestJson(path, { method, body });
      setMessage(okMsg || "操作成功");
      await openTab(tab);
    } catch (err) {
      setMessage(`操作失败：${errorText(err)}`);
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
                          ).then(() => setNewRuntimeId(""))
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
                          void hubCall("/hub/admin/users", "POST", newUser, `已创建用户 ${newUser.username}`).then(() =>
                            setNewUser({ username: "", password: "", role: "user" }),
                          )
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
                          void hubCall("/hub/credentials", "PUT", credForm, "凭据已保存").then(() =>
                            setCredForm({ ...credForm, name: "", value: "" }),
                          )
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
                          void hubCall("/hub/images/pulls", "POST", { reference: pullRef.trim() }, "已开始拉取镜像");
                          setPullRef("");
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
      { page: "modes", label: "运行模式", desc: "Advisor / Coding / Loop 模式" },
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
