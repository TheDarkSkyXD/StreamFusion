import { StyleSheet, Text, View } from "react-native";
import { Info } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { mobileColors, mobileRadii, mobileType } from "@mobile/design/tokens";
import type { WatchChatRoomModes } from "../capabilities/watch-chat";

/** Active chat restrictions above the composer, in desktop InfoBanner order. Unique chat is not shown. */
export function ChatRoomModesBanner({
  modes,
}: {
  readonly modes: WatchChatRoomModes;
}) {
  const { t } = useTranslation();
  const labels = [
    modes.followersOnly != null
      ? modes.followersOnly > 0
        ? t("chat.followersOnlyModeValue0M", { value0: modes.followersOnly })
        : t("chat.followersOnlyMode")
      : null,
    modes.subscribersOnly ? t("chat.subscribersOnlyMode") : null,
    modes.emoteOnly ? t("chat.emoteOnlyMode") : null,
    modes.slowMode != null && modes.slowMode > 0
      ? t("chat.slowModeValue0", { value0: formatInterval(modes.slowMode) })
      : null,
  ].filter((label) => label !== null);
  if (labels.length === 0) return null;
  return (
    <View
      accessibilityLabel={`${t("chat.activeChatModes")}: ${labels.join(", ")}`}
      style={styles.banner}
      testID="chat-room-modes"
    >
      <Info size={14} color={mobileColors.textSecondary} />
      <Text numberOfLines={2} style={styles.text}>
        {labels.join(" · ")}
      </Text>
    </View>
  );
}

function formatInterval(seconds: number): string {
  const whole = Math.floor(seconds);
  if (whole < 60) return `${whole}s`;
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: mobileColors.surface,
    borderRadius: mobileRadii.medium,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  text: {
    ...mobileType.caption,
    color: mobileColors.textPrimary,
    flexShrink: 1,
  },
});
