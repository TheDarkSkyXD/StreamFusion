import { describe, expect, it, vi } from "vitest";

import { createTwitchClipSourceReader } from "../adapters/twitch/twitch-clip-source-reader";
import type { WatchTarget } from "../capabilities/watch";

const clip: WatchTarget = {
  channelId: "92038375",
  channelName: "caedrel",
  platform: "twitch",
  media: {
    durationSeconds: 50,
    id: "CautiousWealthyLemurPeteZaroll-QJ-dzZRsL-55Hq2T",
    kind: "clip",
    title: "built diff",
  },
};

function fetchWith(payload: unknown) {
  return vi.fn(async () => Response.json(payload));
}

const read = (fetch: typeof globalThis.fetch, target: WatchTarget = clip) =>
  createTwitchClipSourceReader({ fetch }).read({
    signal: new AbortController().signal,
    target,
  });

describe("Twitch clip source reader", () => {
  it("opens the clip's video at the clipped moment", async () => {
    const fetch = fetchWith({
      data: {
        clip: {
          video: { id: "2961991314", lengthSeconds: 26400, title: "Full VOD" },
          videoOffsetSeconds: 13592,
        },
      },
    });
    await expect(read(fetch)).resolves.toEqual({
      channelId: "92038375",
      channelName: "caedrel",
      platform: "twitch",
      media: {
        durationSeconds: 26400,
        id: "2961991314",
        kind: "video",
        resumePositionSeconds: 13592,
        title: "Full VOD",
      },
    });
    expect(
      JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).variables,
    ).toEqual({ slug: clip.media?.id });
  });

  it("has no source for videos, Kick, or clips whose video is gone", async () => {
    const found = {
      data: {
        clip: {
          video: { id: "1", lengthSeconds: 10, title: "VOD" },
          videoOffsetSeconds: 2,
        },
      },
    };
    await expect(
      read(fetchWith(found), {
        ...clip,
        media: { ...clip.media!, kind: "video" },
      }),
    ).resolves.toBeNull();
    await expect(
      read(fetchWith(found), { ...clip, platform: "kick" }),
    ).resolves.toBeNull();
    await expect(
      read(
        fetchWith({ data: { clip: { video: null, videoOffsetSeconds: 2 } } }),
      ),
    ).resolves.toBeNull();
    await expect(read(fetchWith({ data: { clip: null } }))).resolves.toBeNull();
  });
});
