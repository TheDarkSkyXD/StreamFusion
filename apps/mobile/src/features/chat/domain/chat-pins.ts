import type { WatchChatPinnedMessage } from "../capabilities/watch-chat";

/** Reads the first pin from Twitch's `PinnedMessagesByChannel` GraphQL response. */
export function parseTwitchPinnedMessage(
  response: unknown,
): WatchChatPinnedMessage | null {
  const edges = path(
    response,
    "data",
    "channel",
    "pinnedChatMessages",
    "edges",
  );
  const node = Array.isArray(edges) ? path(edges[0], "node") : undefined;
  const message = path(node, "pinnedMessage");
  const id = text(path(message, "id"));
  const sender = path(message, "sender");
  const displayName =
    text(path(sender, "displayName")) || text(path(sender, "login"));
  if (!id || !displayName) return null;
  return pin({
    id,
    displayName,
    username: text(path(sender, "login")),
    color: text(path(sender, "chatColor")),
    text: text(path(message, "content", "text")),
    pinnedBy: text(path(node, "pinnedBy", "displayName")),
    endsAt: Date.parse(text(path(node, "endsAt"))),
  });
}

/** Reads a Kick pin from a Pusher pin event or the history `pinned_message` field. */
export function parseKickPinnedMessage(
  payload: unknown,
): WatchChatPinnedMessage | null {
  const message = path(payload, "message");
  const id = text(path(message, "id"));
  const sender = path(message, "sender");
  const displayName = text(path(sender, "username")).replace(/^@/, "");
  if (!id || !displayName) return null;
  return pin({
    id,
    displayName,
    username: displayName.toLowerCase(),
    color: text(path(sender, "identity", "color")),
    text: text(path(message, "content")).replace(
      /\[emote:\d+:([^\]]+)\]/g,
      "$1",
    ),
    pinnedBy: text(path(payload, "pinned_by", "username")).replace(/^@/, ""),
    endsAt: Date.parse(text(path(payload, "finish_at"))),
  });
}

function pin(fields: {
  readonly id: string;
  readonly displayName: string;
  readonly username: string;
  readonly color: string;
  readonly text: string;
  readonly pinnedBy: string;
  readonly endsAt: number;
}): WatchChatPinnedMessage {
  return {
    id: fields.id,
    displayName: fields.displayName,
    ...(fields.username ? { username: fields.username } : {}),
    ...(fields.color ? { color: fields.color } : {}),
    text: fields.text,
    ...(fields.pinnedBy ? { pinnedBy: fields.pinnedBy } : {}),
    ...(Number.isFinite(fields.endsAt) ? { endsAt: fields.endsAt } : {}),
  };
}

function path(value: unknown, ...keys: readonly string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (typeof current !== "object" || current === null) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
