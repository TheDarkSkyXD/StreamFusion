import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("lucide-react-native", () => ({ Pin: () => null, X: () => null }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { createWatchChatSession } from "../adapters/create-watch-chat-session";
import { connectKickGuestChat } from "../adapters/kick-guest-pusher";
import { watchTwitchPinnedMessage } from "../adapters/twitch-pinned-message";
import { readWatchChatHistory } from "../adapters/watch-chat-history";
import type {
  WatchChatPinnedMessage,
  WatchChatSocket,
} from "../capabilities/watch-chat";
import { ChatPinnedBanner } from "../components/chat-pinned-banner";
import {
  parseKickPinnedMessage,
  parseTwitchPinnedMessage,
} from "../domain/chat-pins";

const twitchPin = (text: string, endsAt: string | null = null) => ({
  data: {
    channel: {
      pinnedChatMessages: {
        edges: [
          {
            node: {
              id: "pin-1",
              endsAt,
              pinnedBy: { displayName: "StarforgeSystems" },
              pinnedMessage: {
                id: "m-1",
                sender: {
                  login: "starforgesystems",
                  displayName: "StarforgeSystems",
                  chatColor: "#00FF7F",
                },
                content: { text },
              },
            },
          },
        ],
      },
    },
  },
});

const kickPin = {
  message: {
    id: "k-1",
    content: "alerts off [emote:37226:KEKW]",
    sender: { username: "@Spreenbro", identity: { color: "#FBCFD8" } },
  },
  duration: 0,
  pinned_by: { username: "FinalMalo", identity: { color: "#FBCFD8" } },
};

afterEach(() => vi.useRealTimers());

describe("pinned chat messages", () => {
  it("reads the active Twitch pin from GraphQL", () => {
    expect(
      parseTwitchPinnedMessage(
        twitchPin("Xmas PC Sale Now Live!", "2026-12-24T05:00:00Z"),
      ),
    ).toEqual({
      id: "m-1",
      displayName: "StarforgeSystems",
      username: "starforgesystems",
      color: "#00FF7F",
      text: "Xmas PC Sale Now Live!",
      pinnedBy: "StarforgeSystems",
      endsAt: Date.parse("2026-12-24T05:00:00Z"),
    });
    expect(
      parseTwitchPinnedMessage({
        data: { channel: { pinnedChatMessages: { edges: [] } } },
      }),
    ).toBeNull();
    expect(parseTwitchPinnedMessage({ errors: [{}] })).toBeNull();
  });

  it("reads a Kick pin and shows emote tokens by name", () => {
    expect(parseKickPinnedMessage(kickPin)).toEqual({
      id: "k-1",
      displayName: "Spreenbro",
      username: "spreenbro",
      color: "#FBCFD8",
      text: "alerts off KEKW",
      pinnedBy: "FinalMalo",
    });
    expect(
      parseKickPinnedMessage({
        ...kickPin,
        finish_at: "2026-12-24T05:00:00Z",
      })?.endsAt,
    ).toBe(Date.parse("2026-12-24T05:00:00Z"));
    expect(parseKickPinnedMessage({ message: {} })).toBeNull();
  });

  it("shows the pin with its author and who pinned it until it expires", () => {
    const pin: WatchChatPinnedMessage = {
      id: "m-1",
      displayName: "Spreenbro",
      text: "alerts off",
      pinnedBy: "FinalMalo",
    };
    const html = renderToStaticMarkup(createElement(ChatPinnedBanner, { pin }));
    expect(html).toContain("Spreenbro");
    expect(html).toContain("alerts off");
    expect(html).toContain("chat.pinnedBy");
    expect(html).toContain("FinalMalo");
    expect(
      renderToStaticMarkup(
        createElement(ChatPinnedBanner, {
          pin: { ...pin, endsAt: Date.now() - 1 },
        }),
      ),
    ).toBe("");
  });

  it("polls the Twitch pin and reports only changes", async () => {
    vi.useFakeTimers();
    const bodies = [
      twitchPin("first"),
      twitchPin("first"),
      { data: { channel: { pinnedChatMessages: { edges: [] } } } },
    ];
    const requests: string[] = [];
    const seen: (WatchChatPinnedMessage | null)[] = [];
    const abort = new AbortController();
    watchTwitchPinnedMessage({
      fetch: async (_url, init) => {
        requests.push(String(init?.body));
        return Response.json(bodies.shift() ?? bodies.at(-1));
      },
      login: "Summit1G",
      signal: abort.signal,
      onPinned: (pin) => seen.push(pin),
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    abort.abort();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seen.map((pin) => pin?.text ?? null)).toEqual(["first", null]);
    expect(requests).toHaveLength(3);
    expect(requests[0]).toContain('"login":"summit1g"');
  });

  it("follows Kick pin and unpin events", async () => {
    const wire: WatchChatSocket = {
      onclose: null,
      onerror: null,
      onmessage: null,
      onopen: null,
      close: () => undefined,
      send: () => undefined,
    };
    const seen: (WatchChatPinnedMessage | null)[] = [];
    const close = await connectKickGuestChat({
      fetch: async (url) =>
        Response.json(
          String(url).includes("realtime/connection")
            ? {
                data: {
                  mode: "websocket",
                  connections: [
                    {
                      provider: "pusher",
                      credentials: { app_key: "key", cluster: "us2" },
                    },
                  ],
                },
              }
            : { chatroom: { id: 44 } },
        ),
      socketFactory: () => wire,
      signal: new AbortController().signal,
      randomUuid: () => "client",
      target: { platform: "kick", channelId: "1", channelName: "spreen" },
      onClose: () => undefined,
      onOpen: () => undefined,
      onError: () => undefined,
      onMessage: () => undefined,
      onPinned: (pin) => seen.push(pin),
    });
    const frame = (event: string, data: unknown = {}) =>
      wire.onmessage?.({
        data: JSON.stringify({ event, channel: "chatrooms.44.v2", data }),
      });
    frame("pusher_internal:subscription_succeeded");
    frame("App\\Events\\PinnedMessageCreatedEvent", JSON.stringify(kickPin));
    frame("App\\Events\\PinnedMessageDeletedEvent");
    close();
    expect(seen.map((pin) => pin?.text ?? null)).toEqual([
      "alerts off KEKW",
      null,
    ]);
  });

  it("restores the Kick pin from recent chat history", async () => {
    const history = await readWatchChatHistory({
      fetch: async () =>
        Response.json({ data: { messages: [], pinned_message: kickPin } }),
      target: { platform: "kick", channelId: "5312671", channelName: "spreen" },
      limit: 50,
      signal: new AbortController().signal,
    });
    expect(history).toMatchObject({
      kind: "loaded",
      pinned: { id: "k-1", text: "alerts off KEKW" },
    });
  });

  it("publishes the Twitch pin on the chat snapshot and stops polling on dispose", async () => {
    let wire: WatchChatSocket | undefined;
    const gql = vi.fn(async () => Response.json(twitchPin("Xmas PC Sale")));
    const session = createWatchChatSession({
      fetch: async (url, init) =>
        String(url).includes("gql.twitch.tv") &&
        String(init?.body).includes("PinnedMessagesByChannel")
          ? gql()
          : new Response("{}"),
      randomUuid: () => "uuid",
      eventPreferences: () => ({
        showUserNotices: true,
        showClearMsg: true,
        showClearChat: true,
        firstMsgHighlight: true,
        recentMessagesOnJoin: false,
        recentMessagesLimit: 0,
        deletedMessageDisplay: "compact",
      }),
      socketFactory: () => {
        wire = {
          onopen: null,
          onclose: null,
          onerror: null,
          onmessage: null,
          send: () => undefined,
          close: () => undefined,
        };
        return wire;
      },
    });
    session.attach({
      channelId: "1",
      channelName: "summit1g",
      platform: "twitch",
    });
    wire?.onopen?.();
    wire?.onmessage?.({
      data: "@room-id=1;slow=0 :tmi.twitch.tv ROOMSTATE #summit1g\r\n",
    });
    await vi.waitFor(() =>
      expect(session.snapshot()).toMatchObject({
        pinned: { id: "m-1", text: "Xmas PC Sale" },
      }),
    );
    session.dispose();
    const calls = gql.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gql.mock.calls.length).toBe(calls);
  });
});
