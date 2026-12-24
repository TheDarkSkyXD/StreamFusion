import type { ClipSourceReader, WatchTarget } from "../../capabilities/watch";

const TWITCH_GQL_URL = "https://gql.twitch.tv/gql";
const TWITCH_CLIENT_ID = "kd1unb4b3q4t58fwlpcbzcbnm76a8fp";
const CLIP_SOURCE_QUERY =
  "query ClipSource($slug: ID!) { clip(slug: $slug) { videoOffsetSeconds video { id title lengthSeconds } } }";

/** A clip's video is optional: deleted or unpublished videos leave the clip without the link. */
export function createTwitchClipSourceReader(input: {
  readonly fetch: typeof globalThis.fetch;
}): ClipSourceReader {
  return {
    async read({ signal, target }) {
      const slug = target.media?.kind === "clip" ? target.media.id : "";
      if (target.platform !== "twitch" || slug === "") return null;
      try {
        const response = await input.fetch(TWITCH_GQL_URL, {
          body: JSON.stringify({
            query: CLIP_SOURCE_QUERY,
            variables: { slug },
          }),
          headers: {
            "Client-Id": TWITCH_CLIENT_ID,
            "Content-Type": "application/json",
          },
          method: "POST",
          signal,
        });
        if (!response.ok) return null;
        return sourceVideo(await response.json(), target);
      } catch {
        return null;
      }
    },
  };
}

function sourceVideo(payload: unknown, clip: WatchTarget): WatchTarget | null {
  const data =
    isRecord(payload) && isRecord(payload.data) ? payload.data : null;
  const found = data && isRecord(data.clip) ? data.clip : null;
  const video = found && isRecord(found.video) ? found.video : null;
  if (
    video === null ||
    typeof video.id !== "string" ||
    video.id === "" ||
    typeof video.title !== "string" ||
    !isWholeSeconds(video.lengthSeconds)
  ) {
    return null;
  }
  const offset = found?.videoOffsetSeconds;
  return {
    channelId: clip.channelId,
    channelName: clip.channelName,
    platform: clip.platform,
    media: {
      durationSeconds: video.lengthSeconds,
      id: video.id,
      kind: "video",
      ...(isWholeSeconds(offset) && offset > 0
        ? { resumePositionSeconds: offset }
        : {}),
      title: video.title,
    },
  };
}

function isWholeSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
