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
    ActivityIndicator: host("span"),
    Pressable: host("button"),
    StyleSheet: { create: <T>(styles: T) => styles },
    Text: host("span"),
    View: host("div"),
  };
});
vi.mock("@mobile/design/avatar", () => ({ MobileAvatar: () => null }));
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
  WatchChatRaid,
  WatchChatRaidSignal,
  WatchChatSocket,
} from "../capabilities/watch-chat";
import { ChatRaidBanner } from "../components/chat-raid-banner";
import { parseKickRaid, parseTwitchRaid } from "../domain/chat-raids";

const twitchRaid = (type: string, viewerCount = 717) => ({
  type,
  raid: {
    id: "c15759a2-4ab8-412e-bf15-59fa04b44d52",
    source_id: "115770251",
    source_login: "opem",
    target_id: "1325562072",
    target_login: "jmac_sts",
    target_display_name: "jmac_sts",
    target_profile_image:
      "https://static-cdn.jtvnw.net/jtv_user_pictures/77cdae31-profile_image-70x70.png",
    force_raid_now_seconds: 90,
    viewer_count: viewerCount,
  },
});

const jmac = {
  id: "c15759a2-4ab8-412e-bf15-59fa04b44d52",
  target: {
    platform: "twitch" as const,
    channelId: "1325562072",
    channelName: "jmac_sts",
    displayName: "jmac_sts",
    avatarUrl:
      "https://static-cdn.jtvnw.net/jtv_user_pictures/77cdae31-profile_image-70x70.png",
  },
  viewers: 717,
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

afterEach(() => {
  vi.useRealTimers();
});

describe("raid handoff", () => {
  it("reads Twitch raid updates, launches, and cancels", () => {
    expect(parseTwitchRaid(twitchRaid("raid_update_v2"), "opem")).toEqual({
      kind: "offer",
      raid: jmac,
    });
    expect(parseTwitchRaid(twitchRaid("raid_go_v2"), "opem")).toEqual({
      kind: "go",
      raid: jmac,
    });
    expect(parseTwitchRaid(twitchRaid("raid_cancel_v2"), "opem")).toEqual({
      kind: "cancel",
      id: jmac.id,
    });
    expect(parseTwitchRaid(twitchRaid("raid_update_v2"), "jmac_sts")).toBe(
      null,
    );
    expect(parseTwitchRaid({ type: "unrelated" }, "opem")).toBe(null);
  });

  it("reads the Kick chat move target", () => {
    expect(
      parseKickRaid(
        {
          hosted: {
            slug: "target",
            username: "Target",
            profile_pic: "https://files.kick.com/target.webp",
            viewers_count: 1234,
          },
        },
        "spreen",
      ),
    ).toEqual({
      channelName: "target",
      displayName: "Target",
      avatarUrl: "https://files.kick.com/target.webp",
      viewers: 1234,
    });
    expect(
      parseKickRaid({ hosted: { slug: "spreen", username: "S" } }, "spreen"),
    ).toBe(null);
  });

  it("subscribes to the Twitch raid topic and publishes each signal", () => {
    const wire = socket();
    const urls: string[] = [];
    const seen: WatchChatRaidSignal[] = [];
    let next = 0;
    const stop = watchTwitchHermes({
      channelId: "115770251",
      login: "opem",
      onRaid: (signal) => seen.push(signal),
      onPrediction: () => undefined,
      randomUuid: () => `uuid-${(next += 1)}`,
      socketFactory: (url) => {
        urls.push(url);
        return wire;
      },
    });
    wire.onmessage?.({
      data: JSON.stringify({ type: "welcome", welcome: { keepaliveSec: 15 } }),
    });
    expect(urls[0]).toContain("wss://hermes.twitch.tv/v1");
    expect(JSON.parse(wire.sent[0] ?? "{}")).toMatchObject({
      type: "subscribe",
      subscribe: {
        id: "uuid-1",
        type: "pubsub",
        pubsub: { topic: "raid.115770251" },
      },
    });
    wire.onmessage?.({
      data: JSON.stringify({
        type: "notification",
        notification: {
          subscription: { id: "uuid-1" },
          pubsub: JSON.stringify(twitchRaid("raid_go_v2")),
        },
      }),
    });
    stop();
    expect(seen).toEqual([{ kind: "go", raid: jmac }]);
  });

  it("moves Kick viewers eight seconds after the chat move", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const wire = socket();
    const seen: WatchChatRaidSignal[] = [];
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
            : String(url).includes("/target")
              ? { id: 99 }
              : { id: 5312671, chatroom: { id: 44 } },
        ),
      socketFactory: () => wire,
      signal: new AbortController().signal,
      randomUuid: () => "client",
      target: { platform: "kick", channelId: "5312671", channelName: "spreen" },
      onClose: () => undefined,
      onOpen: () => undefined,
      onError: () => undefined,
      onMessage: () => undefined,
      onRaid: (signal) => seen.push(signal),
    });
    wire.onmessage?.({
      data: JSON.stringify({ event: "pusher:connection_established" }),
    });
    expect(wire.sent.map((frame) => JSON.parse(frame).data.channel)).toEqual([
      "chatrooms.44.v2",
      "channel.5312671",
    ]);
    wire.onmessage?.({
      data: JSON.stringify({
        event: "App\\Events\\ChatMoveToSupportedChannelEvent",
        channel: "channel.5312671",
        data: JSON.stringify({
          hosted: { slug: "target", username: "Target", viewers_count: 5 },
        }),
      }),
    });
    await vi.advanceTimersByTimeAsync(0);
    const raid = {
      id: "kick:target",
      target: {
        platform: "kick",
        channelId: "99",
        channelName: "target",
        displayName: "Target",
      },
      viewers: 5,
    };
    expect(seen).toEqual([{ kind: "offer", raid }]);
    await vi.advanceTimersByTimeAsync(8_000);
    close();
    expect(seen).toEqual([
      { kind: "offer", raid },
      { kind: "go", raid },
    ]);
  });

  it("publishes raid progress on the chat snapshot once", () => {
    let raidWire: WatchChatSocket | undefined;
    let ircWire: WatchChatSocket | undefined;
    let next = 0;
    const session = createWatchChatSession({
      fetch: async () => new Response("{}"),
      randomUuid: () => `uuid-${(next += 1)}`,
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
        if (url.includes("hermes")) raidWire = wire;
        else ircWire = wire;
        return wire;
      },
    });
    session.attach({
      platform: "twitch",
      channelId: "115770251",
      channelName: "opem",
    });
    ircWire?.onopen?.();
    ircWire?.onmessage?.({
      data: "@room-id=115770251;slow=0 :tmi.twitch.tv ROOMSTATE #opem\r\n",
    });
    raidWire?.onmessage?.({
      data: JSON.stringify({ type: "welcome", welcome: {} }),
    });
    const raidSubscription = JSON.parse(raidWire?.sent[0] ?? "{}").subscribe.id;
    const notify = (type: string) =>
      raidWire?.onmessage?.({
        data: JSON.stringify({
          type: "notification",
          notification: {
            subscription: { id: raidSubscription },
            pubsub: JSON.stringify(twitchRaid(type)),
          },
        }),
      });
    const raidOf = () => {
      const snapshot = session.snapshot();
      return snapshot.kind === "connecting" || snapshot.kind === "failed"
        ? undefined
        : snapshot.raid;
    };
    const listener = vi.fn();
    session.subscribe(listener);
    notify("raid_update_v2");
    expect(raidOf()).toEqual({ ...jmac, launched: false });
    notify("raid_go_v2");
    expect(raidOf()).toEqual({ ...jmac, launched: true });
    const published = listener.mock.calls.length;
    notify("raid_go_v2");
    notify("raid_update_v2");
    expect(listener.mock.calls.length).toBe(published);
    session.dispose();
  });

  it("joins a launched raid unless the viewer stays", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const onJoin = vi.fn();
    const render = (raid: WatchChatRaid) =>
      act(() => {
        root.render(createElement(ChatRaidBanner, { raid, onJoin }));
      });
    await render({ ...jmac, launched: false });
    expect(container.textContent).toContain("playback.raiding");
    expect(onJoin).not.toHaveBeenCalled();
    await render({ ...jmac, launched: true });
    await render({ ...jmac, launched: true });
    expect(onJoin).toHaveBeenCalledTimes(1);
    expect(onJoin).toHaveBeenCalledWith(jmac.target);

    onJoin.mockClear();
    await render({ ...jmac, id: "next", launched: false });
    await act(() => {
      container
        .querySelector<HTMLElement>('[data-testid="chat-raid-stay"]')
        ?.click();
    });
    await render({ ...jmac, id: "next", launched: true });
    expect(onJoin).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
