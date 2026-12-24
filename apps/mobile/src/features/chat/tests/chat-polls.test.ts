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
  ChartBar: () => null,
  ChevronDown: () => null,
  ChevronUp: () => null,
  X: () => null,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string) => key,
  }),
}));

import { connectKickGuestChat } from "../adapters/kick-guest-pusher";
import type {
  WatchChatPoll,
  WatchChatSocket,
} from "../capabilities/watch-chat";
import { ChatPollCard } from "../components/chat-poll-card";
import { parseKickPoll, pollVisible } from "../domain/chat-polls";

/** `App\Events\PollUpdateEvent` as Kick sent it, with the text replaced. */
const kickPoll = (votes: readonly [number, number], remaining = 294) => ({
  poll: {
    title: "What next?",
    options: [
      { id: 0, label: "Go out", votes: votes[0] },
      { id: 1, label: "Stay in", votes: votes[1] },
    ],
    duration: 300,
    remaining,
    result_display_duration: 300,
  },
});

const now = Date.parse("2026-12-24T11:16:40Z");

const poll: WatchChatPoll = {
  id: "What next?",
  title: "What next?",
  options: [
    { id: "0", label: "Go out", votes: 1 },
    { id: "1", label: "Stay in", votes: 3 },
  ],
  endsAt: now + 294_000,
  resultsUntil: now + 594_000,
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

describe("viewer polls", () => {
  it("reads Kick polls against the time they arrived", () => {
    expect(parseKickPoll(kickPoll([1, 3]).poll, now)).toEqual(poll);
    expect(parseKickPoll({ title: "x", options: [] }, now)).toBeNull();
  });

  it("shows the results for as long as Kick says once voting ends", () => {
    expect(pollVisible(poll, poll.endsAt + 1)).toBe(true);
    expect(pollVisible(poll, poll.resultsUntil)).toBe(false);
  });

  it("loads the running Kick poll and follows its updates", async () => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    const wire = socket();
    const seen: WatchChatPoll[] = [];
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
            : String(url).endsWith("/polls")
              ? { data: kickPoll([0, 0], 300) }
              : { id: 9, chatroom: { id: 44 } },
        ),
      socketFactory: () => wire,
      signal: new AbortController().signal,
      randomUuid: () => "client",
      target: { platform: "kick", channelId: "9", channelName: "streamer" },
      onClose: () => undefined,
      onOpen: () => undefined,
      onError: () => undefined,
      onMessage: () => undefined,
      onPoll: (next) => seen.push(next),
    });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    vi.setSystemTime(now);
    wire.onmessage?.({
      data: JSON.stringify({ event: "pusher:connection_established" }),
    });
    wire.onmessage?.({
      data: JSON.stringify({
        event: "pusher_internal:subscription_succeeded",
        channel: "chatrooms.44.v2",
      }),
    });
    wire.onmessage?.({
      data: JSON.stringify({
        event: "App\\Events\\PollUpdateEvent",
        channel: "chatrooms.44.v2",
        data: JSON.stringify(kickPoll([1, 3])),
      }),
    });
    close();
    expect(seen).toEqual([
      {
        ...poll,
        options: poll.options.map((option) => ({ ...option, votes: 0 })),
        endsAt: now + 300_000,
        resultsUntil: now + 600_000,
      },
      poll,
    ]);
  });

  it("expands to the vote shares and marks the winner once voting ends", async () => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(() => root.render(createElement(ChatPollCard, { poll })));
    expect(container.textContent).toContain("What next?");
    expect(container.textContent).not.toContain("75%");
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="chat-poll"] button')
        ?.click(),
    );
    expect(container.textContent).toContain("25%");
    expect(container.textContent).toContain("75%");
    expect(container.textContent).not.toContain("chat.winner2");
    await act(() =>
      root.render(
        createElement(ChatPollCard, { poll: { ...poll, endsAt: now - 1 } }),
      ),
    );
    expect(container.textContent).toContain("chat.ended");
    expect(container.textContent).toContain("chat.winner2");
    await act(async () =>
      container
        .querySelector<HTMLElement>('[data-testid="chat-poll-dismiss"]')
        ?.click(),
    );
    expect(container.textContent).toBe("");
    await act(async () => root.unmount());
  });
});
