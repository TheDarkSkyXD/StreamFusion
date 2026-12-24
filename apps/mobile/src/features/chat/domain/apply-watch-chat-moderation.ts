import type { ReplyInfo } from "@streamfusion/core/chat";
import type {
  WatchChatEvent,
  WatchChatMessage,
} from "../capabilities/watch-chat";
import { withoutQuote } from "./watch-chat-messages";

export type WatchChatModerationEvent = Exclude<
  WatchChatEvent,
  { readonly kind: "message" }
>;

type TargetedModerationEvent = Exclude<
  WatchChatModerationEvent,
  { readonly kind: "clear-room" }
>;

export function applyWatchChatModeration(
  messages: readonly WatchChatMessage[],
  event: WatchChatModerationEvent,
): readonly WatchChatMessage[] {
  if (event.kind === "clear-room") return [];
  return messages.map((original) => {
    const message =
      original.replyTo && quotesTarget(original.replyTo, event)
        ? withoutQuote(original)
        : original;
    if (message.kind === "notice" || message.deletedAt !== undefined)
      return message;
    const matches =
      event.kind === "delete"
        ? message.id === event.messageId
        : (event.userId !== undefined && message.userId === event.userId) ||
          (event.username !== undefined &&
            message.username?.toLowerCase() === event.username.toLowerCase());
    if (!matches) return message;
    return {
      ...message,
      deletedAt: event.at,
      deletionKind:
        event.kind === "delete"
          ? "message"
          : event.durationSeconds === undefined
            ? "ban"
            : "timeout",
      ...(event.actor ? { deletedBy: event.actor } : {}),
    };
  });
}

function quotesTarget(
  reply: ReplyInfo,
  event: TargetedModerationEvent,
): boolean {
  if (event.kind === "delete") return reply.parentMessageId === event.messageId;
  return (
    (event.userId !== undefined && reply.parentUserId === event.userId) ||
    (event.username !== undefined &&
      reply.parentUsername.toLowerCase() === event.username.toLowerCase())
  );
}
