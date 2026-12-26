import { describe, expect, it } from "vitest";

import {
  mapKickPublicChannel,
  mapKickPublicLive,
  mapKickPublicStreams,
} from "../adapters/kick/kick-public-catalog";

const thumbnail = {
  src: "https://web.kick.com/api/v1/channels/1286990/thumbnail.jpeg?height=720",
};

describe("Kick public live metadata", () => {
  it.each([
    ["2026-12-25 21:49:17", "2026-12-25T21:49:17.000Z"],
    ["2026-12-25T21:49:17Z", "2026-12-25T21:49:17.000Z"],
  ])("reads a list stream start time of %s as UTC", (startTime, expected) => {
    const [stream] = mapKickPublicStreams([
      {
        channel: { id: 1286990, slug: "chessbrah", user: {} },
        id: 145708357,
        start_time: startTime,
        thumbnail,
      },
    ]);
    expect(stream?.startedAt).toBe(expected);
  });

  it("starts a channel's live stream at its start time and shows Kick's channel thumbnail", () => {
    const payload = {
      id: 1286990,
      livestream: {
        channel_id: 1286990,
        id: 145717021,
        is_live: true,
        start_time: "2026-12-25 21:49:17",
        thumbnail: null,
      },
      slug: "chessbrah",
      user: { username: "chessbrah" },
    };
    const channel = mapKickPublicChannel(payload);
    if (channel === null) throw new Error("channel did not map");
    const live = mapKickPublicLive(payload, channel);
    expect(live?.startedAt).toBe("2026-12-25T21:49:17.000Z");
    expect(live?.thumbnailUrl).toBe(thumbnail.src);
  });
});
