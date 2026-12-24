import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChartBar, ChevronDown, ChevronUp, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import {
  mobileColors,
  mobileRadii,
  mobileSpacing,
  mobileType,
} from "@mobile/design/tokens";
import type { WatchChatPoll } from "../capabilities/watch-chat";
import { pollVisible } from "../domain/chat-polls";

/** The channel's poll above chat. Tap shows each option's share; dismissing lasts until the next poll. */
export function ChatPollCard({ poll }: { readonly poll: WatchChatPoll }) {
  const { t, i18n } = useTranslation();
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const visible = dismissedId !== poll.id && pollVisible(poll, now);
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [visible]);
  if (!visible) return null;
  const expanded = expandedId === poll.id;
  const ended = now >= poll.endsAt;
  const format = new Intl.NumberFormat(i18n.language);
  const total = poll.options.reduce((sum, option) => sum + option.votes, 0);
  const most = Math.max(...poll.options.map((option) => option.votes));
  const remaining = Math.max(0, Math.ceil((poll.endsAt - now) / 1_000));
  return (
    <View style={styles.card} testID="chat-poll">
      <Pressable
        accessibilityLabel={expanded ? t("chat.collapse") : t("chat.expand")}
        accessibilityRole="button"
        onPress={() => setExpandedId(expanded ? null : poll.id)}
        style={styles.body}
      >
        <View style={styles.heading}>
          <ChartBar size={12} color={mobileColors.textSecondary} />
          <Text numberOfLines={1} style={styles.caption}>
            {`${t("chat.poll")} ${ended ? t("chat.ended") : clock(remaining)}`}
          </Text>
          {expanded ? (
            <ChevronUp size={14} color={mobileColors.textSecondary} />
          ) : (
            <ChevronDown size={14} color={mobileColors.textSecondary} />
          )}
        </View>
        <Text numberOfLines={expanded ? 4 : 2} style={styles.title}>
          {poll.title}
        </Text>
        {expanded ? (
          <View style={styles.options}>
            {poll.options.map((option) => {
              const share =
                total > 0 ? Math.round((option.votes / total) * 100) : 0;
              const won = ended && total > 0 && option.votes === most;
              return (
                <View key={option.id} style={styles.option}>
                  <View style={styles.optionRow}>
                    <Text numberOfLines={2} style={styles.label}>
                      {option.label}
                    </Text>
                    {won ? (
                      <Text style={styles.share}>{t("chat.winner2")}</Text>
                    ) : null}
                    <Text style={styles.share}>{`${share}%`}</Text>
                  </View>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.fill,
                        won ? styles.fillWinner : null,
                        { width: `${share}%` },
                      ]}
                    />
                  </View>
                  <Text style={styles.caption}>
                    {format.format(option.votes)}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}
      </Pressable>
      <Pressable
        accessibilityLabel={t("chat.dismiss")}
        accessibilityRole="button"
        hitSlop={12}
        onPress={() => setDismissedId(poll.id)}
        style={styles.dismiss}
        testID="chat-poll-dismiss"
      >
        <X size={16} color={mobileColors.textSecondary} />
      </Pressable>
    </View>
  );
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: mobileSpacing.small,
    backgroundColor: mobileColors.surface,
    borderColor: mobileColors.border,
    borderWidth: 1,
    borderRadius: mobileRadii.medium,
    padding: mobileSpacing.small,
  },
  body: { flex: 1, gap: 2 },
  heading: { flexDirection: "row", alignItems: "center", gap: 4 },
  caption: {
    ...mobileType.caption,
    color: mobileColors.textSecondary,
    flexShrink: 1,
  },
  title: {
    ...mobileType.body,
    color: mobileColors.textPrimary,
    fontWeight: "700",
  },
  options: { gap: mobileSpacing.small, paddingTop: 4 },
  option: { gap: 4 },
  optionRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { ...mobileType.body, color: mobileColors.textPrimary, flex: 1 },
  share: { ...mobileType.label, color: mobileColors.textPrimary },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: mobileColors.surfaceRaised,
    overflow: "hidden",
  },
  fill: { height: 4, backgroundColor: mobileColors.textSecondary },
  fillWinner: { backgroundColor: mobileColors.textPrimary },
  dismiss: { padding: 2 },
});
