import type {
  WatchChatPrediction,
  WatchChatRaidSignal,
  WatchChatSocket,
  WatchChatSocketFactory,
} from "../capabilities/watch-chat";
import { parseTwitchPrediction } from "../domain/chat-predictions";
import { parseTwitchRaid } from "../domain/chat-raids";
import { object, string } from "../utils/provider-json";

const HERMES_URL =
  "wss://hermes.twitch.tv/v1?clientId=kimne78kx3ncx6brgo4mv6wki5h1ko";
const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;

/**
 * Watches the channel's outgoing raids and its predictions on Twitch Hermes,
 * which accepts both topics without sign-in. Returns a stop function.
 */
export function watchTwitchHermes(input: {
  readonly channelId: string;
  readonly login: string;
  readonly onRaid: (signal: WatchChatRaidSignal) => void;
  readonly onPrediction: (prediction: WatchChatPrediction) => void;
  readonly randomUuid: () => string;
  readonly socketFactory: WatchChatSocketFactory;
}): () => void {
  let stopped = false;
  let socket: WatchChatSocket | null = null;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let keepaliveMs = 15_000;

  const drop = (current: WatchChatSocket) => {
    if (stopped || socket !== current) return;
    socket = null;
    clearTimeout(watchdog);
    current.onmessage = null;
    current.onclose = null;
    current.onerror = null;
    current.close();
    const delay =
      RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
    attempt += 1;
    reconnectTimer = setTimeout(connect, delay);
  };

  const connect = () => {
    if (stopped) return;
    const current = input.socketFactory(HERMES_URL);
    socket = current;
    const topics = new Map<string, (message: unknown) => void>();
    const subscribe = (topic: string, read: (message: unknown) => void) => {
      const id = input.randomUuid();
      topics.set(id, read);
      current.send(
        JSON.stringify({
          type: "subscribe",
          id: input.randomUuid(),
          subscribe: { id, type: "pubsub", pubsub: { topic } },
          timestamp: new Date().toISOString(),
        }),
      );
    };
    const arm = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => drop(current), keepaliveMs * 2);
    };
    current.onmessage = (event) => {
      if (stopped || socket !== current || event.data.length > 65_536) return;
      const frame = parse(event.data);
      const type = string(frame.type);
      if (type === "welcome") {
        const seconds = object(frame.welcome).keepaliveSec;
        if (typeof seconds === "number" && seconds > 0)
          keepaliveMs = seconds * 1_000;
        attempt = 0;
        topics.clear();
        subscribe(`raid.${input.channelId}`, (message) => {
          const signal = parseTwitchRaid(message, input.login);
          if (signal) input.onRaid(signal);
        });
        subscribe(`predictions-channel-v1.${input.channelId}`, (message) => {
          const prediction = parseTwitchPrediction(message);
          if (prediction) input.onPrediction(prediction);
        });
        arm();
        return;
      }
      if (type === "keepalive") {
        arm();
        return;
      }
      if (type === "reconnect") {
        drop(current);
        return;
      }
      if (type !== "notification") return;
      arm();
      const notification = object(frame.notification);
      topics.get(string(object(notification.subscription).id))?.(
        parse(string(notification.pubsub)),
      );
    };
    current.onclose = () => drop(current);
    current.onerror = () => drop(current);
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(reconnectTimer);
    clearTimeout(watchdog);
    const current = socket;
    socket = null;
    if (current) {
      current.onmessage = null;
      current.onclose = null;
      current.onerror = null;
      current.close();
    }
  };
}

function parse(value: string): Record<string, unknown> {
  try {
    return object(JSON.parse(value));
  } catch {
    return {};
  }
}
