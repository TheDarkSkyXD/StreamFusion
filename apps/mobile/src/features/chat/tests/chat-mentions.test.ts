import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CHAT_DISPLAY_PREFERENCES } from "@mobile/features/settings/domain/chat-display-preferences";

vi.mock("lucide-react-native", () => ({ MessageSquareReply: () => null }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("../components/chat-username", () => ({
  ChatUsername: ({ name }: { readonly name: string }) =>
    createElement("Text", null, name),
}));
vi.mock("@mobile/design/emote-image", () => ({
  MobileEmoteImage: ({ name }: { readonly name: string }) =>
    createElement("Image", { accessibilityLabel: name }),
}));

import type { WatchChatMessage } from "../capabilities/watch-chat";
import { ChatMessageRow } from "../components/chat-message-row";
import {
  completeMention,
  mentionRange,
  mentionSuggestions,
  mentionsUser,
} from "../domain/chat-mentions";
import { createChatInteractions } from "../domain/chat-interactions";

const message = (
  id: string,
  username: string,
  text = "hi",
): WatchChatMessage => ({
  id,
  username,
  displayName: username.toUpperCase(),
  text,
  badges: [],
});

describe("chat mentions", () => {
  it("matches the viewer's @name as a whole word in any case", () => {
    expect(mentionsUser("hey @Ada_1 look", "ada_1")).toBe(true);
    expect(mentionsUser("@ada", "Ada")).toBe(true);
    expect(mentionsUser("@ada_12 hi", "ada_1")).toBe(false);
    expect(mentionsUser("mail@ada.dev", "ada")).toBe(false);
    expect(mentionsUser("ada without at", "ada")).toBe(false);
    expect(mentionsUser("@ada", undefined)).toBe(false);
  });

  it("finds the @word under the cursor", () => {
    expect(mentionRange("hi @ad", 6)).toEqual({
      start: 3,
      end: 6,
      query: "ad",
    });
    expect(mentionRange("hi @ad there", 5)).toEqual({
      start: 3,
      end: 6,
      query: "a",
    });
    expect(mentionRange("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(mentionRange("mail@ad", 7)).toBeNull();
    expect(mentionRange("hi ad", 5)).toBeNull();
  });

  it("suggests recent chatters, prefix matches first, without the viewer", () => {
    const messages = [
      message("1", "badam"),
      message("2", "adam"),
      message("3", "viewer"),
      message("4", "badam"),
      message("5", "zed"),
    ];
    expect(
      mentionSuggestions(messages, "ad", "Viewer").map((user) => user.username),
    ).toEqual(["adam", "badam"]);
    expect(
      mentionSuggestions(messages, "", "viewer").map((user) => user.username),
    ).toEqual(["zed", "badam", "adam"]);
  });

  it("replaces the @word with the chosen name and a trailing space", () => {
    const range = mentionRange("hi @ad there", 6);
    expect(range && completeMention("hi @ad there", range, "adam")).toEqual({
      text: "hi @adam there",
      cursor: 9,
    });
    const tail = mentionRange("hi @ad", 6);
    expect(tail && completeMention("hi @ad", tail, "adam")).toEqual({
      text: "hi @adam ",
      cursor: 9,
    });
  });

  it("frames a message that mentions the viewer", () => {
    const row = (text: string) =>
      renderToStaticMarkup(
        createElement(ChatMessageRow, {
          message: message("m1", "bob", text),
          platform: "twitch",
          emotes: [],
          preferences: DEFAULT_CHAT_DISPLAY_PREFERENCES,
          viewerUsername: "ada",
          onSelect: () => undefined,
        }),
      );
    expect(row("hey @Ada")).toContain("chat.mention");
    expect(row("hey there")).not.toContain("chat.mention");
  });

  it("exposes the signed-in username once chat access is ready", async () => {
    const interactions = createChatInteractions(
      {
        access: async () => ({
          allowed: true,
          detail: "Chatting as Ada.",
          username: "ada",
        }),
        subscribe: () => () => undefined,
        send: async () => ({ kind: "sent", messageId: "m" }),
        userAction: async () => ({ kind: "completed" }),
        role: async () => "viewer" as const,
        run: async () => ({ kind: "completed" as const }),
      },
      { read: async () => ({ emotes: [], failures: [] }) },
    );
    interactions.attach(
      { channelId: "1", channelName: "room", platform: "twitch" },
      false,
    );
    await vi.waitFor(() =>
      expect(interactions.snapshot().viewerUsername).toBe("ada"),
    );
    interactions.dispose();
  });
});
