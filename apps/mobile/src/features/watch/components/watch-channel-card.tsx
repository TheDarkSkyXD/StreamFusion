import { useTranslation } from "react-i18next";
import { Bell, BellOff, Film, Heart, Radio } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { MobileAvatar } from "@mobile/design/avatar";
import { MobilePlatformBadge } from "@mobile/design/platform-badge";
import { MobileTag } from "@mobile/design/tag";
import { MobileVerifiedBadge } from "@mobile/design/verified-badge";
import {
  mobileColors,
  mobileRadii,
  mobileSpacing,
  mobileType,
  mobilePressedOpacity,
} from "@mobile/design/tokens";
import {
  isBroadcastLanguage,
  languageLabel,
} from "@mobile/features/discovery/domain/broadcast-languages";
import type { WatchInfo, WatchTarget } from "../capabilities/watch";

export type WatchChannelCardProps = {
  readonly info: WatchInfo | null;
  readonly target: WatchTarget;
  readonly expanded: boolean;
  readonly followed: boolean;
  readonly followBusy: boolean;
  readonly liveAlerts?: boolean;
  readonly notificationsBusy?: boolean;
  readonly notificationStatus?: string | null;
  readonly onFollow?: () => void;
  readonly onOpenChannel?: () => void;
  readonly onToggleLiveAlerts?: () => void;
  readonly onWatchFullVideo?: () => void;
  readonly onWatchLive?: () => void;
};

export function WatchChannelCard({
  info,
  target,
  expanded,
  followed,
  followBusy,
  liveAlerts = true,
  notificationsBusy = false,
  notificationStatus,
  onFollow,
  onOpenChannel,
  onToggleLiveAlerts,
  onWatchFullVideo,
  onWatchLive,
}: WatchChannelCardProps) {
  const { t } = useTranslation();
  const name =
    info && info.kind !== "unavailable"
      ? info.channel.displayName
      : target.channelName;
  const channel = info && info.kind !== "unavailable" ? info.channel : null;
  const live = info?.kind === "live" ? info.stream : null;
  const recordingOfLiveChannel =
    info?.kind === "recorded" && info.channel.isLive;
  const watchLiveLink = recordingOfLiveChannel && onWatchLive !== undefined;
  /** Both recording links leave no room for labels, so they and the compact actions show icons. */
  const crowded = watchLiveLink && onWatchFullVideo !== undefined;
  const linkLabels = expanded && !crowded;
  const actionLabels = expanded || !crowded;
  const title =
    info?.kind === "live"
      ? info.stream.title
      : info?.kind === "recorded"
        ? info.title
        : target.media?.title;
  const detail =
    info?.kind === "live"
      ? info.stream.categoryName
      : info?.kind === "recorded"
        ? `${info.mediaKind} · ${Math.max(0, Math.floor(info.durationSeconds))}s`
        : info?.kind === "ended"
          ? t("playback.watch.channelNotLive")
          : info?.kind === "unavailable"
            ? info.failure.kind === "cancelled"
              ? t("playback.watch.channelDetailsCancelled")
              : info.failure.detail
            : t("playback.watch.loadingChannelDetails");
  const tags = live ? streamTagLabels(live.language, live.tags) : [];
  const avatar = (
    <MobileAvatar
      livePlatform={channel?.isLive ? channel.platform : null}
      name={name}
      size={expanded ? 48 : 40}
      testID={
        channel?.avatarUrl
          ? "watch-channel-avatar"
          : "watch-channel-avatar-placeholder"
      }
      uri={channel?.avatarUrl ?? null}
    />
  );
  const hasVerifiedBadge =
    channel?.isPartner || (channel?.platform === "kick" && channel.isVerified);
  const badges = (
    <>
      {!channel?.isPartner ? (
        <MobilePlatformBadge
          platform={target.platform}
          style={styles.platformIcon}
          variant="icon"
        />
      ) : null}
      {hasVerifiedBadge ? (
        <MobileVerifiedBadge platform={target.platform} />
      ) : null}
    </>
  );

  return (
    <View style={styles.card} testID="watch-channel-chrome">
      {expanded ? (
        <View style={styles.details} testID="watch-channel-expanded">
          <Pressable
            accessibilityLabel={t("playback.watch.openChannel", { name })}
            accessibilityRole="button"
            disabled={!onOpenChannel}
            onPress={onOpenChannel}
            style={({ pressed }) => [
              styles.avatarHit,
              pressed ? styles.pressed : null,
            ]}
            testID="watch-open-channel"
          >
            {avatar}
          </Pressable>
          <View style={styles.copy}>
            <View style={styles.nameRow}>
              <Text
                numberOfLines={1}
                selectable
                style={styles.name}
                testID="watch-target"
              >
                {name}
              </Text>
              {badges}
            </View>
            {title ? (
              <Text
                numberOfLines={2}
                selectable
                style={styles.title}
                testID="watch-stream-title"
              >
                {title}
              </Text>
            ) : null}
            {detail ? (
              <Text
                numberOfLines={2}
                selectable
                style={styles.detail}
                testID="watch-info-category"
              >
                {detail}
              </Text>
            ) : null}
            {tags.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.tags}
                contentContainerStyle={styles.tagContent}
                testID="watch-info-tags"
              >
                {tags.map((label) => (
                  <MobileTag key={label.toLocaleLowerCase()} label={label} />
                ))}
              </ScrollView>
            ) : null}
          </View>
        </View>
      ) : null}
      <View style={styles.actionRow} testID="watch-card-actions">
        {!expanded ? (
          <Pressable
            accessibilityLabel={t("playback.watch.openChannel", { name })}
            accessibilityRole="button"
            disabled={!onOpenChannel}
            onPress={onOpenChannel}
            style={({ pressed }) => [
              styles.compactIdentity,
              pressed ? styles.pressed : null,
            ]}
            testID="watch-open-channel"
          >
            {avatar}
            <View style={[styles.copy, styles.nameRow]}>
              <Text
                numberOfLines={1}
                style={styles.compactName}
                testID="watch-target"
              >
                {name}
              </Text>
              {badges}
            </View>
          </Pressable>
        ) : null}
        {watchLiveLink ? (
          <Pressable
            accessibilityLabel={t("playback.watchLive")}
            accessibilityRole="button"
            hitSlop={4}
            onPress={onWatchLive}
            style={({ pressed }) => [
              styles.action,
              styles.watchLive,
              linkLabels ? null : styles.iconAction,
              pressed ? styles.pressed : null,
            ]}
            testID="watch-live-link"
          >
            <Radio color={mobileColors.textPrimary} size={18} />
            {linkLabels ? (
              <Text numberOfLines={1} style={styles.actionLabel}>
                {t("playback.watchLive")}
              </Text>
            ) : null}
          </Pressable>
        ) : null}
        {onWatchFullVideo ? (
          <Pressable
            accessibilityLabel={t("playback.watchFullVideo")}
            accessibilityRole="button"
            hitSlop={4}
            onPress={onWatchFullVideo}
            style={({ pressed }) => [
              styles.action,
              styles.notifications,
              linkLabels ? null : styles.iconAction,
              pressed ? styles.pressed : null,
            ]}
            testID="watch-full-video-link"
          >
            <Film color={mobileColors.textPrimary} size={18} />
            {linkLabels ? (
              <Text numberOfLines={1} style={styles.actionLabel}>
                {t("playback.watchFullVideo")}
              </Text>
            ) : null}
          </Pressable>
        ) : null}
        {onFollow ? (
          <Pressable
            accessibilityLabel={followed ? "Unfollow" : "Follow"}
            accessibilityRole="button"
            accessibilityState={{ busy: followBusy, selected: followed }}
            disabled={followBusy}
            hitSlop={4}
            onPress={onFollow}
            style={({ pressed }) => [
              styles.action,
              styles.follow,
              target.platform === "kick" && !followed
                ? styles.kickFollow
                : null,
              followed ? styles.followed : null,
              expanded ? styles.expandedAction : null,
              actionLabels ? null : styles.iconAction,
              pressed ? styles.pressed : null,
              followBusy ? styles.busy : null,
            ]}
            testID="watch-follow"
          >
            <Heart
              color={
                target.platform === "kick" && !followed
                  ? mobileColors.background
                  : mobileColors.textPrimary
              }
              fill={followed ? mobileColors.textPrimary : "transparent"}
              size={18}
            />
            {actionLabels ? (
              <Text
                style={[
                  styles.actionLabel,
                  target.platform === "kick" && !followed
                    ? styles.kickLabel
                    : null,
                ]}
              >
                {followed ? "Following" : t("discovery.following.follow")}
              </Text>
            ) : null}
          </Pressable>
        ) : null}
        {onToggleLiveAlerts ? (
          <Pressable
            accessibilityLabel={
              liveAlerts ? "Turn off live alerts" : "Turn on live alerts"
            }
            accessibilityRole="button"
            accessibilityState={{
              selected: liveAlerts,
              busy: notificationsBusy,
            }}
            disabled={notificationsBusy}
            hitSlop={4}
            onPress={onToggleLiveAlerts}
            style={({ pressed }) => [
              styles.action,
              styles.notifications,
              expanded ? styles.expandedAction : null,
              actionLabels ? null : styles.iconAction,
              pressed ? styles.pressed : null,
              notificationsBusy ? styles.busy : null,
            ]}
            testID="watch-live-alerts"
          >
            {liveAlerts ? (
              <Bell color={mobileColors.textPrimary} size={18} />
            ) : (
              <BellOff color={mobileColors.textSecondary} size={18} />
            )}
            {actionLabels ? (
              <Text style={styles.actionLabel}>
                {expanded ? "Notifications" : "Notify"}
              </Text>
            ) : null}
          </Pressable>
        ) : null}
      </View>
      {notificationStatus ? (
        <Text
          accessibilityRole="alert"
          style={styles.status}
          testID="watch-live-alerts-status"
        >
          {notificationStatus}
        </Text>
      ) : null}
    </View>
  );
}

export function streamTagLabels(
  language: string | undefined,
  tags: readonly string[],
): readonly string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    const label = value.trim();
    const key = label.toLowerCase();
    if (!label || seen.has(key)) return;
    seen.add(key);
    labels.push(label);
  };
  if (language)
    add(isBroadcastLanguage(language) ? languageLabel(language) : language);
  tags.forEach(add);
  return labels;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: mobileColors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  details: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 4,
  },
  avatarHit: { width: 48, height: 48 },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  name: { ...mobileType.title, fontSize: 18, lineHeight: 22, flexShrink: 1 },
  title: {
    ...mobileType.body,
    color: mobileColors.textPrimary,
    fontSize: 14,
    lineHeight: 19,
  },
  detail: {
    ...mobileType.body,
    color: mobileColors.textCategory,
    fontSize: 14,
    lineHeight: 19,
  },
  tags: { marginTop: 4, flexGrow: 0 },
  tagContent: { flexDirection: "row", gap: 4 },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 48,
    marginTop: 4,
  },
  compactIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: mobileSpacing.small,
  },
  compactName: { ...mobileType.title, fontSize: 14, flexShrink: 1 },
  platformIcon: { backgroundColor: "transparent", padding: 0 },
  action: {
    height: 40,
    borderRadius: mobileRadii.full,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: mobileSpacing.medium,
  },
  expandedAction: { flex: 1, width: 0 },
  iconAction: { width: 40, paddingHorizontal: 0 },
  follow: { backgroundColor: mobileColors.twitch },
  kickFollow: { backgroundColor: mobileColors.kick },
  followed: { backgroundColor: mobileColors.surfaceMuted },
  notifications: { backgroundColor: mobileColors.surfaceRaised },
  watchLive: { backgroundColor: mobileColors.danger },
  actionLabel: {
    color: mobileColors.textPrimary,
    fontSize: 14,
    fontWeight: "700",
  },
  kickLabel: { color: mobileColors.background },
  pressed: { opacity: mobilePressedOpacity },
  busy: { opacity: 0.6 },
  status: {
    ...mobileType.label,
    color: mobileColors.textPrimary,
    paddingVertical: 4,
  },
});
