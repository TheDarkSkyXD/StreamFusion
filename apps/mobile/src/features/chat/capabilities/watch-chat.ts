import type { ChatRoomStatePatch, ReplyInfo } from "@streamfusion/core/chat";
import type { Platform } from "@streamfusion/core/platform";

/** Active chat-room restrictions. A missing key means the platform has not reported that mode. */
export type WatchChatRoomModes = ChatRoomStatePatch["patch"];

/** The channel pin shown above chat. A pin without `endsAt` stays until it is removed. */
export type WatchChatPinnedMessage = {
  readonly id: string;
  readonly displayName: string;
  readonly username?: string;
  readonly color?: string;
  readonly text: string;
  readonly pinnedBy?: string;
  readonly endsAt?: number;
};

/** A raid leaving the watched channel. `launched` turns true when viewers should move to the target. */
export type WatchChatRaid = {
  readonly id: string;
  readonly target: {
    readonly platform: Platform;
    readonly channelId: string;
    readonly channelName: string;
    readonly displayName: string;
    readonly avatarUrl?: string;
  };
  readonly viewers?: number;
  readonly launched: boolean;
};

/** A channel points prediction as viewers see it. Times are epoch milliseconds. */
export type WatchChatPrediction = {
  readonly id: string;
  readonly title: string;
  readonly status: "ACTIVE" | "LOCKED" | "RESOLVED" | "CANCELED";
  readonly outcomes: readonly {
    readonly id: string;
    readonly title: string;
    readonly points: number;
    readonly users: number;
  }[];
  readonly winningOutcomeId: string | null;
  /** When predictions close, if the platform said. */
  readonly locksAt: number | null;
  /** When the prediction resolved or was canceled. */
  readonly endedAt: number | null;
};

/** A Kick chat poll. Kick polls carry no id, so the title identifies one. Times are epoch milliseconds. */
export type WatchChatPoll = {
  readonly id: string;
  readonly title: string;
  readonly options: readonly {
    readonly id: string;
    readonly label: string;
    readonly votes: number;
  }[];
  /** When voting closes. */
  readonly endsAt: number;
  /** When Kick stops showing the results. */
  readonly resultsUntil: number;
};

export type WatchChatRaidSignal =
  | {
      readonly kind: "offer" | "go";
      readonly raid: Omit<WatchChatRaid, "launched">;
    }
  | { readonly kind: "cancel"; readonly id: string };

export type WatchChatBadge = {
  readonly setId: string;
  readonly version: string;
  readonly imageUrl: string;
  readonly title: string;
};

export type WatchChatMessage = {
  readonly displayName: string;
  readonly id: string;
  readonly text: string;
  readonly badges: readonly WatchChatBadge[];
  /** Platform name color (`#rrggbb`) from IRC `color` / Kick `identity.color`. */
  readonly color?: string;
  /** Login/slug for deterministic uncolored fallback hashing. */
  readonly username?: string;
  readonly userId?: string;
  readonly parts?: readonly WatchChatMessagePart[];
  readonly offsetSeconds?: number;
  readonly receivedAt?: number;
  readonly kind?: "chat" | "notice";
  readonly noticeKind?: "subscription" | "resub" | "gift" | "raid" | "system";
  readonly firstMessage?: boolean;
  /** Bits cheered with this message, from the Twitch `bits` tag. */
  readonly bits?: number;
  /** Paid "Highlight My Message" redemption (`msg-id=highlighted-message`). */
  readonly highlighted?: true;
  readonly replyTo?: ReplyInfo;
  readonly isHistorical?: boolean;
  readonly deletedAt?: number;
  readonly deletedBy?: string;
  readonly deletionKind?: "message" | "timeout" | "ban";
};

export type WatchChatEvent =
  | { readonly kind: "message"; readonly message: WatchChatMessage }
  | {
      readonly kind: "delete";
      readonly messageId: string;
      readonly at: number;
      readonly actor?: string;
    }
  | {
      readonly kind: "clear-user";
      readonly userId?: string;
      readonly username?: string;
      readonly at: number;
      readonly durationSeconds?: number;
      readonly actor?: string;
    }
  | { readonly kind: "clear-room"; readonly at: number };

export type WatchChatModeration = {
  readonly revision: number;
  readonly event: Exclude<WatchChatEvent, { readonly kind: "message" }>;
};

export type WatchChatEventPreferences = {
  readonly showUserNotices: boolean;
  readonly showClearMsg: boolean;
  readonly showClearChat: boolean;
  readonly firstMsgHighlight: boolean;
  readonly recentMessagesOnJoin: boolean;
  readonly recentMessagesLimit: number;
  readonly deletedMessageDisplay: "tombstone" | "message" | "compact" | "audit";
};

export type WatchChatMessagePart =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "emote";
      readonly text: string;
      readonly imageUrl: string;
    };

export interface ChatReplayReader {
  read(
    target: WatchChatConnectInput,
    offsetSeconds: number,
    cursor: string | null,
    signal: AbortSignal,
  ): Promise<
    | {
        readonly kind: "page";
        readonly messages: readonly WatchChatMessage[];
        readonly cursor: string | null;
      }
    | { readonly kind: "unavailable"; readonly detail: string }
  >;
}

export type WatchChatAvailability =
  | {
      readonly detail: string;
      readonly kind: "connecting";
    }
  | {
      readonly detail: string;
      readonly kind: "empty";
      readonly moderationRevision?: number;
      readonly moderationEvents?: readonly WatchChatModeration[];
      readonly messageMetadataRevision?: number;
      readonly roomModes?: WatchChatRoomModes;
      readonly pinned?: WatchChatPinnedMessage | null;
      readonly raid?: WatchChatRaid | null;
      readonly prediction?: WatchChatPrediction | null;
      readonly poll?: WatchChatPoll | null;
      readonly historyDetail?: string;
    }
  | {
      readonly detail: string;
      readonly kind: "live";
      readonly messages: readonly WatchChatMessage[];
      readonly moderationRevision?: number;
      readonly moderationEvents?: readonly WatchChatModeration[];
      readonly messageMetadataRevision?: number;
      readonly roomModes?: WatchChatRoomModes;
      readonly pinned?: WatchChatPinnedMessage | null;
      readonly raid?: WatchChatRaid | null;
      readonly prediction?: WatchChatPrediction | null;
      readonly poll?: WatchChatPoll | null;
      readonly historyDetail?: string;
    }
  | {
      readonly detail: string;
      readonly kind: "failed";
      readonly retry: "manual";
    }
  | {
      readonly detail: string;
      readonly kind: "unavailable";
      readonly reason: "recorded" | "platform";
    };

export type WatchChatSocket = {
  readonly close: () => void;
  readonly send: (data: string) => void;
  onclose: ((event: { readonly code: number }) => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { readonly data: string }) => void) | null;
  onopen: (() => void) | null;
};

export type WatchChatSocketFactory = (url: string) => WatchChatSocket;

export interface WatchChatSession {
  attach(target: WatchChatConnectInput): void;
  dispose(): void;
  retry(): void;
  snapshot(): WatchChatAvailability;
  subscribe(listener: () => void): () => void;
  syncPlayback?(positionMs: number): void;
  seekPlayback?(positionMs: number): void;
}

export type WatchChatConnectInput = {
  readonly channelId: string;
  readonly channelName: string;
  readonly platform: Platform;
  readonly media?: {
    readonly id: string;
    readonly kind: "video" | "clip";
    readonly resumePositionSeconds?: number;
  };
};

export const RECORDED_COMMENTS: WatchChatAvailability = {
  detail: "Recorded comments are unavailable for this media.",
  kind: "unavailable",
  reason: "recorded",
};
