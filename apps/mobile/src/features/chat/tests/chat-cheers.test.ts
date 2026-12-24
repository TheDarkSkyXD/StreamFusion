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
import { parseTwitchPrivmsg } from "../domain/watch-chat-messages";

const privmsg = (tags: string) =>
  parseTwitchPrivmsg(
    `@id=m1;${tags} :ada!ada@ada.tmi.twitch.tv PRIVMSG #room :Cheer100 nice`,
  );

const row = (message: Partial<WatchChatMessage>) =>
  renderToStaticMarkup(
    createElement(ChatMessageRow, {
      message: {
        id: "m1",
        username: "ada",
        displayName: "Ada",
        text: "Cheer100 nice",
        badges: [],
        ...message,
      },
      platform: "twitch",
      emotes: [],
      preferences: DEFAULT_CHAT_DISPLAY_PREFERENCES,
      onSelect: () => undefined,
    }),
  );

describe("chat cheers and highlighted messages", () => {
  it("reads bits and paid highlights from Twitch tags", () => {
    expect(privmsg("bits=100")).toMatchObject({ bits: 100 });
    expect(privmsg("msg-id=highlighted-message")).toMatchObject({
      highlighted: true,
    });
    const plain = privmsg("bits=0;msg-id=other");
    expect(plain?.bits).toBeUndefined();
    expect(plain?.highlighted).toBeUndefined();
  });

  it("labels a cheer with its bits ahead of other highlights", () => {
    const cheer = row({ bits: 100, highlighted: true, firstMessage: true });
    expect(cheer).toContain("watch-chat-cheer-m1");
    expect(cheer).toContain("chat.cheer · 100 chat.bits");
    expect(cheer).not.toContain("chat.highlightedMessage");
    expect(cheer).not.toContain("settings.firstMessageFromANewChatter");
  });

  it("labels a paid highlighted message", () => {
    const highlighted = row({ highlighted: true });
    expect(highlighted).toContain("chat.highlightedMessage");
    expect(highlighted).not.toContain("watch-chat-cheer-m1");
    expect(row({})).not.toContain("chat.highlightedMessage");
  });
});
