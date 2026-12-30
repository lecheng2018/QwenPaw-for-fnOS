/**
 * Shared Chinese display-name helpers for backend identifiers and enums.
 * Keeps tool / agent / plugin / status labels consistent across pages.
 */

export const TOOL_LABELS_ZH: Record<string, string> = {
  execute_shell_command: "运行命令",
  shell: "运行命令",
  bash: "运行命令",
  write_file: "写入文件",
  append_file: "写入文件",
  file_tools_write: "写入文件",
  edit_file: "编辑文件",
  replace_text: "编辑文件",
  read_file: "读取文件",
  view_file: "读取文件",
  grep_search: "搜索文件内容",
  glob_search: "查找文件",
  recall_history: "回忆历史",
  memory_search: "搜索记忆",
  anysearch: "搜索",
  anysearch_search: "搜索",
  web_search: "搜索网页",
  web_fetch: "抓取网页",
  spawn_subagent: "子智能体",
  send_message: "发送消息",
  get_current_time: "查看时间",
  set_user_timezone: "设置时区",
  list_dir: "查看目录",
  list_directory: "查看目录",
  desktop_screenshot: "截取桌面",
  view_image: "查看图片",
  view_video: "查看视频",
  view_audio: "查看音频",
  describe_image: "描述图片",
  send_file_to_user: "发送文件",
  get_token_usage: "查询 Token 用量",
  delegate_external_agent: "委派外部智能体",
  list_agents: "列出智能体",
  chat_with_agent: "与其他智能体对话",
  submit_to_agent: "提交智能体任务",
  check_agent_task: "检查智能体任务",
  list_agent_tasks: "列出智能体任务",
  wait_agent_tasks: "等待智能体任务",
  cancel_agent_task: "取消智能体任务",
  materialize_skill: "生成技能文件",
  browser: "浏览器操作",
  run_tool_batch: "批量运行工具",
  computer_use: "桌面操作",
  file_tools_listdir: "列出目录",
  file_tools_info: "查看文件信息",
  file_tools_guess: "猜测文件类型",
  file_tools_diff: "对比文件差异",
  file_tools_history: "查看文件历史",
  file_tools_read_lines: "按行读取文件",
  file_tools_read_block: "读取文件片段",
  file_tools_regex: "正则搜索文件",
  file_tools_append: "追加文件内容",
  file_tools_replace_lines: "替换文件行",
  file_tools_insert_lines: "插入文件行",
  file_tools_delete_lines: "删除文件行",
  file_tools_replace: "替换文件内容",
  file_tools_regex_replace: "正则替换文件内容",
  file_tools_indent_lines: "调整文件缩进",
  file_tools_copy: "复制文件",
  file_tools_move: "移动文件",
  file_tools_trash: "移入回收站",
  file_tools_trash_undo: "撤销移入回收站",
  file_tools_mkdir: "创建目录",
  file_tools_undo: "撤销文件操作",
  file_tools_read_bytes: "按字节读取文件",
  file_tools_write_bytes: "按字节写入文件",
  file_tools_find_bytes: "按字节查找",
  file_tools_replace_bytes: "按字节替换",
};

export function toolDisplayName(name: string): string {
  const raw = String(name || "").trim();
  if (!raw) return "工具调用";
  const lower = raw.toLowerCase();
  if (TOOL_LABELS_ZH[lower]) return TOOL_LABELS_ZH[lower];
  if (lower.startsWith("anysearch") || lower.includes("search")) return "搜索";
  if (lower.includes("shell") || lower.includes("command") || lower.includes("exec")) return "运行命令";
  if (lower.includes("write") || lower.includes("append")) return "写入文件";
  if (lower.includes("edit") || lower.includes("replace")) return "编辑文件";
  if (lower.includes("read") || lower.includes("view")) return "读取文件";
  return raw;
}

/** Display name for an agent (maps the backend's built-in "Default" name). */
export function agentDisplayName(agent?: { id?: string; name?: string } | null): string {
  if (!agent) return "";
  const name = String(agent.name || "").trim();
  const id = String(agent.id || "").trim();
  if (id === "default" && (!name || name.toLowerCase() === "default")) return "默认";
  return name || id;
}

/* ------------------------------------------------------------- plugins */

const PLUGIN_NAME_ZH: Record<string, string> = {
  "aliyun-hub": "阿里云技能中心",
  "clawhub-hub": "ClawHub 技能中心",
  "modelscope-hub": "ModelScope 技能中心",
  "qwenpaw-hub": "QwenPaw 技能中心",
  wechat: "微信",
};

const PLUGIN_DESC_ZH: Record<string, string> = {
  "aliyun-hub": "阿里云技能市场源。",
  "clawhub-hub": "ClawHub 技能市场源。",
  "modelscope-hub": "ModelScope 技能市场源。",
  "qwenpaw-hub": "QwenPaw 技能市场源。",
  onebot: "适用于 NapCat、go-cqhttp 与 Lagrange 的 OneBot v11 反向 WebSocket 传输插件。",
  qq: "QQ 网关消息与 Portal 绑定渠道。",
  mcp: "连接 MCP 服务并管理其 OAuth 授权。",
  "qwenpaw-mcp": "连接 MCP 服务并管理其 OAuth 授权。",
  telegram: "Telegram Bot API 轮询消息渠道。",
  wechat: "微信 iLink 轮询与二维码管理 worker。",
  discord: "Discord 消息渠道。",
  slack: "Slack 消息渠道。",
  feishu: "飞书消息渠道。",
  dingtalk: "钉钉消息渠道。",
  wecom: "企业微信消息渠道。",
};

export function pluginNameZh(plugin: { id?: string; name?: string } | null | undefined): string {
  if (!plugin) return "";
  const id = String(plugin.id || "").toLowerCase();
  if (PLUGIN_NAME_ZH[id]) return PLUGIN_NAME_ZH[id];
  return String(plugin.name || plugin.id || "");
}

export function pluginDescZh(plugin: { id?: string; description?: string } | null | undefined): string {
  if (!plugin) return "";
  const id = String(plugin.id || "").toLowerCase();
  if (PLUGIN_DESC_ZH[id]) return PLUGIN_DESC_ZH[id];
  return String(plugin.description || "");
}

/* -------------------------------------------------------------- statuses */

export function cronStatusLabel(status?: string | null): string {
  const key = String(status || "").toLowerCase();
  const map: Record<string, string> = {
    success: "成功",
    ok: "成功",
    completed: "成功",
    error: "失败",
    failed: "失败",
    failure: "失败",
    timeout: "超时",
    timed_out: "超时",
    running: "运行中",
    pending: "等待中",
    queued: "排队中",
    skipped: "跳过",
    cancelled: "已取消",
    canceled: "已取消",
    never: "未运行",
  };
  return map[key] || status || "";
}

export function backupStatusLabel(status?: string | null): string {
  const key = String(status || "").toLowerCase();
  const map: Record<string, string> = {
    pending: "等待中",
    queued: "排队中",
    running: "进行中",
    completed: "已完成",
    success: "已完成",
    failed: "失败",
    cancelled: "已取消",
    canceled: "已取消",
    cancel_requested: "正在取消",
  };
  return map[key] || status || "";
}

export function backupPhaseLabel(phase?: string | null): string {
  const map: Record<string, string> = {
    preparing: "准备中",
    agents: "备份智能体工作区中",
    finalizing: "收尾中",
  };
  const key = String(phase || "").toLowerCase();
  return map[key] || String(phase || "");
}

export function backupDisplayName(name?: string | null): string {
  const raw = String(name || "");
  return raw.replace(/^Backup\s+/i, "备份 ");
}

export function modelTypeZh(type?: string | null): string {
  const raw = String(type || "");
  if (!raw) return "";
  const map: Record<string, string> = {
    OpenAIChatModel: "OpenAI 兼容模型",
    OpenAIResponsesModel: "OpenAI Responses 模型",
    AzureOpenAIChatModel: "Azure OpenAI 模型",
    AnthropicChatModel: "Anthropic 模型",
    GeminiChatModel: "Gemini 模型",
    OllamaChatModel: "Ollama 模型",
    DashScopeChatModel: "DashScope 模型",
    LiteLLMChatModel: "LiteLLM 模型",
  };
  return map[raw] || raw;
}

const CHANNEL_NAMES_ZH: Record<string, string> = {
  console: "控制台",
  qq: "QQ",
  wechat: "微信",
  dingtalk: "钉钉",
  feishu: "飞书",
  telegram: "Telegram",
  discord: "Discord",
  slack: "Slack",
  wecom: "企业微信",
  matrix: "Matrix",
  mattermost: "Mattermost",
  mqtt: "MQTT",
  imessage: "iMessage",
  onebot: "OneBot",
  weixin: "微信",
  voice: "语音",
  sip: "SIP 电话",
  xiaoyi: "小艺",
  yuanbao: "腾讯元宝",
  azure_bot: "Azure Bot",
};

export function channelNameZh(name?: string | null): string {
  const raw = String(name || "");
  return CHANNEL_NAMES_ZH[raw.toLowerCase()] || raw;
}

export function cronTriggerLabel(trigger?: string | null): string {
  const map: Record<string, string> = {
    schedule: "定时触发",
    scheduled: "定时触发",
    manual: "手动触发",
    manual_run: "手动触发",
    retry: "失败重试",
    cron: "定时触发",
  };
  const key = String(trigger || "").toLowerCase();
  return map[key] || String(trigger || "");
}
