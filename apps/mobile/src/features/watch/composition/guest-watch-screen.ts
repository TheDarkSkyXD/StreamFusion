import type { AdBlockSession } from "@mobile/features/ad-blocking/capabilities/ad-blocking";
import type { TwitchPlaylistProxySession } from "@mobile/features/ad-blocking/capabilities/twitch-playlist-proxy";
import type { SettingsSession } from "@mobile/features/settings/capabilities/settings";
import { playbackSessionPolicy } from "@mobile/features/settings/domain/settings-view";
import type { WatchHistoryRepository } from "@mobile/features/media-library/capabilities/watch-history";
import type { DiscoverySession } from "@mobile/features/discovery/capabilities/platform-reads";
import type { LiveStreamCatalog } from "@mobile/features/discovery/capabilities/live-stream-catalog";
import { createEffectiveCapabilityPolicyReader } from "@mobile/features/installation-policy/domain/effective-capability-policy-reader";
import type { VerifiedPolicyStore } from "@mobile/features/installation-policy/capabilities/installation-policy";
import type { AndroidPlaybackContractPort } from "@mobile/features/native-contracts/capabilities/android-capability-contracts";

import { createAndroidFocusedPlaybackPort } from "../adapters/android/android-focused-playback";
import { AndroidMedia3PlayerSurface } from "../adapters/android/android-media3-player-surface";
import { createDiscoveryWatchInspectionReader } from "../adapters/discovery-watch-inspection-reader";
import { createMemoryPlaybackProtection } from "../adapters/focused-playback-protection";
import { createNativeOrientationController } from "../adapters/native-orientation-controller";
import { createKickLivePlaybackSource } from "../adapters/kick/kick-live-playback-source";
import { createKickClipPlaybackSource } from "../adapters/kick/kick-clip-playback-source";
import { createKickVideoPlaybackSource } from "../adapters/kick/kick-vod-playback-source";
import { createPlaybackCompatibilityPolicy } from "../adapters/playback-compatibility-policy";
import { createTwitchClipPlaybackSource } from "../adapters/twitch/twitch-clip-playback-source";
import { createTwitchClipSourceReader } from "../adapters/twitch/twitch-clip-source-reader";
import { createTwitchLivePlaybackSource } from "../adapters/twitch/twitch-live-playback-source";
import { createTwitchSeekPreviewReader } from "../adapters/twitch/twitch-seek-preview-reader";
import { createTwitchVodPlaybackSource } from "../adapters/twitch/twitch-vod-playback-source";
import { createWatchChatSession } from "@mobile/features/chat/adapters/create-watch-chat-session";
import type { WatchChatSession } from "@mobile/features/chat/capabilities/watch-chat";
import type { ChatInteractions } from "@mobile/features/chat/capabilities/chat-interactions";
import type { ChatPresentation } from "@mobile/features/chat/capabilities/chat-presentation";
import type { WatchScreenRuntime } from "../components/watch-screen";
import type { WatchSessionIdSource } from "../capabilities/watch";
import { setWatchOrientationController } from "../domain/watch-fullscreen-orientation";
import { createWatchRuntime } from "./watch-runtime";

export function createGuestWatchScreen(input: {
  readonly chat?: WatchChatSession;
  readonly chatInteractions?: ChatInteractions;
  readonly chatPresentation?: ChatPresentation;
  readonly discovery: DiscoverySession;
  readonly fetch: typeof globalThis.fetch;
  readonly filtering?: AdBlockSession;
  readonly history: WatchHistoryRepository;
  readonly kickLiveCatalog?: LiveStreamCatalog;
  readonly nowEpochMs?: () => number;
  readonly playback: AndroidPlaybackContractPort;
  readonly playbackSettings?: SettingsSession;
  readonly playlistProxy?: TwitchPlaylistProxySession;
  readonly policyStore: VerifiedPolicyStore;
  readonly sessionIds: WatchSessionIdSource;
}): WatchScreenRuntime {
  setWatchOrientationController(createNativeOrientationController());
  const filtering = input.filtering;
  const playbackSettings = input.playbackSettings;
  const playlistProxy = input.playlistProxy;
  const useNativeMedia3 = input.playback.readiness().kind === "ready";
  const focusedPlayback = createAndroidFocusedPlaybackPort(input.playback);
  const PlayerSurface = AndroidMedia3PlayerSurface;
  return {
    ...(filtering === undefined ? {} : { adblock: filtering }),
    ...(playlistProxy === undefined ? {} : { playlistProxy }),
    chat:
      input.chat ??
      createWatchChatSession({
        fetch: input.fetch,
        randomUuid: () => input.sessionIds.create(),
      }),
    ...(input.chatInteractions === undefined
      ? {}
      : { chatInteractions: input.chatInteractions }),
    ...(input.chatPresentation === undefined
      ? {}
      : { chatPresentation: input.chatPresentation }),
    history: input.history,
    PlayerSurface,
    nativePlayback: useNativeMedia3,
    runtime: createWatchRuntime({
      ...(filtering === undefined ? {} : { filtering }),
      ...(playbackSettings === undefined
        ? {}
        : {
            playbackSettings: {
              snapshot: () =>
                playbackSessionPolicy(playbackSettings.snapshot()),
            },
          }),
      ...(playlistProxy === undefined ? {} : { playlistProxy }),
      clipSources: createTwitchClipSourceReader({ fetch: input.fetch }),
      inspection: createDiscoveryWatchInspectionReader(input.discovery),
      playback: focusedPlayback,
      policy: createPlaybackCompatibilityPolicy(
        createEffectiveCapabilityPolicyReader({
          nowEpochMs: input.nowEpochMs ?? Date.now,
          store: input.policyStore,
        }),
      ),
      protection: createMemoryPlaybackProtection(),
      sessionIds: input.sessionIds,
      seekPreviews: createTwitchSeekPreviewReader({ fetch: input.fetch }),
      recorded: {
        kickClip: createKickClipPlaybackSource({ fetch: input.fetch }),
        kickVideo: createKickVideoPlaybackSource({ fetch: input.fetch }),
        twitchClip: createTwitchClipPlaybackSource({ fetch: input.fetch }),
        twitchVideo: createTwitchVodPlaybackSource({ fetch: input.fetch }),
      },
      sources: {
        kick: createKickLivePlaybackSource({
          fetch: input.fetch,
          ...(input.kickLiveCatalog === undefined
            ? {}
            : { liveCatalog: input.kickLiveCatalog }),
        }),
        twitch: createTwitchLivePlaybackSource({ fetch: input.fetch }),
      },
    }),
  };
}
