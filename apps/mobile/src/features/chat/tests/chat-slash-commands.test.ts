import { describe, expect, it } from "vitest";

import {
  compileSlashCommand,
  slashCommandHelp,
  slashCommandsFor,
  slashCommandSuggestions,
} from "../domain/chat-slash-commands";

const names = (
  platform: "twitch" | "kick",
  role: Parameters<typeof slashCommandsFor>[1],
) => slashCommandsFor(platform, role).map((command) => command.name);

describe("chat slash commands", () => {
  it("offers each role only the commands it can run", () => {
    expect(names("twitch", "viewer")).toContain("color");
    expect(names("twitch", "viewer")).not.toContain("ban");
    expect(names("twitch", "moderator")).toContain("ban");
    expect(names("twitch", "moderator")).not.toContain("raid");
    expect(names("twitch", "broadcaster")).toEqual(
      expect.arrayContaining(["ban", "raid", "commercial"]),
    );
    expect(names("kick", "viewer")).toEqual(["help", "me"]);
    expect(names("kick", "moderator")).toEqual(
      expect.arrayContaining(["ban", "unban", "timeout"]),
    );
  });

  it("suggests commands while the first word is typed", () => {
    const commands = slashCommandsFor("twitch", "moderator");
    expect(
      slashCommandSuggestions("/ti", commands).map((command) => command.name),
    ).toEqual(["timeout"]);
    expect(slashCommandSuggestions("/timeout bob", commands)).toEqual([]);
    expect(slashCommandSuggestions("hello", commands)).toEqual([]);
  });

  it.each([
    [
      "/timeout @Bob 30 spam links",
      {
        kind: "provider",
        action: {
          kind: "timeout",
          login: "Bob",
          seconds: 30,
          reason: "spam links",
        },
        scopes: ["moderator:manage:banned_users"],
      },
    ],
    [
      "/timeout bob",
      {
        kind: "provider",
        action: { kind: "timeout", login: "bob", seconds: 600, reason: "" },
        scopes: ["moderator:manage:banned_users"],
      },
    ],
    [
      "/followers 2h",
      {
        kind: "provider",
        action: {
          kind: "chat-settings",
          settings: { followersOnly: true, followerMinutes: 120 },
        },
        scopes: ["moderator:manage:chat_settings"],
      },
    ],
    [
      "/slow",
      {
        kind: "provider",
        action: {
          kind: "chat-settings",
          settings: { slowMode: true, slowSeconds: 30 },
        },
        scopes: ["moderator:manage:chat_settings"],
      },
    ],
    [
      "/vote",
      {
        kind: "notice",
        message:
          "Twitch does not provide third-party apps an API for casting poll votes.",
      },
    ],
  ])("compiles %s for a Twitch moderator", (text, effect) => {
    expect(
      compileSlashCommand(
        text,
        slashCommandsFor("twitch", "moderator"),
        "moderator",
      ),
    ).toEqual({ kind: "command", effect });
  });

  it("rejects bad arguments with the command's own message", () => {
    const commands = slashCommandsFor("twitch", "broadcaster");
    expect(compileSlashCommand("/ban", commands, "broadcaster")).toEqual({
      kind: "error",
      detail: "/ban needs a username",
    });
    expect(compileSlashCommand("/slow 2", commands, "broadcaster")).toEqual({
      kind: "error",
      detail: "/slow duration must be between 3 and 120 seconds",
    });
    expect(
      compileSlashCommand("/commercial 45", commands, "broadcaster"),
    ).toEqual({
      kind: "error",
      detail: "/commercial length must be 30, 60, 90, 120, 150, or 180 seconds",
    });
  });

  it("refuses unknown commands and leaves plain messages alone", () => {
    const commands = slashCommandsFor("twitch", "viewer");
    expect(compileSlashCommand("/ban bob", commands, "viewer")).toEqual({
      kind: "error",
      detail: "Unknown or unavailable command: /ban",
    });
    expect(compileSlashCommand("hello /ban", commands, "viewer")).toBeNull();
  });

  it("runs Kick commands with Kick's rules", () => {
    const commands = slashCommandsFor("kick", "moderator");
    expect(compileSlashCommand("/me waves", commands, "moderator")).toEqual({
      kind: "command",
      effect: { kind: "send", text: "*waves*" },
    });
    expect(
      compileSlashCommand("/timeout bob 120", commands, "moderator"),
    ).toEqual({
      kind: "command",
      effect: {
        kind: "provider",
        action: { kind: "timeout", login: "bob", seconds: 120, reason: "" },
        scopes: ["moderation:ban"],
      },
    });
    expect(
      compileSlashCommand("/timeout bob 90", commands, "moderator"),
    ).toEqual({
      kind: "error",
      detail: "/timeout seconds must be a multiple of 60 between 60 and 604800",
    });
  });

  it("explains one command or lists them all", () => {
    const commands = slashCommandsFor("kick", "viewer");
    expect(slashCommandHelp("me", commands)).toBe(
      "/me [message]: Send an action message",
    );
    expect(slashCommandHelp("", commands)).toBe("Commands: /help, /me");
    expect(slashCommandHelp("ban", commands)).toBe(
      "No help is available for /ban",
    );
  });
});
