import { describe, expect, it, vi } from "vitest";

import type {
  ChatCommandRole,
  ChatCommands,
} from "../capabilities/chat-interactions";
import { createChatInteractions } from "../domain/chat-interactions";

const twitch = {
  channelId: "123",
  channelName: "channel",
  platform: "twitch",
} as const;
const kick = { ...twitch, platform: "kick" } as const;

async function attachedSession(
  role: ChatCommandRole,
  target: typeof twitch | typeof kick = twitch,
) {
  const commands = {
    access: async () => ({ allowed: true, detail: "Ready", username: "me" }),
    subscribe: () => () => undefined,
    send: vi.fn<ChatCommands["send"]>(async () => ({
      kind: "sent",
      messageId: "sent",
    })),
    userAction: async () => ({ kind: "completed" }),
    role: async () => role,
    run: vi.fn<ChatCommands["run"]>(async () => ({
      kind: "completed",
      detail: "Banned bob.",
    })),
  } satisfies ChatCommands;
  const session = createChatInteractions(commands, {
    read: async () => ({ emotes: [], failures: [] }),
  });
  session.attach(target, false);
  await vi.waitFor(() => expect(session.snapshot().role).toBe(role));
  return { commands, session };
}

describe("chat slash command session", () => {
  it("runs a moderator command through the platform instead of chatting it", async () => {
    const { commands, session } = await attachedSession("moderator");
    await expect(session.send("/ban bob rude")).resolves.toEqual({
      kind: "completed",
      detail: "Banned bob.",
    });
    expect(commands.run).toHaveBeenCalledWith(
      twitch,
      { kind: "ban", login: "bob", reason: "rude" },
      ["moderator:manage:banned_users"],
      expect.any(AbortSignal),
    );
    expect(commands.send).not.toHaveBeenCalled();
    expect(session.snapshot().detail).toBe("Banned bob.");
  });

  it("refuses a command the viewer's role cannot use", async () => {
    const { commands, session } = await attachedSession("viewer");
    await expect(session.send("/ban bob")).resolves.toEqual({
      kind: "blocked",
      detail: "Unknown or unavailable command: /ban",
    });
    expect(commands.run).not.toHaveBeenCalled();
    expect(commands.send).not.toHaveBeenCalled();
  });

  it("answers /help locally", async () => {
    const { commands, session } = await attachedSession("viewer", kick);
    await expect(session.send("/help me")).resolves.toEqual({
      kind: "completed",
      detail: "/me [message]: Send an action message",
    });
    expect(commands.send).not.toHaveBeenCalled();
  });

  it("sends a Kick action message as chat text", async () => {
    const { commands, session } = await attachedSession("viewer", kick);
    await session.send("/me waves");
    expect(commands.send).toHaveBeenCalledWith(
      kick,
      "*waves*",
      null,
      expect.any(AbortSignal),
    );
  });

  it("sends a quick emote as chat text even when its name looks like a command", async () => {
    const { commands, session } = await attachedSession("moderator");
    await session.sendEmote({
      id: "1",
      name: "/clear",
      insertion: "/clear",
      imageUrl: "https://cdn.7tv.app/emote/1/1x.webp",
      provider: "7tv",
    });
    expect(commands.run).not.toHaveBeenCalled();
    expect(commands.send).toHaveBeenCalledWith(
      twitch,
      "/clear",
      null,
      expect.any(AbortSignal),
    );
  });
});
