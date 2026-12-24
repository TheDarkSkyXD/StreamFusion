import { describe, expect, it } from "vitest";

import { raidSourceForChannel } from "@/features/playback/domain/raid-source";

const ahapulco = { id: "12421929", kickUserId: "12421929", kickChannelId: "11659219" };

describe("raidSourceForChannel", () => {
  it("listens for Kick raids on the channel record id, not the broadcaster user id", () => {
    expect(raidSourceForChannel("kick", ahapulco, "ahapulco")).toEqual({
      platform: "kick",
      channelId: "11659219",
      channelSlug: "ahapulco",
    });
  });

  it("has no Kick raid source until the channel record id is known", () => {
    const { kickChannelId: _unknown, ...withoutChannelId } = ahapulco;
    expect(raidSourceForChannel("kick", withoutChannelId, "ahapulco")).toBeNull();
  });

  it("listens for Twitch raids on the channel id", () => {
    expect(raidSourceForChannel("twitch", { id: "31239503" }, "esl_csgo")).toEqual({
      platform: "twitch",
      channelId: "31239503",
      channelSlug: "esl_csgo",
    });
  });
});
