import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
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

import { ChatMessageRow } from "../components/chat-message-row";
import { applyWatchChatModeration } from "../domain/apply-watch-chat-moderation";
import {
  appendWatchChatMessage,
  parseKickChatFrame,
  parseTwitchPrivmsg,
} from "../domain/watch-chat-messages";

describe("incoming chat replies", () => {
  it("reads the Twitch reply parent from IRC tags and unescapes its body", () => {
    const message = parseTwitchPrivmsg(
      "@display-name=Ada;id=m2;reply-parent-display-name=Bob;reply-parent-msg-body=nice\\sclip\\:\\swow;reply-parent-msg-id=m1;reply-parent-user-id=7;reply-parent-user-login=bob :ada!ada@ada.tmi.twitch.tv PRIVMSG #room :@Bob agreed",
    );
    expect(message?.replyTo).toEqual({
      parentMessageId: "m1",
      parentUserId: "7",
      parentUsername: "bob",
      parentDisplayName: "Bob",
      parentMessageBody: "nice clip; wow",
    });
  });

  it("leaves ordinary Twitch messages without a reply parent", () => {
    const message = parseTwitchPrivmsg(
      "@display-name=Ada;id=m3 :ada!ada@ada.tmi.twitch.tv PRIVMSG #room :hello",
    );
    expect(message).not.toHaveProperty("replyTo");
  });

  it("never reads tags from the message body", () => {
    const message = parseTwitchPrivmsg(
      "@display-name=Ada;id=m4 :ada!ada@ada.tmi.twitch.tv PRIVMSG #room :x ;reply-parent-msg-id=m1;reply-parent-msg-body=fake",
    );
    expect(message).not.toHaveProperty("replyTo");
  });

  it("drops the quoted text when moderation removes the parent", () => {
    const reply = (id: string, parentMessageId: string) => ({
      id,
      text: "agreed",
      displayName: "Ada",
      badges: [],
      replyTo: {
        parentMessageId,
        parentUserId: "7",
        parentUsername: "bob",
        parentDisplayName: "Bob",
        parentMessageBody: "removed text",
      },
    });
    const parent = {
      id: "m1",
      text: "removed text",
      displayName: "Bob",
      username: "bob",
      userId: "7",
      badges: [],
    };
    const deleted = applyWatchChatModeration([parent, reply("m2", "m1")], {
      kind: "delete",
      messageId: "m1",
      at: 1,
    });
    expect(deleted[1]?.replyTo?.parentMessageBody).toBe("");
    const banned = applyWatchChatModeration([reply("m3", "gone")], {
      kind: "clear-user",
      userId: "7",
      at: 1,
    });
    expect(banned[0]?.replyTo?.parentMessageBody).toBe("");
    const late = appendWatchChatMessage(deleted, reply("m5", "m1"));
    expect(late.at(-1)?.replyTo?.parentMessageBody).toBe("");
  });

  it("reads the Kick reply parent from message metadata", () => {
    const message = parseKickChatFrame({
      id: "k2",
      content: "agreed",
      type: "reply",
      sender: { id: 5, slug: "ada", username: "Ada", identity: {} },
      metadata: {
        original_sender: { id: 8, username: "Bob" },
        original_message: { id: "k1", content: "nice clip" },
      },
    });
    expect(message?.replyTo).toEqual({
      parentMessageId: "k1",
      parentUserId: "8",
      parentUsername: "Bob",
      parentDisplayName: "Bob",
      parentMessageBody: "nice clip",
    });
  });

  it("shows who and what a message replies to above the message", () => {
    const html = renderToStaticMarkup(
      createElement(ChatMessageRow, {
        message: {
          id: "m2",
          text: "@Bob agreed",
          displayName: "Ada",
          username: "ada",
          badges: [],
          replyTo: {
            parentMessageId: "m1",
            parentUserId: "7",
            parentUsername: "bob",
            parentDisplayName: "Bob",
            parentMessageBody: "nice clip",
          },
        },
        platform: "twitch",
        emotes: [],
        preferences: DEFAULT_CHAT_DISPLAY_PREFERENCES,
        onSelect: () => undefined,
      }),
    );
    const preview = new JSDOM(html).window.document.querySelector(
      '[testid="watch-chat-reply-m2"]',
    );
    expect(preview?.textContent).toBe("chat.replyingTo @Bob: nice clip");
  });
});
