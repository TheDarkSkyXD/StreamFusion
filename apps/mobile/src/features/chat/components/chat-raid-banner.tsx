import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { MobileAvatar } from "@mobile/design/avatar";
import { MobileButton } from "@mobile/design/button";
import {
  mobileColors,
  mobileRadii,
  mobileSpacing,
  mobileType,
} from "@mobile/design/tokens";
import type { WatchChatRaid } from "../capabilities/watch-chat";

/**
 * Offers the raid leaving this channel. Viewers move with it when it launches
 * unless they chose to stay; they can still join from the compact card.
 */
export function ChatRaidBanner({
  raid,
  onJoin,
}: {
  readonly raid: WatchChatRaid;
  readonly onJoin: (target: WatchChatRaid["target"]) => void;
}) {
  const { i18n, t } = useTranslation();
  const [stayedId, setStayedId] = useState<string | null>(null);
  const joinedId = useRef<string | null>(null);
  const staying = stayedId === raid.id;
  const target = raid.target.displayName;
  const join = () => {
    if (joinedId.current === raid.id) return;
    joinedId.current = raid.id;
    onJoin(raid.target);
  };
  useEffect(() => {
    if (raid.launched && stayedId !== raid.id) join();
  });
  if (staying && raid.launched) return null;
  const audience =
    raid.viewers === undefined
      ? null
      : new Intl.NumberFormat(i18n.language).format(raid.viewers);
  return (
    <View
      accessibilityLabel={t("playback.raidInvitationTo", { target })}
      style={styles.card}
      testID="chat-raid"
    >
      <View style={styles.identity}>
        <MobileAvatar
          name={target}
          size={40}
          uri={raid.target.avatarUrl ?? null}
        />
        <View style={styles.copy}>
          <Text numberOfLines={2} style={styles.title}>
            {staying
              ? t("playback.stayingCurrentStreamJoinTarget", { target })
              : raid.launched
                ? t("playback.joiningRaidTo", { target })
                : t("playback.raiding", { target })}
          </Text>
          {audience !== null && !staying ? (
            <Text numberOfLines={1} style={styles.detail}>
              {raid.target.platform === "twitch"
                ? t("playback.raidAudienceJoining", { audience })
                : t("playback.raidAudienceWatching", { audience, target })}
            </Text>
          ) : null}
        </View>
      </View>
      {raid.launched ? null : (
        <View style={styles.actions}>
          {staying ? null : (
            <MobileButton
              accessibilityLabel={t("playback.stayHere")}
              onPress={() => setStayedId(raid.id)}
              testID="chat-raid-stay"
              variant="secondary"
            >
              {t("playback.stayHere")}
            </MobileButton>
          )}
          <MobileButton
            accessibilityLabel={t("playback.joinRaid")}
            onPress={join}
            testID="chat-raid-join"
            variant="primary"
          >
            {t("playback.joinRaid")}
          </MobileButton>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: mobileSpacing.small,
    backgroundColor: mobileColors.surface,
    borderColor: mobileColors.border,
    borderWidth: 1,
    borderRadius: mobileRadii.medium,
    padding: mobileSpacing.small,
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: mobileSpacing.small,
  },
  copy: { flex: 1, gap: 2 },
  title: {
    ...mobileType.body,
    color: mobileColors.textPrimary,
    fontWeight: "700",
  },
  detail: { ...mobileType.caption, color: mobileColors.textSecondary },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: mobileSpacing.small,
  },
});
