import { describe, expect, it } from "vitest";
import { appendUserMessage, applyStreamEvent, createStreamFold, emptyProjection } from "../src/lib/chatModel";

describe("chatModel reasoning streaming", () => {
  it("moves provisional answer text into reasoning when the message is later typed reasoning", () => {
    const state = createStreamFold(emptyProjection());
    // Content deltas arrive before the reasoning-typed message event.
    applyStreamEvent(state, {
      object: "content",
      type: "text",
      delta: true,
      msg_id: "m1",
      text: "SECRET_LIVE_THINKING",
    });
    expect(state.items[0]).toMatchObject({ kind: "assistant", text: "SECRET_LIVE_THINKING" });

    applyStreamEvent(state, {
      object: "message",
      id: "m1",
      type: "reasoning",
      role: "assistant",
      status: "in_progress",
      content: [],
    });
    expect(state.items[0]).toMatchObject({
      kind: "assistant",
      text: "",
      reasoning: "SECRET_LIVE_THINKING",
    });
  });

  it("treats thinking-typed messages and their deltas as reasoning", () => {
    const state = createStreamFold(emptyProjection());
    applyStreamEvent(state, {
      object: "message",
      id: "m2",
      type: "thinking",
      role: "assistant",
      status: "in_progress",
      content: [],
    });
    applyStreamEvent(state, {
      object: "content",
      type: "text",
      delta: true,
      msg_id: "m2",
      text: "still thinking",
    });
    expect(state.items[0]).toMatchObject({
      kind: "assistant",
      text: "",
      reasoning: "still thinking",
    });
  });

  it("resets the elapsed timer anchor when a new user message is appended", () => {
    const state = createStreamFold(emptyProjection());
    state.turnStartedAt = 1000;
    const before = Date.now();
    appendUserMessage(state, "新的一轮");
    expect(state.turnStartedAt).toBeGreaterThanOrEqual(before);
    expect(state.finished).toBe(false);
    expect(state.error).toBeNull();
  });
});
