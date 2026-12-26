import type { Platform } from "@streamfusion/core/platform";

import type {
  ChatCommandRole,
  ChatProviderAction,
  ChatSettingsPatch,
} from "../capabilities/chat-interactions";

export type ChatSlashEffect =
  | { readonly kind: "help"; readonly query: string }
  | { readonly kind: "notice"; readonly message: string }
  | { readonly kind: "send"; readonly text: string }
  | {
      readonly kind: "provider";
      readonly action: ChatProviderAction;
      readonly scopes: readonly string[];
    };

export type ChatSlashCommand = {
  readonly platform: Platform;
  readonly name: string;
  readonly usage: string;
  readonly description: string;
  readonly roles: readonly ChatCommandRole[];
  readonly compile: (args: string, role: ChatCommandRole) => ChatSlashEffect;
};

export type CompiledSlashCommand =
  | { readonly kind: "command"; readonly effect: ChatSlashEffect }
  | { readonly kind: "error"; readonly detail: string };

class SlashCommandError extends Error {}

const everyone = ["viewer", "moderator", "broadcaster"] as const;
const moderators = ["moderator", "broadcaster"] as const;
const broadcaster = ["broadcaster"] as const;

function words(args: string): string[] {
  return args.trim() ? args.trim().split(/\s+/) : [];
}

function username(
  args: string,
  command: string,
): { readonly login: string; readonly rest: string } {
  const [raw, ...rest] = words(args);
  const login = raw?.replace(/^@+/, "");
  if (!login) throw new SlashCommandError(`/${command} needs a username`);
  if (!/^[a-zA-Z0-9_]{1,25}$/.test(login))
    throw new SlashCommandError(`/${command} needs a valid username`);
  return { login, rest: rest.join(" ") };
}

function message(args: string, command: string, maximum = 500): string {
  const text = args.trim();
  if (!text) throw new SlashCommandError(`/${command} needs a message`);
  if (text.length > maximum)
    throw new SlashCommandError(
      `/${command} message must be ${maximum} characters or fewer`,
    );
  return text;
}

function noArguments(args: string, command: string): void {
  if (args.trim())
    throw new SlashCommandError(`/${command} does not accept arguments`);
}

function reason(text: string, command: string, maximum = 500): string {
  if (text.length > maximum)
    throw new SlashCommandError(
      `/${command} reason must be ${maximum} characters or fewer`,
    );
  return text;
}

function seconds(
  raw: string | undefined,
  options: {
    readonly command: string;
    readonly fallback: number;
    readonly minimum: number;
    readonly maximum: number;
  },
): number {
  const value = raw ?? String(options.fallback);
  const parsed = Number(value);
  if (
    !/^\d+$/.test(value) ||
    parsed < options.minimum ||
    parsed > options.maximum
  )
    throw new SlashCommandError(
      `/${options.command} duration must be between ${options.minimum} and ${options.maximum} seconds`,
    );
  return parsed;
}

function oneDuration(args: string, command: string): string | undefined {
  const [duration, extra] = words(args);
  if (extra) throw new SlashCommandError(`/${command} accepts one duration`);
  return duration;
}

function followerMinutes(raw: string | undefined): number {
  if (!raw) return 0;
  const match = /^(\d+)(m|h|d|w|mo)?$/i.exec(raw);
  if (!match)
    throw new SlashCommandError(
      "/followers duration must use minutes, hours, days, weeks, or months",
    );
  const unit = match[2]?.toLowerCase() ?? "m";
  const minutes =
    Number(match[1]) *
    ({ m: 1, h: 60, d: 1_440, w: 10_080, mo: 43_200 }[unit] ?? 1);
  if (minutes > 129_600)
    throw new SlashCommandError(
      "/followers duration must be between 0 and 129600 minutes",
    );
  return minutes;
}

const TWITCH_COLORS: Readonly<Record<string, string>> = {
  blue: "blue",
  blueviolet: "blue_violet",
  cadetblue: "cadet_blue",
  chocolate: "chocolate",
  coral: "coral",
  dodgerblue: "dodger_blue",
  firebrick: "firebrick",
  goldenrod: "golden_rod",
  green: "green",
  hotpink: "hot_pink",
  orangered: "orange_red",
  red: "red",
  seagreen: "sea_green",
  springgreen: "spring_green",
  yellowgreen: "yellow_green",
};

function twitchColor(args: string): string {
  const color = message(args, "color", 32);
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toUpperCase();
  const named = TWITCH_COLORS[color.toLowerCase().replace(/[_-]/g, "")];
  if (!named)
    throw new SlashCommandError(
      "/color needs a supported Twitch color or six-digit hex value",
    );
  return named;
}

const COMMERCIAL_LENGTHS = [30, 60, 90, 120, 150, 180] as const;

function commercialLength(args: string): (typeof COMMERCIAL_LENGTHS)[number] {
  const [raw = "30", extra] = words(args);
  const length = COMMERCIAL_LENGTHS.find((value) => String(value) === raw);
  if (extra || length === undefined)
    throw new SlashCommandError(
      "/commercial length must be 30, 60, 90, 120, 150, or 180 seconds",
    );
  return length;
}

function kickToggle(
  args: string,
  command: string,
): { readonly rest: readonly string[] } {
  const [mode, ...rest] = words(args);
  if (mode?.toLowerCase() !== "on" && mode?.toLowerCase() !== "off")
    throw new SlashCommandError(`/${command} needs “on” or “off”`);
  return { rest };
}

function kickTimeoutSeconds(raw: string | undefined): number {
  const value = Number(raw);
  if (
    !raw ||
    !/^\d+$/.test(raw) ||
    value < 60 ||
    value > 604_800 ||
    value % 60 !== 0
  )
    throw new SlashCommandError(
      "/timeout seconds must be a multiple of 60 between 60 and 604800",
    );
  return value;
}

const notice = (text: string): ChatSlashEffect => ({
  kind: "notice",
  message: text,
});

type CommandSpec = Omit<ChatSlashCommand, "platform" | "compile"> & {
  readonly scopes?: readonly string[];
  readonly compile: (
    args: string,
    role: ChatCommandRole,
  ) => ChatSlashEffect | ChatProviderAction;
};

function isEffect(
  value: ChatSlashEffect | ChatProviderAction,
): value is ChatSlashEffect {
  return (
    value.kind === "help" ||
    value.kind === "notice" ||
    value.kind === "send" ||
    value.kind === "provider"
  );
}

function define(
  platform: Platform,
  specs: readonly CommandSpec[],
): readonly ChatSlashCommand[] {
  return specs.map(({ scopes = [], compile, ...spec }) => ({
    ...spec,
    platform,
    compile: (args, role) => {
      const result = compile(args, role);
      return isEffect(result)
        ? result
        : { kind: "provider", action: result, scopes };
    },
  }));
}

const help: CommandSpec = {
  name: "help",
  usage: "/help [command]",
  description: "Show the commands available to you",
  roles: everyone,
  compile: (args) => ({ kind: "help", query: args.trim().toLowerCase() }),
};

const bans = ["moderator:manage:banned_users"];
const settings = ["moderator:manage:chat_settings"];

function chatSetting(
  name: string,
  description: string,
  patch: ChatSettingsPatch,
): CommandSpec {
  return {
    name,
    usage: `/${name}`,
    description,
    roles: moderators,
    scopes: settings,
    compile: (args) => {
      noArguments(args, name);
      return { kind: "chat-settings", settings: patch };
    },
  };
}

function twitchNotice(
  name: string,
  usage: string,
  description: string,
  roles: readonly ChatCommandRole[],
  text: string,
  check: (args: string) => void = (args) => noArguments(args, name),
): CommandSpec {
  return {
    name,
    usage,
    description,
    roles,
    compile: (args) => {
      check(args);
      return notice(text);
    },
  };
}

const TWITCH_COMMANDS = define("twitch", [
  help,
  {
    name: "mods",
    usage: "/mods",
    description: "Show this channel's moderators on Twitch",
    roles: everyone,
    compile: (args) => {
      noArguments(args, "mods");
      return { kind: "members", list: "moderators" };
    },
  },
  {
    name: "vips",
    usage: "/vips",
    description: "Show this channel's VIPs on Twitch",
    roles: everyone,
    compile: (args) => {
      noArguments(args, "vips");
      return { kind: "members", list: "vips" };
    },
  },
  {
    name: "color",
    usage: "/color [color]",
    description: "Change your Twitch username color",
    roles: everyone,
    scopes: ["user:manage:chat_color"],
    compile: (args) => ({ kind: "color", color: twitchColor(args) }),
  },
  {
    name: "w",
    usage: "/w [username] [message]",
    description: "Whisper another Twitch user",
    roles: everyone,
    scopes: ["user:manage:whispers"],
    compile: (args) => {
      const target = username(args, "w");
      return {
        kind: "whisper",
        login: target.login,
        message: message(target.rest, "w"),
      };
    },
  },
  ...(["block", "unblock"] as const).map((name): CommandSpec => ({
    name,
    usage: `/${name} [username]`,
    description: `${name === "block" ? "Block" : "Unblock"} a Twitch user`,
    roles: everyone,
    scopes: ["user:manage:blocked_users"],
    compile: (args) => ({ kind: name, login: username(args, name).login }),
  })),
  twitchNotice(
    "gift",
    "/gift [quantity]",
    "Show gift subscription availability",
    everyone,
    "Twitch handles gift purchases in its secure subscription flow.",
    (args) => {
      const [quantity, extra] = words(args);
      if (
        extra ||
        (quantity !== undefined &&
          (!/^\d+$/.test(quantity) ||
            Number(quantity) < 1 ||
            Number(quantity) > 100))
      )
        throw new SlashCommandError("/gift quantity must be between 1 and 100");
    },
  ),
  twitchNotice(
    "vote",
    "/vote",
    "Show poll voting availability",
    everyone,
    "Twitch does not provide third-party apps an API for casting poll votes.",
  ),
  {
    name: "timeout",
    usage: "/timeout [username] [seconds] [reason]",
    description: "Temporarily timeout a user",
    roles: moderators,
    scopes: bans,
    compile: (args) => {
      const target = username(args, "timeout");
      const [duration, ...why] = words(target.rest);
      return {
        kind: "timeout",
        login: target.login,
        seconds: seconds(duration, {
          command: "timeout",
          fallback: 600,
          minimum: 1,
          maximum: 1_209_600,
        }),
        reason: reason(why.join(" "), "timeout"),
      };
    },
  },
  {
    name: "ban",
    usage: "/ban [username] [reason]",
    description: "Permanently ban a user",
    roles: moderators,
    scopes: bans,
    compile: (args) => {
      const target = username(args, "ban");
      return {
        kind: "ban",
        login: target.login,
        reason: reason(target.rest, "ban"),
      };
    },
  },
  {
    name: "unban",
    usage: "/unban [username]",
    description: "Remove a channel ban or timeout",
    roles: moderators,
    scopes: bans,
    compile: (args) => ({
      kind: "unban",
      login: username(args, "unban").login,
    }),
  },
  {
    name: "clear",
    usage: "/clear",
    description: "Clear the channel's chat history",
    roles: moderators,
    scopes: ["moderator:manage:chat_messages"],
    compile: (args) => {
      noArguments(args, "clear");
      return { kind: "clear" };
    },
  },
  {
    name: "followers",
    usage: "/followers [30m|2h|2d|1w|3mo]",
    description: "Enable followers-only mode",
    roles: moderators,
    scopes: settings,
    compile: (args) => ({
      kind: "chat-settings",
      settings: {
        followersOnly: true,
        followerMinutes: followerMinutes(oneDuration(args, "followers")),
      },
    }),
  },
  chatSetting("followersoff", "Disable followers-only mode", {
    followersOnly: false,
  }),
  {
    name: "slow",
    usage: "/slow [seconds]",
    description: "Enable slow mode",
    roles: moderators,
    scopes: settings,
    compile: (args) => ({
      kind: "chat-settings",
      settings: {
        slowMode: true,
        slowSeconds: seconds(oneDuration(args, "slow"), {
          command: "slow",
          fallback: 30,
          minimum: 3,
          maximum: 120,
        }),
      },
    }),
  },
  chatSetting("slowoff", "Disable slow mode", { slowMode: false }),
  chatSetting("subscribers", "Enable subscribers-only mode", {
    subscribersOnly: true,
  }),
  chatSetting("subscribersoff", "Disable subscribers-only mode", {
    subscribersOnly: false,
  }),
  chatSetting("emoteonly", "Enable emote-only mode", { emoteOnly: true }),
  chatSetting("emoteonlyoff", "Disable emote-only mode", { emoteOnly: false }),
  chatSetting("uniquechat", "Require unique chat messages", {
    uniqueChat: true,
  }),
  chatSetting("uniquechatoff", "Disable unique chat mode", {
    uniqueChat: false,
  }),
  {
    name: "pin",
    usage: "/pin [message]",
    description: "Send and pin a chat message",
    roles: moderators,
    scopes: ["user:write:chat", "moderator:manage:chat_messages"],
    compile: (args) => ({ kind: "pin", message: message(args, "pin") }),
  },
  {
    name: "announce",
    usage: "/announce [message]",
    description: "Send a highlighted announcement",
    roles: moderators,
    scopes: ["moderator:manage:announcements"],
    compile: (args) => ({
      kind: "announce",
      message: message(args, "announce"),
    }),
  },
  {
    name: "shoutout",
    usage: "/shoutout [username]",
    description: "Shout out another channel",
    roles: moderators,
    scopes: ["moderator:manage:shoutouts"],
    compile: (args) => ({
      kind: "shoutout",
      login: username(args, "shoutout").login,
    }),
  },
  ...(
    [
      ["monitor", "ACTIVE_MONITORING"],
      ["restrict", "RESTRICTED"],
    ] as const
  ).map(([name, status]): CommandSpec => ({
    name,
    usage: `/${name} [username]`,
    description: `Set a user's ${name} status`,
    roles: moderators,
    scopes: ["moderator:manage:suspicious_users"],
    compile: (args) => ({
      kind: "suspicious",
      login: username(args, name).login,
      status,
    }),
  })),
  ...(["unmonitor", "unrestrict"] as const).map((name) =>
    twitchNotice(
      name,
      `/${name} [username]`,
      "Remove a user's suspicious-user treatment",
      moderators,
      "Twitch's public removal endpoint clears either suspicious-user treatment, so StreamFusion does not run this command from chat.",
      (args) => void username(args, name),
    ),
  ),
  twitchNotice(
    "user",
    "/user [username]",
    "Show Twitch user-card availability",
    moderators,
    "Twitch keeps the complete viewer card and moderation history in its own UI.",
    (args) => void username(args, "user"),
  ),
  twitchNotice(
    "requests",
    "/requests",
    "Show Channel Points request availability",
    moderators,
    "Twitch exposes the native Channel Points request command in its own chat.",
  ),
  ...(
    [
      ["poll", "polls"],
      ["endpoll", "polls"],
      ["deletepoll", "polls"],
      ["prediction", "predictions"],
    ] as const
  ).map(([name, section]): CommandSpec => ({
    name,
    usage: `/${name}`,
    description: `Open ${section} management in StreamFusion`,
    roles: moderators,
    compile: (args, role) => {
      noArguments(args, name);
      return notice(
        role === "broadcaster"
          ? `Open Polls and predictions in the player settings menu to manage ${section}.`
          : `Twitch's public ${section} mutations require the broadcaster's token, so StreamFusion does not run this moderator command from chat.`,
      );
    },
  })),
  ...(
    [
      ["mod", "moderators", "add", "Add a channel moderator"],
      ["unmod", "moderators", "remove", "Remove a channel moderator"],
      ["vip", "vips", "add", "Add a channel VIP"],
      ["unvip", "vips", "remove", "Remove a channel VIP"],
    ] as const
  ).map(([name, group, operation, description]): CommandSpec => ({
    name,
    usage: `/${name} [username]`,
    description,
    roles: broadcaster,
    scopes: [
      group === "moderators"
        ? "channel:manage:moderators"
        : "channel:manage:vips",
    ],
    compile: (args) => ({
      kind: "membership",
      group,
      operation,
      login: username(args, name).login,
    }),
  })),
  twitchNotice(
    "rules",
    "/rules",
    "Show this channel's chat rules",
    broadcaster,
    "Twitch does not expose channel rules through its public API.",
  ),
  twitchNotice(
    "sharedchat",
    "/sharedchat",
    "Show Shared Chat management availability",
    broadcaster,
    "Twitch exposes Shared Chat setup only in its own Stream Manager.",
  ),
  {
    name: "commercial",
    usage: "/commercial [30|60|90|120|150|180]",
    description: "Run a commercial break",
    roles: broadcaster,
    scopes: ["channel:edit:commercial"],
    compile: (args) => ({ kind: "commercial", length: commercialLength(args) }),
  },
  twitchNotice(
    "goal",
    "/goal",
    "Show creator goal management availability",
    broadcaster,
    "Twitch does not provide a public API for changing creator goals.",
  ),
  {
    name: "raid",
    usage: "/raid [channel]",
    description: "Start a raid",
    roles: broadcaster,
    scopes: ["channel:manage:raids"],
    compile: (args) => ({ kind: "raid", login: username(args, "raid").login }),
  },
  {
    name: "unraid",
    usage: "/unraid",
    description: "Cancel a pending raid",
    roles: broadcaster,
    scopes: ["channel:manage:raids"],
    compile: (args) => {
      noArguments(args, "unraid");
      return { kind: "unraid" };
    },
  },
  {
    name: "marker",
    usage: "/marker [description]",
    description: "Create a stream marker",
    roles: broadcaster,
    scopes: ["channel:manage:broadcast"],
    compile: (args) => {
      const description = args.trim();
      if (description.length > 140)
        throw new SlashCommandError(
          "/marker description must be 140 characters or fewer",
        );
      return { kind: "marker", description };
    },
  },
]);

function kickNotice(
  name: string,
  usage: string,
  description: string,
  roles: readonly ChatCommandRole[],
  text: string,
  check: (args: string) => void,
): CommandSpec {
  return {
    name,
    usage,
    description,
    roles,
    compile: (args) => {
      check(args);
      return notice(text);
    },
  };
}

function kickUser(name: string) {
  return (args: string) => noArguments(username(args, name).rest, name);
}

function kickOnOff(name: string) {
  return (args: string) => {
    if (kickToggle(args, name).rest.length > 0)
      throw new SlashCommandError(`/${name} accepts only “on” or “off”`);
  };
}

const kickBans = ["moderation:ban"];

const KICK_COMMANDS = define("kick", [
  help,
  {
    name: "me",
    usage: "/me [message]",
    description: "Send an action message",
    roles: everyone,
    compile: (args) => ({ kind: "send", text: `*${message(args, "me")}*` }),
  },
  {
    name: "ban",
    usage: "/ban [username] [reason]",
    description: "Permanently ban a user",
    roles: moderators,
    scopes: kickBans,
    compile: (args) => {
      const target = username(args, "ban");
      return {
        kind: "ban",
        login: target.login,
        reason: reason(target.rest, "ban", 100),
      };
    },
  },
  {
    name: "unban",
    usage: "/unban [username]",
    description: "Remove a channel ban or timeout",
    roles: moderators,
    scopes: kickBans,
    compile: (args) => {
      const target = username(args, "unban");
      noArguments(target.rest, "unban");
      return { kind: "unban", login: target.login };
    },
  },
  {
    name: "timeout",
    usage: "/timeout [username] [seconds] [reason]",
    description: "Temporarily prevent a user from chatting",
    roles: moderators,
    scopes: kickBans,
    compile: (args) => {
      const target = username(args, "timeout");
      const [duration, ...why] = words(target.rest);
      return {
        kind: "timeout",
        login: target.login,
        seconds: kickTimeoutSeconds(duration),
        reason: reason(why.join(" "), "timeout", 100),
      };
    },
  },
  kickNotice(
    "clear",
    "/clear",
    "Clear all current chat messages",
    moderators,
    "Kick does not provide third-party apps a clear-all chat operation.",
    (args) => noArguments(args, "clear"),
  ),
  ...(
    [
      ["mod", "Give a user the Moderator role"],
      ["unmod", "Remove a user's Moderator role"],
    ] as const
  ).map(([name, description]) =>
    kickNotice(
      name,
      `/${name} [username]`,
      description,
      broadcaster,
      "Kick does not provide third-party apps a Moderator role mutation.",
      kickUser(name),
    ),
  ),
  kickNotice(
    "user",
    "/user [username]",
    "Show Kick user information availability",
    moderators,
    "Kick exposes the moderation user card only in its first-party channel chat.",
    kickUser("user"),
  ),
  kickNotice(
    "slow",
    "/slow [on|off] [seconds]",
    "Enable or disable slow mode",
    moderators,
    "Kick exposes slow-mode controls only in its first-party channel chat.",
    (args) => {
      const [mode] = words(args);
      const { rest } = kickToggle(args, "slow");
      if (mode?.toLowerCase() === "off") {
        if (rest.length > 0)
          throw new SlashCommandError("/slow off does not accept arguments");
        return;
      }
      const [value] = rest;
      if (
        rest.length !== 1 ||
        !value ||
        !/^\d+$/.test(value) ||
        Number(value) < 1
      )
        throw new SlashCommandError(
          "/slow on needs a positive whole number of seconds",
        );
    },
  ),
  ...(
    [
      ["followonly", "followers-only"],
      ["emoteonly", "emote-only"],
    ] as const
  ).map(([name, mode]) =>
    kickNotice(
      name,
      `/${name} [on|off]`,
      `Enable or disable ${mode} mode`,
      moderators,
      `Kick exposes ${mode} controls only in its first-party channel chat.`,
      kickOnOff(name),
    ),
  ),
  kickNotice(
    "subonly",
    "/subonly [on|off]",
    "Enable or disable subscribers-only mode",
    broadcaster,
    "Kick exposes subscribers-only controls only in its first-party channel chat.",
    kickOnOff("subonly"),
  ),
  kickNotice(
    "title",
    "/title [new title]",
    "Set the current stream title",
    moderators,
    "Kick only documents programmatic title changes for the channel owner's token.",
    (args) => void message(args, "title"),
  ),
  kickNotice(
    "category",
    "/category",
    "Show stream category controls availability",
    moderators,
    "Kick's category command uses a first-party interactive selector.",
    (args) => noArguments(args, "category"),
  ),
  kickNotice(
    "raid",
    "/raid",
    "Show Kick raid controls availability",
    broadcaster,
    "Kick does not provide third-party apps a raid operation.",
    (args) => noArguments(args, "raid"),
  ),
  ...(
    [
      ["og", "Give a user the OG badge"],
      ["unog", "Remove a user's OG badge"],
      ["vip", "Give a user the VIP badge"],
      ["unvip", "Remove a user's VIP badge"],
    ] as const
  ).map(([name, description]) =>
    kickNotice(
      name,
      `/${name} [username]`,
      description,
      broadcaster,
      "Kick does not provide third-party apps an OG or VIP role mutation.",
      kickUser(name),
    ),
  ),
  ...(
    [
      ["poll", "Open poll creation"],
      ["polldelete", "Delete the active poll"],
      ["prediction", "Open prediction creation or management"],
    ] as const
  ).map(([name, description]) =>
    kickNotice(
      name,
      `/${name}`,
      description,
      moderators,
      "Kick exposes this engagement workflow only in its own chat UI.",
      (args) => noArguments(args, name),
    ),
  ),
]);

export function slashCommandsFor(
  platform: Platform,
  role: ChatCommandRole,
): readonly ChatSlashCommand[] {
  return (platform === "twitch" ? TWITCH_COMMANDS : KICK_COMMANDS).filter(
    (command) => command.roles.includes(role),
  );
}

/** Commands matching the first word while it is still being typed. */
export function slashCommandSuggestions(
  text: string,
  commands: readonly ChatSlashCommand[],
): readonly ChatSlashCommand[] {
  if (!text.startsWith("/") || /\s/.test(text)) return [];
  const prefix = text.slice(1).toLowerCase();
  return commands.filter((command) => command.name.startsWith(prefix));
}

/** Null for a plain message; otherwise the command's effect or why it cannot run. */
export function compileSlashCommand(
  text: string,
  commands: readonly ChatSlashCommand[],
  role: ChatCommandRole,
): CompiledSlashCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return null;
  const [token = "", ...args] = trimmed.slice(1).split(/\s+/);
  const command = commands.find((item) => item.name === token.toLowerCase());
  if (!command)
    return {
      kind: "error",
      detail: `Unknown or unavailable command: /${token}`,
    };
  try {
    return { kind: "command", effect: command.compile(args.join(" "), role) };
  } catch (error) {
    if (error instanceof SlashCommandError)
      return { kind: "error", detail: error.message };
    throw error;
  }
}

export function slashCommandHelp(
  query: string,
  commands: readonly ChatSlashCommand[],
): string {
  if (!query)
    return `Commands: ${commands.map((command) => `/${command.name}`).join(", ")}`;
  const command = commands.find((item) => item.name === query);
  return command
    ? `${command.usage}: ${command.description}`
    : `No help is available for /${query}`;
}
