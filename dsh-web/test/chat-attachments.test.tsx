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

function renderNewChat() {
  return render(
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
}

async function attachFile(container: HTMLElement, name = "screenshot.png") {
  if (!URL.createObjectURL) {
    (URL as any).createObjectURL = vi.fn(() => "blob:preview");
    (URL as any).revokeObjectURL = vi.fn();
  }
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(container.textContent).toContain(name));
}

describe("ChatPage attachment sending", () => {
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
    mocks.upload.mockResolvedValue({ stored_name: "stored-shot.png", file_name: "screenshot.png" });
    mocks.createChat.mockResolvedValue({ id: "chat-1", session_id: "s1", name: "图片/文件", status: "idle" });
    mocks.sendChat.mockImplementation(async (body: any, _signal: AbortSignal, onEvent: (ev: any) => void) => {
      onEvent({ object: "response", id: "r1", status: "created", output: [], session_id: body.session_id });
      onEvent({ object: "response", id: "r1", status: "completed", output: [], session_id: body.session_id });
      return { runId: "r1" };
    });
  });

  it("sends an attachment-only message without requiring text", async () => {
    const { container } = renderNewChat();
    await attachFile(container);
    const send = screen.getByTitle("发送");
    expect((send as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(mocks.sendChat).toHaveBeenCalledTimes(1));
    const body = mocks.sendChat.mock.calls[0][0];
    expect(body.input[0].content).toEqual([{ type: "image", image_url: "stored-shot.png" }]);
  });

  it("keeps the attachment when createChat fails", async () => {
    mocks.createChat.mockRejectedValueOnce(new Error("创建会话失败"));
    const { container } = renderNewChat();
    await attachFile(container, "retry.png");
    fireEvent.click(screen.getByTitle("发送"));
    await waitFor(() => expect(container.textContent).toContain("创建会话失败"));
    expect(container.textContent).toContain("retry.png");
    expect(container.querySelector(".composer-attachments .attachment-chip")).toBeTruthy();
  });
});
