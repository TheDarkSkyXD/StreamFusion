import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("lucide-react-native", () => ({ Info: () => null }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { readonly value0?: unknown }) =>
      values?.value0 === undefined ? key : `${key}[${String(values.value0)}]`,
  }),
}));

import { createWatchChatSession } from "../adapters/create-watch-chat-session";
import type { WatchChatSocket } from "../capabilities/watch-chat";
import { ChatRoomModesBanner } from "../components/chat-room-modes-banner";
import {
  kickChatroomModes,
  parseKickChatroomUpdate,
  parseTwitchRoomState,
} from "../domain/chat-room-modes";

describe("chat room modes", () => {
  it("reads Twitch ROOMSTATE, including partial updates", () => {
    expect(
      parseTwitchRoomState(
        "@emote-only=0;followers-only=10;r9k=1;room-id=1;slow=30;subs-only=1 :tmi.twitch.tv ROOMSTATE #room",
      ),
    ).toEqual({
      emoteOnly: false,
      followersOnly: 10,
      uniqueChat: true,
      slowMode: 30,
      subscribersOnly: true,
    });
    expect(
      parseTwitchRoomState(
        "@followers-only=-1;room-id=1 :tmi.twitch.tv ROOMSTATE #room",
      ),
    ).toEqual({ followersOnly: null });
    expect(
      parseTwitchRoomState(
        "@id=m1 :ada!ada@ada PRIVMSG #room :ROOMSTATE #room",
      ),
    ).toBeNull();
  });

  it("reads Kick chatroom snapshots and live updates", () => {
    expect(
      kickChatroomModes({
        chatroom: {
          id: 4,
          slow_mode: true,
          message_interval: 5,
          followers_mode: true,
          following_min_duration: 15,
          subscribers_mode: false,
          emotes_mode: true,
        },
      }),
    ).toEqual({
      slowMode: 5,
      followersOnly: 15,
      subscribersOnly: false,
      emoteOnly: true,
    });
    expect(
      parseKickChatroomUpdate({
        slow_mode: { enabled: false, message_interval: 5 },
        followers_mode: { enabled: true, min_duration: 0 },
      }),
    ).toEqual({ slowMode: null, followersOnly: 0 });
  });

  it("publishes merged Twitch modes on the live chat snapshot", () => {
    let wire: WatchChatSocket | undefined;
    const session = createWatchChatSession({
      fetch: async () => new Response("{}"),
      randomUuid: () => "uuid",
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
    session.attach({ channelId: "1", channelName: "one", platform: "twitch" });
    wire?.onopen?.();
    wire?.onmessage?.({
      data: "@emote-only=0;followers-only=-1;r9k=0;room-id=1;slow=0;subs-only=0 :tmi.twitch.tv ROOMSTATE #one\r\n",
    });
    wire?.onmessage?.({
      data: "@room-id=1;slow=20 :tmi.twitch.tv ROOMSTATE #one\r\n",
    });
    expect(session.snapshot()).toMatchObject({
      kind: "empty",
      roomModes: {
        emoteOnly: false,
        followersOnly: null,
        slowMode: 20,
        subscribersOnly: false,
      },
    });
    session.dispose();
  });

  it("lists active modes in desktop order and hides when none apply", () => {
    const html = renderToStaticMarkup(
      createElement(ChatRoomModesBanner, {
        modes: {
          slowMode: 90,
          followersOnly: 10,
          subscribersOnly: true,
          emoteOnly: true,
          uniqueChat: true,
        },
      }),
    );
    expect(html).toContain(
      "chat.followersOnlyModeValue0M[10] · chat.subscribersOnlyMode · chat.emoteOnlyMode · chat.slowModeValue0[1m 30s]",
    );
    expect(
      renderToStaticMarkup(
        createElement(ChatRoomModesBanner, {
          modes: { slowMode: null, uniqueChat: true },
        }),
      ),
    ).toBe("");
  });
});
