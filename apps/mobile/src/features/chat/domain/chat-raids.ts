import type {
  WatchChatRaid,
  WatchChatRaidSignal,
} from "../capabilities/watch-chat";
import { identifier, object, string } from "../utils/provider-json";

const TWITCH_SIGNALS = {
  raid_update_v2: "offer",
  raid_go_v2: "go",
  raid_cancel_v2: "cancel",
} as const;

/** Reads a Twitch Hermes `raid.<channelId>` notification. Twitch repeats each update about once a second. */
export function parseTwitchRaid(
  notification: unknown,
  sourceLogin: string,
): WatchChatRaidSignal | null {
  const root = object(notification);
  const kind = Object.hasOwn(TWITCH_SIGNALS, string(root.type))
    ? TWITCH_SIGNALS[string(root.type) as keyof typeof TWITCH_SIGNALS]
    : null;
  const raid = object(root.raid);
  const id = string(raid.id);
  if (kind === null || id === "") return null;
  if (kind === "cancel") return { kind, id };
  const channelName = string(raid.target_login);
  const channelId = identifier(raid.target_id);
  if (
    channelName === "" ||
    channelId === "" ||
    channelName.toLowerCase() === sourceLogin.toLowerCase()
  )
    return null;
  const avatarUrl = httpsUrl(raid.target_profile_image);
  const viewers = count(raid.viewer_count);
  const target: WatchChatRaid["target"] = {
    platform: "twitch",
    channelId,
    channelName,
    displayName: string(raid.target_display_name) || channelName,
    ...(avatarUrl ? { avatarUrl } : {}),
  };
  return {
    kind,
    raid: { id, target, ...(viewers === undefined ? {} : { viewers }) },
  };
}

/** Reads Kick's `ChatMoveToSupportedChannelEvent`. It names the target channel but not its id. */
export function parseKickRaid(
  payload: unknown,
  sourceSlug: string,
): {
  readonly channelName: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly viewers?: number;
} | null {
  const hosted = object(object(payload).hosted);
  const channelName = string(hosted.slug);
  if (
    channelName === "" ||
    channelName.toLowerCase() === sourceSlug.toLowerCase()
  )
    return null;
  const avatarUrl = httpsUrl(hosted.profile_pic);
  const viewers = count(hosted.viewers_count);
  return {
    channelName,
    displayName: string(hosted.username) || channelName,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(viewers === undefined ? {} : { viewers }),
  };
}

function httpsUrl(value: unknown): string | undefined {
  const url = string(value);
  return url.startsWith("https://") ? url : undefined;
}

function count(value: unknown): number | undefined {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" &&
    Number.isSafeInteger(parsed) &&
    parsed >= 0
    ? parsed
    : undefined;
}
