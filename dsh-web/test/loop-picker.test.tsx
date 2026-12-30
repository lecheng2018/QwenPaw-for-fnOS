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

describe("Loop mode picker", () => {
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
      { id: "mission", name: "mission", slash_command: "mission", description: "Run a persistent multi-step mission.", source: "builtin" },
    ]);
    mocks.createChat.mockResolvedValue({
      id: "chat-new",
      session_id: "session-new",
      name: "新会话",
      status: "idle",
    });
    mocks.sendChat.mockImplementation(async (body: any, _signal: AbortSignal, onEvent: (ev: any) => void) => {
      const sessionId = body.session_id;
      onEvent({ object: "response", id: "r1", status: "created", output: [], session_id: sessionId });
      onEvent({ object: "response", id: "r1", status: "in_progress", output: [], session_id: sessionId });
      onEvent({ object: "message", id: "a1", type: "message", role: "assistant", content: [], status: "in_progress", name: "assistant" });
      onEvent({ object: "content", type: "text", delta: true, index: 0, msg_id: "a1", text: "好的" });
      onEvent({ object: "content", type: "text", delta: false, index: 0, msg_id: "a1", text: "好的" });
      onEvent({ object: "message", id: "a1", type: "message", role: "assistant", content: [{ type: "text", text: "好的" }], status: "completed", name: "assistant" });
      onEvent({
        object: "response", id: "r1", status: "completed",
        output: [{ id: "a1", type: "message", role: "assistant", content: [{ type: "text", text: "好的" }], status: "completed", object: "message", name: "assistant" }],
        session_id: sessionId,
      });
    });
  });

  it("prepends the selected loop's slash command on send and resets to 默认", async () => {
    render(
      <ChatPage
        agentId="default"
        chat={null}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );

    const trigger = await screen.findByTitle("Loop 模式");
    expect(trigger.textContent).toContain("默认");
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("option", { name: /任务/ }));
    expect(trigger.textContent).toContain("任务");

    fireEvent.change(screen.getByPlaceholderText("输入消息，/ 调用指令"), {
      target: { value: "帮我整理下载目录" },
    });
    fireEvent.click(screen.getByTitle("发送"));

    await waitFor(() => {
      expect(mocks.sendChat).toHaveBeenCalledTimes(1);
    });
    const body = mocks.sendChat.mock.calls[0][0];
    expect(body.input[0].content[0].text).toBe("/mission 帮我整理下载目录");
    await waitFor(() => {
      expect(trigger.textContent).toContain("默认");
    });
  });

  it("shows enabled custom loops from the catalog and prefixes their slash command", async () => {
    mocks.listLoopModes.mockResolvedValue([
      { id: "default", name: "default", slash_command: "", description: "The standard guarded agent loop.", source: "builtin" },
      { id: "custom:quality", name: "质量优先", slash_command: "quality", description: "自定义 Gate 流程。", source: "custom" },
    ]);
    render(
      <ChatPage
        agentId="default"
        chat={null}
        agents={[]}
        onChatCreated={vi.fn()}
        onRefreshChats={vi.fn()}
        rightOpen={false}
        onToggleRight={vi.fn()}
      />,
    );

    const trigger = await screen.findByTitle("Loop 模式");
    fireEvent.click(trigger);
    const option = await screen.findByRole("option", { name: /质量优先/ });
    expect(option.textContent).toContain("自定义 Gate 流程");
    fireEvent.click(option);
    expect(trigger.textContent).toContain("质量优先");

    fireEvent.change(screen.getByPlaceholderText("输入消息，/ 调用指令"), {
      target: { value: "检查代码质量" },
    });
    fireEvent.click(screen.getByTitle("发送"));
    await waitFor(() => expect(mocks.sendChat).toHaveBeenCalledTimes(1));
    expect(mocks.sendChat.mock.calls[0][0].input[0].content[0].text).toBe("/quality 检查代码质量");
  });
});
