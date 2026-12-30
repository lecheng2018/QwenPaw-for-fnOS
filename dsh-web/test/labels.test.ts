import { describe, expect, it } from "vitest";
import {
  agentDisplayName,
  backupDisplayName,
  backupPhaseLabel,
  backupStatusLabel,
  channelNameZh,
  cronStatusLabel,
  cronTriggerLabel,
  modelTypeZh,
  pluginDescZh,
  pluginNameZh,
  toolDisplayName,
} from "../src/lib/labels";

describe("Chinese label helpers", () => {
  it("maps the built-in Default agent name", () => {
    expect(agentDisplayName({ id: "default", name: "Default" })).toBe("默认");
    expect(agentDisplayName({ id: "custom-agent", name: "Default" })).toBe("Default");
    expect(agentDisplayName({ id: "pig_vet", name: "Pig Vet" })).toBe("Pig Vet");
  });

  it("translates known plugin names and descriptions", () => {
    expect(pluginNameZh({ id: "aliyun-hub", name: "Aliyun Skill Hub" })).toBe("阿里云技能中心");
    expect(pluginDescZh({ id: "qq", description: "QQ gateway messaging and Portal binding channel." })).toContain("QQ 网关消息");
    expect(pluginDescZh({ id: "qwenpaw-mcp", description: "Connect MCP servers and manage their OAuth authorization." })).toContain("OAuth 授权");
    expect(pluginDescZh({ id: "unknown", description: "Custom plugin" })).toBe("Custom plugin");
  });

  it("localizes cron / backup statuses and names", () => {
    expect(cronStatusLabel("error")).toBe("失败");
    expect(cronStatusLabel("success")).toBe("成功");
    expect(cronStatusLabel("running")).toBe("运行中");
    expect(cronTriggerLabel("manual")).toBe("手动触发");
    expect(backupDisplayName("Backup 2026-11-12 20:40")).toBe("备份 2026-11-12 20:40");
    expect(backupStatusLabel("cancel_requested")).toBe("正在取消");
    expect(backupPhaseLabel("agents")).toBe("备份智能体工作区中");
  });

  it("translates tool ids, model class names and channel names", () => {
    expect(toolDisplayName("execute_shell_command")).toBe("运行命令");
    expect(toolDisplayName("file_tools_read_lines")).toBe("按行读取文件");
    expect(toolDisplayName("anysearch_search")).toBe("搜索");
    expect(modelTypeZh("OpenAIChatModel")).toBe("OpenAI 兼容模型");
    expect(channelNameZh("azure_bot")).toBe("Azure Bot");
    expect(channelNameZh("sip")).toBe("SIP 电话");
  });
});
