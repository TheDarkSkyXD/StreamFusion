import {
  kickChatroomId,
  kickPublicChannelUrl,
} from "@mobile/features/discovery/adapters/kick/kick-public-catalog";
import { requestInit } from "@mobile/features/discovery/utils/optional";

import type {
  WatchChatConnectInput,
  WatchChatMessage,
  WatchChatEvent,
  WatchChatPinnedMessage,
  WatchChatPoll,
  WatchChatPrediction,
  WatchChatRaidSignal,
  WatchChatRoomModes,
  WatchChatSocket,
  WatchChatSocketFactory,
} from "../capabilities/watch-chat";
import { parseKickChatFrame } from "../domain/watch-chat-messages";
import {
  kickChatroomModes,
  parseKickChatroomUpdate,
} from "../domain/chat-room-modes";
import { parseKickChatEvent } from "../domain/watch-chat-events";
import { parseKickPinnedMessage } from "../domain/chat-pins";
import { parseKickRaid } from "../domain/chat-raids";
import { parseKickPrediction } from "../domain/chat-predictions";
import { parseKickPoll } from "../domain/chat-polls";
import { identifier, object } from "../utils/provider-json";
import { getBundledBadgeUrl } from "../utils/kick-badge-assets";

const REALTIME_URL = "https://web.kick.com/api/v1/realtime/connection";
const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 15_000] as const;
/** Kick sends no launch signal; its web client moves viewers this long after the chat move. */
const KICK_RAID_HANDOFF_MS = 8_000;
const KICK_CHAT_MOVE = "App\\Events\\ChatMoveToSupportedChannelEvent";

export async function connectKickGuestChat(input: {
  readonly fetch: typeof globalThis.fetch;
  readonly onClose: () => void;
  readonly onError: (detail: string) => void;
  readonly onMessage: (message: WatchChatMessage) => void;
  readonly onEvent?: (event: WatchChatEvent) => void;
  readonly onRoomModes?: (modes: WatchChatRoomModes) => void;
  readonly onPinned?: (pin: WatchChatPinnedMessage | null) => void;
  readonly onRaid?: (signal: WatchChatRaidSignal) => void;
  readonly onPrediction?: (prediction: WatchChatPrediction) => void;
  readonly onPoll?: (poll: WatchChatPoll) => void;
  readonly onOpen: () => void;
  readonly randomUuid: () => string;
  readonly signal: AbortSignal;
  readonly socketFactory: WatchChatSocketFactory;
  readonly target: WatchChatConnectInput;
}): Promise<() => void> {
  if (input.signal.aborted) return () => undefined;
  let chatroomId = "";
  let channelId = "";
  let raidSlug = "";
  let raidTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let socket: WatchChatSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  const scheduleReconnect = (failedSocket: WatchChatSocket | null) => {
    if (disposed || input.signal.aborted || socket !== failedSocket) return;
    socket = null;
    failedSocket?.close();
    input.onClose();
    const delay =
      RECONNECT_DELAYS_MS[
        Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)
      ];
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void openSocket();
    }, delay);
  };
  const openSocket = async () => {
    try {
      if (chatroomId === "") {
        const channelRecord = await readKickChannel(input);
        chatroomId = kickChatroomId(channelRecord);
        channelId = identifier(object(channelRecord).id);
        const modes = kickChatroomModes(channelRecord);
        if (modes && !disposed && !input.signal.aborted)
          input.onRoomModes?.(modes);
        void readLatestPrediction();
        void readCurrentPoll();
      }
      if (disposed || input.signal.aborted) return;
      if (chatroomId === "") {
        input.onError(
          "Kick chatroom id was missing from the public channel read.",
        );
        return;
      }
      const channel = `chatrooms.${chatroomId}.v2`;
      const raidChannel =
        input.onRaid && channelId !== "" ? `channel.${channelId}` : null;
      const predictionChannel =
        input.onPrediction && channelId !== ""
          ? `predictions-channel-${channelId}`
          : null;
      const endpoint = await readKickRealtimeEndpoint(input);
      if (disposed || input.signal.aborted) return;
      const next = input.socketFactory(endpoint);
      socket = next;
      let subscribed = false;
      next.onopen = () => undefined;
      next.onmessage = (event) => {
        if (
          disposed ||
          input.signal.aborted ||
          socket !== next ||
          event.data.length > 65_536
        )
          return;
        const frame = parseJson(event.data);
        if (frame === null) return;
        if (frame.event === "pusher:connection_established") {
          next.send(
            JSON.stringify({
              event: "pusher:subscribe",
              data: { auth: "", channel },
            }),
          );
          for (const extra of [raidChannel, predictionChannel])
            if (extra)
              next.send(
                JSON.stringify({
                  event: "pusher:subscribe",
                  data: { auth: "", channel: extra },
                }),
              );
          return;
        }
        if (frame.event === "pusher:ping") {
          next.send(JSON.stringify({ event: "pusher:pong", data: {} }));
          return;
        }
        if (
          frame.event === "pusher:error" ||
          (frame.event === "pusher:subscription_error" &&
            (frame.channel === undefined || frame.channel === channel))
        ) {
          scheduleReconnect(next);
          return;
        }
        if (raidChannel && frame.channel === raidChannel) {
          if (frame.event === KICK_CHAT_MOVE)
            void startRaid(
              typeof frame.data === "string"
                ? parseJson(frame.data)
                : frame.data,
            );
          return;
        }
        if (predictionChannel && frame.channel === predictionChannel) {
          if (
            frame.event === "PredictionCreated" ||
            frame.event === "PredictionUpdated"
          )
            publishPrediction(
              object(
                typeof frame.data === "string"
                  ? parseJson(frame.data)
                  : frame.data,
              ).prediction,
            );
          return;
        }
        if (frame.channel !== channel) return;
        if (
          frame.event === "pusher_internal:subscription_succeeded" ||
          frame.event === "pusher:subscription_succeeded"
        ) {
          if (!subscribed) {
            subscribed = true;
            reconnectAttempt = 0;
            input.onOpen();
          }
          return;
        }
        if (!subscribed) return;
        const payload =
          typeof frame.data === "string" ? parseJson(frame.data) : frame.data;
        if (frame.event === "App\\Events\\ChatMessageEvent") {
          const message = parseKickChatFrame(payload, getBundledBadgeUrl);
          if (message) {
            if (input.onEvent) input.onEvent({ kind: "message", message });
            else input.onMessage(message);
          }
          return;
        }
        if (frame.event === "App\\Events\\ChatroomUpdatedEvent") {
          const modes = parseKickChatroomUpdate(payload);
          if (modes) input.onRoomModes?.(modes);
          return;
        }
        if (frame.event === "App\\Events\\PinnedMessageCreatedEvent") {
          const pin = parseKickPinnedMessage(payload);
          if (pin) input.onPinned?.(pin);
          return;
        }
        if (frame.event === "App\\Events\\PollUpdateEvent") {
          publishPoll(object(payload).poll);
          return;
        }
        if (frame.event === "App\\Events\\PinnedMessageDeletedEvent") {
          input.onPinned?.(null);
          return;
        }
        if (typeof frame.event !== "string") return;
        const chatEvent = parseKickChatEvent(frame.event, payload);
        if (chatEvent) input.onEvent?.(chatEvent);
      };
      next.onerror = () => scheduleReconnect(next);
      next.onclose = () => scheduleReconnect(next);
    } catch {
      scheduleReconnect(null);
    }
  };
  const publishPrediction = (value: unknown) => {
    const prediction = parseKickPrediction(value);
    if (prediction && !disposed && !input.signal.aborted)
      input.onPrediction?.(prediction);
  };
  /** A prediction already running when chat opens arrives only through this read. */
  const readLatestPrediction = async () => {
    if (!input.onPrediction) return;
    try {
      const response = await input.fetch(
        `${kickPublicChannelUrl(input.target.channelName)}/predictions/latest`,
        requestInit({ Accept: "application/json" }, input.signal),
      );
      if (!response.ok) return;
      const body: unknown = await response.json();
      publishPrediction(object(object(body).data).prediction);
    } catch {
      // Chat works without a prediction; the next pushed update fills it in.
    }
  };
  const publishPoll = (value: unknown) => {
    const poll = parseKickPoll(value, Date.now());
    if (poll && !disposed && !input.signal.aborted) input.onPoll?.(poll);
  };
  /** A poll already running when chat opens arrives only through this read. */
  const readCurrentPoll = async () => {
    if (!input.onPoll) return;
    try {
      const response = await input.fetch(
        `${kickPublicChannelUrl(input.target.channelName)}/polls`,
        requestInit({ Accept: "application/json" }, input.signal),
      );
      if (!response.ok) return;
      const body: unknown = await response.json();
      publishPoll(object(object(body).data).poll);
    } catch {
      // Chat works without a poll; the next pushed update fills it in.
    }
  };
  const startRaid = async (payload: unknown) => {
    const move = parseKickRaid(payload, input.target.channelName);
    if (!move || move.channelName === raidSlug) return;
    raidSlug = move.channelName;
    clearTimeout(raidTimer);
    try {
      const record = await readKickChannel({
        ...input,
        target: { ...input.target, channelName: move.channelName },
      });
      const targetId = identifier(object(record).id);
      if (disposed || input.signal.aborted || targetId === "") return;
      const { channelName, displayName, avatarUrl, viewers } = move;
      const raid = {
        id: `kick:${channelName}`,
        target: {
          platform: "kick" as const,
          channelId: targetId,
          channelName,
          displayName,
          ...(avatarUrl ? { avatarUrl } : {}),
        },
        ...(viewers === undefined ? {} : { viewers }),
      };
      input.onRaid?.({ kind: "offer", raid });
      raidTimer = setTimeout(
        () => input.onRaid?.({ kind: "go", raid }),
        KICK_RAID_HANDOFF_MS,
      );
    } catch {
      raidSlug = "";
    }
  };
  const close = () => {
    disposed = true;
    clearTimeout(raidTimer);
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    const current = socket;
    socket = null;
    current?.close();
  };
  input.signal.addEventListener("abort", close, { once: true });
  await openSocket();
  return () => {
    input.signal.removeEventListener("abort", close);
    close();
  };
}

async function readKickRealtimeEndpoint(input: {
  readonly fetch: typeof globalThis.fetch;
  readonly randomUuid: () => string;
  readonly signal: AbortSignal;
}): Promise<string> {
  const response = await input.fetch(REALTIME_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Origin: "https://kick.com",
      Referer: "https://kick.com/",
    },
    body: JSON.stringify({
      client: { id: input.randomUuid(), type: "web" },
      capabilities: { accepted_providers: [{ provider: "pusher" }] },
    }),
    cache: "no-store",
    credentials: "omit",
    signal: input.signal,
  });
  if (!response.ok) throw new Error("Kick realtime negotiation failed.");
  const payload: unknown = await response.json();
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  if (data?.mode !== "websocket" || !Array.isArray(data.connections))
    throw new Error("Kick realtime response was invalid.");
  for (const candidate of data.connections) {
    const connection = asRecord(candidate);
    if (connection?.provider !== "pusher") continue;
    const credentials = asRecord(connection.credentials);
    const key = credentials?.app_key;
    const cluster = credentials?.cluster;
    if (
      typeof key === "string" &&
      /^[a-zA-Z0-9]{1,128}$/.test(key) &&
      typeof cluster === "string" &&
      /^[a-z0-9-]{1,32}$/.test(cluster)
    )
      return `wss://ws-${cluster}.pusher.com/app/${key}?protocol=7&client=js&version=8.4.0&flash=false`;
  }
  throw new Error("Kick realtime response was invalid.");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

async function readKickChannel(input: {
  readonly fetch: typeof globalThis.fetch;
  readonly signal: AbortSignal;
  readonly target: WatchChatConnectInput;
}): Promise<unknown> {
  const response = await input.fetch(
    kickPublicChannelUrl(input.target.channelName),
    requestInit({ Accept: "application/json" }, input.signal),
  );
  if (!response.ok) throw new Error("Kick public channel read failed.");
  return response.json();
}

function parseJson(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
