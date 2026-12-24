import type { WatchChatRoomModes } from "../capabilities/watch-chat";
import { tagValue } from "./watch-chat-messages";

type MutableRoomModes = {
  -readonly [K in keyof WatchChatRoomModes]: WatchChatRoomModes[K];
};

/** Twitch ROOMSTATE carries every mode on join and only the changed mode afterwards. */
export function parseTwitchRoomState(line: string): WatchChatRoomModes | null {
  if (!/^@\S* :tmi\.twitch\.tv ROOMSTATE #/.test(line)) return null;
  const modes: MutableRoomModes = {};
  const has = (key: string) =>
    line.includes(`;${key}=`) || line.startsWith(`@${key}=`);
  if (has("slow")) {
    const seconds = Number(tagValue(line, "slow"));
    modes.slowMode = seconds > 0 ? seconds : null;
  }
  if (has("followers-only")) {
    const minutes = Number(tagValue(line, "followers-only"));
    modes.followersOnly =
      Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
  }
  if (has("subs-only"))
    modes.subscribersOnly = tagValue(line, "subs-only") === "1";
  if (has("emote-only")) modes.emoteOnly = tagValue(line, "emote-only") === "1";
  if (has("r9k")) modes.uniqueChat = tagValue(line, "r9k") === "1";
  return modes;
}

/** The flat `chatroom` block of Kick's public `/api/v2/channels/:slug` read. */
export function kickChatroomModes(channel: unknown): WatchChatRoomModes | null {
  const chatroom = record(record(channel)?.chatroom);
  if (!chatroom) return null;
  return {
    slowMode:
      chatroom.slow_mode === true
        ? positiveNumber(chatroom.message_interval)
        : null,
    followersOnly:
      chatroom.followers_mode === true
        ? (nonNegativeNumber(chatroom.following_min_duration) ?? 0)
        : null,
    subscribersOnly: chatroom.subscribers_mode === true,
    emoteOnly: chatroom.emotes_mode === true,
  };
}

/** Kick `App\Events\ChatroomUpdatedEvent`, which nests each mode as `{ enabled, ... }`. */
export function parseKickChatroomUpdate(
  payload: unknown,
): WatchChatRoomModes | null {
  const data = record(payload);
  if (!data) return null;
  const modes: MutableRoomModes = {};
  const slow = record(data.slow_mode);
  if (slow)
    modes.slowMode =
      slow.enabled === true ? positiveNumber(slow.message_interval) : null;
  const followers = record(data.followers_mode);
  if (followers)
    modes.followersOnly =
      followers.enabled === true
        ? (nonNegativeNumber(followers.min_duration) ?? 0)
        : null;
  const subscribers = record(data.subscribers_mode);
  if (subscribers) modes.subscribersOnly = subscribers.enabled === true;
  const emotes = record(data.emotes_mode);
  if (emotes) modes.emoteOnly = emotes.enabled === true;
  return Object.keys(modes).length > 0 ? modes : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function positiveNumber(value: unknown): number | null {
  return typeof value === "number" && value > 0 ? value : null;
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && value >= 0 ? value : null;
}
