import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  qp,
  type AgentInfo,
  type CronJob,
  type McpClientInfo,
  type ModelProvider,
  type PluginInfo,
  type SkillSpec,
  type TokenUsage,
  type ToolInfo,
} from "../api/qwenpaw";
import { formatBytes, formatNumber, formatTime } from "../lib/format";
import {
  agentDisplayName,
  channelNameZh,
  cronStatusLabel,
  cronTriggerLabel,
  modelTypeZh,
  pluginDescZh,
  pluginNameZh,
  toolDisplayName,
} from "../lib/labels";
import { FilesPanel } from "./RightDock";
import { apiUrl as qpApiUrl, authHeaders as qpAuthHeaders, clearApiCache, getActiveAgentId } from "../api/client";
const apiUrlRef = qpApiUrl;
const authHeadersRef = qpAuthHeaders;

export async function requestJson<T = any>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(qpApiUrl(path), {
    method: opts.method || "GET",
    headers: qpAuthHeaders(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!res.ok) {
    const detail = parsed?.detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail
          ? JSON.stringify(detail)
          : typeof parsed === "string" && parsed
            ? parsed.slice(0, 300)
            : `HTTP ${res.status}`;
    throw new Error(message);
  }
  if ((opts.method || "GET").toUpperCase() !== "GET") clearApiCache();
  return parsed as T;
}

import {
  IconRefresh,
  IconTrash,
  IconCheck,
  IconX,
  IconSearch,
  IconPlay,
  IconPause,
  IconChevronDown,
  IconChevronRight,
} from "./Icons";

export function Toggle({
  on,
  onChange,
  disabled,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="switch"
      data-on={on ? "true" : "false"}
      disabled={disabled}
      aria-pressed={on}
      onClick={() => onChange(!on)}
    />
  );
}

export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div style={{ minWidth: 0 }}>
        <div className="page-title">{title}</div>
        {subtitle ? <div className="page-subtitle">{subtitle}</div> : null}
      </div>
      <div className="page-header-spacer" />
      <div className="page-actions">{children}</div>
    </div>
  );
}

export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 请求序号 + mounted 标志：只有最新一次请求的响应允许写状态，
  // 防止 deps 快速变化时旧响应覆盖新数据，或卸载后 setState
  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const reload = useCallback(() => {
    const seq = ++seqRef.current;
    const isStale = () => !mountedRef.current || seq !== seqRef.current;
    setLoading(true);
    setError(null);
    return loader()
      .then((value) => {
        if (isStale()) return;
        setData(value);
      })
      .catch((err) => {
        if (isStale()) return;
        setError((err as Error).message || "加载失败");
      })
      .finally(() => {
        if (isStale()) return;
        setLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, setData, loading, error, reload };
}

/* ------------------------------------------------------------------ files */

function ProjectDirectoryBar() {
  const { data, reload } = useLoad(() => qp.projectDirectory());
  const [path, setPath] = useState("");
  const [dirs, setDirs] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (data?.path) setPath(data.path);
  }, [data?.path]);

  async function apply(target: string | null) {
    try {
      await requestJson("/workspace/project-directory", {
        method: "PUT",
        body: { path: target },
      });
      setMsg(target ? "已切换项目目录" : "已恢复默认工作区");
      reload();
    } catch (err) {
      setMsg(`切换失败：${(err as Error).message}`);
    }
  }

  async function createDir() {
    const name = window.prompt("新建项目目录名称");
    if (!name || !name.trim()) return;
    try {
      const res = await requestJson<any>("/workspace/project-directory/create", {
        method: "POST",
        body: { name: name.trim() },
      });
      setMsg(`已创建并切换到 ${res?.path || name}`);
      reload();
    } catch (err) {
      setMsg(`创建失败：${(err as Error).message}`);
    }
  }

  async function listDirs() {
    try {
      const res = await requestJson<any>("/workspace/project-directory/list");
      setDirs(Array.isArray(res) ? res : res?.directories || res?.items || []);
    } catch (err) {
      setMsg(`读取目录列表失败：${(err as Error).message}`);
    }
  }

  useEffect(() => {
    void listDirs();
  }, []);

  return (
    <div className="card" style={{ margin: "12px 20px 0", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span className="muted" style={{ fontSize: 12.5 }}>项目目录</span>
        <input
          className="input"
          style={{ flex: 1, minWidth: 200, height: 30, fontSize: 12.5, fontFamily: "var(--ds-font-family-code)" }}
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
        <button className="btn small primary" onClick={() => void apply(path)}>应用</button>
        <button className="btn small" onClick={() => void apply(null)}>恢复默认</button>
        <button className="btn small" onClick={() => void createDir()}>新建目录</button>
      </div>
      {dirs.length ? (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {dirs.map((d: any, idx: number) => {
            const p = typeof d === "string" ? d : d.path || d.dir || d.name;
            return (
              <button key={p || idx} className="btn small ghost" title={p} onClick={() => { setPath(p); void apply(p); }}>
                {typeof d === "string" ? d.split("/").pop() : d.name || p}
              </button>
            );
          })}
        </div>
      ) : null}
      {msg ? <div className="muted" style={{ fontSize: 12 }}>{msg}</div> : null}
    </div>
  );
}

export function FilesPage() {
  return (
    <div className="page">
      <PageHeader title="工作区文件" subtitle="浏览、预览、编辑与下载当前智能体的工作区文件" />
      <ProjectDirectoryBar />
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <FilesPanel />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- cron */

const CRON_DOW: Record<string, string> = {
  "0": "周日", "1": "周一", "2": "周二", "3": "周三", "4": "周四", "5": "周五", "6": "周六", "7": "周日",
  sun: "周日", mon: "周一", tue: "周二", wed: "周三", thu: "周四", fri: "周五", sat: "周六",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function describeCronExpr(expr: string): { text: string; raw?: string } {
  const parts = (expr || "").trim().split(/\s+/);
  if (parts.length !== 5) return { text: expr, raw: expr };
  const [minute, hour, dom, month, dow] = parts;
  const numOk = (v: string, min: number, max: number) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max;
  if (hour === "*" && dom === "*" && month === "*" && dow === "*") {
    if (minute === "*") return { text: "每分钟" };
    const m = minute.match(/^\*\/(\d+)$/);
    if (m && Number(m[1]) > 0) return { text: `每 ${m[1]} 分钟` };
    if (numOk(minute, 0, 59)) return { text: `每小时第 ${minute} 分` };
  }
  const hm = (h: string, m: string) =>
    numOk(h, 0, 23) && numOk(m, 0, 59) ? `${pad2(Number(h))}:${pad2(Number(m))}` : null;
  if (month === "*" && dom === "*" && dow === "*") {
    const hmStep = hour.match(/^\*\/(\d+)$/);
    if (hmStep && numOk(minute, 0, 59)) {
      return { text: `每 ${hmStep[1]} 小时（第 ${minute} 分）` };
    }
    const t = hm(hour, minute);
    if (t) return { text: `每天 ${t}` };
    if (/^\d+(,\d+)+$/.test(hour) && numOk(minute, 0, 59)) {
      const hours = hour.split(",").map(Number);
      if (hours.every((h) => h >= 0 && h <= 23)) {
        return {
          text: `每天 ${hours.map((h) => `${pad2(h)}:${pad2(Number(minute))}`).join("、")}`,
        };
      }
    }
  }
  if (month === "*" && dom === "*" && dow !== "*") {
    const t = hm(hour, minute);
    if (t) {
      const days = dow.split(",").map((d) => CRON_DOW[d.toLowerCase()] || d);
      return { text: `每${days.join("、")} ${t}` };
    }
  }
  if (month === "*" && dow === "*" && dom !== "*") {
    const t = hm(hour, minute);
    if (t && numOk(dom, 1, 31)) return { text: `每月 ${dom} 日 ${t}` };
  }
  return { text: expr, raw: expr };
}

function describeCronJob(job: CronJob): { text: string; raw?: string } {
  const schedule = job.schedule as any;
  if (!schedule) return { text: "未设置计划" };
  if (schedule.type === "once") {
    const at = schedule.run_at ? formatDateTime(schedule.run_at) : "未设置时间";
    return { text: `一次性 · ${at}`, raw: schedule.run_at || undefined };
  }
  if (schedule.type === "cron" && schedule.cron) {
    const base = describeCronExpr(String(schedule.cron));
    const tz = schedule.timezone ? `（${schedule.timezone}）` : "";
    return { text: `${base.text}${tz}`, raw: base.raw || String(schedule.cron) };
  }
  return { text: JSON.stringify(schedule).slice(0, 80) };
}

function formatDateTime(value?: string | number | null): string {
  if (value === null || value === undefined || value === "") return "—";
  const d = new Date(value as any);
  if (Number.isNaN(d.getTime())) return String(value);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleString("zh-CN", {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function cronTaskText(job: CronJob): string {
  const j = job as any;
  if (typeof j.text === "string" && j.text.trim()) return j.text;
  const input = j.request?.input;
  if (Array.isArray(input)) {
    const texts: string[] = [];
    for (const item of input) {
      const content = item?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block && typeof block === "object" && typeof block.text === "string") {
            texts.push(block.text);
          }
        }
      } else if (typeof content === "string") {
        texts.push(content);
      }
    }
    if (texts.length) return texts.join("\n");
  }
  return "";
}

function CronJobCard({
  job,
  state,
  onChanged,
}: {
  job: CronJob;
  state: any;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [history, setHistory] = useState<any[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const schedule = describeCronJob(job);
  const task = cronTaskText(job);
  const j = job as any;
  const channel = j.dispatch?.channel || j.dispatch?.target?.session_id || "console";

  async function act(action: "run" | "pause" | "resume" | "delete") {
    setBusy(true);
    setMessage(null);
    try {
      if (action === "run") await qp.runCronJob(job.id);
      else if (action === "pause") await qp.pauseCronJob(job.id);
      else if (action === "resume") await qp.resumeCronJob(job.id);
      else if (!window.confirm(`删除定时任务「${job.name || job.id}」？`)) {
        setBusy(false);
        return;
      } else await qp.deleteCronJob(job.id);
      onChanged();
    } catch (err) {
      setMessage((err as Error).message || "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function toggleExpand() {
    const next = !expanded;
    setExpanded(next);
    if (next && history === null) {
      try {
        const list = await qp.cronHistory(job.id);
        setHistory(Array.isArray(list) ? list : []);
      } catch {
        setHistory([]);
      }
    }
  }

  const lastStatus = state?.last_status as string | undefined;

  return (
    <div className="card cron-card" style={{ marginBottom: 10 }}>
      <div className="cron-card-head">
        <div className="cron-title-wrap">
          <div className="cron-title-line">
            <span className="cron-name">{job.name || "未命名任务"}</span>
            {job.enabled ? <span className="badge ok">已启用</span> : <span className="badge">已暂停</span>}
            <span className="badge">{channelNameZh(channel)}</span>
          </div>
          <div className="cron-schedule-line">
            <span className="cron-schedule">{schedule.text}</span>
            {schedule.raw && schedule.raw !== schedule.text ? (
              <code className="cron-raw">{schedule.raw}</code>
            ) : null}
          </div>
        </div>
        <Toggle
          on={!!job.enabled}
          onChange={(next) => void act(next ? "resume" : "pause")}
        />
      </div>

      {task ? (
        <div className={`cron-task ${expanded ? "expanded" : ""}`}>
          {expanded ? task : task.length > 140 ? `${task.slice(0, 140)}…` : task}
        </div>
      ) : null}

      <div className="cron-meta">
        <span>
          下次运行：{state?.next_run_at ? formatDateTime(state.next_run_at) : job.enabled ? "—" : "（已暂停）"}
        </span>
        <span>
          上次运行：{state?.last_run_at ? formatDateTime(state.last_run_at) : "—"}
          {lastStatus ? (
            <span className={`badge ${["success", "ok", "completed"].includes(lastStatus.toLowerCase()) ? "ok" : ["error", "failed", "failure", "timeout", "timed_out"].includes(lastStatus.toLowerCase()) ? "err" : ""}`} style={{ marginLeft: 6 }}>
              {cronStatusLabel(lastStatus)}
            </span>
          ) : null}
        </span>
      </div>

      {state?.last_error ? <div className="chat-error" style={{ fontSize: 12 }}>{state.last_error}</div> : null}
      {message ? <div className="error-text">{message}</div> : null}

      <div className="cron-actions">
        <button className="btn small" disabled={busy} onClick={() => void act("run")}>
          <IconPlay size={13} /> 立即执行
        </button>
        {job.enabled ? (
          <button className="btn small" disabled={busy} onClick={() => void act("pause")}>
            <IconPause size={13} /> 暂停
          </button>
        ) : (
          <button className="btn small" disabled={busy} onClick={() => void act("resume")}>
            <IconPlay size={13} /> 恢复
          </button>
        )}
        <button className="btn small ghost" onClick={() => void toggleExpand()}>
          {expanded ? "收起" : "详情"}
        </button>
        <button className="btn small ghost danger" disabled={busy} onClick={() => void act("delete")}>
          <IconTrash size={13} /> 删除
        </button>
      </div>

      {expanded ? (
        <div className="cron-details">
          <dl className="kv">
            <dt>投递目标</dt>
            <dd>{channelNameZh(channel)}{j.dispatch?.target?.session_id ? ` · ${j.dispatch.target.session_id}` : ""}</dd>
            <dt>任务类型</dt>
            <dd>{j.task_type === "text" ? "固定文本" : "智能体执行"}</dd>
            <dt>超时</dt>
            <dd>{j.runtime?.timeout_seconds ? `${j.runtime.timeout_seconds} 秒` : "默认"}</dd>
            <dt>任务 ID</dt>
            <dd style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 11.5 }}>{job.id}</dd>
          </dl>
          <div className="tool-label" style={{ marginTop: 8 }}>最近执行记录</div>
          {history === null ? (
            <div className="muted" style={{ fontSize: 12 }}>加载中…</div>
          ) : history.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>暂无执行记录</div>
          ) : (
            history.slice(0, 6).map((h, idx) => (
              <div className="cron-history-row" key={idx}>
                <span>{formatDateTime(h.run_at)}</span>
                <span className={`badge ${["success", "ok", "completed"].includes(String(h.status || "").toLowerCase()) ? "ok" : ["error", "failed", "failure", "timeout", "timed_out"].includes(String(h.status || "").toLowerCase()) ? "err" : ""}`}>
                  {cronStatusLabel(h.status) || "—"}
                </span>
                <span className="muted">{cronTriggerLabel(h.trigger)}</span>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export function CronPage() {
  const [jobs, setJobs] = useState<CronJob[] | null>(null);
  const [states, setStates] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    qp.listCronJobs()
      .then(async (list) => {
        if (cancelled) return;
        const items = Array.isArray(list) ? list : [];
        setJobs(items);
        setLoading(false);
        const statePairs = await Promise.all(
          items.map(async (job) => {
            const [st, history] = await Promise.all([
              qp.cronState(job.id).catch(() => null),
              qp.cronHistory(job.id).catch(() => null),
            ]);
            const merged: any = { ...(st || {}) };
            if (!merged.last_run_at && Array.isArray(history) && history.length) {
              merged.last_run_at = history[0]?.run_at || null;
              merged.last_status = history[0]?.status || null;
            }
            return [job.id, merged] as const;
          }),
        );
        if (cancelled) return;
        const next: Record<string, any> = {};
        for (const [id, st] of statePairs) if (st) next[id] = st;
        setStates(next);
      })
      .catch((err) => {
        if (cancelled) return;
        setError((err as Error).message || "加载失败");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const list = jobs || [];
  const enabledCount = list.filter((j) => j.enabled).length;

  return (
    <div className="page">
      <PageHeader
        title="定时任务"
        subtitle={`${list.length} 个任务 · ${enabledCount} 个已启用`}
      >
        <button className="btn" onClick={() => setReloadTick((n) => n + 1)}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading && !jobs ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {jobs && list.length === 0 ? (
            <div className="empty-state">还没有定时任务</div>
          ) : null}
          {list.map((job) => (
            <CronJobCard
              key={job.id}
              job={job}
              state={states[job.id]}
              onChanged={() => setReloadTick((n) => n + 1)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ skills */

export function SkillsPage() {
  const { data, setData, loading, error, reload } = useLoad(() => qp.listSkills());
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newContent, setNewContent] = useState("");
  const [createMsg, setCreateMsg] = useState<string | null>(null);
  const skills = data || [];

  async function createSkill() {
    if (!newName.trim() || !newContent.trim()) {
      setCreateMsg("名称和内容必填");
      return;
    }
    try {
      await requestJson("/skills", {
        method: "POST",
        body: { name: newName.trim(), content: newContent, enable: true },
      });
      setNewName("");
      setNewContent("");
      setCreating(false);
      setCreateMsg(`已创建技能 ${newName.trim()}`);
      reload();
    } catch (err) {
      setCreateMsg(`创建失败：${(err as Error).message}`);
    }
  }
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.description || "").toLowerCase().includes(q),
    );
  }, [skills, query]);

  async function toggle(skill: SkillSpec) {
    const next = !skill.enabled;
    try {
      if (next) await qp.enableSkill(skill.name);
      else await qp.disableSkill(skill.name);
      setData(skills.map((s) => (s.name === skill.name ? { ...s, enabled: next } : s)));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function removeSkill(skill: SkillSpec) {
    if (!window.confirm(`删除技能 ${skill.name}？`)) return;
    try {
      await requestJson(`/skills/${encodeURIComponent(skill.name)}`, { method: "DELETE" });
      setData(skills.filter((s) => s.name !== skill.name));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <div className="page">
      <PageHeader title="技能" subtitle={`共 ${skills.length} 个技能 · 当前智能体`}>
        <button className="btn primary" onClick={() => setCreating((v) => !v)}>
          {creating ? "取消" : "新建技能"}
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }} className="input" >
          <IconSearch size={15} />
          <input
            style={{ border: "none", outline: "none", background: "transparent", color: "inherit", width: 160, fontSize: 13 }}
            placeholder="搜索技能"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} />
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {createMsg ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{createMsg}</div> : null}
          {creating ? (
            <div className="card" style={{ marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="card-title">新建技能（SKILL.md 内容）</div>
              <input
                className="input"
                placeholder="技能名称（字母/数字/下划线）"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <textarea
                className="input"
                style={{ height: 180, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12.5, lineHeight: 1.5, resize: "vertical" }}
                placeholder={'---\nname: my_skill\ndescription: ...\n---\n\n技能说明…'}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
              />
              <div>
                <button className="btn primary" onClick={() => void createSkill()}>
                  <IconCheck size={14} /> 创建并启用
                </button>
              </div>
            </div>
          ) : null}
          {!loading && filtered.length === 0 ? <div className="empty-state">没有匹配的技能</div> : null}
          {filtered.map((skill) => (
            <div className="list-row" key={skill.name}>
              <div className="list-main">
                <div className="list-title">
                  <span>{skill.emoji || "🧩"}</span>
                  <span className="name">{skill.name}</span>
                  {skill.source ? <span className="badge">{skill.source}</span> : null}
                  {skill.version_text ? <span className="badge">v{skill.version_text}</span> : null}
                </div>
                <div className="list-desc">{skill.description || "（无描述）"}</div>
              </div>
              <div className="list-side">
                <button className="btn small ghost danger" title="删除技能" onClick={() => void removeSkill(skill)}>
                  <IconTrash size={13} />
                </button>
                <Toggle on={!!skill.enabled} onChange={() => void toggle(skill)} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- plugins */

function pluginTypeLabel(type?: string): string {
  const map: Record<string, string> = {
    hub: "技能源",
    channel: "渠道",
    general: "通用",
    app: "应用",
    provider: "模型提供商",
    protocol: "协议",
    frontend: "前端",
  };
  return map[String(type || "")] || type || "插件";
}

function pluginStatusLabel(status?: string): string {
  const map: Record<string, string> = {
    active: "运行中",
    registered: "已注册",
    failed: "加载失败",
    disabled: "已停用",
    loaded: "已加载",
    unloaded: "未加载",
  };
  return map[String(status || "")] || status || "";
}

export function PluginsPage() {
  const { data, setData, loading, error, reload } = useLoad(() => qp.listPlugins());
  const plugins = data || [];
  const [message, setMessage] = useState<string | null>(null);
  const [configId, setConfigId] = useState<string | null>(null);
  const [configDraft, setConfigDraft] = useState("{}");
  const uploadRef = useRef<HTMLInputElement | null>(null);

  async function uploadZip(files: FileList | null) {
    if (!files || !files.length) return;
    const fd = new FormData();
    fd.append("file", files[0]);
    try {
      const res = await fetch(apiUrlRef("/plugins/upload?force=true"), {
        method: "POST",
        headers: authHeadersRef(),
        body: fd,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      setMessage("插件已上传安装");
      reload();
    } catch (err) {
      setMessage(`上传失败：${(err as Error).message}`);
    }
  }

  async function saveConfig(id: string) {
    try {
      const config = JSON.parse(configDraft);
      await requestJson(`/plugins/${encodeURIComponent(id)}/config`, {
        method: "PUT",
        body: { config },
      });
      setMessage(`已保存 ${id} 的配置`);
      setConfigId(null);
    } catch (err) {
      setMessage(`保存配置失败：${(err as Error).message}`);
    }
  }

  async function toggle(plugin: PluginInfo) {
    const next = !plugin.enabled;
    try {
      await qp.setPluginEnabled(plugin.id, next);
      setData(plugins.map((p) => (p.id === plugin.id ? { ...p, enabled: next } : p)));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function uninstall(plugin: PluginInfo) {
    if (!window.confirm(`卸载插件 ${plugin.name || plugin.id}？`)) return;
    try {
      await requestJson(`/plugins/${encodeURIComponent(plugin.id)}`, { method: "DELETE" });
      setData(plugins.filter((p) => p.id !== plugin.id));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <div className="page">
      <PageHeader title="插件" subtitle={`共 ${plugins.length} 个已安装插件 · /api/plugins`}>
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
        <button className="btn" onClick={() => uploadRef.current?.click()}>上传 Zip 安装</button>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {!loading && plugins.length === 0 ? <div className="empty-state">没有插件</div> : null}
          {plugins.map((plugin) => (
            <div className="list-row" key={plugin.id}>
              <div className="list-main">
                <div className="list-title">
                  <span className="name">{pluginNameZh(plugin) || plugin.id}</span>
                  <span className="badge">{pluginTypeLabel(plugin.plugin_type)}</span>
                  {plugin.version ? <span className="badge">v{plugin.version}</span> : null}
                  <span className={`badge ${plugin.status === "failed" ? "err" : "ok"}`}>
                    {pluginStatusLabel(plugin.status)}
                  </span>
                </div>
                <div className="list-desc">{pluginDescZh(plugin) || "（无描述）"}</div>
                <div className="list-meta">
                  {plugin.id}
                  {plugin.frontend_entry ? ` · 前端入口 ${plugin.frontend_entry}` : ""}
                </div>
              </div>
              <div className="list-side">
                <button
                  className="btn small ghost"
                  onClick={() => {
                    setConfigId(configId === plugin.id ? null : plugin.id);
                    setConfigDraft("{}");
                  }}
                >
                  配置
                </button>
                <button
                  className="btn small ghost"
                  title="修复插件依赖"
                  onClick={() => {
                    requestJson(`/plugins/${encodeURIComponent(plugin.id)}/repair-dependencies`, {
                      method: "POST",
                    })
                      .then((res) => setMessage(`依赖修复：${JSON.stringify(res).slice(0, 160)}`))
                      .catch((err) => setMessage(`依赖修复失败：${(err as Error).message}`));
                  }}
                >
                  修复依赖
                </button>
                <button className="btn small ghost danger" title="卸载插件" onClick={() => void uninstall(plugin)}>
                  <IconTrash size={13} />
                </button>
                <Toggle on={!!plugin.enabled} onChange={() => void toggle(plugin)} />
              </div>
            </div>
          ))}
          {configId ? (
            <div className="card" style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="card-title">插件配置 · {configId}</div>
              <div className="muted" style={{ fontSize: 12 }}>
                提交给 PUT /api/plugins/ID/config 的 config 对象（JSON）。当前配置不由 API 暴露，需填写完整目标配置。
              </div>
              <textarea
                className="input"
                style={{ height: 180, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12.5, lineHeight: 1.5, resize: "vertical" }}
                value={configDraft}
                spellCheck={false}
                onChange={(e) => setConfigDraft(e.target.value)}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn primary" onClick={() => void saveConfig(configId)}>
                  <IconCheck size={14} /> 保存配置
                </button>
                <button className="btn" onClick={() => setConfigId(null)}>取消</button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- mcp */

/**
 * 解析 stdio 命令参数：支持双/单引号包裹的含空格参数。
 * 例：`-y "my pkg" 'a  b' -v` → ["-y", "my pkg", "a  b", "-v"]
 * 引号内的转义不做处理（不要求完美）；未闭合引号退化为按字面切分。
 */
function splitQuotedArgs(input: string): string[] {
  const args: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    if (m[1] !== undefined) args.push(m[1]);
    else if (m[2] !== undefined) args.push(m[2]);
    else if (m[3] !== undefined) args.push(m[3]);
  }
  return args;
}

export function McpPage() {
  const { data, setData, loading, error, reload } = useLoad(() => qp.listMcp());
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    client_key: "",
    name: "",
    transport: "stdio",
    url: "",
    command: "",
    args: "",
  });
  const [message, setMessage] = useState<string | null>(null);
  const [toolsFor, setToolsFor] = useState<string | null>(null);
  const [tools, setTools] = useState<unknown[]>([]);
  const clients = data || [];

  async function toggle(client: McpClientInfo) {
    const key = client.key || client.name || "";
    if (!key) return;
    try {
      const updated = await qp.toggleMcp(key);
      setData(clients.map((c) => ((c.key || c.name) === key ? { ...c, ...updated, enabled: updated?.enabled ?? !c.enabled } : c)));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function createClient() {
    if (!form.client_key.trim() || !form.name.trim()) {
      setMessage("client_key 与 name 必填");
      return;
    }
    const client: Record<string, unknown> = {
      name: form.name.trim(),
      enabled: true,
      transport: form.transport,
    };
    if (form.url.trim()) client.url = form.url.trim();
    if (form.transport === "stdio" && form.command.trim()) {
      client.command = form.command.trim();
      if (form.args.trim()) client.args = splitQuotedArgs(form.args);
    }
    try {
      await requestJson("/mcp", {
        method: "POST",
        body: { client_key: form.client_key.trim(), client },
      });
      setMessage("已添加 MCP 客户端");
      setForm({ client_key: "", name: "", transport: "stdio", url: "", command: "", args: "" });
      setFormOpen(false);
      reload();
    } catch (err) {
      setMessage(`添加失败：${(err as Error).message}`);
    }
  }

  async function removeClient(client: McpClientInfo) {
    const key = client.key || client.name || "";
    if (!key || !window.confirm(`删除 MCP 客户端 ${key}？`)) return;
    try {
      await requestJson(`/mcp/${encodeURIComponent(key)}`, { method: "DELETE" });
      setData(clients.filter((c) => (c.key || c.name) !== key));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function reconnect(client: McpClientInfo) {
    const key = client.key || client.name || "";
    if (!key) return;
    try {
      await requestJson(`/mcp/reconnect/${encodeURIComponent(key)}`, { method: "POST" });
      reload();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function showTools(client: McpClientInfo) {
    const key = client.key || client.name || "";
    if (!key) return;
    if (toolsFor === key) {
      setToolsFor(null);
      return;
    }
    try {
      const res = await requestJson<unknown[]>(`/mcp/tools/${encodeURIComponent(key)}`);
      setTools(Array.isArray(res) ? res : []);
      setToolsFor(key);
    } catch (err) {
      setMessage(`读取工具失败：${(err as Error).message}`);
    }
  }

  return (
    <div className="page">
      <PageHeader title="MCP 服务" subtitle={`共 ${clients.length} 个 MCP 客户端 · /api/mcp`}>
        <button className="btn primary" onClick={() => setFormOpen((v) => !v)}>
          {formOpen ? "取消" : "新增 MCP"}
        </button>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}

          {formOpen ? (
            <div className="card" style={{ marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="card-title">新增 MCP 客户端</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input className="input" placeholder="client_key（唯一键）" value={form.client_key} onChange={(e) => setForm({ ...form, client_key: e.target.value })} />
                <input className="input" placeholder="显示名称" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                <select className="input" value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value })}>
                  <option value="stdio">stdio</option>
                  <option value="streamable_http">streamable_http</option>
                  <option value="sse">sse</option>
                </select>
                <input className="input" placeholder="URL（http/sse）" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
                <input className="input" placeholder="命令（stdio，如 npx）" value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} />
                <input className="input" placeholder="参数（空格分隔，含空格用引号包裹）" value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} />
              </div>
              <div>
                <button className="btn primary" onClick={() => void createClient()}>添加</button>
              </div>
            </div>
          ) : null}

          {!loading && clients.length === 0 ? (
            <div className="empty-state">尚未配置 MCP 服务，点击「新增 MCP」添加。</div>
          ) : null}
          {clients.map((client, idx) => {
            const key = client.key || client.name || String(idx);
            return (
              <div className="card" key={key} style={{ marginBottom: 8 }}>
                <div className="list-row" style={{ borderBottom: "none", padding: 0 }}>
                  <div className="list-main">
                    <div className="list-title">
                      <span className="name">{client.name || client.key || "MCP"}</span>
                      {client.transport ? <span className="badge">{String(client.transport)}</span> : null}
                      {client.status ? <span className="badge">{String(client.status)}</span> : null}
                    </div>
                    <div className="list-meta">{client.key || client.name}</div>
                  </div>
                  <div className="list-side">
                    <button className="btn small ghost" onClick={() => void showTools(client)}>工具</button>
                    <button className="btn small ghost" onClick={() => void reconnect(client)}>重连</button>
                    <button className="btn small ghost danger" onClick={() => void removeClient(client)}>
                      <IconTrash size={13} />
                    </button>
                    <Toggle on={!!client.enabled} onChange={() => void toggle(client)} />
                  </div>
                </div>
                {toolsFor === (client.key || client.name) ? (
                  <div style={{ marginTop: 10 }}>
                    <div className="tool-label">MCP 工具（{tools.length}）</div>
                    <pre style={{ margin: 0, maxHeight: 220, overflow: "auto", fontFamily: "var(--ds-font-family-code)", fontSize: 12, whiteSpace: "pre-wrap" }}>
                      {JSON.stringify(tools, null, 2)}
                    </pre>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ models */

function poolProviderSelectedIds(provider: ModelProvider | null | undefined): Set<string> {
  const ids = new Set<string>();
  if (!provider) return ids;
  for (const m of (provider.models || []) as any[]) {
    if (m && m.id !== undefined) ids.add(String(m.id));
  }
  for (const m of ((provider as any).extra_models || []) as any[]) {
    if (m && m.id !== undefined) ids.add(String(m.id));
  }
  return ids;
}

function poolErrorMessage(raw: string, selected: boolean): string {
  if (selected && /already exists/i.test(raw)) return "该模型已在模型池中";
  if (/Choose another default model first/i.test(raw)) return "该模型是当前默认模型，请先切换默认模型后再移除";
  if (/Model '([^']+)' not found/i.test(raw)) {
    return raw.replace(/Model '([^']+)' not found/i, "未找到模型 $1");
  }
  if (/cannot be added: (.+)/i.test(raw)) {
    return raw.replace(/Model '([^']+)' cannot be added: (.+)/i, "模型 $1 无法加入：$2");
  }
  return raw;
}

export function ModelsPage() {
  const { data, setData, loading, error, reload } = useLoad(() => qp.listModels());
  const providers = data || [];
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ base_url: string; api_key: string; chat_model: string }>({
    base_url: "",
    api_key: "",
    chat_model: "",
  });
  // API Key 是否被用户实际编辑过：防止「输入后又删空」导致 PUT "" 清空后端密钥
  const [apiKeyDirty, setApiKeyDirty] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [custom, setCustom] = useState({
    id: "",
    name: "",
    base_url: "",
    api_key: "",
    chat_model: "",
  });
  const [poolFor, setPoolFor] = useState<string | null>(null);
  const [poolTab, setPoolTab] = useState<"all" | "candidates" | "selected">("all");
  const [poolSearch, setPoolSearch] = useState("");
  const [poolData, setPoolData] = useState<any>(null);
  // 模型池加载序号：只接受最新一次请求的响应，丢弃过期的旧响应
  const poolLoadSeqRef = useRef(0);
  // 进行中的 setModelInPool 请求 key（`${providerId}:${modelId}`），用于禁用对应行按钮防连点
  const [poolLoadingKey, setPoolLoadingKey] = useState<string | null>(null);
  const [poolMsg, setPoolMsg] = useState<string | null>(null);
  const [poolDelta, setPoolDelta] = useState<Record<string, Record<string, boolean>>>({});
  const [disabledOpen, setDisabledOpen] = useState(false);
  const [unconfiguredOpen, setUnconfiguredOpen] = useState(false);
  const [hasLocalModels, setHasLocalModels] = useState(false);
  useEffect(() => {
    setPoolDelta({});
  }, [data]);
  useEffect(() => {
    qp.listPlugins()
      .then((plugins) => {
        const installed = (Array.isArray(plugins) ? plugins : []).some((p) =>
          /local[-_ ]?models?|qwenpaw-local/i.test(`${p.id} ${p.name || ""}`),
        );
        setHasLocalModels(installed);
      })
      .catch(() => setHasLocalModels(false));
  }, []);
  const isProviderConfigured = (p: ModelProvider): boolean => {
    const key = String(p.api_key || "").trim();
    if (key) return true;
    if ((p as any).oauth_connected) return true;
    if (p.is_custom || p.is_local) return true;
    return false;
  };
  // Enabled providers need a key (or OAuth / custom / local) to be usable;
  // built-in presets without any configuration are folded into a collapsed
  // section so the page stays focused on what actually works.
  const enabledProviders = providers.filter(
    (p) => p.enabled !== false && isProviderConfigured(p),
  );
  const unconfiguredProviders = providers.filter(
    (p) => p.enabled !== false && !isProviderConfigured(p),
  );
  const disabledProviders = providers.filter((p) => p.enabled === false);

  async function loadPool(providerId: string, tab = poolTab, search = poolSearch, offset = 0) {
    const seq = ++poolLoadSeqRef.current;
    try {
      const params = new URLSearchParams({
        tab,
        search,
        offset: String(offset),
        limit: "30",
      });
      const res = await requestJson<any>(
        `/models/${encodeURIComponent(providerId)}/pool?${params.toString()}`,
      );
      // 期间若又发起了新的加载（切 provider / tab / 搜索 / 翻页），丢弃这条旧响应
      if (seq !== poolLoadSeqRef.current) return;
      setPoolData(res);
      setPoolFor(providerId);
      setPoolTab(tab);
      setPoolSearch(search);
    } catch (err) {
      if (seq !== poolLoadSeqRef.current) return;
      setPoolMsg(`读取模型池失败：${(err as Error).message}`);
    }
  }

  async function setModelInPool(providerId: string, modelId: string, selected: boolean) {
    const inFlightKey = `${providerId}:${modelId}`;
    if (poolLoadingKey === inFlightKey) return; // 该行的请求进行中，防连点
    setPoolLoadingKey(inFlightKey);
    const setDelta = (value: boolean | null) => {
      setPoolDelta((prev) => {
        const cur = { ...(prev[providerId] || {}) };
        if (value === null) delete cur[modelId];
        else cur[modelId] = value;
        return { ...prev, [providerId]: cur };
      });
    };
    setDelta(selected);
    try {
      await requestJson(
        `/models/${encodeURIComponent(providerId)}/models/${encodeURIComponent(modelId)}/pool`,
        { method: "PUT", body: { selected } },
      );
      setPoolMsg(selected ? `已加入 ${modelId}` : `已移除 ${modelId}`);
      await loadPool(providerId, poolTab, poolSearch, poolData?.offset || 0);
      reload();
    } catch (err) {
      const raw = (err as Error).message || String(err);
      if (selected && /already exists/i.test(raw)) {
        setPoolMsg(`${modelId} 已在模型池中`);
        await loadPool(providerId, poolTab, poolSearch, poolData?.offset || 0);
        reload();
        return;
      }
      setDelta(null);
      setPoolMsg(`更新模型池失败：${poolErrorMessage(raw, selected)}`);
    } finally {
      setPoolLoadingKey((cur) => (cur === inFlightKey ? null : cur));
    }
  }

  async function setAllInPool(providerId: string, selected: boolean) {
    try {
      await requestJson(`/models/${encodeURIComponent(providerId)}/pool/selection`, {
        method: "PUT",
        body: { selected },
      });
      setPoolMsg(selected ? "已全选模型池" : "已清空模型池");
      await loadPool(providerId, poolTab, poolSearch, 0);
      reload();
    } catch (err) {
      setPoolMsg(`更新失败：${(err as Error).message}`);
    }
  }

  async function createCustom() {
    if (!custom.id.trim() || !custom.name.trim()) {
      setMessage("自定义提供商的 id 与 name 必填");
      return;
    }
    try {
      await requestJson("/models/custom-providers", {
        method: "POST",
        body: {
          id: custom.id.trim(),
          name: custom.name.trim(),
          default_base_url: custom.base_url.trim() || undefined,
          api_key: custom.api_key || undefined,
          chat_model: custom.chat_model.trim() || undefined,
        },
      });
      setMessage(`已添加自定义提供商 ${custom.name.trim()}`);
      setCustom({ id: "", name: "", base_url: "", api_key: "", chat_model: "" });
      setCustomOpen(false);
      reload();
    } catch (err) {
      setMessage(`添加失败：${(err as Error).message}`);
    }
  }

  async function testProvider(provider: ModelProvider) {
    try {
      const res = await requestJson<any>(`/models/${encodeURIComponent(provider.id)}/test`, {
        method: "POST",
      });
      setMessage(`连接测试：${JSON.stringify(res).slice(0, 200)}`);
    } catch (err) {
      setMessage(`连接测试失败：${(err as Error).message}`);
    }
  }

  async function discoverModels(provider: ModelProvider) {
    try {
      const res = await requestJson<any>(
        `/models/${encodeURIComponent(provider.id)}/discover?save=true`,
        { method: "POST" },
      );
      setMessage(
        `发现模型：${res?.success ? "成功" : "失败"} · ${res?.message || ""} · ${(res?.models || []).length} 个`,
      );
      reload();
    } catch (err) {
      setMessage(`发现模型失败：${(err as Error).message}`);
    }
  }

  async function oauthLogin(provider: ModelProvider) {
    try {
      const res = await requestJson<{ authorize_url?: string }>(
        `/providers/${encodeURIComponent(provider.id)}/oauth/start`,
        { method: "POST" },
      );
      if (res?.authorize_url) window.open(res.authorize_url, "_blank", "noopener");
      setMessage(`已在浏览器打开 ${provider.name || provider.id} 的 OAuth 授权页`);
    } catch (err) {
      setMessage(`OAuth 启动失败：${(err as Error).message}`);
    }
  }

  function startEdit(provider: ModelProvider) {
    setEditingId(provider.id);
    setDraft({
      base_url: String(provider.base_url || ""),
      api_key: String(provider.api_key || ""),
      chat_model: String(provider.chat_model || ""),
    });
    setApiKeyDirty(false);
    setMessage(null);
  }

  async function saveEdit(provider: ModelProvider) {
    try {
      const updated = await requestJson<ModelProvider>(
        `/models/${encodeURIComponent(provider.id)}/config`,
        {
          method: "PUT",
          body: {
            base_url: draft.base_url,
            // 仅当用户确实输入过非空 API Key 时才提交；空串一律不提交，避免误清空后端密钥
            ...(apiKeyDirty && draft.api_key.trim() !== "" ? { api_key: draft.api_key } : {}),
            chat_model: draft.chat_model,
          },
        },
      );
      const nextKey =
        updated && updated.api_key !== undefined
          ? updated.api_key
          : draft.api_key && draft.api_key !== provider.api_key
            ? "******"
            : provider.api_key;
      setData(
        providers.map((p) =>
          p.id === provider.id ? { ...p, ...updated, api_key: nextKey } : p,
        ),
      );
      setEditingId(null);
      setApiKeyDirty(false);
      setMessage(`已保存 ${provider.name || provider.id}`);
    } catch (err) {
      setMessage(`保存失败：${(err as Error).message}`);
    }
  }

  async function toggle(provider: ModelProvider) {
    const next = !provider.enabled;
    try {
      const updated = await requestJson<ModelProvider>(
        `/models/${encodeURIComponent(provider.id)}/config`,
        { method: "PUT", body: { enabled: next } },
      );
      setData(providers.map((p) => (p.id === provider.id ? { ...p, ...updated, enabled: updated?.enabled ?? next } : p)));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function removeCustom(provider: ModelProvider) {
    if (!window.confirm(`删除自定义提供商 ${provider.name || provider.id}？`)) return;
    try {
      await requestJson(`/models/custom-providers/${encodeURIComponent(provider.id)}`, { method: "DELETE" });
      setData(providers.filter((p) => p.id !== provider.id));
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <div className="page">
      <PageHeader title="模型" subtitle={`${enabledProviders.length} 个已配置 · ${unconfiguredProviders.length} 个未配置 · ${disabledProviders.length} 个未启用 · /api/models`}>
        <button className="btn primary" onClick={() => setCustomOpen((v) => !v)}>
          {customOpen ? "取消" : "添加自定义提供商"}
        </button>
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {customOpen ? (
            <div className="card" style={{ marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="card-title">添加自定义提供商（OpenAI 兼容）</div>
              <div className="form-grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <input className="input" placeholder="provider id（唯一）" value={custom.id} onChange={(e) => setCustom({ ...custom, id: e.target.value })} />
                <input className="input" placeholder="显示名称" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
                <input className="input" placeholder="Base URL（如 https://api.example.com/v1）" value={custom.base_url} onChange={(e) => setCustom({ ...custom, base_url: e.target.value })} />
                <input className="input" type="password" placeholder="API Key" value={custom.api_key} onChange={(e) => setCustom({ ...custom, api_key: e.target.value })} />
                <input className="input" placeholder="默认模型（chat_model）" value={custom.chat_model} onChange={(e) => setCustom({ ...custom, chat_model: e.target.value })} />
              </div>
              <div>
                <button className="btn primary" onClick={() => void createCustom()}>
                  <IconCheck size={14} /> 添加
                </button>
              </div>
            </div>
          ) : null}
          {enabledProviders.map((provider) => (
            <div className="card provider-card" key={provider.id}>
              <div className="provider-head">
                <div className="list-main">
                  <div className="list-title">
                    <span className="name">{provider.name || provider.id}</span>
                    {provider.enabled ? <span className="badge ok">已启用</span> : <span className="badge">未启用</span>}
                    {provider.is_local ? <span className="badge">本地</span> : null}
                    {typeof provider.model_count === "number" ? (
                      <span className="badge">{provider.model_count} 个模型</span>
                    ) : null}
                  </div>
                  <div className="list-desc">{provider.base_url || "（未配置 Base URL）"}</div>
                  <div className="list-meta">
                    {provider.id}
                    {provider.chat_model ? ` · 默认模型 ${modelTypeZh(provider.chat_model)}` : ""}
                    {provider.api_key === "" && provider.require_api_key ? " · 未配置 API Key" : ""}
                  </div>
                </div>
                <div className="provider-actions">
                  <button className="btn small ghost" onClick={() => (poolFor === provider.id ? setPoolFor(null) : void loadPool(provider.id, poolTab, poolSearch, 0))}>模型池</button>
                  <button className="btn small ghost" onClick={() => void testProvider(provider)}>测试</button>
                  <button className="btn small ghost" onClick={() => void discoverModels(provider)}>发现模型</button>
                  <button className="btn small ghost" onClick={() => void oauthLogin(provider)}>OAuth 授权</button>
                  <button className="btn small ghost" onClick={() => startEdit(provider)}>配置</button>
                  {provider.is_custom ? (
                    <button className="btn small ghost danger" title="删除自定义提供商" onClick={() => void removeCustom(provider)}>
                      <IconTrash size={13} />
                    </button>
                  ) : null}
                  <Toggle on={!!provider.enabled} onChange={() => void toggle(provider)} />
                </div>
              </div>
              {editingId === provider.id ? (
                <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                    <span className="muted">Base URL</span>
                    <input className="input" value={draft.base_url} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                    <span className="muted">API Key（留空表示不修改；当前 {provider.api_key ? "已配置" : "未配置"}）</span>
                    <input
                      className="input"
                      type="password"
                      placeholder="输入新的 API Key"
                      value={draft.api_key === provider.api_key ? "" : draft.api_key}
                      onChange={(e) => {
                        setDraft({ ...draft, api_key: e.target.value });
                        if (e.target.value.trim() !== "") setApiKeyDirty(true);
                      }}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                    <span className="muted">默认模型类型（chat_model）</span>
                    <input className="input" value={draft.chat_model} onChange={(e) => setDraft({ ...draft, chat_model: e.target.value })} />
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="btn primary" onClick={() => void saveEdit(provider)}>
                      <IconCheck size={14} /> 保存配置
                    </button>
                    <button className="btn" onClick={() => { setEditingId(null); setApiKeyDirty(false); }}>取消</button>
                  </div>
                </div>
              ) : null}
              {poolFor === provider.id ? (
                <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    {(["all", "candidates", "selected"] as const).map((tab) => (
                      <button
                        key={tab}
                        className={`btn small ${poolTab === tab ? "primary" : ""}`}
                        onClick={() => void loadPool(provider.id, tab, poolSearch, 0)}
                      >
                        {tab === "all" ? "全部" : tab === "candidates" ? "候选" : "已选"}
                      </button>
                    ))}
                    <input
                      className="input"
                      style={{ height: 30, fontSize: 12.5, maxWidth: 200 }}
                      placeholder="搜索模型…"
                      value={poolSearch}
                      onChange={(e) => setPoolSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void loadPool(provider.id, poolTab, poolSearch, 0);
                      }}
                    />
                    <button className="btn small" onClick={() => void setAllInPool(provider.id, true)}>全选</button>
                    <button className="btn small" onClick={() => void setAllInPool(provider.id, false)}>清空</button>
                    {poolMsg ? <span className="muted" style={{ fontSize: 12 }}>{poolMsg}</span> : null}
                  </div>
                  {poolData ? (
                    <>
                      <div className="muted" style={{ fontSize: 12 }}>
                        共 {poolData.total} 个模型 · 已选 {poolData.selected_count} · 候选 {poolData.candidate_count}
                      </div>
                      {(poolData.models || []).map((m: any) => {
                        const providerSelected = poolProviderSelectedIds(provider);
                        const delta = poolDelta[provider.id]?.[String(m.id)];
                        const isSelected =
                          typeof delta === "boolean"
                            ? delta
                            : poolTab === "selected" ||
                              m.source === "user" ||
                              providerSelected.has(String(m.id)) ||
                              !!(provider as any).is_local ||
                              provider.id === "hub-managed";
                        return (
                          <div className="list-row" key={m.id} style={{ padding: "8px 2px" }}>
                            <div className="list-main">
                              <div className="list-title">
                                <span className="name" style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12.5 }}>{m.id}</span>
                                {m.name && m.name !== m.id ? <span className="badge">{m.name}</span> : null}
                                {m.model_type ? <span className="badge">{m.model_type}</span> : null}
                                {m.is_free ? <span className="badge ok">免费</span> : null}
                                {isSelected ? <span className="badge ok">已加入</span> : null}
                              </div>
                            </div>
                            <div className="list-side">
                              <button
                                className="btn small ghost"
                                onClick={() => {
                                  requestJson(
                                    `/models/${encodeURIComponent(provider.id)}/models/${encodeURIComponent(m.id)}/probe-multimodal`,
                                    { method: "POST" },
                                  )
                                    .then((res) => setPoolMsg(`多模态探测 ${m.id}：${JSON.stringify(res).slice(0, 200)}`))
                                    .catch((err) => setPoolMsg(`探测失败：${(err as Error).message}`));
                                }}
                              >
                                探测多模态
                              </button>
                              {isSelected ? (
                                <button className="btn small ghost danger" disabled={poolLoadingKey === `${provider.id}:${m.id}`} onClick={() => void setModelInPool(provider.id, m.id, false)}>移除</button>
                              ) : (
                                <button className="btn small" disabled={poolLoadingKey === `${provider.id}:${m.id}`} onClick={() => void setModelInPool(provider.id, m.id, true)}>加入</button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {typeof poolData.offset === "number" && (poolData.offset > 0 || poolData.offset + 30 < poolData.total) ? (
                        <div style={{ display: "flex", gap: 8 }}>
                          <button className="btn small" disabled={poolData.offset <= 0} onClick={() => void loadPool(provider.id, poolTab, poolSearch, Math.max(0, poolData.offset - 30))}>上一页</button>
                          <button className="btn small" disabled={poolData.offset + 30 >= poolData.total} onClick={() => void loadPool(provider.id, poolTab, poolSearch, poolData.offset + 30)}>下一页</button>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="muted" style={{ fontSize: 12 }}>加载中…</div>
                  )}
                </div>
              ) : null}
            </div>
          ))}
          {unconfiguredProviders.length ? (
            <div className="collapsed-section">
              <button className="collapsed-head" onClick={() => setUnconfiguredOpen((v) => !v)}>
                <span className="chev">{unconfiguredOpen ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}</span>
                <span>未配置 API Key 的预设提供商（{unconfiguredProviders.length}）</span>
              </button>
              {unconfiguredOpen
                ? unconfiguredProviders.map((provider) => (
                    <div className="card provider-card" key={provider.id} style={{ marginTop: 8 }}>
                      <div className="provider-head">
                        <div className="list-main">
                          <div className="list-title">
                            <span className="name">{provider.name || provider.id}</span>
                            <span className="badge warn">未配置 API Key</span>
                            {provider.is_local ? <span className="badge">本地</span> : null}
                            {typeof provider.model_count === "number" ? (
                              <span className="badge">{provider.model_count} 个模型</span>
                            ) : null}
                          </div>
                          <div className="list-desc">{provider.base_url || "（未配置 Base URL）"}</div>
                          <div className="list-meta">{provider.id}</div>
                        </div>
                        <div className="provider-actions">
                          <button className="btn small ghost" onClick={() => startEdit(provider)}>配置</button>
                          {provider.is_custom ? (
                            <button className="btn small ghost danger" title="删除自定义提供商" onClick={() => void removeCustom(provider)}>
                              <IconTrash size={13} />
                            </button>
                          ) : null}
                          <Toggle on={!!provider.enabled} onChange={() => void toggle(provider)} />
                        </div>
                      </div>
                      {editingId === provider.id ? (
                        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                          <input className="input" placeholder="Base URL" value={draft.base_url} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} />
                          <input className="input" type="password" placeholder="新 API Key（留空不修改）" value={draft.api_key === provider.api_key ? "" : draft.api_key} onChange={(e) => { setDraft({ ...draft, api_key: e.target.value }); if (e.target.value.trim() !== "") setApiKeyDirty(true); }} />
                          <input className="input" placeholder="默认模型（chat_model）" value={draft.chat_model} onChange={(e) => setDraft({ ...draft, chat_model: e.target.value })} />
                          <div style={{ display: "flex", gap: 8 }}>
                            <button className="btn primary small" onClick={() => void saveEdit(provider)}>
                              <IconCheck size={13} /> 保存配置
                            </button>
                            <button className="btn small" onClick={() => { setEditingId(null); setApiKeyDirty(false); }}>取消</button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))
                : null}
            </div>
          ) : null}
          {disabledProviders.length ? (
            <div className="collapsed-section">
              <button className="collapsed-head" onClick={() => setDisabledOpen((v) => !v)}>
                <span className="chev">{disabledOpen ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}</span>
                <span>未启用的提供商（{disabledProviders.length}）</span>
              </button>
              {disabledOpen
                ? disabledProviders.map((provider) => (
                    <div className="card provider-card" key={provider.id} style={{ marginTop: 8 }}>
                      <div className="provider-head">
                        <div className="list-main">
                          <div className="list-title">
                            <span className="name">{provider.name || provider.id}</span>
                            <span className="badge">未启用</span>
                            {provider.is_local ? <span className="badge">本地</span> : null}
                            {typeof provider.model_count === "number" ? (
                              <span className="badge">{provider.model_count} 个模型</span>
                            ) : null}
                          </div>
                          <div className="list-desc">{provider.base_url || "（未配置 Base URL）"}</div>
                          <div className="list-meta">
                            {provider.id}
                            {provider.api_key === "" && provider.require_api_key ? " · 未配置 API Key" : ""}
                          </div>
                        </div>
                        <div className="provider-actions">
                          <button className="btn small ghost" onClick={() => startEdit(provider)}>配置</button>
                          {provider.is_custom ? (
                            <button className="btn small ghost danger" title="删除自定义提供商" onClick={() => void removeCustom(provider)}>
                              <IconTrash size={13} />
                            </button>
                          ) : null}
                          <Toggle on={false} onChange={() => void toggle(provider)} />
                        </div>
                      </div>
                      {editingId === provider.id ? (
                        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                          <input className="input" placeholder="Base URL" value={draft.base_url} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} />
                          <input className="input" type="password" placeholder="新 API Key（留空不修改）" value={draft.api_key === provider.api_key ? "" : draft.api_key} onChange={(e) => { setDraft({ ...draft, api_key: e.target.value }); if (e.target.value.trim() !== "") setApiKeyDirty(true); }} />
                          <input className="input" placeholder="默认模型（chat_model）" value={draft.chat_model} onChange={(e) => setDraft({ ...draft, chat_model: e.target.value })} />
                          <div style={{ display: "flex", gap: 8 }}>
                            <button className="btn primary small" onClick={() => void saveEdit(provider)}>
                              <IconCheck size={13} /> 保存配置
                            </button>
                            <button className="btn small" onClick={() => { setEditingId(null); setApiKeyDirty(false); }}>取消</button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))
                : null}
            </div>
          ) : null}
          {hasLocalModels ? <LocalModelsPanel /> : null}
        </div>
      </div>
    </div>
  );
}

function LocalModelsPanel() {
  const [server, setServer] = useState<any>(null);
  const [models, setModels] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [progress, setProgress] = useState<any>(null);
  const [installed, setInstalled] = useState(true);

  const load = useCallback(async () => {
    try {
      const [srv, list] = await Promise.all([
        requestJson<any>("/local-models/server"),
        requestJson<any>("/local-models/models"),
      ]);
      setServer(srv);
      setModels(Array.isArray(list) ? list : []);
      setMsg(null);
      setInstalled(true);
    } catch (err) {
      const text = (err as Error).message || "";
      if (/404|not found/i.test(text)) {
        // QwenPaw Local plugin is not installed on this instance.
        setInstalled(false);
      } else {
        setMsg(`本地模型服务不可用：${text}`);
      }
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(async () => {
      try {
        const p = await requestJson<any>("/local-models/models/download");
        setProgress(p);
      } catch {
        /* no active download */
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  async function download(name: string) {
    try {
      await requestJson("/local-models/models/download", {
        method: "POST",
        body: { model_name: name, source: "modelscope" },
      });
      setMsg(`已开始下载 ${name}`);
      void load();
    } catch (err) {
      setMsg(`下载失败：${(err as Error).message}`);
    }
  }

  if (!installed) return null;

  return (
    <>
      <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>本地模型（QwenPaw Local）</h3>
      <div className="card">
        {msg ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{msg}</div> : null}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
          <span className="muted" style={{ fontSize: 12.5 }}>
            服务状态：{server ? JSON.stringify(server).slice(0, 160) : "—"}
          </span>
          <button className="btn small" onClick={() => void load()}>刷新</button>
          <button
            className="btn small"
            onClick={async () => {
              const modelId = window.prompt("要启动的本地模型 ID（空则使用服务默认）", "");
              if (modelId === null) return;
              try {
                const res = await requestJson("/local-models/server", {
                  method: "POST",
                  body: { model_id: modelId || (server?.model_id ?? "") },
                });
                setMsg(`本地服务已启动：${JSON.stringify(res)}`);
                void load();
              } catch (err) {
                setMsg(`启动失败：${(err as Error).message}`);
              }
            }}
          >
            启动服务
          </button>
          <button
            className="btn small"
            onClick={async () => {
              try {
                const res = await requestJson("/local-models/server", { method: "DELETE" });
                setMsg(`本地服务已停止：${JSON.stringify(res)}`);
                void load();
              } catch (err) {
                setMsg(`停止失败：${(err as Error).message}`);
              }
            }}
          >
            停止服务
          </button>
        </div>
        {progress && (progress.state || progress.status) ? (
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
            下载：{JSON.stringify(progress).slice(0, 200)}
          </div>
        ) : null}
        {models.map((m, idx) => (
          <div className="list-row" key={m.id || m.name || idx}>
            <div className="list-main">
              <div className="list-title">
                <span className="name">{m.name || m.id}</span>
                {m.quantization ? <span className="badge">{m.quantization}</span> : null}
                {m.downloaded || m.installed ? <span className="badge ok">已下载</span> : null}
              </div>
              <div className="list-desc">{m.description || m.label || ""}</div>
            </div>
            <div className="list-side">
              <button className="btn small primary" onClick={() => void download(m.name || m.id)}>下载</button>
            </div>
          </div>
        ))}
        {models.length === 0 && !msg ? <div className="muted" style={{ fontSize: 12.5 }}>暂无推荐模型</div> : null}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ agents */

function NestedObjectEditor({
  title,
  value,
  onChange,
}: {
  title: string;
  value: Record<string, any>;
  onChange: (next: Record<string, any>) => void;
}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return (
    <div className="card" style={{ boxShadow: "none" }}>
      <div className="tool-label">{title}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
        {Object.entries(value).map(([key, val]) => {
          if (val && typeof val === "object" && !Array.isArray(val)) {
            return (
              <NestedObjectEditor
                key={key}
                title={key}
                value={val as Record<string, any>}
                onChange={(next) => onChange({ ...value, [key]: next })}
              />
            );
          }
          if (Array.isArray(val)) {
            return (
              <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <span className="muted">{key}（JSON 数组）</span>
                <textarea
                  className="input"
                  style={{ height: 54, padding: 6, fontFamily: "var(--ds-font-family-code)", fontSize: 11.5 }}
                  key={JSON.stringify(val)}
                  defaultValue={JSON.stringify(val)}
                  onBlur={(e) => {
                    try {
                      onChange({ ...value, [key]: JSON.parse(e.target.value) });
                    } catch {
                      /* keep previous value on invalid JSON */
                    }
                  }}
                />
              </label>
            );
          }
          if (typeof val === "boolean") {
            return (
              <label key={key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <span className="muted">{key}</span>
                <Toggle on={val} onChange={(next) => onChange({ ...value, [key]: next })} />
              </label>
            );
          }
          if (typeof val === "number") {
            return (
              <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <span className="muted">{key}</span>
                <input
                  className="input"
                  style={{ height: 30, fontSize: 12.5 }}
                  type="number"
                  value={val}
                  onChange={(e) => onChange({ ...value, [key]: e.target.value === "" ? 0 : Number(e.target.value) })}
                />
              </label>
            );
          }
          return (
            <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
              <span className="muted">{key}</span>
              <input
                className="input"
                style={{ height: 30, fontSize: 12.5 }}
                value={val === null || val === undefined ? "" : String(val)}
                onChange={(e) => onChange({ ...value, [key]: e.target.value })}
              />
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function AgentsPage({
  agents,
  agentId,
  onAgentChange,
  onReload,
}: {
  agents: AgentInfo[];
  agentId: string;
  onAgentChange: (id: string) => void;
  onReload: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [graphFor, setGraphFor] = useState<string | null>(null);
  const [graphData, setGraphData] = useState<any>(null);
  const [detailFor, setDetailFor] = useState<string | null>(null);
  const [detailDraft, setDetailDraft] = useState("");
  const detailObject = useMemo<Record<string, any> | null>(() => {
    try {
      const obj = JSON.parse(detailDraft);
      return obj && typeof obj === "object" ? obj : null;
    } catch {
      return null;
    }
  }, [detailDraft]);

  function patchDetail(patch: Record<string, unknown>) {
    if (!detailObject) return;
    setDetailDraft(JSON.stringify({ ...detailObject, ...patch }, null, 2));
  }
  const [tagsFor, setTagsFor] = useState<string | null>(null);
  const [tagsData, setTagsData] = useState<any>(null);
  const [statusMap, setStatusMap] = useState<Record<string, any>>({});

  useEffect(() => {
    let cancelled = false;
    async function loadStatuses() {
      const rows = await Promise.all(
        agents.map(async (agent) => {
          try {
            const st = await requestJson<any>(`/agents/${encodeURIComponent(agent.id)}/agent-status`);
            return [agent.id, st] as const;
          } catch {
            return null;
          }
        }),
      );
      if (cancelled) return;
      const next: Record<string, any> = {};
      for (const row of rows) if (row) next[row[0]] = row[1];
      setStatusMap(next);
    }
    void loadStatuses();
    const timer = window.setInterval(loadStatuses, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [agents]);

  async function openDetail(agent: AgentInfo) {
    if (detailFor === agent.id) {
      setDetailFor(null);
      return;
    }
    try {
      const detail = await requestJson<any>(`/agents/${encodeURIComponent(agent.id)}`);
      setDetailDraft(JSON.stringify(detail, null, 2));
      setDetailFor(agent.id);
    } catch (err) {
      setMessage(`读取详情失败：${(err as Error).message}`);
    }
  }

  async function saveDetail(agentId: string) {
    try {
      const body = JSON.parse(detailDraft);
      await requestJson(`/agents/${encodeURIComponent(agentId)}`, { method: "PUT", body });
      setMessage(`已保存智能体 ${agentId} 详情`);
      setDetailFor(null);
      onReload();
    } catch (err) {
      setMessage(`保存详情失败：${(err as Error).message}`);
    }
  }

  async function showTags(agent: AgentInfo) {
    if (tagsFor === agent.id) {
      setTagsFor(null);
      return;
    }
    try {
      const res = await requestJson<any>(
        `/agents/${encodeURIComponent(agent.id)}/memory/tags?page=1`,
      );
      setTagsData(res);
      setTagsFor(agent.id);
    } catch (err) {
      setMessage(`读取记忆标签失败：${(err as Error).message}`);
    }
  }

  async function editAgent(agent: AgentInfo) {
    try {
      const detail = await requestJson<any>(`/agents/${encodeURIComponent(agent.id)}`);
      const name = window.prompt("智能体名称", detail.name || agent.name || "");
      if (name === null) return;
      const description = window.prompt("智能体描述", detail.description || agent.description || "");
      if (description === null) return;
      await requestJson(`/agents/${encodeURIComponent(agent.id)}`, {
        method: "PUT",
        body: { ...detail, name: name.trim() || detail.name, description },
      });
      setMessage(`已更新智能体 ${agent.id}`);
      onReload();
    } catch (err) {
      setMessage(`编辑失败：${(err as Error).message}`);
    }
  }

  async function showGraph(agent: AgentInfo) {
    if (graphFor === agent.id) {
      setGraphFor(null);
      return;
    }
    try {
      const res = await requestJson<any>(
        `/agents/${encodeURIComponent(agent.id)}/memory/graph`,
      );
      setGraphData(res);
      setGraphFor(agent.id);
    } catch (err) {
      setMessage(`读取记忆图谱失败：${(err as Error).message}`);
    }
  }

  async function createAgent() {
    const name = window.prompt("新智能体名称");
    if (!name || !name.trim()) return;
    try {
      await requestJson("/agents", { method: "POST", body: { name: name.trim() } });
      setMessage(`已创建 ${name.trim()}`);
      onReload();
    } catch (err) {
      setMessage(`创建失败：${(err as Error).message}`);
    }
  }

  async function copyAgent(id: string) {
    const name = window.prompt("复制后的新名称", `${id}-copy`);
    if (!name || !name.trim()) return;
    try {
      await requestJson(`/agents/${encodeURIComponent(id)}/copy`, {
        method: "POST",
        body: { name: name.trim() },
      });
      setMessage(`已复制为 ${name.trim()}`);
      onReload();
    } catch (err) {
      setMessage(`复制失败：${(err as Error).message}`);
    }
  }

  async function toggleAgent(agent: AgentInfo) {
    try {
      await requestJson(`/agents/${encodeURIComponent(agent.id)}/toggle`, { method: "PATCH" });
      onReload();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  async function removeAgent(agent: AgentInfo) {
    if (!window.confirm(`删除智能体 ${agent.name || agent.id}？`)) return;
    try {
      await requestJson(`/agents/${encodeURIComponent(agent.id)}`, { method: "DELETE" });
      setMessage(`已删除 ${agent.id}`);
      onReload();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <div className="page">
      <PageHeader title="智能体" subtitle="切换 / 新建 / 复制 / 启停智能体（请求头 X-Agent-Id）">
        <button className="btn primary" onClick={() => void createAgent()}>新建智能体</button>
        <button className="btn" onClick={onReload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {message ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{message}</div> : null}
          {agents.length === 0 ? <div className="empty-state">没有智能体</div> : null}
          {agents.map((agent, index) => {
            const active = agent.id === agentId;
            async function move(delta: number) {
              const ids = agents.map((a) => a.id);
              const target = index + delta;
              if (target < 0 || target >= ids.length) return;
              [ids[index], ids[target]] = [ids[target], ids[index]];
              try {
                await requestJson("/agents/order", {
                  method: "PUT",
                  body: { agent_ids: ids },
                });
                onReload();
              } catch (err) {
                alert((err as Error).message);
              }
            }
            return (
              <div className="card" key={agent.id} style={{ marginBottom: 8, ...(active ? { borderColor: "var(--dsw-alias-brand-primary-new-colorprimary-new-color)" } : {}) }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div className="list-main">
                    <div className="list-title">
                      <span className="name">{agentDisplayName(agent) || agent.id}</span>
                      <span className="badge">{agent.id}</span>
                      {agent.backend ? <span className="badge">{String(agent.backend)}</span> : null}
                      {agent.enabled === false ? <span className="badge">已停用</span> : null}
                      {statusMap[agent.id] ? (
                        statusMap[agent.id].status === "running" ? (
                          <span
                            className="badge ok"
                            title={statusMap[agent.id].last_run_at ? `最近开始：${formatTime(statusMap[agent.id].last_run_at)}` : undefined}
                          >
                            运行中{statusMap[agent.id].running_task_count ? ` · ${statusMap[agent.id].running_task_count} 个任务` : ""}
                          </span>
                        ) : statusMap[agent.id].status === "disabled" ? null : (
                          <span className="badge" title={statusMap[agent.id].last_finish_at ? `最近完成：${formatTime(statusMap[agent.id].last_finish_at)}` : undefined}>
                            空闲
                          </span>
                        )
                      ) : null}
                      {active ? <span className="badge ok">当前</span> : null}
                    </div>
                    <div className="list-desc">{agent.description || "（无描述）"}</div>
                    {agent.workspace_dir ? (
                      <div className="list-meta" style={{ fontFamily: "var(--ds-font-family-code)" }}>
                        {String(agent.workspace_dir)}
                      </div>
                    ) : null}
                  </div>
                  <div className="list-side">
                    <button className="btn small ghost" disabled={index === 0} title="上移" onClick={() => void move(-1)}>↑</button>
                    <button className="btn small ghost" disabled={index === agents.length - 1} title="下移" onClick={() => void move(1)}>↓</button>
                    <button
                      className="btn small ghost"
                      onClick={() => {
                        requestJson(`/agents/${encodeURIComponent(agent.id)}/pin`, {
                          method: "PATCH",
                          body: { pinned: !agent.pinned },
                        })
                          .then(onReload)
                          .catch((err) => alert((err as Error).message));
                      }}
                    >
                      {agent.pinned ? "取消置顶" : "置顶"}
                    </button>
                    <button className="btn small ghost" onClick={() => void editAgent(agent)}>编辑</button>
                    <button className="btn small ghost" onClick={() => void openDetail(agent)}>详情</button>
                    <button className="btn small ghost" onClick={() => void showGraph(agent)}>记忆图谱</button>
                    <button className="btn small ghost" onClick={() => void showTags(agent)}>记忆标签</button>
                    <button className="btn small ghost" onClick={() => void copyAgent(agent.id)}>复制</button>
                    <button className="btn small ghost" onClick={() => void toggleAgent(agent)}>
                      {agent.enabled === false ? "启用" : "停用"}
                    </button>
                    <button className="btn small ghost danger" onClick={() => void removeAgent(agent)}>
                      <IconTrash size={13} />
                    </button>
                    {active ? (
                      <span className="btn small" style={{ cursor: "default" }}>
                        <IconCheck size={14} /> 已选择
                      </span>
                    ) : (
                      <button className="btn small primary" onClick={() => onAgentChange(agent.id)}>
                        切换
                      </button>
                    )}
                  </div>
                </div>
                {graphFor === agent.id && graphData ? (
                  <div style={{ marginTop: 10 }}>
                    <div className="tool-label">记忆图谱（/agents/{agent.id}/memory/graph）</div>
                    <pre style={{ margin: 0, maxHeight: 260, overflow: "auto", fontFamily: "var(--ds-font-family-code)", fontSize: 11.5, whiteSpace: "pre-wrap" }}>
                      {JSON.stringify(graphData, null, 2)}
                    </pre>
                  </div>
                ) : null}
                {tagsFor === agent.id && tagsData ? (
                  <div style={{ marginTop: 10 }}>
                    <div className="tool-label">记忆标签（/agents/{agent.id}/memory/tags）</div>
                    <pre style={{ margin: 0, maxHeight: 220, overflow: "auto", fontFamily: "var(--ds-font-family-code)", fontSize: 11.5, whiteSpace: "pre-wrap" }}>
                      {JSON.stringify(tagsData, null, 2)}
                    </pre>
                  </div>
                ) : null}
                {detailFor === agent.id ? (
                  <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div className="tool-label">常用字段表单（与下方 JSON 联动）</div>
                    {detailObject ? (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 8 }}>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">名称（name）</span>
                          <input className="input" style={{ height: 32 }} value={detailObject.name || ""} onChange={(e) => patchDetail({ name: e.target.value })} />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">描述（description）</span>
                          <input className="input" style={{ height: 32 }} value={detailObject.description || ""} onChange={(e) => patchDetail({ description: e.target.value })} />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">语言（language）</span>
                          <input className="input" style={{ height: 32 }} value={detailObject.language || ""} onChange={(e) => patchDetail({ language: e.target.value })} />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">后端（backend）</span>
                          <select className="input" style={{ height: 32 }} value={detailObject.backend || "qwenpaw"} onChange={(e) => patchDetail({ backend: e.target.value })}>
                            <option value="qwenpaw">qwenpaw</option>
                            <option value="codex">codex</option>
                            <option value="qoder">qoder</option>
                          </select>
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">工作区目录（workspace_dir）</span>
                          <input className="input" style={{ height: 32, fontFamily: "var(--ds-font-family-code)", fontSize: 12 }} value={detailObject.workspace_dir || ""} onChange={(e) => patchDetail({ workspace_dir: e.target.value })} />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">技能（skill_names，逗号分隔）</span>
                          <input
                            className="input"
                            style={{ height: 32 }}
                            value={Array.isArray(detailObject.skill_names) ? detailObject.skill_names.join(", ") : detailObject.skill_names || ""}
                            onChange={(e) =>
                              patchDetail({
                                skill_names: e.target.value.split(",").map((v) => v.trim()).filter(Boolean),
                              })
                            }
                          />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">主模型 provider_id</span>
                          <input
                            className="input"
                            style={{ height: 32 }}
                            value={detailObject.active_model?.provider_id || ""}
                            onChange={(e) =>
                              patchDetail({
                                active_model: { ...(detailObject.active_model || {}), provider_id: e.target.value, model: detailObject.active_model?.model || "" },
                              })
                            }
                          />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                          <span className="muted">主模型 model</span>
                          <input
                            className="input"
                            style={{ height: 32 }}
                            value={detailObject.active_model?.model || ""}
                            onChange={(e) =>
                              patchDetail({
                                active_model: { ...(detailObject.active_model || {}), provider_id: detailObject.active_model?.provider_id || "", model: e.target.value },
                              })
                            }
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="muted" style={{ fontSize: 12 }}>JSON 解析失败，先修正下方 JSON。</div>
                    )}
                    {detailObject
                      ? Object.entries(detailObject)
                          .filter(([key, val]) => val && typeof val === "object" && !Array.isArray(val))
                          .map(([key, val]) => (
                            <NestedObjectEditor
                              key={`${agent.id}-${key}`}
                              title={`${key}（嵌套配置逐字段编辑）`}
                              value={val as Record<string, any>}
                              onChange={(next) => patchDetail({ [key]: next })}
                            />
                          ))
                      : null}
                    <div className="tool-label">完整配置（GET/PUT /agents/{agent.id}，JSON 可编辑）</div>
                    <textarea
                      className="input"
                      style={{ height: 280, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 11.5, lineHeight: 1.5, resize: "vertical" }}
                      value={detailDraft}
                      spellCheck={false}
                      onChange={(e) => setDetailDraft(e.target.value)}
                    />
                    <div style={{ display: "flex", gap: 8 }}>
                      <button className="btn primary small" onClick={() => void saveDetail(agent.id)}>
                        <IconCheck size={13} /> 保存详情
                      </button>
                      <button className="btn small" onClick={() => setDetailFor(null)}>取消</button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- usage */

// 按激活 agentId 分键缓存（TTL 180s），避免切换智能体后读到上一个 agent 的统计数据
const agentStatsCache = new Map<string, { ts: number; data: any }>();
const AGENT_STATS_CACHE_TTL = 180000;

export function UsagePage() {
  const { data, loading, error, reload } = useLoad(() => qp.tokenUsage());
  const [details, setDetails] = useState<any[] | null>(null);
  const [detailMsg, setDetailMsg] = useState<string | null>(null);
  const [stats, setStats] = useState<any>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const usage: TokenUsage | null = data;

  const loadStats = useCallback((force = false) => {
    // 缓存 key 绑定当前激活 agentId：切 agent 后 key 不同，不会误命中旧数据
    const cacheKey = getActiveAgentId() || "__default__";
    const cached = agentStatsCache.get(cacheKey);
    if (!force && cached && Date.now() - cached.ts < AGENT_STATS_CACHE_TTL) {
      setStats(cached.data);
      setStatsError(null);
      return;
    }
    setStatsError(null);
    setStatsLoading(true);
    requestJson<any>("/agent-stats")
      .then((res) => {
        // 响应归属于发起请求时的 agentId（X-Agent-Id 在请求发出时已确定）
        agentStatsCache.set(cacheKey, { ts: Date.now(), data: res });
        setStats(res);
      })
      .catch((err) => setStatsError((err as Error).message || String(err)))
      .finally(() => setStatsLoading(false));
  }, []);

  useEffect(() => {
    loadStats(false);
  }, [loadStats]);

  async function loadDetails() {
    try {
      const res = await requestJson<any>("/token-usage/details");
      const rows = Array.isArray(res) ? res : Array.isArray(res?.records) ? res.records : [];
      setDetails(rows);
      setDetailMsg(`共 ${rows.length} 条明细`);
    } catch (err) {
      setDetailMsg(`读取明细失败：${(err as Error).message}`);
    }
  }
  const byModel = (usage?.by_model || {}) as Record<string, any>;
  const byDate = (usage?.by_date || {}) as Record<string, any>;

  return (
    <div className="page">
      <PageHeader title="用量统计" subtitle="Token 消耗与智能体运行统计（/api/token-usage、/api/agent-stats）">
        <button className="btn" onClick={() => { reload(); loadStats(true); }}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {usage ? (
            <>
              <div className="stat-grid">
                <div className="stat-card">
                  <div className="stat-label">输入 Token</div>
                  <div className="stat-value">{formatNumber(usage.total_prompt_tokens)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">输出 Token</div>
                  <div className="stat-value">{formatNumber(usage.total_completion_tokens)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">调用次数</div>
                  <div className="stat-value">{formatNumber(usage.total_calls)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">缓存读取</div>
                  <div className="stat-value">{formatNumber(usage.total_cache_read_tokens)}</div>
                </div>
              </div>
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>智能体运行统计（近 30 天）</h3>
              {statsError ? <div className="muted" style={{ fontSize: 12.5 }}>加载失败：{statsError}</div> : null}
              {!stats && !statsError ? <div className="muted" style={{ fontSize: 12.5 }}>{statsLoading ? "正在统计（历史数据较多时可能需要十几秒）…" : "加载中…"}</div> : null}
              {stats ? (
                <>
                  <div className="stat-grid">
                    <div className="stat-card">
                      <div className="stat-label">活跃会话</div>
                      <div className="stat-value">{formatNumber(stats.total_active_sessions ?? 0)}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">消息总数</div>
                      <div className="stat-value">{formatNumber(stats.total_messages ?? 0)}</div>
                      <div className="list-meta">
                        用户 {formatNumber(stats.total_user_messages ?? 0)} · 助手 {formatNumber(stats.total_assistant_messages ?? 0)}
                      </div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">LLM 调用</div>
                      <div className="stat-value">{formatNumber(stats.total_llm_calls ?? 0)}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">工具调用</div>
                      <div className="stat-value">{formatNumber(stats.total_tool_calls ?? 0)}</div>
                    </div>
                  </div>
                  {Array.isArray(stats.by_date) && stats.by_date.length ? (
                    <details style={{ marginTop: 10 }}>
                      <summary className="muted" style={{ cursor: "pointer", fontSize: 12.5 }}>按日期明细（{stats.by_date.length} 天）</summary>
                      <div className="card" style={{ overflowX: "auto", padding: 0, marginTop: 8 }}>
                        <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 12 }}>
                          <thead>
                            <tr>
                              {["日期", "活跃会话", "用户消息", "助手消息", "LLM 调用", "工具调用", "输入 Token", "输出 Token"].map((h) => (
                                <th key={h} style={{ textAlign: "left", padding: "6px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l2)", whiteSpace: "nowrap" }}>{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {[...stats.by_date].reverse().map((row: any, idx: number) => (
                              <tr key={row.date || idx}>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)", whiteSpace: "nowrap" }}>{row.date}</td>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)" }}>{formatNumber(row.active_sessions ?? 0)}</td>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)" }}>{formatNumber(row.user_messages ?? 0)}</td>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)" }}>{formatNumber(row.assistant_messages ?? 0)}</td>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)" }}>{formatNumber(row.llm_calls ?? 0)}</td>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)" }}>{formatNumber(row.tool_calls ?? 0)}</td>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)" }}>{formatNumber(row.prompt_tokens ?? 0)}</td>
                                <td style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)" }}>{formatNumber(row.completion_tokens ?? 0)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  ) : null}
                </>
              ) : null}
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>按模型</h3>
              {Object.keys(byModel).length === 0 ? (
                <div className="muted" style={{ fontSize: 13 }}>暂无数据</div>
              ) : (
                <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
                  {Object.entries(byModel)
                    .sort(
                      (a, b) =>
                        Number((b[1] as any)?.prompt_tokens || 0) +
                        Number((b[1] as any)?.completion_tokens || 0) -
                        (Number((a[1] as any)?.prompt_tokens || 0) +
                          Number((a[1] as any)?.completion_tokens || 0)),
                    )
                    .map(([model, raw]) => {
                      const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
                      return (
                        <div className="usage-row" key={model}>
                          <div className="usage-model">
                            <div className="list-title">
                              <span className="name">{v.model || model}</span>
                            </div>
                            <div className="list-meta">{v.provider_id || ""}</div>
                          </div>
                          <div className="usage-metrics">
                            <span><em>输入</em>{formatNumber(Number(v.prompt_tokens || 0))}</span>
                            <span><em>输出</em>{formatNumber(Number(v.completion_tokens || 0))}</span>
                            <span><em>缓存</em>{formatNumber(Number(v.cache_read_tokens || 0))}</span>
                            <span><em>调用</em>{formatNumber(Number(v.call_count ?? v.calls ?? 0))}</span>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>按日期</h3>
              {Object.keys(byDate).length === 0 ? (
                <div className="muted" style={{ fontSize: 13 }}>暂无数据</div>
              ) : (
                <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
                  {Object.entries(byDate)
                    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
                    .map(([date, raw]) => {
                      const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
                      return (
                        <div className="usage-row" key={date}>
                          <div className="usage-model">
                            <div className="list-title"><span className="name">{date}</span></div>
                          </div>
                          <div className="usage-metrics">
                            <span><em>输入</em>{formatNumber(Number(v.prompt_tokens || 0))}</span>
                            <span><em>输出</em>{formatNumber(Number(v.completion_tokens || 0))}</span>
                            <span><em>缓存</em>{formatNumber(Number(v.cache_read_tokens || 0))}</span>
                            <span><em>调用</em>{formatNumber(Number(v.call_count ?? v.calls ?? 0))}</span>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>Token 用量明细</h3>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
                <button className="btn" onClick={() => void loadDetails()}>加载明细</button>
                {detailMsg ? <span className="muted" style={{ fontSize: 12.5 }}>{detailMsg}</span> : null}
              </div>
              {details && details.length ? (
                <div className="card" style={{ overflowX: "auto", padding: 0 }}>
                  <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 12 }}>
                    <thead>
                      <tr>
                        {Object.keys(details[0] || {}).map((k) => (
                          <th key={k} style={{ textAlign: "left", padding: "6px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l2)", whiteSpace: "nowrap" }}>{k}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {details.slice(0, 200).map((row, idx) => (
                        <tr key={idx}>
                          {Object.keys(details[0] || {}).map((k) => (
                            <td key={k} style={{ padding: "5px 10px", borderBottom: "0.5px solid var(--dsw-alias-border-l1)", whiteSpace: "nowrap" }}>
                              {typeof row[k] === "object" ? JSON.stringify(row[k]) : String(row[k] ?? "")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- settings */

const TOOL_DESC_ZH: Record<string, string> = {
  "Execute shell commands": "执行 shell 命令",
  "Read file contents": "读取文件内容",
  "Write content to file": "写入文件内容",
  "Edit file using find-and-replace": "查找替换编辑文件",
  "Search file contents by pattern": "按内容搜索文件",
  "Find files matching a glob pattern": "按通配符查找文件",
  "Capture desktop screenshots": "截取桌面截图",
  "Load an image into LLM context for visual analysis": "将图片载入模型上下文进行视觉分析",
  "Load a video into LLM context for visual analysis": "将视频载入模型上下文进行视觉分析",
  "Send files to user": "发送文件给用户",
  "Get current date and time": "获取当前日期时间",
  "Set user timezone": "设置用户时区",
  "Get llm token usage": "查询 LLM Token 用量",
  "Delegate work to an external ACP agent runner": "将工作委派给外部 ACP 智能体",
  "List configured agents from the local API": "列出本地已配置的智能体",
  "Send a message to another configured agent and wait for the response": "给其他智能体发消息并等待回复",
  "Submit a background task to another configured agent": "向其他智能体提交后台任务",
  "Check the status of a background agent task": "检查后台智能体任务状态",
  "Spawn an ephemeral sub-task within the current workspace": "在当前工作区创建临时子任务",
  "Describe an image using VLM": "使用 VLM 描述图片",
  "Search the web for real-time information": "搜索网页实时信息",
  "Fetch and read content from a URL": "抓取并读取 URL 内容",
  "Append content to a file": "追加文件内容",
  "Materialize a skill definition into the workspace": "将技能定义生成到工作区",
};

function toolDescZh(desc?: string): string {
  if (!desc) return "";
  return TOOL_DESC_ZH[desc] || desc;
}

function SecurityJsonEditor({ title, path }: { title: string; path: string }) {
  const { data, loading, error, reload } = useLoad(() => requestJson<any>(path));
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  // 单独 loaded 标志：useLoad 的 data 在「请求未返回」和「成功返回 null」时都是 null，
  // 不能靠 data !== null 判断已返回；改用 loading/error 判定请求已成功结束
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!loaded && !loading && !error) {
      setLoaded(true);
      // data 为 null（端点合法返回空）时回退为空对象，避免永远卡「加载中…」
      setDraft(JSON.stringify(data ?? {}, null, 2));
      setReady(true);
    }
  }, [loaded, loading, error, data]);

  async function save() {
    try {
      const parsed = JSON.parse(draft);
      await requestJson(path, { method: "PUT", body: parsed });
      setMsg("已保存");
      reload();
    } catch (err) {
      setMsg(`保存失败：${(err as Error).message}`);
    }
  }

  return (
    <div className="card" style={{ marginTop: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <div className="card-title" style={{ margin: 0 }}>{title}</div>
        <div style={{ flex: 1 }} />
        <button className="btn small primary" disabled={!ready} onClick={() => void save()}>
          <IconCheck size={13} /> 保存
        </button>
        {msg ? <span className="muted" style={{ fontSize: 12 }}>{msg}</span> : null}
      </div>
      {error ? <div className="chat-error">{error}</div> : null}
      {ready ? (
        <textarea
          className="input"
          style={{ height: 170, padding: 10, fontFamily: "var(--ds-font-family-code)", fontSize: 12, lineHeight: 1.5, resize: "vertical" }}
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
        />
      ) : !error ? (
        <div className="muted" style={{ fontSize: 12 }}>加载中…</div>
      ) : null}
    </div>
  );
}

const SETTINGS_LANG_OPTIONS: Array<[string, string]> = [
  ["zh", "简体中文"],
  ["en", "English"],
  ["ja", "日本語"],
  ["ru", "Русский"],
  ["pt-BR", "Português (Brasil)"],
  ["id", "Bahasa Indonesia"],
  ["vi", "Tiếng Việt"],
];

const TOOL_FIELD_LABELS_ZH: Record<string, string> = {
  "Provider": "提供商（Provider）",
  "API Key (optional)": "API Key（可选）",
  "API Key": "API Key",
  "Base URL": "Base URL",
  "Endpoint": "接口地址",
};

export function SettingsPage({ version }: { version: string }) {
  const { data, loading, error, reload } = useLoad(async () => {
    const [security, running, projectDir, checkpoints, tools, language, uploadLimit, offload] = await Promise.all([
      qp.security(),
      qp.runningConfig().catch(() => null),
      qp.projectDirectory().catch(() => null),
      qp.checkpointsStatus().catch(() => null),
      qp.listTools().catch(() => [] as ToolInfo[]),
      requestJson<any>("/settings/language").catch(() => null),
      requestJson<any>("/settings/upload-limit").catch(() => null),
      requestJson<any>("/settings/offload-policy").catch(() => null),
    ]);
    return {
      security,
      running,
      projectDir,
      checkpoints,
      tools,
      prefs: {
        language: String(language?.language || "zh"),
        uploadMax: uploadLimit?.upload_max_size_mb ?? null,
        offload: String(offload?.default_action || "keep_foreground"),
      },
    };
  });

  const toolGuard = data?.security?.toolGuard as Record<string, unknown> | null;
  const sandbox = data?.security?.sandbox as Record<string, unknown> | null;
  const tools = data?.tools || [];

  const [language, setLanguage] = useState("zh");
  const [offload, setOffload] = useState("keep_foreground");
  const [prefsReady, setPrefsReady] = useState(false);
  const [prefsMsg, setPrefsMsg] = useState<string | null>(null);
  useEffect(() => {
    if (data?.prefs && !prefsReady) {
      setLanguage(data.prefs.language);
      setOffload(data.prefs.offload);
      setPrefsReady(true);
    }
  }, [data, prefsReady]);

  async function savePrefs() {
    setPrefsMsg(null);
    try {
      const tasks: Array<Promise<unknown>> = [];
      if (data?.prefs && language !== data.prefs.language) {
        tasks.push(requestJson("/settings/language", { method: "PUT", body: { language } }));
      }
      if (data?.prefs && offload !== data.prefs.offload) {
        tasks.push(requestJson("/settings/offload-policy", { method: "PUT", body: { default_action: offload } }));
      }
      if (!tasks.length) {
        setPrefsMsg("没有需要保存的更改");
        return;
      }
      await Promise.all(tasks);
      setPrefsMsg("偏好已保存");
      reload();
    } catch (err) {
      setPrefsMsg(`保存失败：${(err as Error).message}`);
    }
  }

  const [toolConfigFor, setToolConfigFor] = useState<string | null>(null);
  const [toolConfig, setToolConfig] = useState<Record<string, any>>({});
  const [toolMsg, setToolMsg] = useState<string | null>(null);

  async function openToolConfig(tool: ToolInfo, provider?: string) {
    if (toolConfigFor === tool.name && !provider) {
      setToolConfigFor(null);
      return;
    }
    setToolMsg(null);
    try {
      const path = `/tools/${encodeURIComponent(tool.name)}/config${
        provider ? `?provider=${encodeURIComponent(provider)}` : ""
      }`;
      const res = await requestJson<any>(path);
      const raw = (res?.config && typeof res.config === "object" ? res.config : res) || {};
      setToolConfig(raw && typeof raw === "object" ? raw : {});
      setToolConfigFor(tool.name);
    } catch (err) {
      setToolMsg(`读取配置失败：${(err as Error).message}`);
    }
  }

  async function changeToolConfigField(tool: ToolInfo, name: string, value: unknown) {
    const next = { ...toolConfig, [name]: value };
    setToolConfig(next);
    if (name === "provider") {
      try {
        const res = await requestJson<any>(
          `/tools/${encodeURIComponent(tool.name)}/config?provider=${encodeURIComponent(String(value))}`,
        );
        const raw = (res?.config && typeof res.config === "object" ? res.config : res) || {};
        setToolConfig({ ...next, ...(raw && typeof raw === "object" ? raw : {}) });
      } catch {
        /* keep local value */
      }
    }
  }

  async function saveToolConfig(tool: ToolInfo) {
    setToolMsg(null);
    try {
      await requestJson(`/tools/${encodeURIComponent(tool.name)}/config`, {
        method: "POST",
        body: { config: toolConfig },
      });
      setToolMsg(`已保存 ${toolDisplayName(tool.name)} 的配置`);
      setToolConfigFor(null);
      reload();
    } catch (err) {
      setToolMsg(`保存失败：${(err as Error).message}`);
    }
  }

  const uploadMax = data?.prefs?.uploadMax;
  const uploadLimitText =
    uploadMax === null || uploadMax === undefined ? "无限制" : `${uploadMax} MB`;

  return (
    <div className="page">
      <PageHeader title="运行与安全" subtitle="环境、沙箱、工具守卫、系统偏好与运行配置">
        <button className="btn" onClick={reload}>
          <IconRefresh size={15} /> 刷新
        </button>
      </PageHeader>
      <div className="page-body">
        <div className="page-body-inner">
          {loading ? <div className="empty-state">加载中…</div> : null}
          {error ? <div className="chat-error">{error}</div> : null}
          {!loading && data ? (
            <>
              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "0 0 8px" }}>安全状态</h3>
              <div className="card">
                <dl className="kv">
                  <dt>工具守卫</dt>
                  <dd>{toolGuard ? (toolGuard.enabled ? "已启用" : "未启用") : "不可用"}</dd>
                  <dt>沙箱</dt>
                  <dd>
                    {sandbox
                      ? sandbox.enabled
                        ? "已启用"
                        : `未启用${sandbox.reason ? `（${String(sandbox.reason)}）` : ""}`
                      : "不可用"}
                  </dd>
                  <dt>版本</dt>
                  <dd>{version || "—"}</dd>
                  <dt>项目目录</dt>
                  <dd style={{ fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}>
                    {data.projectDir?.path || "—"}
                  </dd>
                  <dt>检查点</dt>
                  <dd>
                    {data.checkpoints
                      ? `${data.checkpoints.auto_enabled ? "自动快照已开启" : "自动快照未开启"} · ${data.checkpoints.has_checkpoints ? "已有快照" : "暂无快照"}`
                      : "—"}
                  </dd>
                </dl>
              </div>

              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>系统偏好（/api/settings/*）</h3>
              <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, maxWidth: 360 }}>
                  <span className="muted">语言偏好（用于内置技能与官方 Console，本前端界面固定为中文）</span>
                  <select
                    className="input"
                    style={{ height: 32 }}
                    value={language}
                    disabled={!prefsReady}
                    onChange={(e) => setLanguage(e.target.value)}
                  >
                    {SETTINGS_LANG_OPTIONS.map(([code, label]) => (
                      <option key={code} value={code}>{label}</option>
                    ))}
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, maxWidth: 360 }}>
                  <span className="muted">工具超时默认策略（offload-policy）</span>
                  <select
                    className="input"
                    style={{ height: 32 }}
                    value={offload}
                    disabled={!prefsReady}
                    onChange={(e) => setOffload(e.target.value)}
                  >
                    <option value="keep_foreground">保持前台运行（keep_foreground）</option>
                    <option value="offload">达到期限后自动转为后台任务（offload）</option>
                  </select>
                </label>
                <dl className="kv" style={{ margin: 0 }}>
                  <dt>上传大小限制</dt>
                  <dd>{uploadLimitText}</dd>
                </dl>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button className="btn primary small" disabled={!prefsReady} onClick={() => void savePrefs()}>
                    <IconCheck size={13} /> 保存偏好
                  </button>
                  {prefsMsg ? <span className="muted" style={{ fontSize: 12.5 }}>{prefsMsg}</span> : null}
                </div>
              </div>

              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>安全配置（可编辑）</h3>
              <SecurityJsonEditor title="工具守卫（Tool Guard）" path="/config/security/tool-guard" />
              <SecurityJsonEditor title="沙箱（Sandbox）" path="/config/security/sandbox" />
              <SecurityJsonEditor title="文件守卫（File Guard）" path="/config/security/file-guard" />
              <SecurityJsonEditor title="技能扫描器（Skill Scanner）" path="/config/security/skill-scanner" />
              <SecurityJsonEditor title="允许免认证主机" path="/config/security/allow-no-auth-hosts" />

              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>工具（{tools.length}）</h3>
              {toolMsg ? <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{toolMsg}</div> : null}
              <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
                {tools.slice(0, 80).map((tool: any) => {
                  const configFields: any[] = Array.isArray(tool.config_fields) ? tool.config_fields : [];
                  const fallbackFields = Object.keys(toolConfigFor === tool.name ? toolConfig : {}).map((name) => ({
                    name,
                    label: name,
                    type: /key|secret|token|password/i.test(name) ? "password" : "text",
                  }));
                  const fields = configFields.length ? configFields : fallbackFields;
                  const canConfig = !!tool.requires_config || configFields.length > 0;
                  return (
                    <div key={tool.name}>
                      <div className="list-row">
                        <div className="list-main">
                          <div className="list-title">
                            <span>{tool.icon || "🔧"}</span>
                            <span className="name" title={tool.name}>{toolDisplayName(tool.name)}</span>
                            {tool.enabled ? <span className="badge ok">启用</span> : <span className="badge">停用</span>}
                            {tool.async_execution ? <span className="badge">异步执行</span> : null}
                          </div>
                          <div className="list-desc">{toolDescZh(tool.description)}</div>
                        </div>
                        <div className="list-side">
                          {canConfig ? (
                            <button className="btn small ghost" onClick={() => void openToolConfig(tool)}>
                              {toolConfigFor === tool.name ? "收起配置" : "配置"}
                            </button>
                          ) : null}
                          {tool.async_execution !== undefined ? (
                            <label
                              className="muted"
                              style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5 }}
                              title="开启后该工具会在后台异步执行，完成后自动回传结果"
                            >
                              异步
                              <Toggle
                                on={!!tool.async_execution}
                                onChange={async (next) => {
                                  try {
                                    await requestJson(`/tools/${encodeURIComponent(tool.name)}/async-execution`, {
                                      method: "PATCH",
                                      body: { async_execution: next },
                                    });
                                    reload();
                                  } catch (err) {
                                    alert((err as Error).message);
                                  }
                                }}
                              />
                            </label>
                          ) : null}
                          <Toggle
                            on={!!tool.enabled}
                            onChange={async (next) => {
                              try {
                                await qp.toggleTool(tool.name, next);
                                reload();
                              } catch (err) {
                                alert((err as Error).message);
                              }
                            }}
                          />
                        </div>
                      </div>
                      {toolConfigFor === tool.name ? (
                        <div className="card" style={{ margin: "2px 0 10px", display: "flex", flexDirection: "column", gap: 8 }}>
                          <div className="card-title" style={{ margin: 0 }}>工具配置 · {toolDisplayName(tool.name)}</div>
                          {fields.length === 0 ? (
                            <div className="muted" style={{ fontSize: 12 }}>该工具没有可配置字段。</div>
                          ) : (
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 8 }}>
                              {fields.map((field) => {
                                const value = toolConfig[field.name];
                                const label = TOOL_FIELD_LABELS_ZH[String(field.label || "")] || field.label || field.name;
                                return (
                                  <label key={field.name} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                                    <span className="muted">{label}{field.required ? " *" : ""}</span>
                                    {field.type === "select" ? (
                                      <select
                                        className="input"
                                        style={{ height: 32 }}
                                        value={String(value ?? field.default ?? "")}
                                        onChange={(e) => void changeToolConfigField(tool, field.name, e.target.value)}
                                      >
                                        {(Array.isArray(field.options) ? field.options : []).map((opt: any) => (
                                          <option key={String(opt)} value={String(opt)}>{String(opt)}</option>
                                        ))}
                                      </select>
                                    ) : field.type === "textarea" || field.type === "json" ? (
                                      <textarea
                                        className="input"
                                        style={{ height: 70, padding: 8, fontFamily: "var(--ds-font-family-code)", fontSize: 12 }}
                                        value={
                                          typeof value === "string"
                                            ? value
                                            : JSON.stringify(value ?? field.default ?? {}, null, 2)
                                        }
                                        onChange={(e) => {
                                          if (field.type === "json") {
                                            try {
                                              setToolConfig((prev) => ({ ...prev, [field.name]: JSON.parse(e.target.value) }));
                                              return;
                                            } catch {
                                              /* keep editing as raw text below */
                                            }
                                          }
                                          setToolConfig((prev) => ({ ...prev, [field.name]: e.target.value }));
                                        }}
                                      />
                                    ) : (
                                      <input
                                        className="input"
                                        style={{ height: 32 }}
                                        type={field.type === "password" ? "password" : field.type === "number" ? "number" : "text"}
                                        placeholder={field.placeholder || ""}
                                        value={value ?? ""}
                                        onChange={(e) =>
                                          setToolConfig((prev) => ({
                                            ...prev,
                                            [field.name]:
                                              field.type === "number"
                                                ? e.target.value === "" ? null : Number(e.target.value)
                                                : e.target.value,
                                          }))
                                        }
                                      />
                                    )}
                                    {field.help ? <span className="muted" style={{ fontSize: 11 }}>{field.help}</span> : null}
                                  </label>
                                );
                              })}
                            </div>
                          )}
                          <div style={{ display: "flex", gap: 8 }}>
                            <button className="btn primary small" onClick={() => void saveToolConfig(tool)}>
                              <IconCheck size={13} /> 保存配置
                            </button>
                            <button className="btn small" onClick={() => setToolConfigFor(null)}>取消</button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {tools.length === 0 ? <div className="empty-state">没有工具</div> : null}
              </div>

              <h3 style={{ fontSize: 14, fontWeight: 500, margin: "22px 0 8px" }}>运行配置（running-config）</h3>
              <div className="card">
                <pre
                  style={{
                    margin: 0,
                    maxHeight: 320,
                    overflow: "auto",
                    fontFamily: "var(--ds-font-family-code)",
                    fontSize: 12,
                    lineHeight: 1.55,
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}
                >
                  {JSON.stringify(data.running, null, 2)}
                </pre>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* Re-export helper icons used above (keeps imports tree-shakeable). */
export { IconX, formatBytes, formatTime };
