import type { PlaybackFiltering } from "@mobile/features/ad-blocking/capabilities/ad-blocking";
import type { TwitchPlaylistProxyPreferences } from "@mobile/features/ad-blocking/capabilities/twitch-playlist-proxy";
import type { PlaybackSessionPolicy } from "@mobile/features/settings/capabilities/settings";
import type {
  ClipSourceReader,
  FocusedPlaybackPort,
  FocusedPlaybackProtectionPort,
  LivePlaybackSources,
  PlaybackCompatibilityPolicy,
  RecordedPlaybackSources,
  SeekPreviewReader,
  WatchInspectionReader,
  WatchRuntime,
  WatchSessionIdSource,
} from "../capabilities/watch";
import { createFocusedWatchSession } from "../domain/focused-watch-session";
import { resolveWatchSource } from "../domain/watch-source-resolution";

export function createWatchRuntime(input: {
  readonly clipSources?: ClipSourceReader;
  readonly filtering?: PlaybackFiltering;
  readonly inspection: WatchInspectionReader;
  readonly playback: FocusedPlaybackPort;
  readonly playbackSettings?: { snapshot(): PlaybackSessionPolicy };
  readonly playlistProxy?: {
    snapshot(): Promise<TwitchPlaylistProxyPreferences>;
  };
  readonly policy: PlaybackCompatibilityPolicy;
  readonly protection: FocusedPlaybackProtectionPort;
  readonly recorded?: RecordedPlaybackSources;
  readonly seekPreviews?: SeekPreviewReader;
  readonly sessionIds: WatchSessionIdSource;
  readonly sources: LivePlaybackSources;
}): WatchRuntime {
  return {
    ...(input.clipSources === undefined
      ? {}
      : { clipSources: input.clipSources }),
    inspection: input.inspection,
    ...(input.seekPreviews === undefined
      ? {}
      : { seekPreviews: input.seekPreviews }),
    resolveSource: (target, signal) =>
      resolveWatchSource(input.sources, input.recorded, target, signal),
    session: createFocusedWatchSession(input),
  };
}
