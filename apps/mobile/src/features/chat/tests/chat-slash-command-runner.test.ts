import { describe, expect, it, vi } from "vitest";
import type {
  AuthenticatedPlatformAccess,
  PlatformAccess,
} from "@mobile/features/auth/capabilities/platform-access";
import type { Platform } from "@streamfusion/core/platform";
import { createChatSlashCommandRunner } from "../adapters/chat-slash-command-runner";

const signal = new AbortController().signal;
const twitch = {
  platform: "twitch",
  channelId: "100",
  channelName: "host",
} as const;
const kick = {
  platform: "kick",
  channelId: "55",
  channelName: "kick-host",
} as const;

function account(platform: Platform, userId = "7"): PlatformAccess {
  return {
    kind: "ready",
    platform,
    accessToken: "token",
    clientId: "client",
    userId,
    username: "mod",
    generation: 1,
    scopes: [],
  };
}

function setup(
  routes: Record<string, unknown>,
  current: PlatformAccess = account("twitch"),
) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetch = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({
        url,
        method,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      const key = Object.keys(routes).find((route) => url.startsWith(route));
      if (!key) return new Response(null, { status: 404 });
      const value = routes[key];
      return value === null
        ? new Response(null, { status: 204 })
        : Response.json(value);
    },
  );
  const access: AuthenticatedPlatformAccess = {
    read: vi.fn(async () => current),
    subscribe: () => () => undefined,
  };
  return {
    calls,
    access,
    runner: createChatSlashCommandRunner({ access, fetch }),
  };
}

describe("chat slash command runner", () => {
  it("bans a Twitch user after resolving their login", async () => {
    const { runner, calls, access } = setup({
      "https://api.twitch.tv/helix/users?login=bob": { data: [{ id: "42" }] },
      "https://api.twitch.tv/helix/moderation/bans": { data: [{}] },
    });
    const result = await runner.run(
      twitch,
      { kind: "ban", login: "bob", reason: "rude" },
      ["moderator:manage:banned_users"],
      signal,
    );
    expect(result).toEqual({ kind: "completed", detail: "Banned bob." });
    expect(access.read).toHaveBeenCalledWith("twitch", [
      "moderator:manage:banned_users",
    ]);
    expect(calls[1]).toEqual({
      url: "https://api.twitch.tv/helix/moderation/bans?broadcaster_id=100&moderator_id=7",
      method: "POST",
      body: { data: { user_id: "42", reason: "rude" } },
    });
  });

  it("times out a Kick user found through their public channel", async () => {
    const { runner, calls } = setup(
      {
        "https://kick.com/api/v2/channels/kick-host": { user_id: 9 },
        "https://kick.com/api/v2/channels/some_user": { user_id: 31 },
        "https://api.kick.com/public/v1/moderation/bans": { data: {} },
      },
      account("kick"),
    );
    const result = await runner.run(
      kick,
      { kind: "timeout", login: "Some_User", seconds: 600, reason: "" },
      ["moderation:ban"],
      signal,
    );
    expect(result).toEqual({
      kind: "completed",
      detail: "Timed out Some_User for 10 minutes.",
    });
    expect(calls.at(-1)).toEqual({
      url: "https://api.kick.com/public/v1/moderation/bans",
      method: "POST",
      body: { broadcaster_user_id: 9, user_id: 31, reason: "", duration: 10 },
    });
  });

  it("lists moderators with a note when Twitch has more", async () => {
    const { runner } = setup({
      "https://api.twitch.tv/helix/moderation/moderators?broadcaster_id=100": {
        data: [{ user_login: "a" }, { user_login: "b" }],
        pagination: { cursor: "next" },
      },
    });
    expect(
      await runner.run(
        twitch,
        { kind: "members", list: "moderators" },
        [],
        signal,
      ),
    ).toEqual({
      kind: "completed",
      detail: "Moderators: a, b (showing first 100)",
    });
  });

  it("sends only the chat settings the command changes", async () => {
    const { runner, calls } = setup({
      "https://api.twitch.tv/helix/chat/settings": { data: [{}] },
    });
    await runner.run(
      twitch,
      { kind: "chat-settings", settings: { slowMode: true, slowSeconds: 30 } },
      ["moderator:manage:chat_settings"],
      signal,
    );
    expect(calls[0]).toEqual({
      url: "https://api.twitch.tv/helix/chat/settings?broadcaster_id=100&moderator_id=7",
      method: "PATCH",
      body: { slow_mode: true, slow_mode_wait_time: 30 },
    });
  });

  it("reports missing access without calling the platform", async () => {
    const { runner, calls } = setup(
      {},
      { kind: "blocked", reason: "sign-in", detail: "Sign in to Twitch." },
    );
    expect(await runner.run(twitch, { kind: "clear" }, [], signal)).toEqual({
      kind: "blocked",
      detail: "Sign in to Twitch.",
    });
    expect(calls).toEqual([]);
  });

  it("reads the broadcaster role for the signed-in Kick owner", async () => {
    const { runner } = setup(
      {
        "https://kick.com/api/v2/channels/kick-host": { user_id: 7 },
        "https://api.kick.com/public/v1/channels?broadcaster_user_id=7": {
          data: [{ broadcaster_user_id: 7 }],
        },
      },
      account("kick"),
    );
    expect(await runner.role(kick, signal)).toBe("broadcaster");
  });
});
