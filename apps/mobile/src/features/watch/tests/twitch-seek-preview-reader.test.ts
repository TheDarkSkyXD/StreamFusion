import { describe, expect, it, vi } from "vitest";

import { createTwitchSeekPreviewReader } from "../adapters/twitch/twitch-seek-preview-reader";
import type { WatchTarget } from "../capabilities/watch";

const manifestUrl =
  "https://d2.cloudfront.net/abc_caedrel_1/storyboards/2966646927-info.json";
const video: WatchTarget = {
  channelId: "92038375",
  channelName: "caedrel",
  platform: "twitch",
  media: {
    durationSeconds: 52480,
    id: "2966646927",
    kind: "video",
    title: "VOD",
  },
};
const board = [
  {
    count: 2,
    width: 220,
    rows: 10,
    images: ["2966646927-high-0.jpg"],
    interval: 263,
    quality: "high",
    cols: 5,
    height: 124,
  },
];

function fetchWith(previewUrl: unknown, manifest: unknown = board) {
  return vi.fn(async (url: string | URL | Request) =>
    String(url) === "https://gql.twitch.tv/gql"
      ? Response.json({ data: { video: { seekPreviewsURL: previewUrl } } })
      : String(url) === manifestUrl
        ? Response.json(manifest)
        : new Response(null, { status: 404 }),
  );
}

const read = (fetch: typeof globalThis.fetch, target: WatchTarget = video) =>
  createTwitchSeekPreviewReader({ fetch }).read({
    signal: new AbortController().signal,
    target,
  });

describe("Twitch seek preview reader", () => {
  it("loads the storyboard of a Twitch video", async () => {
    const fetch = fetchWith(manifestUrl);
    await expect(read(fetch)).resolves.toMatchObject({
      count: 2,
      sheets: [
        "https://d2.cloudfront.net/abc_caedrel_1/storyboards/2966646927-high-0.jpg",
      ],
    });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      query: 'query{video(id:"2966646927"){seekPreviewsURL}}',
    });
  });

  it("has no previews for clips, Kick, missing, or unpublished storyboards", async () => {
    await expect(
      read(fetchWith(manifestUrl), {
        ...video,
        media: { ...video.media!, kind: "clip" },
      }),
    ).resolves.toBeNull();
    await expect(
      read(fetchWith(manifestUrl), { ...video, platform: "kick" }),
    ).resolves.toBeNull();
    await expect(read(fetchWith(null))).resolves.toBeNull();
    await expect(read(fetchWith("http://insecure/x.json"))).resolves.toBeNull();
    await expect(
      read(fetchWith("https://d2.cloudfront.net/missing-info.json")),
    ).resolves.toBeNull();
  });
});
