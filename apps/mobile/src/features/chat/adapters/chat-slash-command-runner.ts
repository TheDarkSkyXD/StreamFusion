import type { AuthenticatedPlatformAccess } from "@mobile/features/auth/capabilities/platform-access";
import { kickPublicChannelUrl } from "@mobile/features/discovery/adapters/kick/kick-public-catalog";
import { createModerationApi } from "@mobile/features/moderation/adapters/moderation-api";
import {
  createProviderRequest,
  object,
  rows,
} from "@mobile/features/moderation/adapters/provider-request";
import type {
  ModerationChannel,
  ModerationCommand,
  ProviderCredential,
  ProviderResult,
} from "@mobile/features/moderation/capabilities/moderation";
import { readWatchModerationRole } from "@mobile/features/moderation/domain/watch-moderation-role";
import type {
  ChatCommandResult,
  ChatCommands,
  ChatProviderAction,
} from "../capabilities/chat-interactions";
import type { WatchChatConnectInput } from "../capabilities/watch-chat";

type Outcome = ProviderResult<string>;

const done = (detail: string): Outcome => ({ kind: "success", value: detail });
const unavailable = (detail: string): Outcome => ({
  kind: "failure",
  reason: "unsupported",
  detail,
});

function duration(seconds: number): string {
  const units = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ] as const;
  const [size, unit] = units.find(([size]) => seconds % size === 0) ?? [
    1,
    "second",
  ];
  const count = seconds / size;
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export function createChatSlashCommandRunner({
  access,
  fetch,
}: {
  readonly access: AuthenticatedPlatformAccess;
  readonly fetch: typeof globalThis.fetch;
}): Pick<ChatCommands, "role" | "run"> {
  const request = createProviderRequest(fetch);
  const moderation = createModerationApi({ fetch });

  async function kickUserId(
    login: string,
    signal: AbortSignal,
  ): Promise<ProviderResult<string>> {
    try {
      const response = await fetch(kickPublicChannelUrl(login.toLowerCase()), {
        headers: { Accept: "application/json" },
        signal,
      });
      const id = response.ok
        ? object(await response.json())?.user_id
        : undefined;
      if (typeof id === "number" && Number.isSafeInteger(id) && id > 0)
        return { kind: "success", value: String(id) };
      return {
        kind: "failure",
        reason: "invalid",
        detail: `No Kick user named ${login}.`,
      };
    } catch {
      return {
        kind: "failure",
        reason: "network",
        detail: "Could not reach Kick. Check your connection.",
      };
    }
  }

  async function twitchUserId(
    credential: ProviderCredential,
    login: string,
    signal: AbortSignal,
  ): Promise<ProviderResult<string>> {
    const result = await request({
      credential,
      signal,
      path: `/users?login=${encodeURIComponent(login.toLowerCase())}`,
    });
    if (result.kind === "failure") return result;
    const id = object(rows(result.value)?.[0])?.id;
    return typeof id === "string" && id
      ? { kind: "success", value: id }
      : {
          kind: "failure",
          reason: "invalid",
          detail: `No Twitch user named ${login}.`,
        };
  }

  async function broadcaster(
    target: WatchChatConnectInput,
    signal: AbortSignal,
  ): Promise<ProviderResult<ModerationChannel>> {
    const named = { login: target.channelName, name: target.channelName };
    if (target.platform === "twitch")
      return {
        kind: "success",
        value: { platform: "twitch", id: target.channelId, ...named },
      };
    const id = await kickUserId(target.channelName, signal);
    return id.kind === "failure"
      ? id
      : {
          kind: "success",
          value: { platform: "kick", id: id.value, ...named },
        };
  }

  async function moderate(
    channel: ModerationChannel,
    credential: ProviderCredential,
    command: ModerationCommand,
    detail: string,
    signal: AbortSignal,
  ): Promise<Outcome> {
    const result = await moderation.execute(
      channel,
      command,
      credential,
      signal,
    );
    return result.kind === "failure" ? result : done(detail);
  }

  async function kick(
    channel: ModerationChannel,
    credential: ProviderCredential,
    action: ChatProviderAction,
    signal: AbortSignal,
  ): Promise<Outcome> {
    if (
      action.kind !== "ban" &&
      action.kind !== "timeout" &&
      action.kind !== "unban"
    )
      return unavailable("Kick does not offer this command to apps.");
    const user = await kickUserId(action.login, signal);
    if (user.kind === "failure") return user;
    const userId = user.value;
    switch (action.kind) {
      case "ban":
        return moderate(
          channel,
          credential,
          { kind: "ban", userId, reason: action.reason },
          `Banned ${action.login}.`,
          signal,
        );
      case "timeout":
        return moderate(
          channel,
          credential,
          {
            kind: "timeout",
            userId,
            durationSeconds: action.seconds,
            reason: action.reason,
          },
          `Timed out ${action.login} for ${duration(action.seconds)}.`,
          signal,
        );
      case "unban":
        return moderate(
          channel,
          credential,
          { kind: "unban", userId },
          `Unbanned ${action.login}.`,
          signal,
        );
    }
  }

  async function twitch(
    channel: ModerationChannel,
    credential: ProviderCredential,
    action: ChatProviderAction,
    signal: AbortSignal,
  ): Promise<Outcome> {
    const room = encodeURIComponent(channel.id);
    const me = encodeURIComponent(credential.userId);
    const moderated = `broadcaster_id=${room}&moderator_id=${me}`;
    const call = async (
      detail: string,
      path: string,
      method: "POST" | "PATCH" | "PUT" | "DELETE",
      body?: unknown,
    ): Promise<Outcome> => {
      const result = await request({
        credential,
        signal,
        path,
        method,
        ...(body === undefined ? {} : { body }),
      });
      return result.kind === "failure" ? result : done(detail);
    };
    switch (action.kind) {
      case "members": {
        const moderators = action.list === "moderators";
        const result = await request({
          credential,
          signal,
          path: `${moderators ? "/moderation/moderators" : "/channels/vips"}?broadcaster_id=${room}&first=100`,
        });
        if (result.kind === "failure") return result;
        const names = (rows(result.value) ?? []).flatMap((row) => {
          const login = object(row)?.user_login;
          return typeof login === "string" && login ? [login] : [];
        });
        const label = moderators ? "Moderators" : "VIPs";
        if (names.length === 0)
          return done(
            `No ${moderators ? "moderators" : "VIPs"} found for this channel.`,
          );
        const more = object(object(result.value)?.pagination)?.cursor;
        return done(
          `${label}: ${names.join(", ")}${typeof more === "string" && more ? " (showing first 100)" : ""}`,
        );
      }
      case "color":
        return call(
          `Your name color is now ${action.color}.`,
          `/chat/color?user_id=${me}&color=${encodeURIComponent(action.color)}`,
          "PUT",
        );
      case "clear":
        return call("Chat cleared.", `/moderation/chat?${moderated}`, "DELETE");
      case "unraid":
        return call(
          "Raid canceled.",
          `/raids?broadcaster_id=${room}`,
          "DELETE",
        );
      case "chat-settings": {
        const s = action.settings;
        const body = {
          ...(s.slowMode === undefined ? {} : { slow_mode: s.slowMode }),
          ...(s.slowSeconds === undefined
            ? {}
            : { slow_mode_wait_time: s.slowSeconds }),
          ...(s.followersOnly === undefined
            ? {}
            : { follower_mode: s.followersOnly }),
          ...(s.followerMinutes === undefined
            ? {}
            : { follower_mode_duration: s.followerMinutes }),
          ...(s.subscribersOnly === undefined
            ? {}
            : { subscriber_mode: s.subscribersOnly }),
          ...(s.emoteOnly === undefined ? {} : { emote_mode: s.emoteOnly }),
          ...(s.uniqueChat === undefined
            ? {}
            : { unique_chat_mode: s.uniqueChat }),
        };
        return call(
          "Chat settings updated.",
          `/chat/settings?${moderated}`,
          "PATCH",
          body,
        );
      }
      case "pin": {
        const result = await request({
          credential,
          signal,
          method: "POST",
          path: "/chat/messages",
          body: {
            broadcaster_id: channel.id,
            sender_id: credential.userId,
            message: action.message,
            pin: true,
          },
        });
        if (result.kind === "failure") return result;
        const sent = object(rows(result.value)?.[0]);
        if (sent?.is_sent === true) return done("Message pinned.");
        const reason = object(sent?.drop_reason)?.message;
        return {
          kind: "failure",
          reason: "invalid",
          detail:
            typeof reason === "string" && reason
              ? reason
              : "Twitch declined the pinned message.",
        };
      }
      case "announce":
        return call(
          "Announcement sent.",
          `/chat/announcements?${moderated}`,
          "POST",
          { message: action.message },
        );
      case "commercial":
        return call(
          `Started a ${action.length}-second commercial.`,
          "/channels/commercial",
          "POST",
          { broadcaster_id: channel.id, length: action.length },
        );
      case "marker":
        return call("Stream marker created.", "/streams/markers", "POST", {
          user_id: channel.id,
          ...(action.description ? { description: action.description } : {}),
        });
    }
    const user = await twitchUserId(credential, action.login, signal);
    if (user.kind === "failure") return user;
    const userId = user.value;
    const them = encodeURIComponent(userId);
    const login = action.login;
    switch (action.kind) {
      case "whisper":
        return call(
          `Whisper sent to ${login}.`,
          `/whispers?from_user_id=${me}&to_user_id=${them}`,
          "POST",
          { message: action.message },
        );
      case "block":
        return call(
          `Blocked ${login}.`,
          `/users/blocks?target_user_id=${them}`,
          "PUT",
        );
      case "unblock":
        return call(
          `Unblocked ${login}.`,
          `/users/blocks?target_user_id=${them}`,
          "DELETE",
        );
      case "shoutout":
        return call(
          `Shoutout sent to ${login}.`,
          `/chat/shoutouts?from_broadcaster_id=${room}&to_broadcaster_id=${them}&moderator_id=${me}`,
          "POST",
        );
      case "raid":
        return call(
          `Raid to ${login} started.`,
          `/raids?from_broadcaster_id=${room}&to_broadcaster_id=${them}`,
          "POST",
        );
      case "suspicious":
        return call(
          action.status === "RESTRICTED"
            ? `Restricted ${login}.`
            : `Monitoring ${login}.`,
          `/moderation/suspicious_users?${moderated}`,
          "POST",
          { user_id: userId, status: action.status },
        );
      case "ban":
        return moderate(
          channel,
          credential,
          { kind: "ban", userId, reason: action.reason },
          `Banned ${login}.`,
          signal,
        );
      case "timeout":
        return moderate(
          channel,
          credential,
          {
            kind: "timeout",
            userId,
            durationSeconds: action.seconds,
            reason: action.reason,
          },
          `Timed out ${login} for ${duration(action.seconds)}.`,
          signal,
        );
      case "unban":
        return moderate(
          channel,
          credential,
          { kind: "unban", userId },
          `Unbanned ${login}.`,
          signal,
        );
      case "membership": {
        const group = action.group === "moderators" ? "a moderator" : "a VIP";
        return moderate(
          channel,
          credential,
          {
            kind: "membership",
            group: action.group,
            operation: action.operation,
            userId,
          },
          action.operation === "add"
            ? `Added ${login} as ${group}.`
            : `Removed ${login} as ${group}.`,
          signal,
        );
      }
    }
  }

  return {
    async role(target, signal) {
      const channel = await broadcaster(target, signal);
      if (channel.kind === "failure") return "viewer";
      return (
        (await readWatchModerationRole({
          access,
          gateway: moderation,
          channel: channel.value,
          signal,
        })) ?? "viewer"
      );
    },
    async run(target, action, scopes, signal): Promise<ChatCommandResult> {
      const credential = await access.read(target.platform, scopes);
      if (credential.kind !== "ready")
        return { kind: "blocked", detail: credential.detail };
      const channel = await broadcaster(target, signal);
      const outcome =
        channel.kind === "failure"
          ? channel
          : channel.value.platform === "twitch"
            ? await twitch(channel.value, credential, action, signal)
            : await kick(channel.value, credential, action, signal);
      if (outcome.kind === "success")
        return { kind: "completed", detail: outcome.value };
      return {
        kind:
          outcome.reason === "network"
            ? "uncertain"
            : outcome.reason === "unsupported"
              ? "blocked"
              : "failed",
        detail: outcome.detail,
      };
    },
  };
}
