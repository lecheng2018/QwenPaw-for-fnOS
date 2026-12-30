import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  authStatus: vi.fn(),
  login: vi.fn(),
  healthz: vi.fn(),
  version: vi.fn(),
  listAgents: vi.fn(),
  listChats: vi.fn(),
}));

vi.mock("../src/api/qwenpaw", () => ({
  qp: {
    authStatus: mocks.authStatus,
    login: mocks.login,
    healthz: mocks.healthz,
    version: mocks.version,
    listAgents: mocks.listAgents,
    listChats: mocks.listChats,
  },
}));

import App from "../src/App";

describe("App boot with auth enabled", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.authStatus.mockReset().mockResolvedValue({ enabled: true });
    mocks.healthz.mockReset().mockResolvedValue({ status: "ok" });
    mocks.version.mockReset().mockResolvedValue({ version: "test" });
    mocks.listAgents.mockReset().mockResolvedValue([]);
    mocks.listChats.mockReset().mockResolvedValue([]);
  });

  it("shows the login screen instead of hanging on the connecting splash", async () => {
    render(<App />);

    expect(await screen.findByText("登录 QwenPaw")).toBeTruthy();
    expect(screen.queryByText("正在连接 QwenPaw…")).toBeNull();
    // The login form itself must be interactive.
    expect(screen.getByPlaceholderText("用户名")).toBeTruthy();
    expect(screen.getByPlaceholderText("密码")).toBeTruthy();
  });
});
