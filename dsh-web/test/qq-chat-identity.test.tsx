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

const QQ_CHAT = {
  id: "chat-qq",
  session_id: "qq:c2c:91B3E5ECB98D561BBD4AEF0638282790",
  user_id: "91B3E5ECB98D561BBD4AEF0638282790",
  channel: "qq",
  name: "QQ 会话",
  status: "running",
} as any;

const QQ_IDENTITY = {
  session_id: QQ_CHAT.session_id,
  user_id: QQ_CHAT.user_id,
  channel: "qq",
};

function completedStream(onEvent: (ev: any) => void, sessionId: string) {
  onEvent({ object: "response", id: "r1", status: "created", output: [], session_id: sessionId });
  onEvent({ object: "response", id: "r1", status: "in_progress", output: [], session_id: sessionId });
  onEvent({
    object: "response", id: "r1", status: "completed",
    output: [{ id: "a-qq", type: "message", role: "assistant", content: [{ type: "text", text: "好的" }], status: "completed", object: "message", name: "assistant" }],
    session_id: sessionId,
  });
}

describe("Non-console chat identity", () => {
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
      status: "running",
      messages: [
        { id: "u-qq", role: "user", type: "message", status: "in_progress", content: [{ type: "text", text: "继续" }] },
      ],
      history: { has_more: false, next_before: null },
    });
    mocks.reconnectChat.mockImplementation(async (session: any, _signal: AbortSignal, onEvent: (ev: any) => void) => {
      completedStream(onEvent, session.session_id);
      return { runId: "run-qq" };
    });
    mocks.sendChat.mockImplementation(async (body: any, _signal: AbortSignal, onEvent: (ev: any) => void) => {
      completedStream(onEvent, body.session_id);
      return { runId: "run-qq-2" };
    });
  });

  it("reconnects a running QQ chat with the chat's own user_id/channel", async () => {
    render(
      <ChatPage
        agentId="default"
        chat={QQ_CHAT}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(mocks.reconnectChat).toHaveBeenCalled();
    });
    expect(mocks.reconnectChat.mock.calls[0][0]).toEqual(QQ_IDENTITY);
  });

  it("keeps the elapsed timer anchored to the server turn start after refresh", async () => {
    const startedAt = new Date(Date.now() - 92_000).toISOString();
    mocks.reconnectChat.mockImplementationOnce(
      async (session: any, _signal: AbortSignal, onEvent: (ev: any) => void) => {
        onEvent({
          object: "response",
          id: "r-old",
          status: "in_progress",
          created_at: startedAt,
          output: [],
          session_id: session.session_id,
        });
        // Keep the stream open: the turn is still running.
        await new Promise<void>(() => {});
        return { runId: "run-old" };
      },
    );
    const { unmount } = render(
      <ChatPage
        agentId="default"
        chat={QQ_CHAT}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );

    // 92s in: shown as "1 分 32 秒" (allow the 1s tick to drift into 93s).
    await waitFor(() => {
      const status = document.querySelector(".composer-status")?.textContent || "";
      expect(status).toMatch(/已用 1 分 (3[23]) 秒/);
    });
    unmount();
  });

  it("sends follow-up messages with the QQ chat identity and expected_chat_id", async () => {
    render(
      <ChatPage
        agentId="default"
        chat={QQ_CHAT}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(mocks.reconnectChat).toHaveBeenCalled();
    });
    // Let the reconnect stream settle so the composer is enabled.
    await screen.findByText("好的");

    fireEvent.change(screen.getByPlaceholderText("输入消息，/ 调用指令"), {
      target: { value: "继续测试" },
    });
    fireEvent.click(screen.getByTitle("发送"));

    await waitFor(() => {
      expect(mocks.sendChat).toHaveBeenCalledTimes(1);
    });
    const body = mocks.sendChat.mock.calls[0][0];
    expect(body.user_id).toBe(QQ_IDENTITY.user_id);
    expect(body.channel).toBe("qq");
    expect(body.session_id).toBe(QQ_IDENTITY.session_id);
    expect(body.expected_chat_id).toBe("chat-qq");
    expect(body.input[0].content[0].text).toBe("继续测试");
  });
});
