import type { SeekPreviewReader } from "../../capabilities/watch";
import { parseTwitchStoryboards } from "../../domain/seek-preview";

const TWITCH_GQL_URL = "https://gql.twitch.tv/gql";
const TWITCH_CLIENT_ID = "kd1unb4b3q4t58fwlpcbzcbnm76a8fp";
const VIDEO_ID = /^\d{1,20}$/u;

/** Twitch storyboards are optional: any failure leaves the scrubber without previews. */
export function createTwitchSeekPreviewReader(input: {
  readonly fetch: typeof globalThis.fetch;
}): SeekPreviewReader {
  return {
    async read({ signal, target }) {
      const id = target.media?.kind === "video" ? target.media.id : "";
      if (target.platform !== "twitch" || !VIDEO_ID.test(id)) return null;
      try {
        const response = await input.fetch(TWITCH_GQL_URL, {
          body: JSON.stringify({
            query: `query{video(id:"${id}"){seekPreviewsURL}}`,
          }),
          headers: {
            "Client-Id": TWITCH_CLIENT_ID,
            "Content-Type": "application/json",
          },
          method: "POST",
          signal,
        });
        if (!response.ok) return null;
        const manifestUrl = previewUrl(await response.json());
        if (manifestUrl === null) return null;
        const manifest = await input.fetch(manifestUrl, { signal });
        if (!manifest.ok) return null;
        return parseTwitchStoryboards(await manifest.json(), manifestUrl);
      } catch {
        return null;
      }
    },
  };
}

function previewUrl(body: unknown): string | null {
  const url = (body as { data?: { video?: { seekPreviewsURL?: unknown } } })
    ?.data?.video?.seekPreviewsURL;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}
