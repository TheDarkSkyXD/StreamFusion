import type { Platform } from "@streamfusion/core/platform";
import type { UnifiedChannel } from "@shared/platform-types";
import type { RaidSource } from "@shared/raid-handoff-types";

/**
 * Kick announces raids on `channel.{id}` using the channel record id, which
 * differs from the broadcaster user id in `UnifiedChannel.id`.
 */
export function raidSourceForChannel(
  platform: Platform,
  channel: Pick<UnifiedChannel, "id" | "kickChannelId">,
  channelSlug: string
): RaidSource | null {
  if (platform === "twitch") return { platform, channelId: channel.id, channelSlug };
  return channel.kickChannelId ? { platform, channelId: channel.kickChannelId, channelSlug } : null;
}
