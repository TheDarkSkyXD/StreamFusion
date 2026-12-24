import type { WatchChatPrediction } from "../capabilities/watch-chat";
import { array, identifier, object, string } from "../utils/provider-json";

/** How long a resolved or canceled prediction stays above chat, as on desktop. */
const ENDED_VISIBLE_MS = 60_000;

const STATUSES: Readonly<Record<string, WatchChatPrediction["status"]>> = {
  ACTIVE: "ACTIVE",
  LOCKED: "LOCKED",
  RESOLVED: "RESOLVED",
  CANCELED: "CANCELED",
  CANCELLED: "CANCELED",
};

/** Reads a Hermes `predictions-channel-v1` message; every change arrives as `event-updated`. */
export function parseTwitchPrediction(
  message: unknown,
): WatchChatPrediction | null {
  const event = object(object(object(message).data).event);
  const window = event.prediction_window_seconds;
  const created = time(event.created_at);
  return prediction(event, {
    status: event.status,
    winner: event.winning_outcome_id,
    locksAt:
      created !== null && typeof window === "number" && window > 0
        ? created + window * 1_000
        : null,
    endedAt: time(event.ended_at),
    points: "total_points",
    users: "total_users",
  });
}

/** Reads a Kick prediction from `predictions/latest` or a `predictions-channel` event. */
export function parseKickPrediction(
  value: unknown,
): WatchChatPrediction | null {
  const record = object(value);
  const status = STATUSES[string(record.state).toUpperCase()];
  const created = time(record.created_at);
  const duration = record.duration;
  return prediction(record, {
    status,
    winner: record.winning_outcome_id,
    locksAt:
      created !== null && typeof duration === "number" && duration > 0
        ? created + duration * 1_000
        : null,
    endedAt:
      status === "RESOLVED" || status === "CANCELED"
        ? time(record.updated_at)
        : null,
    points: "total_vote_amount",
    users: "vote_count",
  });
}

/** Open predictions stay up; ended ones stay one minute after they end. */
export function predictionVisible(
  prediction: WatchChatPrediction,
  now: number,
): boolean {
  if (prediction.status === "ACTIVE" || prediction.status === "LOCKED")
    return true;
  return (
    prediction.endedAt !== null && now < prediction.endedAt + ENDED_VISIBLE_MS
  );
}

function prediction(
  record: Record<string, unknown>,
  fields: {
    readonly status: unknown;
    readonly winner: unknown;
    readonly locksAt: number | null;
    readonly endedAt: number | null;
    readonly points: string;
    readonly users: string;
  },
): WatchChatPrediction | null {
  const id = identifier(record.id);
  const title = string(record.title).trim();
  const status = STATUSES[string(fields.status)];
  const outcomes = array(record.outcomes).flatMap((value) => {
    const outcome = object(value);
    const outcomeId = identifier(outcome.id);
    const outcomeTitle = string(outcome.title).trim();
    return outcomeId && outcomeTitle
      ? [
          {
            id: outcomeId,
            title: outcomeTitle,
            points: count(outcome[fields.points]),
            users: count(outcome[fields.users]),
          },
        ]
      : [];
  });
  if (!id || !title || !status || outcomes.length < 2) return null;
  const winner = identifier(fields.winner);
  return {
    id,
    title,
    status,
    outcomes,
    winningOutcomeId: outcomes.some((outcome) => outcome.id === winner)
      ? winner
      : null,
    locksAt: fields.locksAt,
    endedAt: fields.endedAt,
  };
}

function time(value: unknown): number | null {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : 0;
}
