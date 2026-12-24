// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", async () => {
  const { createElement } = await import("react");
  const host =
    (tag: string) =>
    (props: {
      readonly children?: ReactNode;
      readonly testID?: string;
      readonly accessibilityLabel?: string;
      readonly onPress?: () => void;
    }) =>
      createElement(
        tag,
        {
          "data-testid": props.testID,
          "aria-label": props.accessibilityLabel,
          onClick: props.onPress,
        },
        props.children,
      );
  return {
    Pressable: host("button"),
    StyleSheet: { create: <T>(styles: T) => styles },
    Text: host("span"),
    View: host("div"),
  };
});
vi.mock("lucide-react-native", () => ({
  ChevronDown: () => null,
  ChevronUp: () => null,
  Trophy: () => null,
  X: () => null,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));

import { createWatchChatSession } from "../adapters/create-watch-chat-session";
import { connectKickGuestChat } from "../adapters/kick-guest-pusher";
import { watchTwitchHermes } from "../adapters/twitch-hermes-watch";
import type {
  WatchChatPrediction,
  WatchChatSocket,
} from "../capabilities/watch-chat";
import { ChatPredictionCard } from "../components/chat-prediction-card";
import {
  parseKickPrediction,
  parseTwitchPrediction,
  predictionVisible,
} from "../domain/chat-predictions";

/** Hermes `predictions-channel-v1` frames as Twitch sent them, with names and titles replaced. */
const twitchLocked = {
  type: "event-updated",
  data: {
    timestamp: "2026-12-24T10:50:43.10940525Z",
    event: {
      id: "05a758af-5a86-42b3-b95c-5cb339ed871b",
      channel_id: "29546745",
      created_at: "2026-12-24T10:49:42.962601882Z",
      ended_at: null,
      locked_at: "2026-12-24T10:50:43.10022339Z",
      outcomes: [
        {
          id: "bab08bb1-dc83-4522-8f89-b08d4b7a13bb",
          color: "BLUE",
          title: "Yes",
          total_points: 2354093,
          total_users: 93,
          top_predictors: [],
          badge: { version: "blue-1", set_id: "predictions" },
        },
        {
          id: "bb3f1b16-150d-4808-a041-cb9b35f6413d",
          color: "PINK",
          title: "No",
          total_points: 3756831,
          total_users: 75,
          top_predictors: [],
          badge: { version: "pink-2", set_id: "predictions" },
        },
      ],
      prediction_window_seconds: 60,
      status: "LOCKED",
      title: "Will we win?",
      winning_outcome_id: null,
    },
  },
};

const twitchResolved = {
  type: "event-updated",
  data: {
    event: {
      ...twitchLocked.data.event,
      ended_at: "2026-12-24T10:51:23.156925103Z",
      status: "RESOLVED",
      winning_outcome_id: "bb3f1b16-150d-4808-a041-cb9b35f6413d",
    },
  },
};

/** `GET /api/v2/channels/{slug}/predictions/latest` as Kick returned it, with titles replaced. */
const kickLatest = (state: string, updatedAt = "2026-12-24T10:25:23Z") => ({
  data: {
    prediction: {
      id: "01MAKS710HP3FEJTB9VBBT3YP0",
      channel_id: 26869410,
      title: "Who wins?",
      outcomes: [
        {
          id: "01MAKS710HP3FEJTB9VERJDQ98",
          title: "Red",
          total_vote_amount: 1060572,
          vote_count: 49,
          return_rate: 5.1569595,
          top_users: [],
        },
        {
          id: "01MAKS710HP3FEJTB9VHBMXSEX",
          title: "Blue",
          total_vote_amount: 4408755,
          vote_count: 168,
          return_rate: 1.2405604,
          top_users: [],
        },
      ],
      duration: 300,
      created_at: "2026-12-24T10:23:12Z",
      updated_at: updatedAt,
      locked_at: "2026-12-24T10:25:16Z",
      state,
      winning_outcome_id: null,
    },
  },
  message: "Success",
});

const locked: WatchChatPrediction = {
  id: "05a758af-5a86-42b3-b95c-5cb339ed871b",
  title: "Will we win?",
  status: "LOCKED",
  outcomes: [
    {
      id: "bab08bb1-dc83-4522-8f89-b08d4b7a13bb",
      title: "Yes",
      points: 2354093,
      users: 93,
    },
    {
      id: "bb3f1b16-150d-4808-a041-cb9b35f6413d",
      title: "No",
      points: 3756831,
      users: 75,
    },
  ],
  winningOutcomeId: null,
  locksAt: Date.parse("2026-12-24T10:50:42.962Z"),
  endedAt: null,
};

const socket = (): WatchChatSocket & { readonly sent: string[] } => {
  const sent: string[] = [];
  return {
    sent,
    onclose: null,
    onerror: null,
    onmessage: null,
    onopen: null,
    close: () => undefined,
    send: (data) => sent.push(data),
  };
};

const counter = () => {
  let next = 0;
  return () => `uuid-${(next += 1)}`;
};

const realtime = {
  data: {
    mode: "websocket",
    connections: [
      { provider: "pusher", credentials: { app_key: "key", cluster: "us2" } },
    ],
  },
};

afterEach(() => {
  vi.useRealTimers();
});

describe("viewer predictions", () => {
  it("reads Twitch prediction events", () => {
    expect(parseTwitchPrediction(twitchLocked)).toEqual(locked);
    expect(parseTwitchPrediction(twitchResolved)).toEqual({
      ...locked,
      status: "RESOLVED",
      winningOutcomeId: "bb3f1b16-150d-4808-a041-cb9b35f6413d",
      endedAt: Date.parse("2026-12-24T10:51:23.156Z"),
    });
    expect(
      parseTwitchPrediction({ type: "event-updated", data: {} }),
    ).toBeNull();
  });

  it("reads Kick predictions, including Kick's CANCELLED spelling", () => {
    const outcomes = [
      {
        id: "01MAKS710HP3FEJTB9VERJDQ98",
        title: "Red",
        points: 1060572,
        users: 49,
      },
      {
        id: "01MAKS710HP3FEJTB9VHBMXSEX",
        title: "Blue",
        points: 4408755,
        users: 168,
      },
    ];
    expect(parseKickPrediction(kickLatest("LOCKED").data.prediction)).toEqual({
      id: "01MAKS710HP3FEJTB9VBBT3YP0",
      title: "Who wins?",
      status: "LOCKED",
      outcomes,
      winningOutcomeId: null,
      locksAt: Date.parse("2026-12-24T10:28:12Z"),
      endedAt: null,
    });
    expect(
      parseKickPrediction(kickLatest("CANCELLED").data.prediction),
    ).toMatchObject({
      status: "CANCELED",
      endedAt: Date.parse("2026-12-24T10:25:23Z"),
    });
    expect(
      parseKickPrediction({ id: "x", state: "SOMETHING", outcomes: [] }),
    ).toBeNull();
  });

  it("keeps an ended prediction on screen for one minute", () => {
    const ended = {
      ...locked,
      status: "RESOLVED" as const,
      endedAt: 1_000_000,
    };
    expect(predictionVisible(locked, 9e15)).toBe(true);
    expect(predictionVisible(ended, 1_000_000 + 59_000)).toBe(true);
    expect(predictionVisible(ended, 1_000_000 + 60_000)).toBe(false);
  });

  it("subscribes Twitch predictions next to raids and routes each topic", () => {
    const wire = socket();
    const seen: unknown[] = [];
    const stop = watchTwitchHermes({
      channelId: "29546745",
      login: "streamer",
      onRaid: (signal) => seen.push(signal),
      onPrediction: (prediction) => seen.push(prediction),
      randomUuid: counter(),
      socketFactory: () => wire,
    });
    wire.onmessage?.({
      data: JSON.stringify({ type: "welcome", welcome: { keepaliveSec: 15 } }),
    });
    const topics = wire.sent.map((frame) => JSON.parse(frame).subscribe);
    expect(topics.map((subscribe) => subscribe.pubsub.topic)).toEqual([
      "raid.29546745",
      "predictions-channel-v1.29546745",
    ]);
    const predictionId = topics[1].id;
    wire.onmessage?.({
      data: JSON.stringify({
        type: "notification",
        notification: {
          subscription: { id: predictionId },
          pubsub: JSON.stringify(twitchLocked),
        },
      }),
    });
    stop();
    expect(seen).toEqual([locked]);
  });

  it("loads the running Kick prediction and follows its updates", async () => {
    const wire = socket();
    const seen: unknown[] = [];
    const close = await connectKickGuestChat({
      fetch: async (url) =>
        Response.json(
          String(url).includes("realtime/connection")
            ? realtime
            : String(url).endsWith("/predictions/latest")
              ? kickLatest("ACTIVE")
              : { id: 26869410, chatroom: { id: 44 } },
        ),
      socketFactory: () => wire,
      signal: new AbortController().signal,
      randomUuid: () => "client",
      target: { platform: "kick", channelId: "26869410", channelName: "absi" },
      onClose: () => undefined,
      onOpen: () => undefined,
      onError: () => undefined,
      onMessage: () => undefined,
      onPrediction: (prediction) => seen.push(prediction),
    });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ status: "ACTIVE", title: "Who wins?" });
    wire.onmessage?.({
      data: JSON.stringify({ event: "pusher:connection_established" }),
    });
    expect(wire.sent.map((frame) => JSON.parse(frame).data.channel)).toEqual([
      "chatrooms.44.v2",
      "predictions-channel-26869410",
    ]);
    wire.onmessage?.({
      data: JSON.stringify({
        event: "PredictionUpdated",
        channel: "predictions-channel-26869410",
        data: JSON.stringify({
          prediction: kickLatest("LOCKED").data.prediction,
        }),
      }),
    });
    close();
    expect(seen[1]).toMatchObject({ status: "LOCKED" });
  });

  it("publishes the prediction on the chat snapshot and drops it on a new channel", () => {
    let hermes: WatchChatSocket | undefined;
    let irc: WatchChatSocket | undefined;
    const session = createWatchChatSession({
      fetch: async () => new Response("{}"),
      randomUuid: counter(),
      watchTwitchHermes,
      eventPreferences: () => ({
        showUserNotices: true,
        showClearMsg: true,
        showClearChat: true,
        firstMsgHighlight: true,
        recentMessagesOnJoin: false,
        recentMessagesLimit: 0,
        deletedMessageDisplay: "compact",
      }),
      socketFactory: (url) => {
        const wire = socket();
        if (url.includes("hermes")) hermes = wire;
        else irc = wire;
        return wire;
      },
    });
    const predictionOf = () => {
      const snapshot = session.snapshot();
      return snapshot.kind === "live" || snapshot.kind === "empty"
        ? snapshot.prediction
        : undefined;
    };
    session.attach({
      platform: "twitch",
      channelId: "29546745",
      channelName: "streamer",
    });
    irc?.onopen?.();
    irc?.onmessage?.({
      data: "@room-id=29546745;slow=0 :tmi.twitch.tv ROOMSTATE #streamer\r\n",
    });
    hermes?.onmessage?.({
      data: JSON.stringify({ type: "welcome", welcome: {} }),
    });
    const predictionId = JSON.parse(hermes?.sent[1] ?? "{}").subscribe.id;
    hermes?.onmessage?.({
      data: JSON.stringify({
        type: "notification",
        notification: {
          subscription: { id: predictionId },
          pubsub: JSON.stringify(twitchLocked),
        },
      }),
    });
    expect(predictionOf()).toEqual(locked);
    session.attach({
      platform: "twitch",
      channelId: "1",
      channelName: "other",
    });
    irc?.onopen?.();
    irc?.onmessage?.({
      data: "@room-id=1;slow=0 :tmi.twitch.tv ROOMSTATE #other\r\n",
    });
    expect(predictionOf()).toBeNull();
    session.dispose();
  });

  it("expands to the results and stays hidden after dismiss until the next prediction", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const render = (prediction: WatchChatPrediction) =>
      act(() =>
        root.render(
          createElement(ChatPredictionCard, { platform: "twitch", prediction }),
        ),
      );
    await render(locked);
    expect(container.textContent).toContain("Will we win?");
    expect(container.textContent).toContain("chat.predictionsLocked");
    expect(container.textContent).not.toContain("61%");
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="chat-prediction"] button')
        ?.click(),
    );
    expect(container.textContent).toContain("Yes");
    expect(container.textContent).toContain("39%");
    expect(container.textContent).toContain("61%");
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="chat-prediction-dismiss"]')
        ?.click(),
    );
    expect(container.textContent).toBe("");
    await render({ ...locked, status: "ACTIVE" });
    expect(container.textContent).toBe("");
    await render({ ...locked, id: "next" });
    expect(container.textContent).toContain("Will we win?");
    await act(async () => root.unmount());
  });
});
