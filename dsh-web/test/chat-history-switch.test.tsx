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

vi.mock("../src/api/qwenpaw", () => ({
  qp: mocks,
}));

import { ChatPage } from "../src/components/ChatPage";

function makeHistory(messageText: string, turnId: string) {
  return {
    status: "idle",
    messages: [
      {
        id: `${turnId}-u`,
        role: "user",
        type: "message",
        content: [{ type: "text", text: `问题 ${turnId}` }],
        metadata: {
          timestamp: "2026-12-30T08:00:00Z",
          qwenpaw_transcript_position: { turn_id: turnId },
        },
      },
      {
        id: `${turnId}-a`,
        role: "assistant",
        type: "message",
        status: "completed",
        content: [{ type: "text", text: messageText }],
        metadata: {
          timestamp: "2026-12-30T08:00:10Z",
          qwenpaw_transcript_position: { turn_id: turnId },
        },
      },
    ],
    history: { has_more: false, next_before: null },
  };
}

function makeChat(id: string, name: string) {
  return { id, session_id: `session-${id}`, name, status: "idle" } as any;
}

function renderChat(chat: any, onChatCreated = vi.fn()) {
  return render(
    <ChatPage
      agentId="default"
      chat={chat}
      agents={[]}
      onChatCreated={onChatCreated}
      onRefreshChats={vi.fn()}
      rightOpen={false}
      onToggleRight={vi.fn()}
    />,
  );
}

describe("ChatPage chat switching", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) {
      fn.mockReset();
    }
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
  });

  it("clears the previous transcript when the next chat fails to load", async () => {
    const chatA = makeChat("chat-a-fail", "会话 A");
    const chatC = makeChat("chat-c-fail", "会话 C");
    mocks.getChat.mockImplementation((id: string) =>
      id === chatA.id
        ? Promise.resolve(makeHistory("来自会话 A 的消息", "turn-a"))
        : Promise.reject(new Error("历史加载失败 C")),
    );

    const { rerender } = renderChat(chatA);
    expect(await screen.findByText("来自会话 A 的消息")).toBeTruthy();

    rerender(
      <ChatPage
        agentId="default"
        chat={chatC}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );

    expect(await screen.findByText("历史加载失败 C")).toBeTruthy();
    expect(screen.getByText("会话 C")).toBeTruthy();
    // The previous chat's messages must not remain under the new title.
    expect(screen.queryByText("来自会话 A 的消息")).toBeNull();
  });

  it("restores the cached chat's own lastTurnId so forking targets the right turn", async () => {
    const chatA = makeChat("chat-a-cache", "会话 A");
    const chatB = makeChat("chat-b-cache", "会话 B");
    const onChatCreated = vi.fn();
    mocks.getChat.mockImplementation((id: string) => {
      if (id === chatA.id) {
        return Promise.resolve(makeHistory("来自会话 A 的消息", "turn-a"));
      }
      return Promise.resolve(makeHistory("来自会话 B 的消息", "turn-b"));
    });
    mocks.forkChat.mockResolvedValue(makeChat("chat-forked", "分叉会话"));

    const { rerender } = renderChat(chatA, onChatCreated);
    expect(await screen.findByText("来自会话 A 的消息")).toBeTruthy();

    rerender(
      <ChatPage
        agentId="default"
        chat={chatB}
        agents={[]}
        onChatCreated={onChatCreated}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );
    expect(await screen.findByText("来自会话 B 的消息")).toBeTruthy();

    // Back to A: served from the 20s history cache.
    rerender(
      <ChatPage
        agentId="default"
        chat={chatA}
        agents={[]}
        onChatCreated={onChatCreated}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );
    expect(await screen.findByText("来自会话 A 的消息")).toBeTruthy();
    const forkBtn = await screen.findByTitle("从最近一轮分叉为新会话");
    fireEvent.click(forkBtn);

    await waitFor(() => {
      expect(mocks.forkChat).toHaveBeenCalledWith(chatA.id, "turn-a");
    });
    expect(mocks.forkChat).not.toHaveBeenCalledWith(chatA.id, "turn-b");
    const getChatCallsForA = mocks.getChat.mock.calls.filter((c) => c[0] === chatA.id);
    expect(getChatCallsForA.length).toBe(1);
  });
});
