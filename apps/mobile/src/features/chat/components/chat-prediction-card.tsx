import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChevronDown, ChevronUp, Trophy, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import type { Platform } from "@streamfusion/core/platform";
import {
  mobileColors,
  mobileRadii,
  mobileSpacing,
  mobileType,
} from "@mobile/design/tokens";
import type { WatchChatPrediction } from "../capabilities/watch-chat";
import { predictionVisible } from "../domain/chat-predictions";

/** The channel's prediction above chat. Tap shows each outcome's share; dismissing lasts until the next prediction. */
export function ChatPredictionCard({
  prediction,
  platform,
}: {
  readonly prediction: WatchChatPrediction;
  readonly platform: Platform;
}) {
  const { t, i18n } = useTranslation();
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const visible =
    dismissedId !== prediction.id && predictionVisible(prediction, now);
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [visible]);
  if (!visible) return null;
  const expanded = expandedId === prediction.id;
  const format = new Intl.NumberFormat(i18n.language);
  const total = prediction.outcomes.reduce(
    (sum, outcome) => sum + outcome.points,
    0,
  );
  const winner = prediction.outcomes.find(
    (outcome) => outcome.id === prediction.winningOutcomeId,
  );
  const status =
    prediction.status === "ACTIVE"
      ? platform === "kick"
        ? t("chat.predictWithKcp")
        : t("chat.predictWithChannelPoints")
      : prediction.status === "LOCKED"
        ? t("chat.predictionsLocked")
        : prediction.status === "RESOLVED"
          ? t("chat.predictionResult")
          : t("chat.predictionRefunded");
  const remaining =
    prediction.status === "ACTIVE" && prediction.locksAt !== null
      ? Math.max(0, Math.ceil((prediction.locksAt - now) / 1_000))
      : null;
  const detail =
    prediction.status === "CANCELED"
      ? t("chat.refundedToPredictors")
      : winner
        ? `${t("chat.winner")} ${winner.title}`
        : t("chat.poolValue", { value: format.format(total) });
  return (
    <View style={styles.card} testID="chat-prediction">
      <Pressable
        accessibilityLabel={expanded ? t("chat.collapse") : t("chat.expand")}
        accessibilityRole="button"
        onPress={() => setExpandedId(expanded ? null : prediction.id)}
        style={styles.body}
      >
        <View style={styles.heading}>
          <Trophy size={12} color={mobileColors.textSecondary} />
          <Text numberOfLines={1} style={styles.caption}>
            {remaining === null ? status : `${status} · ${clock(remaining)}`}
          </Text>
          {expanded ? (
            <ChevronUp size={14} color={mobileColors.textSecondary} />
          ) : (
            <ChevronDown size={14} color={mobileColors.textSecondary} />
          )}
        </View>
        <Text numberOfLines={expanded ? 4 : 2} style={styles.title}>
          {prediction.title}
        </Text>
        {expanded ? (
          <View style={styles.outcomes}>
            {prediction.outcomes.map((outcome) => {
              const share =
                total > 0 ? Math.round((outcome.points / total) * 100) : 0;
              const won = outcome.id === prediction.winningOutcomeId;
              return (
                <View key={outcome.id} style={styles.outcome}>
                  <View style={styles.outcomeRow}>
                    <Text numberOfLines={2} style={styles.outcomeTitle}>
                      {outcome.title}
                    </Text>
                    {won ? (
                      <Text style={styles.winner}>{t("chat.winner2")}</Text>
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
                    {format.format(outcome.points)}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : (
          <Text numberOfLines={1} style={styles.caption}>
            {detail}
          </Text>
        )}
      </Pressable>
      <Pressable
        accessibilityLabel={t("chat.dismissPrediction")}
        accessibilityRole="button"
        hitSlop={12}
        onPress={() => setDismissedId(prediction.id)}
        style={styles.dismiss}
        testID="chat-prediction-dismiss"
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
  outcomes: { gap: mobileSpacing.small, paddingTop: 4 },
  outcome: { gap: 4 },
  outcomeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  outcomeTitle: {
    ...mobileType.body,
    color: mobileColors.textPrimary,
    flex: 1,
  },
  winner: { ...mobileType.label, color: mobileColors.textPrimary },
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
