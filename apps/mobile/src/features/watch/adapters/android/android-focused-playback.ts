import type {
  AndroidNativeFailure,
  AndroidNativeOperationResult,
  AndroidPlaybackContractPort,
  PlaybackQualityCatalog,
  PlaybackSessionState,
} from "@mobile/features/native-contracts/capabilities/android-capability-contracts";

import type {
  FocusedPlaybackControlResult,
  FocusedPlaybackFailure,
  FocusedPlaybackPort,
  FocusedPlaybackQualityResult,
  FocusedPictureInPictureResult,
} from "../../capabilities/watch";

export function createAndroidFocusedPlaybackPort(
  contract: AndroidPlaybackContractPort,
): FocusedPlaybackPort {
  return {
    async recoverSource(input) {
      const result = await contract.recoverSource?.({
        interruptionId: input.interruptionId,
        sessionId: input.sessionId,
        sourceUri: input.sourceUri,
        requestHeaders: input.requestHeaders,
        ...(input.filtering === undefined
          ? {}
          : { filtering: input.filtering }),
        ...(input.protection === undefined
          ? {}
          : {
              protection: {
                kind: "twitch-widevine" as const,
                channelName: input.protection.authorization.channelName,
              },
            }),
      });
      if (!result) {
        return {
          kind: "unavailable",
          failure: {
            code: "OPERATION_UNSUPPORTED",
            detail: "Playback recovery is unavailable in this host.",
          },
        };
      }
      return result.kind === "completed"
        ? { kind: "applied", session: result.value }
        : { kind: "unavailable", failure: mapFailure(result.failure) };
    },
    async readPlaybackObservation(sessionId) {
      const result = await contract.readPlaybackObservation?.(sessionId);
      if (!result)
        return {
          kind: "unavailable",
          failure: {
            code: "OPERATION_UNSUPPORTED",
            detail: "Playback observations are unavailable.",
          },
        };
      return result.kind === "completed"
        ? { kind: "observed", observation: result.value }
        : { kind: "unavailable", failure: mapFailure(result.failure) };
    },
    async setPlaybackSpeed(sessionId, speed) {
      const result = await contract.setPlaybackSpeed?.(sessionId, speed);
      if (!result)
        return {
          kind: "unavailable",
          failure: {
            code: "OPERATION_UNSUPPORTED",
            detail: "Playback speed is unavailable.",
          },
        };
      return result.kind === "completed"
        ? { kind: "observed", observation: result.value }
        : { kind: "unavailable", failure: mapFailure(result.failure) };
    },
    async start(input) {
      const result = await contract.startFocusedSession({
        ...(input.sourceRecovery === undefined
          ? {}
          : { sourceRecovery: input.sourceRecovery }),
        ...(input.muted === undefined ? {} : { muted: input.muted }),
        ...(input.allowHevc === undefined
          ? {}
          : { allowHevc: input.allowHevc }),
        ...(input.buffer === undefined ? {} : { buffer: input.buffer }),
        ...(input.filtering === undefined
          ? {}
          : { filtering: input.filtering }),
        requestHeaders: input.requestHeaders,
        ...(input.protection === undefined
          ? {}
          : {
              protection: {
                kind: "twitch-widevine" as const,
                channelName: input.protection.authorization.channelName,
              },
            }),
        sessionId: input.sessionId,
        sourceUri: input.sourceUri,
        ...(input.startPositionMs === undefined
          ? {}
          : { startPositionMs: input.startPositionMs }),
      });
      if (result.kind === "completed") {
        return { kind: "started", session: result.value };
      }
      return { failure: mapFailure(result.failure), kind: "unavailable" };
    },
    async end(sessionId) {
      const result = await contract.endFocusedSession(sessionId);
      if (result.kind === "completed") {
        return result.value.kind === "missing"
          ? { kind: "missing", sessionId }
          : { kind: "ended", sessionId };
      }
      return { failure: mapFailure(result.failure), kind: "unavailable" };
    },
    enterPictureInPicture: async (sessionId) =>
      mapPictureInPicture(await contract.enterPictureInPicture(sessionId)),
    listQualities: async (sessionId) =>
      mapQuality(sessionId, await contract.listQualities(sessionId)),
    setMuted: async (sessionId, muted) =>
      mapControl(sessionId, await contract.setMuted(sessionId, muted)),
    setPlaying: async (sessionId, playing) =>
      mapControl(sessionId, await contract.setPlaying(sessionId, playing)),
    setQuality: async (sessionId, quality) =>
      mapQuality(sessionId, await contract.setQuality(sessionId, quality)),
    seekTo: async (sessionId, positionMs) =>
      mapControl(sessionId, await contract.seekTo(sessionId, positionMs)),
    setVolume: async (sessionId, volume) =>
      mapControl(sessionId, await contract.setVolume(sessionId, volume)),
    subscribe(listener) {
      return contract.subscribe(listener);
    },
  };
}

function mapControl(
  _sessionId: string,
  result: AndroidNativeOperationResult<PlaybackSessionState>,
): FocusedPlaybackControlResult {
  if (result.kind === "completed") {
    return { kind: "applied", session: result.value };
  }
  if (result.kind === "unsupported") {
    return { failure: mapFailure(result.failure), kind: "unavailable" };
  }
  return { failure: mapFailure(result.failure), kind: "unavailable" };
}

function mapQuality(
  sessionId: string,
  result: AndroidNativeOperationResult<PlaybackQualityCatalog>,
): FocusedPlaybackQualityResult {
  if (result.kind === "completed") {
    return { catalog: result.value, kind: "listed" };
  }
  return { failure: mapFailure(result.failure), kind: "unavailable" };
}

function mapPictureInPicture(
  result: AndroidNativeOperationResult<PlaybackSessionState>,
): FocusedPictureInPictureResult {
  if (result.kind === "completed") {
    return { kind: "entered", session: result.value };
  }
  if (result.kind === "unsupported") {
    return { failure: mapFailure(result.failure), kind: "unsupported" };
  }
  return { failure: mapFailure(result.failure), kind: "unavailable" };
}

function mapFailure(failure: AndroidNativeFailure): FocusedPlaybackFailure {
  if (failure.code === "NATIVE_BINDING_UNAVAILABLE") {
    return { code: "BINDING_UNAVAILABLE", detail: failure.diagnostic };
  }
  if (failure.code === "NATIVE_CONTRACT_VERSION_UNSUPPORTED") {
    return { code: "CONTRACT_UNSUPPORTED", detail: failure.diagnostic };
  }
  if (failure.code === "NATIVE_OPERATION_UNSUPPORTED") {
    return { code: "OPERATION_UNSUPPORTED", detail: failure.diagnostic };
  }
  if (failure.code === "NATIVE_INVOCATION_FAILED") {
    return { code: "INVOCATION_FAILED", detail: failure.diagnostic };
  }
  return { code: "RESULT_INVALID", detail: failure.diagnostic };
}
