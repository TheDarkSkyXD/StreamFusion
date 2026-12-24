import type { ReplyInfo } from "@streamfusion/core/chat";
import type {
  WatchChatBadge,
  WatchChatMessage,
} from "../capabilities/watch-chat";
import { resolveTwitchBadges } from "./twitch-global-badge-catalog";
import { twitchEmoteParts } from "./message-parts";
import {
  parseKickIdentityBadges,
  type KickBadgeArtwork,
} from "./kick-chat-badges";

const MAX_MESSAGES = 100;

/** Role / status badge sets we always surface when present on IRC tags. */
const PRIORITY_BADGE_SET_IDS = new Set([
  "broadcaster",
  "moderator",
  "lead_moderator",
  "vip",
  "subscriber",
  "founder",
]);

export function appendWatchChatMessage(
  messages: readonly WatchChatMessage[],
  next: WatchChatMessage,
  limit = MAX_MESSAGES,
): readonly WatchChatMessage[] {
  if (messages.some((message) => message.id === next.id)) return messages;
  const parentId = next.replyTo?.parentMessageId;
  const parentRemoved =
    parentId !== undefined &&
    messages.some(
      (message) => message.id === parentId && message.deletedAt !== undefined,
    );
  const combined = [...messages, parentRemoved ? withoutQuote(next) : next];
  return combined.length > limit ? combined.slice(-limit) : combined;
}

/** Hides the quoted parent text of a reply whose parent was moderated away. */
export function withoutQuote(message: WatchChatMessage): WatchChatMessage {
  return message.replyTo && message.replyTo.parentMessageBody !== ""
    ? { ...message, replyTo: { ...message.replyTo, parentMessageBody: "" } }
    : message;
}

export function parseTwitchPrivmsg(line: string): WatchChatMessage | null {
  const trimmed = line.replace(/\r$/, "");
  if (!trimmed.includes(" PRIVMSG ")) return null;
  const text = / PRIVMSG [^ ]+ :(.*)$/.exec(trimmed)?.[1] ?? "";
  if (text === "") return null;
  const id = tagValue(trimmed, "id") || `twitch:${text}:${trimmed.length}`;
  const username =
    /:([a-zA-Z0-9_]+)!/.exec(trimmed)?.[1]?.toLowerCase() || "chat";
  const displayName = tagValue(trimmed, "display-name") || username;
  const color = normalizeHexColor(tagValue(trimmed, "color"));
  const badgeRefs = parseIrcBadgesTag(tagValue(trimmed, "badges"));
  const badges = resolveTwitchBadges(badgeRefs);
  const userId = tagValue(trimmed, "user-id");
  const parts = twitchEmoteParts(text, tagValue(trimmed, "emotes"));
  const sentAt = Number(tagValue(trimmed, "tmi-sent-ts"));
  const replyTo = twitchReplyParent(trimmed);
  const bits = Number(tagValue(trimmed, "bits"));
  return {
    badges,
    ...(color === undefined ? {} : { color }),
    displayName,
    id,
    text,
    username,
    ...(userId ? { userId } : {}),
    ...(parts ? { parts } : {}),
    ...(tagValue(trimmed, "first-msg") === "1" ? { firstMessage: true } : {}),
    ...(Number.isInteger(bits) && bits > 0 ? { bits } : {}),
    ...(tagValue(trimmed, "msg-id") === "highlighted-message"
      ? { highlighted: true as const }
      : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(Number.isFinite(sentAt) && sentAt > 0 ? { receivedAt: sentAt } : {}),
  };
}

export function parseKickChatFrame(
  payload: unknown,
  badgeArtwork: KickBadgeArtwork = () => undefined,
): WatchChatMessage | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  const sender =
    typeof record.sender === "object" && record.sender !== null
      ? (record.sender as Record<string, unknown>)
      : {};
  const identity =
    typeof sender.identity === "object" && sender.identity !== null
      ? (sender.identity as Record<string, unknown>)
      : {};
  const text = typeof record.content === "string" ? record.content : "";
  if (text === "") return null;
  const id =
    typeof record.id === "string"
      ? record.id
      : typeof record.id === "number"
        ? `${record.id}`
        : `kick:${text}`;
  const username =
    (typeof sender.slug === "string" && sender.slug) ||
    (typeof sender.username === "string" && sender.username) ||
    "chat";
  const displayName =
    (typeof sender.username === "string" && sender.username) || username;
  const color = normalizeHexColor(
    typeof identity.color === "string" ? identity.color : "",
  );
  const replyTo = kickReplyParent(record.metadata);
  return {
    badges: parseKickIdentityBadges(identity.badges, badgeArtwork),
    ...(color === undefined ? {} : { color }),
    displayName,
    id,
    text,
    username,
    ...(typeof sender.id === "number" || typeof sender.id === "string"
      ? { userId: String(sender.id) }
      : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(typeof record.created_at === "string" &&
    Number.isFinite(Date.parse(record.created_at))
      ? { receivedAt: Date.parse(record.created_at) }
      : {}),
  };
}

export function parseIrcBadgesTag(raw: string): readonly {
  readonly setId: string;
  readonly version: string;
}[] {
  if (!raw) return [];
  const badges: { setId: string; version: string }[] = [];
  for (const part of raw.split(",")) {
    if (!part) continue;
    const slash = part.indexOf("/");
    if (slash <= 0) continue;
    const setId = part.slice(0, slash);
    const version = part.slice(slash + 1);
    if (!setId || !version) continue;
    badges.push({ setId, version });
  }
  // Prefer role badges first so compact rows still show lead_moderator/mod.
  return badges.sort((left, right) => {
    const leftPriority = PRIORITY_BADGE_SET_IDS.has(left.setId) ? 0 : 1;
    const rightPriority = PRIORITY_BADGE_SET_IDS.has(right.setId) ? 0 : 1;
    return leftPriority - rightPriority;
  });
}

/** Twitch IRC / Kick identity colors are `#rrggbb`; empty means uncolored. */
export function normalizeHexColor(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = /^#?([0-9a-f]{6})$/i.exec(trimmed);
  if (!match) return undefined;
  return `#${(match[1] ?? "").toLowerCase()}`;
}

function twitchReplyParent(line: string): ReplyInfo | undefined {
  const parentMessageId = tagValue(line, "reply-parent-msg-id");
  if (!parentMessageId) return undefined;
  return {
    parentMessageId,
    parentUserId: tagValue(line, "reply-parent-user-id"),
    parentUsername: tagValue(line, "reply-parent-user-login"),
    parentDisplayName: unescapeIrc(tagValue(line, "reply-parent-display-name")),
    parentMessageBody: unescapeIrc(tagValue(line, "reply-parent-msg-body")),
  };
}

function kickReplyParent(metadata: unknown): ReplyInfo | undefined {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const { original_message: parent, original_sender: sender } =
    metadata as Record<string, unknown>;
  if (typeof parent !== "object" || parent === null) return undefined;
  const { id, content } = parent as Record<string, unknown>;
  if (typeof id !== "string" && typeof id !== "number") return undefined;
  const author =
    typeof sender === "object" && sender !== null
      ? (sender as Record<string, unknown>)
      : {};
  const username = typeof author.username === "string" ? author.username : "";
  return {
    parentMessageId: String(id),
    parentUserId:
      typeof author.id === "string" || typeof author.id === "number"
        ? String(author.id)
        : "",
    parentUsername: username,
    parentDisplayName: username,
    parentMessageBody: typeof content === "string" ? content : "",
  };
}

export function unescapeIrc(value: string): string {
  return value.replace(/\\([snr:\\])/g, (_match, code: string) => {
    if (code === "s") return " ";
    if (code === "n") return "\n";
    if (code === "r") return "\r";
    return code === ":" ? ";" : "\\";
  });
}

/** Reads one raw tag from the leading `@tags` section only, never from the message body. */
export function tagValue(line: string, key: string): string {
  if (!line.startsWith("@")) return "";
  const end = line.indexOf(" ");
  const tags = line.slice(1, end === -1 ? undefined : end);
  const prefix = `${key}=`;
  for (const tag of tags.split(";"))
    if (tag.startsWith(prefix)) return tag.slice(prefix.length);
  return "";
}

export type { WatchChatBadge };
