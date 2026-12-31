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

function history() {
  return {
    status: "idle",
    messages: [
      {
        id: "u1",
        role: "user",
        type: "message",
        content: [{ type: "text", text: "订阅配置为什么有两个名称？" }],
        metadata: { timestamp: "2026-12-31T08:00:00Z" },
      },
      {
        id: "r1",
        role: "assistant",
        type: "reasoning",
        status: "completed",
        content: [{ type: "text", text: "SECRET_THINK_SHOULD_STAY_COLLAPSED" }],
        metadata: { timestamp: "2026-12-31T08:00:01Z" },
      },
      {
        id: "t1",
        role: "assistant",
        type: "plugin_call",
        status: "completed",
        content: [
          {
            type: "data",
            data: {
              name: "grep_search",
              arguments: JSON.stringify({ pattern: "订阅与配置", path: "/vol1/workspace/default" }),
              call_id: "call_1",
            },
          },
        ],
      },
      {
        id: "to1",
        role: "tool",
        type: "plugin_call_output",
        status: "completed",
        content: [
          {
            type: "data",
            data: {
              call_id: "call_1",
              name: "grep_search",
              output: "chats.json:1:first\nchats.json:2:second\nchats.json:3:third\n",
            },
          },
        ],
      },
      {
        id: "t2",
        role: "assistant",
        type: "plugin_call",
        status: "completed",
        content: [
          {
            type: "data",
            data: {
              name: "memory_search",
              arguments: JSON.stringify({ query: "nikki 订阅与配置" }),
              call_id: "call_2",
            },
          },
        ],
      },
      {
        id: "r2",
        role: "assistant",
        type: "thinking",
        status: "completed",
        content: [{ type: "text", text: "SECRET_THINKING_TYPE_ALSO_COLLAPSED" }],
        metadata: { timestamp: "2026-12-31T08:00:02Z" },
      },
      {
        id: "a1",
        role: "assistant",
        type: "message",
        status: "completed",
        content: [{ type: "text", text: "这是给用户看的最终回答。" }],
        metadata: { timestamp: "2026-12-31T08:00:05Z" },
      },
    ],
    history: { has_more: false, next_before: null },
  };
}

describe("reasoning and tool display", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.listModels.mockResolvedValue([]);
    mocks.runningConfig.mockResolvedValue({ approval_level: "AUTO" });
    mocks.getSessionThinking.mockResolvedValue({});
    mocks.thinkingDefault.mockResolvedValue({});
    mocks.getActiveModels.mockResolvedValue({});
    mocks.approvalList.mockResolvedValue({ pending_approvals: [] });
    mocks.getChatMessages.mockResolvedValue({ messages: [], has_more: false, next_before: null });
    mocks.listLoopModes.mockResolvedValue([
      { id: "default", name: "default", slash_command: "", description: "The standard guarded agent loop.", source: "builtin" },
    ]);
    mocks.loopStatus.mockResolvedValue({ state: "idle", mode: null });
    mocks.getChat.mockResolvedValue(history());
  });

  it("keeps thinking text collapsed and summarizes grep/memory tools compactly", async () => {
    const chat = { id: "chat-tools", session_id: "session-tools", name: "工具测试", status: "idle" } as any;
    const { container } = render(
      <ChatPage
        agentId="default"
        chat={chat}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByText("这是给用户看的最终回答。")).toBeTruthy());
    // Completed turn: raw thinking and tool details are not exposed.
    expect(container.textContent).not.toContain("SECRET_THINK_SHOULD_STAY_COLLAPSED");
    expect(container.textContent).not.toContain("SECRET_THINKING_TYPE_ALSO_COLLAPSED");
    expect(container.textContent).not.toContain("/vol1/workspace/default");
    expect(container.textContent).not.toContain("chats.json:1:first");

    // Expand the completed turn group: thinking stays as collapsed rows and
    // search tools show friendly pattern/query summaries.
    fireEvent.click(screen.getByText(/已完成/));
    await waitFor(() => {
      expect(screen.getByText("文本匹配")).toBeTruthy();
      expect(screen.getByText(/订阅与配置 3匹配/)).toBeTruthy();
      expect(screen.getByText("搜索记忆")).toBeTruthy();
      expect(screen.getByText("nikki 订阅与配置")).toBeTruthy();
      expect(container.querySelectorAll(".reason-row").length).toBeGreaterThanOrEqual(1);
    });
    expect(container.textContent).not.toContain("SECRET_THINK_SHOULD_STAY_COLLAPSED");
    expect(container.textContent).not.toContain("SECRET_THINKING_TYPE_ALSO_COLLAPSED");
    expect(container.textContent).not.toContain("/vol1/workspace/default");

    // Opening a thinking row reveals its content on demand.
    fireEvent.click(container.querySelector(".reason-row summary")!);
    await waitFor(() => expect(container.textContent).toContain("SECRET_THINK_SHOULD_STAY_COLLAPSED"));
  });
});
