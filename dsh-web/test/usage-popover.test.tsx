import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  getChat: vi.fn(),
  getChatMessages: vi.fn(),
  listModels: vi.fn(),
  runningConfig: vi.fn(),
  getSessionThinking: vi.fn(),
  thinkingDefault: vi.fn(),
  getActiveModels: vi.fn(),
  approvalList: vi.fn(),
  forkChat: vi.fn(),
  updateChat: vi.fn(),
  archiveChat: vi.fn(),
  stopChat: vi.fn(),
  sendChat: vi.fn(),
  reconnectChat: vi.fn(),
  createChat: vi.fn(),
  upload: vi.fn(),
  availableCommands: vi.fn(),
  setSessionModel: vi.fn(),
  setSessionThinking: vi.fn(),
  approvalAction: vi.fn(),
  listLoopModes: vi.fn(),
  loopStatus: vi.fn(),
}));

vi.mock("../src/api/qwenpaw", () => ({ qp: mocks }));

import { ChatPage } from "../src/components/ChatPage";

describe("Context usage popover", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.listModels.mockResolvedValue([]);
    mocks.runningConfig.mockResolvedValue({ approval_level: "AUTO" });
    mocks.getSessionThinking.mockResolvedValue({});
    mocks.thinkingDefault.mockResolvedValue({});
    mocks.getActiveModels.mockResolvedValue({});
    mocks.approvalList.mockResolvedValue({ pending_approvals: [] });
    mocks.getChatMessages.mockResolvedValue({ messages: [], has_more: false, next_before: null });
    mocks.loopStatus.mockResolvedValue({ state: "idle", mode: null });
    mocks.listLoopModes.mockResolvedValue([
      { id: "default", name: "default", slash_command: "", description: "The standard guarded agent loop.", source: "builtin" },
    ]);
    mocks.getChat.mockResolvedValue({
      status: "idle",
      messages: [
        { id: "m1", role: "assistant", type: "message", status: "completed", content: [{ type: "text", text: "你好" }] },
      ],
      history: { has_more: false, next_before: null },
      context_state: {
        usage: {
          context_usage: { estimated_tokens: 684000, max_input_length: 1000000, context_usage_ratio: 68.4 },
          usage: {
            total_tokens: 441500000,
            prompt_tokens: 440600000,
            completion_tokens: 912600,
            cache_eligible_input_tokens: 684000,
            cache_read_tokens: 683500,
            cache_write_tokens: 0,
            cache_hit_rate: 99.9,
          },
        },
      },
    });
  });

  it("opens on click with ccweb-style stats and exposes context management actions", async () => {
    const onNewChat = vi.fn();
    render(
      <ChatPage
        agentId="default"
        chat={{ id: "chat-usage", session_id: "session-usage", name: "用量", status: "idle" } as any}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
        onNewChat={onNewChat}
      />,
    );

    const trigger = await screen.findByTitle(/上下文 684000 \/ 1000000 tokens/);
    expect(trigger.textContent).toContain("68%");
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "上下文用量" });
    const text = dialog.textContent || "";
    for (const label of [
      "上下文占用",
      "68%",
      "已用",
      "684K / 1M",
      "合计",
      "441.5M tok",
      "输入",
      "440.6M",
      "输出",
      "912.6K",
      "未命中缓存",
      "缓存读取",
      "缓存命中",
      "99.9%",
      "上下文管理",
      "压缩",
      "新对话",
    ]) {
      expect(text).toContain(label);
    }

    fireEvent.click(screen.getByRole("button", { name: "新对话" }));
    await waitFor(() => {
      expect(onNewChat).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole("dialog", { name: "上下文用量" })).toBeNull();
  });
});
