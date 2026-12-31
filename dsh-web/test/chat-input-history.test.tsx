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

describe("ChatPage user message metadata and input history", () => {
  beforeEach(() => {
    localStorage.clear();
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
    mocks.getChat.mockResolvedValue({
      status: "idle",
      messages: [
        {
          id: "u-history-1",
          role: "user",
          type: "message",
          content: [{ type: "text", text: "之前发送的问题" }],
          metadata: { timestamp: "2026-12-31T14:00:00Z" },
        },
        {
          id: "a-history-1",
          role: "assistant",
          type: "message",
          status: "completed",
          content: [{ type: "text", text: "之前的回答" }],
          metadata: { timestamp: "2026-12-31T14:00:10Z" },
        },
      ],
      history: { has_more: false, next_before: null },
    });
  });

  it("shows send time and copy button on user messages and recalls input history with arrows", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    const chat = { id: "chat-history", session_id: "session-history", name: "历史测试", status: "idle" } as any;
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

    await waitFor(() => expect(screen.getByText("之前的回答")).toBeTruthy());
    expect(screen.getByText("之前发送的问题")).toBeTruthy();
    expect(container.querySelector(".msg-user-meta .msg-time")?.textContent).toMatch(/2026年12月31日/);
    const copyBtn = container.querySelector(".msg-user-meta .msg-copy-btn") as HTMLButtonElement;
    expect(copyBtn).toBeTruthy();
    fireEvent.click(copyBtn);
    await waitFor(() => expect(copyBtn.getAttribute("title")).toBe("已复制"));

    const input = screen.getByPlaceholderText("输入消息，/ 调用指令") as HTMLTextAreaElement;
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("之前发送的问题");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("");
  });
});
