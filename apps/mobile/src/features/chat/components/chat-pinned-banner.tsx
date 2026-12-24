import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Pin, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { mobileColors, mobileRadii, mobileType } from "@mobile/design/tokens";
import type { WatchChatPinnedMessage } from "../capabilities/watch-chat";

/** The channel's pinned message above chat. Tap expands it up to eight lines so chat stays visible; hiding lasts until the pin changes. */
export function ChatPinnedBanner({
  pin,
}: {
  readonly pin: WatchChatPinnedMessage;
}) {
  const { t } = useTranslation();
  const [hiddenId, setHiddenId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  if (hiddenId === pin.id) return null;
  if (pin.endsAt !== undefined && pin.endsAt <= Date.now()) return null;
  return (
    <View style={styles.banner} testID="chat-pinned-message">
      <Pressable
        accessibilityLabel={
          expanded
            ? t("chat.collapsePinnedMessage")
            : t("chat.expandPinnedMessage")
        }
        accessibilityRole="button"
        onPress={() => setExpanded((value) => !value)}
        style={styles.body}
      >
        <View style={styles.heading}>
          <Pin size={12} color={mobileColors.textSecondary} />
          <Text numberOfLines={1} style={styles.caption}>
            {pin.pinnedBy
              ? `${t("chat.pinnedBy")} ${pin.pinnedBy}`
              : t("chat.pinnedMessage")}
          </Text>
        </View>
        <Text numberOfLines={expanded ? 8 : 2} style={styles.text}>
          <Text style={styles.author}>{pin.displayName}</Text>
          {pin.text ? `: ${pin.text}` : null}
        </Text>
      </Pressable>
      <Pressable
        accessibilityLabel={t("chat.hideForYourself")}
        accessibilityRole="button"
        hitSlop={12}
        onPress={() => setHiddenId(pin.id)}
        style={styles.hide}
        testID="chat-pinned-hide"
      >
        <X size={16} color={mobileColors.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: mobileColors.surface,
    borderColor: mobileColors.border,
    borderWidth: 1,
    borderRadius: mobileRadii.medium,
    padding: 8,
  },
  body: { flex: 1, gap: 2 },
  heading: { flexDirection: "row", alignItems: "center", gap: 4 },
  caption: { ...mobileType.caption, color: mobileColors.textSecondary },
  text: { ...mobileType.body, color: mobileColors.textPrimary },
  author: { fontWeight: "700" },
  hide: { padding: 2 },
});
