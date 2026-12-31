import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiUrl, authHeaders, clearApiCache, request } from "../api/client";
import {
  qp,
  type ChatSpec,
  type DirectoryPage,
  type FileContent,
  type TokenUsage,
  type TreeEntry,
} from "../api/qwenpaw";
import { formatBytes, formatNumber, formatTime, renderMarkdown } from "../lib/format";
import {
  IconChevronRight,
  IconFile,
  IconFolder,
  IconRefresh,
  IconX,
} from "./Icons";

type LoadedFile = FileContent & { loadedPath: string };

export function FilesPanel({ onClose }: { onClose?: () => void }) {
  const [path, setPath] = useState("");
  const [page, setPage] = useState<DirectoryPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<TreeEntry | null>(null);
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  // Monotonic generation for file reads; stale responses are discarded.
  const fileSeqRef = useRef(0);
  // Monotonic generation for directory loads; stale responses are discarded.
  const dirSeqRef = useRef(0);

  async function uploadFiles(files: FileList | null) {
    if (!files || !files.length) return;
    setUploading(true);
    setSaveMsg(null);
    try {
      const fd = new FormData();
      for (const f of Array.from(files)) fd.append("files", f);
      const res = await fetch(
        apiUrl(`/workspace/file-upload?path=${encodeURIComponent(path)}&root=workspace&conflict=rename`),
        { method: "POST", headers: authHeaders(), body: fd },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `HTTP ${res.status}`);
      }
      // The upload may have changed directory contents; drop any cached
      // tree response so the reload below fetches fresh data.
      clearApiCache();
      await load(path);
    } catch (err) {
      setSaveMsg(`上传失败：${(err as Error).message}`);
    } finally {
      setUploading(false);
    }
  }

  const load = useCallback(async (target: string) => {
    const seq = ++dirSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await qp.tree(target);
      // A newer directory load started while this request was in flight:
      // discard the stale response so the panel never shows the wrong path.
      if (dirSeqRef.current !== seq) return;
      setPage(result);
      setPath(target);
    } catch (err) {
      if (dirSeqRef.current !== seq) return;
      setError((err as Error).message || "加载目录失败");
    } finally {
      if (dirSeqRef.current === seq) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  const segments = useMemo(() => (path ? path.split("/").filter(Boolean) : []), [path]);

  async function openEntry(entry: TreeEntry) {
    if (entry.kind === "directory") {
      fileSeqRef.current += 1;
      setSelected(null);
      setFile(null);
      setEditing(false);
      setDraft("");
      setFileLoading(false);
      void load(entry.path);
      return;
    }
    const seq = ++fileSeqRef.current;
    setSelected(entry);
    setFile(null);
    setEditing(false);
    setDraft("");
    setSaveMsg(null);
    setError(null);
    setFileLoading(true);
    try {
      const content = await qp.fileContent(entry.path);
      // A newer file was opened while this read was in flight: discard it so
      // the editor never mixes another file's path/etag with this content.
      if (fileSeqRef.current !== seq) return;
      setFile({ ...content, loadedPath: entry.path });
      setDraft(content.content || "");
    } catch (err) {
      if (fileSeqRef.current !== seq) return;
      setError((err as Error).message || "读取文件失败");
    } finally {
      if (fileSeqRef.current === seq) setFileLoading(false);
    }
  }

  const entries = page?.entries || [];
  // The loaded file must belong to the currently selected entry.
  const activeFile = file && selected && file.loadedPath === selected.path ? file : null;
  const isMarkdown = selected?.name.match(/\.(md|markdown)$/i);

  return (
    <div className="dock-body">
      <div className="file-preview-head" style={{ borderBottom: "0.5px solid var(--dsw-alias-border-l3)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 2, flex: 1, minWidth: 0, overflow: "hidden" }}>
          <button
            className="btn ghost small"
            style={{ padding: "0 4px" }}
            onClick={() => void load("")}
          >
            工作区
          </button>
          {segments.map((seg, idx) => {
            const sub = segments.slice(0, idx + 1).join("/");
            return (
              <span key={sub} style={{ display: "inline-flex", alignItems: "center", gap: 2, minWidth: 0 }}>
                <IconChevronRight size={12} />
                <button
                  className="btn ghost small"
                  style={{ padding: "0 4px", overflow: "hidden", textOverflow: "ellipsis" }}
                  onClick={() => void load(sub)}
                >
                  {seg}
                </button>
              </span>
            );
          })}
        </div>
        <input
          ref={uploadRef}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            void uploadFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          className="btn ghost small"
          disabled={uploading}
          title="上传文件到当前目录"
          onClick={() => uploadRef.current?.click()}
        >
          {uploading ? "上传中…" : "上传"}
        </button>
        <button className="icon-btn" title="刷新" onClick={() => void load(path)}>
          <IconRefresh size={15} />
        </button>
        {onClose ? (
          <button className="icon-btn" title="关闭" onClick={onClose}>
            <IconX size={15} />
          </button>
        ) : null}
      </div>
      {saveMsg ? <div className="muted" style={{ fontSize: 12, padding: "4px 12px" }}>{saveMsg}</div> : null}

      <div className="file-tree" style={selected ? { flex: "0 0 40%" } : undefined}>
        {loading ? <div className="empty-state">加载中…</div> : null}
        {error ? <div className="chat-error">{error}</div> : null}
        {!loading && !error && entries.length === 0 ? (
          <div className="empty-state">空目录</div>
        ) : null}
        {entries.map((entry) => (
          <button
            key={entry.path}
            className={`file-row ${selected?.path === entry.path ? "active" : ""}`}
            onClick={() => void openEntry(entry)}
            title={entry.path}
          >
            <span className="f-icon">
              {entry.kind === "directory" ? <IconFolder size={15} /> : <IconFile size={15} />}
            </span>
            <span className="f-name">{entry.name}</span>
            {entry.size ? <span className="f-size">{formatBytes(entry.size)}</span> : null}
          </button>
        ))}
      </div>

      {selected ? (
        <div className="file-preview">
          <div className="file-preview-head">
            <span className="fpath">{selected.path}</span>
            {editing ? (
              <button
                className="btn small primary"
                disabled={saving || !activeFile}
                onClick={async () => {
                  if (!activeFile) return;
                  const seq = fileSeqRef.current;
                  const targetPath = activeFile.loadedPath;
                  const targetEtag = activeFile.etag;
                  const contentToSave = draft;
                  setSaving(true);
                  setSaveMsg(null);
                  try {
                    const saved = await qp.saveFile(targetPath, contentToSave, targetEtag);
                    // The user switched files while the save was in flight:
                    // do not touch the newly selected file's state.
                    if (fileSeqRef.current !== seq) return;
                    setFile({
                      ...activeFile,
                      ...(saved || {}),
                      loadedPath: targetPath,
                      content: contentToSave,
                    });
                    setEditing(false);
                    setSaveMsg("已保存");
                  } catch (err) {
                    if (fileSeqRef.current !== seq) return;
                    setSaveMsg(`保存失败：${(err as Error).message}`);
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                {saving ? "保存中…" : "保存"}
              </button>
            ) : (
              <button
                className="btn ghost small"
                disabled={!activeFile || fileLoading}
                onClick={() => {
                  if (!activeFile) return;
                  setDraft(activeFile.content || "");
                  setEditing(true);
                }}
              >
                编辑
              </button>
            )}
            {editing ? (
              <button className="btn ghost small" onClick={() => { setEditing(false); setDraft(activeFile?.content || ""); }}>
                取消
              </button>
            ) : (
              <a
                className="btn ghost small"
                href={qp.fileDownloadUrl(selected.path)}
                target="_blank"
                rel="noreferrer"
              >
                下载
              </a>
            )}
          </div>
          <div className="file-preview-body">
            {fileLoading ? <div className="empty-state">读取中…</div> : null}
            {activeFile && editing ? (
              <textarea
                className="input"
                style={{ width: "100%", height: "100%", minHeight: 240, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12.5, lineHeight: 1.55, resize: "none" }}
                value={draft}
                spellCheck={false}
                onChange={(e) => setDraft(e.target.value)}
              />
            ) : activeFile ? (
              isMarkdown ? (
                <div
                  className="md-body"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(activeFile.content || "") }}
                />
              ) : (
                <pre>{activeFile.content}</pre>
              )
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export type RightTab = "files" | "queue" | "trajectory" | "usage" | "info";

function TrajectoryPanel({ chat }: { chat: ChatSpec | null }) {
  const [calls, setCalls] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!chat) {
      setCalls([]);
      setTasks([]);
      return;
    }
    try {
      const res = await request<any>(
        `/tool-calls/${encodeURIComponent(chat.session_id)}`,
      );
      const items = Array.isArray(res) ? res : res?.items || [];
      setCalls(Array.isArray(items) ? items : []);
      setMessage(null);
    } catch (err) {
      setMessage((err as Error).message);
    }
    try {
      const res = await request<any>(
        `/console/chat/tasks?caller_session_id=${encodeURIComponent(chat.session_id)}&limit=20`,
      );
      const list = Array.isArray(res) ? res : res?.tasks || res?.items || [];
      setTasks(Array.isArray(list) ? list : []);
    } catch {
      /* tasks optional */
    }
  }, [chat?.id, chat?.session_id]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      // Skip polling while the page is hidden to avoid useless requests.
      if (typeof document !== "undefined" && document.hidden) return;
      void load();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (!chat) return <div className="empty-state">未选择会话</div>;
  return (
    <div className="dock-body" style={{ overflowY: "auto", padding: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
        <span className="tool-label" style={{ margin: 0 }}>工具调用轨迹（{calls.length}）</span>
        <div style={{ flex: 1 }} />
        <button className="btn small ghost" onClick={() => void load()}>刷新</button>
      </div>
      {message ? <div className="muted" style={{ fontSize: 12 }}>{message}</div> : null}
      {calls.length === 0 ? <div className="muted" style={{ fontSize: 12.5 }}>暂无工具调用</div> : null}
      {calls.map((call, idx) => (
        <div className="card" key={call.call_id || call.id || idx} style={{ padding: 10, marginBottom: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="badge">{call.status || call.state || "call"}</span>
            <span className="tool-name">{call.tool_name || call.name || call.tool || "工具"}</span>
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
            {call.call_id || call.id || ""}
            {call.created_at ? ` · ${typeof call.created_at === "number" ? formatTime(new Date(call.created_at * 1000).toISOString()) : formatTime(call.created_at)}` : ""}
          </div>
          {call.arguments !== undefined ? (
            <pre style={{ margin: "6px 0 0", maxHeight: 120, overflow: "auto", fontFamily: "var(--ds-font-family-code)", fontSize: 11.5, whiteSpace: "pre-wrap" }}>
              {typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments, null, 2)}
            </pre>
          ) : null}
        </div>
      ))}

      <span className="tool-label" style={{ display: "block", marginTop: 12 }}>后台任务（{tasks.length}）</span>
      {tasks.length === 0 ? <div className="muted" style={{ fontSize: 12.5 }}>暂无后台任务</div> : null}
      {tasks.map((task, idx) => (
        <div className="card" key={task.task_id || task.id || idx} style={{ padding: 10, marginBottom: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span className="badge">{task.state || task.status || "task"}</span>
            <span className="name">{task.label || task.title || task.task_id || task.id}</span>
          </div>
          {task.text || task.prompt ? (
            <div style={{ fontSize: 12.5, marginTop: 4, whiteSpace: "pre-wrap" }}>{task.text || task.prompt}</div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function QueuePanel({ chat }: { chat: ChatSpec | null }) {
  const [items, setItems] = useState<any[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!chat) {
      setItems([]);
      return;
    }
    try {
      const res = await request<any[]>(`/console/chat/queue/${encodeURIComponent(chat.id)}`);
      setItems(Array.isArray(res) ? res : []);
      setMessage(null);
    } catch (err) {
      setMessage((err as Error).message);
    }
  }, [chat?.id]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      // Skip polling while the page is hidden to avoid useless requests.
      if (typeof document !== "undefined" && document.hidden) return;
      void load();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function act(path: string, method = "POST") {
    try {
      await request(path, { method });
      setMessage(null);
      await load();
    } catch (err) {
      setMessage((err as Error).message);
    }
  }

  if (!chat) return <div className="empty-state">未选择会话</div>;
  const cid = encodeURIComponent(chat.id);
  return (
    <div className="dock-body" style={{ overflowY: "auto", padding: 12 }}>
      <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
        <button className="btn small" onClick={() => void act(`/console/chat/queue/${cid}/pause`)}>
          暂停队列
        </button>
        <button className="btn small" onClick={() => void act(`/console/chat/queue/${cid}/cancel?stop=false`)}>
          清空队列
        </button>
        <button className="btn small ghost" onClick={() => void load()}>
          刷新
        </button>
      </div>
      {message ? <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>{message}</div> : null}
      {items.length === 0 ? (
        <div className="empty-state">队列为空</div>
      ) : (
        items.map((item, idx) => {
          const inputId = item.input_id || item.id || String(idx);
          return (
            <div className="card" key={inputId} style={{ padding: 10, marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                <span className="badge">{item.status || "pending"}</span>
                {item.queue_label ? <span className="badge">{item.queue_label}</span> : null}
                <span className="muted" style={{ fontSize: 11 }}>{formatTime(item.received_at)}</span>
              </div>
              <div style={{ fontSize: 12.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {item.text || "（无文本）"}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <button
                  className="btn small"
                  onClick={() =>
                    void act(
                      `/console/chat/queue/${cid}/resume?input_id=${encodeURIComponent(inputId)}&scope=queue`,
                    )
                  }
                >
                  恢复
                </button>
                <button
                  className="btn small ghost danger"
                  onClick={() =>
                    void act(
                      `/console/chat/input/${cid}?input_id=${encodeURIComponent(inputId)}&discard=true`,
                      "DELETE",
                    )
                  }
                >
                  移除
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

export function RightDock({
  tab,
  onTab,
  onClose,
  chat,
}: {
  tab: RightTab;
  onTab: (tab: RightTab) => void;
  onClose: () => void;
  chat: ChatSpec | null;
}) {
  const [usage, setUsage] = useState<TokenUsage | null>(null);
  useEffect(() => {
    qp.tokenUsage()
      .then(setUsage)
      .catch(() => setUsage(null));
  }, [tab]);

  return (
    <>
      <div className="dock-head">
        {(
          [
            ["files", "文件"],
            ["queue", "队列"],
            ["trajectory", "轨迹"],
            ["usage", "用量"],
            ["info", "概览"],
          ] as Array<[RightTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            className={`dock-tab ${tab === key ? "active" : ""}`}
            onClick={() => onTab(key)}
          >
            {label}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <button className="icon-btn" title="关闭面板" onClick={onClose}>
          <IconX size={15} />
        </button>
      </div>

      {tab === "files" ? <FilesPanel /> : null}

      {tab === "queue" ? <QueuePanel chat={chat} /> : null}

      {tab === "trajectory" ? <TrajectoryPanel chat={chat} /> : null}

      {tab === "usage" ? (
        <div className="dock-body" style={{ overflowY: "auto", padding: 14 }}>
          <div className="stat-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="stat-card">
              <div className="stat-label">输入 Tokens</div>
              <div className="stat-value">{formatNumber(usage?.total_prompt_tokens)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">输出 Tokens</div>
              <div className="stat-value">{formatNumber(usage?.total_completion_tokens)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">调用次数</div>
              <div className="stat-value">{formatNumber(usage?.total_calls)}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">缓存命中</div>
              <div className="stat-value">{formatNumber(usage?.total_cache_read_tokens)}</div>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
            数据来自 /api/token-usage
          </p>
        </div>
      ) : null}

      {tab === "info" ? (
        <div className="dock-body" style={{ overflowY: "auto", padding: 14 }}>
          {chat ? (
            <dl className="kv">
              <dt>会话名称</dt>
              <dd>{chat.name || "未命名"}</dd>
              <dt>Chat ID</dt>
              <dd style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}>{chat.id}</dd>
              <dt>Session ID</dt>
              <dd style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}>
                {chat.session_id}
              </dd>
              <dt>状态</dt>
              <dd>{chat.status || "idle"}</dd>
              <dt>创建时间</dt>
              <dd>{formatTime(chat.created_at)}</dd>
              <dt>更新时间</dt>
              <dd>{formatTime(chat.updated_at)}</dd>
              <dt>消息通道</dt>
              <dd>{chat.channel}</dd>
            </dl>
          ) : (
            <div className="empty-state">未选择会话</div>
          )}
        </div>
      ) : null}
    </>
  );
}
