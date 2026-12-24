import type { WatchChatPoll } from "../capabilities/watch-chat";
import { array, identifier, object, string } from "../utils/provider-json";

/**
 * Reads the `poll` object of a Kick `PollUpdateEvent` or `polls` read. Kick
 * counts time as seconds remaining, so `now` anchors it to when it arrived.
 */
export function parseKickPoll(
  value: unknown,
  now: number,
): WatchChatPoll | null {
  const record = object(value);
  const title = string(record.title).trim();
  const remaining = seconds(record.remaining);
  const results = seconds(record.result_display_duration);
  const options = array(record.options).flatMap((entry) => {
    const option = object(entry);
    const id = identifier(option.id);
    const label = string(option.label).trim();
    const votes = option.votes;
    return id && label
      ? [
          {
            id,
            label,
            votes:
              typeof votes === "number" &&
              Number.isSafeInteger(votes) &&
              votes > 0
                ? votes
                : 0,
          },
        ]
      : [];
  });
  if (!title || options.length < 2 || remaining === null) return null;
  const endsAt = now + remaining * 1_000;
  return {
    id: title,
    title,
    options,
    endsAt,
    resultsUntil: endsAt + (results ?? 0) * 1_000,
  };
}

/** Kick keeps a finished poll's results up for its result display duration. */
export function pollVisible(poll: WatchChatPoll, now: number): boolean {
  return now < poll.resultsUntil;
}

function seconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}
