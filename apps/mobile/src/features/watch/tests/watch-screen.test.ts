import {
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { WatchEmptyState, WatchScreen } from "../components/watch-screen";
import {
  streamTagLabels,
  WatchChannelCard,
} from "../components/watch-channel-card";
import { ChatPanel } from "@mobile/features/chat/components/chat-panel";
import type { WatchTarget } from "../capabilities/watch";

vi.mock("react-native", () => ({
  requireNativeComponent: () => "Image",
  Image: "Image",
  Pressable: "Pressable",
  Modal: "Modal",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  Platform: { OS: "android" },

  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  Text: "Text",
  TextInput: "TextInput",
  RefreshControl: "RefreshControl",
  ScrollView: "ScrollView",
  FlatList: (props: {
    data: readonly unknown[];
    renderItem: (entry: { item: unknown }) => ReactNode;
  }) =>
    createElement(
      "FlatList",
      props,
      ...props.data.map((item) => props.renderItem({ item })),
    ),
  View: "View",
}));

vi.mock("lucide-react-native", () => ({
  createLucideIcon: (name: string) => name,
  ChartNoAxesCombined: "ChartNoAxesCombined",
  ChevronLeft: "ChevronLeft",
  Gauge: "Gauge",
  Film: "Film",
  Radio: "Radio",
  SlidersHorizontal: "SlidersHorizontal",
  Vote: "Vote",
  ArrowLeft: "ArrowLeft",
  Settings2: "Settings2",
  Captions: "Captions",
  Download: "Download",
  Ellipsis: "Ellipsis",
  Smile: "Smile",
  ChevronRight: "ChevronRight",
  ChevronDown: "ChevronDown",
  UserRound: "UserRound",
  Heart: "Heart",
  Bell: "Bell",
  BellOff: "BellOff",
  Maximize: "Maximize",
  Minimize: "Minimize",
  Pause: "Pause",
  Play: "Play",
  RefreshCw: "RefreshCw",
  RotateCcw: "RotateCcw",
  RotateCw: "RotateCw",
  ShieldCheck: "ShieldCheck",
  Volume1: "Volume1",
  Volume2: "Volume2",
  VolumeX: "VolumeX",
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
}));

const i18nTest = vi.hoisted(() => ({
  t: (key: string, _options?: Record<string, unknown>) => key as string,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      i18nTest.t(key, options),
    i18n: { language: "en", resolvedLanguage: "en" },
  }),
  initReactI18next: { type: "3rdParty", init: () => undefined },
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    memo: <P>(component: (props: P) => ReactNode) => component,
    useEffect: () => undefined,
    useLayoutEffect: () => undefined,
    useMemo: (factory: () => unknown) => factory(),
    useCallback: (callback: unknown) => callback,
    useRef: (initial: unknown) => ({ current: initial }),
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) =>
      getSnapshot(),
    useState: <S>(initial: S | (() => S)) => {
      const value =
        typeof initial === "function" ? (initial as () => S)() : initial;
      return [value, () => undefined] as const;
    },
  };
});

type ElementProps = Readonly<{
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { readonly checked?: boolean };
  children?: unknown;
  disabled?: boolean;
  hitSlop?: number;
  onPress?: () => void;
  onRequestClose?: () => void;
  source?: { readonly uri?: string };
  style?: unknown;
  testID?: string;
}>;
type Element = ReactElement<ElementProps>;

function descendants(node: unknown): readonly Element[] {
  if (Array.isArray(node)) return node.flatMap((child) => descendants(child));
  if (!isValidElement<ElementProps>(node)) return [];
  const element: Element = node;
  const candidate = element.type as unknown;
  const component =
    typeof candidate === "function"
      ? (candidate as (props: ElementProps) => unknown)
      : null;
  if (component) return [element, ...descendants(component(element.props))];
  const children = element.props.children;
  const childNodes = Array.isArray(children) ? children : [children];
  return [element, ...childNodes.flatMap((child) => descendants(child))];
}

const target: WatchTarget = {
  channelId: "twitch-1",
  channelName: "live",
  platform: "twitch",
};

describe("watch screen", () => {
  it.each(
    (
      [
        {
          platform: "twitch",
          isPartner: false,
          isVerified: false,
          hasBadge: false,
        },
        {
          platform: "twitch",
          isPartner: false,
          isVerified: true,
          hasBadge: false,
        },
        {
          platform: "twitch",
          isPartner: true,
          isVerified: false,
          hasBadge: true,
        },
        {
          platform: "twitch",
          isPartner: true,
          isVerified: true,
          hasBadge: true,
        },
        {
          platform: "kick",
          isPartner: false,
          isVerified: false,
          hasBadge: false,
        },
        {
          platform: "kick",
          isPartner: false,
          isVerified: true,
          hasBadge: true,
        },
        {
          platform: "kick",
          isPartner: true,
          isVerified: false,
          hasBadge: true,
        },
        { platform: "kick", isPartner: true, isVerified: true, hasBadge: true },
      ] as const
    ).flatMap((entry) =>
      [false, true].map((expanded) => ({ ...entry, expanded })),
    ),
  )(
    "shows platform logos only for non-partners and preserves verification on $platform, expanded=$expanded, partner=$isPartner, verified=$isVerified",
    ({ platform, expanded, isPartner, isVerified, hasBadge }) => {
      const nodes = descendants(
        WatchChannelCard({
          info: {
            kind: "live",
            channel: {
              avatarUrl: "https://cdn.example/avatar.png",
              displayName: "Ada",
              id: "1",
              isLive: true,
              isPartner,
              isVerified,
              platform,
              username: "ada",
            },
            stream: {
              categoryId: "cat",
              categoryName: "Just Chatting",
              channelDisplayName: "Ada",
              channelId: "1",
              channelName: "ada",
              id: "live-1",
              isLive: true,
              platform,
              tags: [],
              thumbnailUrl: "https://cdn.example/stream.png",
              title: "Live now",
              viewerCount: 42,
            },
          },
          target: { ...target, platform },
          expanded,
          followed: false,
          followBusy: false,
        }),
      );
      const avatar = nodes.find(
        (node) =>
          node.type === "View" && node.props.testID === "watch-channel-avatar",
      );
      expect(avatar).toBeDefined();
      expect(Object.assign({}, ...[avatar?.props.style].flat())).toMatchObject({
        borderColor: platform === "twitch" ? "#9146ff" : "#53fc18",
        borderWidth: 2,
      });
      expect(
        descendants(avatar).find((node) => node.type === "Image")?.props.source,
      ).toEqual({ uri: "https://cdn.example/avatar.png" });
      const platformLabel = platform === "twitch" ? "Twitch" : "Kick";
      const platformLogo = nodes.find(
        (node) => node.props.accessibilityLabel === platformLabel,
      );
      expect(Boolean(platformLogo)).toBe(!isPartner);
      if (!isPartner) {
        expect(
          nodes.findIndex(
            (node) => node.props.accessibilityLabel === platformLabel,
          ),
        ).toBeGreaterThan(
          nodes.findIndex((node) => node.props.testID === "watch-target"),
        );
      }
      expect(
        nodes.some(
          (node) => node.props.testID === `verified-badge-${platform}`,
        ),
      ).toBe(hasBadge);
      expect(
        nodes.some(
          (node) =>
            node.props.accessibilityLabel === `Verified on ${platformLabel}`,
        ),
      ).toBe(hasBadge);
    },
  );

  it("shows all distinct stream tags with a readable language label", () => {
    expect(
      streamTagLabels("en", [
        "English",
        "DropsEnabled",
        "Music",
        "Gaming",
        "Cozy",
        "music",
      ]),
    ).toEqual(["English", "DropsEnabled", "Music", "Gaming", "Cozy"]);
  });

  it("keeps both actions available below the expanded details", () => {
    const card = descendants(
      WatchChannelCard({
        info: null,
        target,
        expanded: true,
        followed: false,
        followBusy: false,
        onFollow: () => undefined,
        onToggleLiveAlerts: () => undefined,
      }),
    );
    const row = card.find((node) => node.props.testID === "watch-card-actions");
    const actions = descendants(row).filter(
      (node) =>
        node.props.testID === "watch-follow" ||
        node.props.testID === "watch-live-alerts",
    );
    expect(actions).toHaveLength(2);
    expect(
      descendants(row).some(
        (node) => node.props.testID === "watch-open-channel",
      ),
    ).toBe(false);
  });
  beforeAll(async () => {
    const { bootstrapMobileI18n, i18n } = await import("@mobile/i18n");
    await bootstrapMobileI18n();
    i18nTest.t = (key: string, options?: Record<string, unknown>) =>
      i18n.t(key, options as never);
  });

  it("requires an explicit start and shows connecting guest chat", () => {
    const root = WatchScreen({
      toolSheet: { active: null, onChange: () => undefined },
      PlayerSurface: () => null,
      chat: {
        detail: "Connecting guest chat.",
        kind: "connecting",
      },
      inspection: null,
      onOpenRelated: () => undefined,
      onRetry: () => undefined,
      onSelectTab: () => undefined,
      playback: { kind: "ready", target },
      tab: "chat",
      target,
    });
    const nodes = descendants(root);
    expect(nodes.some((node) => node.props.testID === "watch-start")).toBe(
      false,
    );
    expect(nodes.some((node) => node.props.testID === "watch-player")).toBe(
      false,
    );
    expect(
      nodes.some((node) =>
        String(node.props.children).includes("Connecting guest chat"),
      ),
    ).toBe(true);
  });

  it("offers Start watching for a restored Watch route when automatic resume is off", () => {
    const root = WatchScreen({
      toolSheet: { active: null, onChange: () => undefined },
      PlayerSurface: () => null,
      chat: { detail: "Connecting guest chat.", kind: "connecting" },
      inspection: null,
      onOpenRelated: () => undefined,
      onRetry: () => undefined,
      onSelectTab: () => undefined,
      playback: { kind: "ready", target },
      manualStart: true,
      tab: "chat",
      target,
    });
    expect(
      descendants(root).some((node) => node.props.testID === "watch-start"),
    ).toBe(true);
  });

  it("renders live guest chat messages and retries a failed chat pane", () => {
    const retried: string[] = [];
    const liveNodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Guest chat is live. Sending stays locked.",
          kind: "live",
          messages: [
            {
              badges: [
                {
                  imageUrl: "https://example.test/mod.png",
                  setId: "moderator",
                  title: "Moderator",
                  version: "1",
                },
              ],
              color: "#FF7F50",
              displayName: "Ada",
              id: "msg-1",
              text: "hello",
              username: "ada",
            },
          ],
        },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "chat",
        target,
      }),
    );
    expect(
      liveNodes.some(
        (node) => node.props.testID === "watch-chat-message-msg-1",
      ),
    ).toBe(true);
    expect(
      liveNodes.some((node) => node.props.testID === "watch-chat-chrome-msg-1"),
    ).toBe(true);
    expect(
      liveNodes.some(
        (node) => node.props.testID === "watch-chat-badge-msg-1-moderator",
      ),
    ).toBe(true);
    const chrome = liveNodes.find(
      (node) => node.props.testID === "watch-chat-chrome-msg-1",
    );
    expect(chrome?.props.style).toMatchObject({
      alignItems: "center",
      flexDirection: "row",
    });
    const username = liveNodes.find(
      (node) => node.props.testID === "watch-chat-username-msg-1",
    );
    expect(username?.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fontSize: 16,
          lineHeight: 22,
        }),
        expect.objectContaining({
          includeFontPadding: false,
          transform: [{ translateY: -1 }],
        }),
        expect.objectContaining({ color: "#FF7F50", fontWeight: "500" }),
      ]),
    );
    const row = liveNodes.find(
      (node) => node.props.testID === "watch-chat-message-msg-1",
    );
    expect(row?.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          alignItems: "center",
          flexDirection: "row",
        }),
      ]),
    );
    expect(
      liveNodes.some(
        (node) =>
          typeof node.props.children === "string" &&
          node.props.children.includes("Ada"),
      ) ||
        liveNodes.some(
          (node) =>
            typeof node.props.children === "string" &&
            node.props.children.includes("hello"),
        ),
    ).toBe(true);
    const failedNodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Twitch chat closed before messages arrived.",
          kind: "failed",
          retry: "manual",
        },
        inspection: null,
        onChatRetry: () => {
          retried.push("chat");
        },
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "chat",
        target,
      }),
    );
    failedNodes
      .find((node) => node.props.testID === "watch-chat-retry")
      ?.props.onPress?.();
    expect(retried).toEqual(["chat"]);
  });

  it("renders icon transport chrome without verbose limitation copy", () => {
    const selected: string[] = [];
    const tapped: string[] = [];
    const playback = {
      integration: "twitch-gql-usher" as const,
      kind: "active" as const,
      phase: "playing" as const,
      policySequence: 1,
      protection: { kind: "normal" as const },
      session: { pictureInPictureEligible: true, sessionId: "watch:1" },
      target,
    };
    const root = WatchScreen({
      toolSheet: {
        active: null,
        onChange: (next) => selected.push(String(next)),
      },
      PlayerSurface: () => null,
      chat: {
        detail: "Connecting guest chat.",
        kind: "connecting",
      },
      inspection: null,
      onMute: () => undefined,
      onOpenRelated: () => undefined,
      onPlayerTap: () => tapped.push("video"),
      onPlayPause: () => undefined,
      onQualityPress: () => undefined,
      onRetry: () => undefined,
      onSelectTab: () => undefined,
      onToggleControls: () => undefined,
      onToggleFullscreen: () => undefined,
      peek: {
        adsDetected: false,
        kind: "active",
        muted: false,
        presentation: {
          pip: "unavailable",
          presentation: "watch",
          previous: null,
          snapRegion: "bottom-end",
        },
        quality: "auto",
        qualities: ["auto"],
        progress: { durationMs: 0, positionMs: 0, seekable: false },
        state: playback,
        volume: 1,
      },
      playback,
      tab: "info",
      target,
    });
    const nodes = descendants(root);
    const stage = nodes.find(
      (node) => node.props.testID === "watch-player-stage",
    );
    const stageNodes = descendants(stage);
    expect(
      stageNodes.some((node) => node.props.testID === "player-settings"),
    ).toBe(true);
    expect(
      stageNodes.some((node) => node.props.testID === "player-live-transport"),
    ).toBe(true);
    expect(
      stageNodes.some((node) => node.props.testID === "player-scrim"),
    ).toBe(true);
    expect(
      stageNodes.some((node) => node.props.testID === "player-fullscreen"),
    ).toBe(true);
    expect(stageNodes.some((node) => node.props.testID === "watch-tools")).toBe(
      false,
    );
    stageNodes
      .find((node) => node.props.testID === "player-settings")
      ?.props.onPress?.();
    expect(selected).toEqual(["settings"]);
    expect(tapped).toEqual([]);
    expect(nodes.some((node) => node.props.testID === "player-mute")).toBe(
      true,
    );
    expect(
      nodes.some((node) => node.props.testID === "player-live-badge"),
    ).toBe(true);
  });

  it.each(["live", "video", "clip"] as const)(
    "reserves seeking chrome for %s media",
    (kind) => {
      const currentTarget: WatchTarget =
        kind === "live"
          ? target
          : {
              ...target,
              media: {
                durationSeconds: 90,
                id: "recording-1",
                kind,
                title: "Recording",
              },
            };
      const playback = {
        integration: "twitch-gql-usher" as const,
        kind: "active" as const,
        phase: "playing" as const,
        policySequence: 1,
        protection: { kind: "normal" as const },
        session: { pictureInPictureEligible: true, sessionId: "watch:1" },
        target: currentTarget,
      };
      const nodes = descendants(
        WatchScreen({
          toolSheet: { active: null, onChange: () => undefined },
          PlayerSurface: () => null,
          chat: { detail: "Connecting guest chat.", kind: "connecting" },
          inspection: null,
          onMute: () => undefined,
          onOpenRelated: () => undefined,
          onPlayPause: () => undefined,
          onQualityPress: () => undefined,
          onRefresh: () => undefined,
          onRetry: () => undefined,
          onSeekBack: () => undefined,
          onSeekForward: () => undefined,
          onSeekTo: () => undefined,
          onSelectTab: () => undefined,
          onToggleControls: () => undefined,
          onToggleFullscreen: () => undefined,
          peek: {
            adsDetected: false,
            kind: "active",
            muted: false,
            presentation: {
              pip: "unavailable",
              presentation: "watch",
              previous: null,
              snapRegion: "bottom-end",
            },
            quality: "auto",
            qualities: ["auto"],
            progress: {
              durationMs: 90_000,
              positionMs: 12_000,
              seekable: true,
            },
            state: playback,
            volume: 1,
          },
          playback,
          tab: "info",
          target: currentTarget,
        }),
      );
      const has = (id: string) =>
        nodes.some((node) => node.props.testID === id);
      const recorded = kind !== "live";
      expect(has("player-recorded-transport")).toBe(recorded);
      expect(has("player-seek-back")).toBe(recorded);
      expect(has("player-seek-forward")).toBe(recorded);
      expect(has("player-scrubber")).toBe(recorded);
      expect(has("player-progress")).toBe(recorded);
      expect(has("player-live-badge")).toBe(!recorded);
      expect(has("player-refresh")).toBe(!recorded);
    },
  );

  it.each(["watch", "fullscreen"] as const)(
    "opens each available stage tool in %s without tapping the video",
    (presentation) => {
      const selected: string[] = [];
      const tapped: string[] = [];
      const playback = {
        integration: "twitch-gql-usher" as const,
        kind: "active" as const,
        phase: "playing" as const,
        policySequence: 1,
        protection: { kind: "normal" as const },
        session: { pictureInPictureEligible: true, sessionId: "watch:1" },
        target,
      };
      const nodes = descendants(
        WatchScreen({
          PlayerSurface: () => null,
          captions: {
            busy: false,
            cueText: "",
            eligibility: {
              kind: "eligible",
              label: "Captions",
              sessionId: "watch:1",
            },
            model: null,
            onInstall: () => undefined,
            onRemove: () => undefined,
            onStart: () => undefined,
            onStop: () => undefined,
            session: null,
            status: null,
          },
          chat: { detail: "Connecting guest chat.", kind: "connecting" },
          inspection: null,
          onMute: () => undefined,
          onOpenRelated: () => undefined,
          onPlayerTap: () => tapped.push("video"),
          onPlayPause: () => undefined,
          onQualityPress: () => undefined,
          onRetry: () => undefined,
          onSelectTab: () => undefined,
          onToggleControls: () => undefined,
          onToggleFullscreen: () => undefined,
          peek: {
            adsDetected: false,
            kind: "active",
            muted: false,
            presentation: {
              pip: "idle",
              presentation,
              previous: presentation === "fullscreen" ? "watch" : null,
              snapRegion: "bottom-end",
            },
            quality: "auto",
            qualities: ["auto"],
            progress: { durationMs: 0, positionMs: 0, seekable: false },
            state: playback,
            volume: 1,
          },
          playback,
          recording: {
            busy: false,
            eligibility: { kind: "hidden" },
            job: null,
            onCommand: () => undefined,
            onDelete: () => undefined,
            onExport: () => undefined,
            onOpenArtifact: () => undefined,
            onStart: () => undefined,
          },
          tab: "info",
          target,
          toolSheet: {
            active: null,
            onChange: (next) => selected.push(String(next)),
          },
        }),
      );
      const settings = nodes.find(
        (node) =>
          node.type === "Pressable" && node.props.testID === "player-settings",
      );
      settings?.props.onPress?.();
      expect(selected).toEqual(["settings"]);
      expect(
        nodes.some((node) => node.props.testID === "watch-tool-captions"),
      ).toBe(false);
      expect(
        nodes.some((node) => node.props.testID === "watch-tool-media"),
      ).toBe(false);
      expect(tapped).toEqual([]);
    },
  );

  it("navigates settings while keeping fullscreen on the player", () => {
    const selected: string[] = [];
    const pages: string[] = [];
    const actions: string[] = [];
    const playback = {
      integration: "twitch-gql-usher" as const,
      kind: "active" as const,
      phase: "playing" as const,
      policySequence: 1,
      protection: { kind: "normal" as const },
      session: { pictureInPictureEligible: true, sessionId: "watch:1" },
      target,
    };
    const props: Parameters<typeof WatchScreen>[0] = {
      PlayerSurface: () => null,
      chat: { detail: "Connecting guest chat.", kind: "connecting" },
      chrome: { showFullscreen: true, showQuality: true },
      captions: {
        busy: false,
        cueText: "",
        eligibility: {
          kind: "eligible",
          label: "Captions",
          sessionId: "watch:1",
        },
        model: null,
        onInstall: () => undefined,
        onRemove: () => undefined,
        onStart: () => undefined,
        onStop: () => undefined,
        session: null,
        status: null,
      },
      download: {
        busy: false,
        eligibility: { kind: "hidden" },
        job: null,
        onCommand: () => undefined,
        onDelete: () => undefined,
        onExport: () => undefined,
        onOpenArtifact: () => undefined,
        onStart: () => undefined,
      },
      inspection: null,
      onBack: () => selected.push("back"),
      onMute: () => undefined,
      onOpenRelated: () => undefined,
      onOpenEngagement: () => actions.push("engagement"),
      onPlayPause: () => undefined,
      onRefresh: () => actions.push("refresh"),
      onRetry: () => undefined,
      onSelectQuality: (quality) => selected.push(quality),
      onSelectTab: () => undefined,
      onToggleControls: () => undefined,
      onToggleFullscreen: () => selected.push("fullscreen"),
      peek: {
        adsDetected: false,
        kind: "active",
        muted: false,
        presentation: {
          pip: "idle",
          presentation: "watch",
          previous: null,
          snapRegion: "bottom-end",
        },
        quality: "720p",
        qualities: ["auto", "720p"],
        progress: { durationMs: 0, positionMs: 0, seekable: false },
        state: playback,
        volume: 1,
      },
      playback,
      playerTools: {},
      tab: "info",
      target,
      toolSheet: {
        active: "settings",
        onChange: (next) => pages.push(String(next)),
      },
    };
    const settings = descendants(WatchScreen(props));
    expect(
      settings.filter((node) => node.props.testID === "watch-tools-sheet-menu"),
    ).toHaveLength(1);
    expect(
      settings.find((node) => node.props.testID === "watch-tools-sheet-menu")
        ?.props.accessibilityLabel,
    ).toBe("Options");
    expect(
      settings.some((node) => node.props.testID === "player-volume-slider"),
    ).toBe(false);
    settings
      .find((node) => node.props.testID === "watch-settings-quality")
      ?.props.onPress?.();
    expect(pages).toEqual(["quality"]);
    for (const [id, page] of [
      ["watch-settings-captions", "captions"],
      ["watch-settings-media", "media"],
      ["watch-settings-stats", "stats"],
    ] as const) {
      settings.find((node) => node.props.testID === id)?.props.onPress?.();
      expect(pages.at(-1)).toBe(page);
    }
    expect(
      settings.some((node) => node.props.testID === "watch-settings-refresh"),
    ).toBe(false);
    settings
      .find((node) => node.props.testID === "watch-engagement")
      ?.props.onPress?.();
    expect(actions).toEqual(["engagement"]);
    settings
      .find((node) => node.props.testID === "player-refresh")
      ?.props.onPress?.();
    expect(actions).toEqual(["engagement", "refresh"]);
    pages.length = 0;
    const quality = descendants(
      WatchScreen({
        ...props,
        toolSheet: { ...props.toolSheet, active: "quality" },
      }),
    );
    const radios = quality.filter(
      (node) => node.props.accessibilityRole === "radio",
    );
    expect(radios.map((node) => node.props.accessibilityLabel)).toEqual([
      "Auto",
      "720p",
    ]);
    expect(
      radios.map((node) => node.props.accessibilityState?.checked),
    ).toEqual([false, true]);
    const back = quality.find(
      (node) => node.props.testID === "watch-sheet-back",
    );
    expect(back?.props.accessibilityLabel).toBe("Back to options");
    expect(descendants(back).some((node) => node.type === "ChevronLeft")).toBe(
      true,
    );
    expect(quality.some((node) => node.type === "ChevronRight")).toBe(false);
    quality.find((node) => node.type === "Modal")?.props.onRequestClose?.();
    expect(pages.at(-1)).toBe("settings");
    pages.length = 0;
    quality
      .find((node) => node.props.testID === "player-quality-option-auto")
      ?.props.onPress?.();
    expect(selected).toEqual(["auto"]);
    expect(pages).toEqual(["null"]);
    quality
      .find((node) => node.props.testID === "watch-sheet-back")
      ?.props.onPress?.();
    expect(pages.at(-1)).toBe("settings");
    expect(
      settings.some(
        (node) => node.props.testID === "watch-settings-fullscreen",
      ),
    ).toBe(false);
    settings
      .find((node) => node.props.testID === "player-fullscreen")
      ?.props.onPress?.();
    expect(selected.at(-1)).toBe("fullscreen");
    const withoutQuality = descendants(
      WatchScreen({
        ...props,
        chrome: { showFullscreen: true, showQuality: false },
      }),
    );
    expect(
      withoutQuality.some(
        (node) => node.props.testID === "watch-settings-quality",
      ),
    ).toBe(false);
    expect(
      withoutQuality.some((node) => node.props.testID === "player-settings"),
    ).toBe(true);
    const recordedTarget: WatchTarget = {
      ...target,
      media: {
        durationSeconds: 90,
        id: "v1",
        kind: "video",
        title: "Recording",
      },
    };
    const recordedSettings = descendants(
      WatchScreen({ ...props, target: recordedTarget }),
    );
    recordedSettings
      .find((node) => node.props.testID === "watch-settings-speed")
      ?.props.onPress?.();
    expect(pages.at(-1)).toBe("speed");
    const storyboard = {
      columns: 5,
      count: 9,
      frameHeight: 124,
      frameWidth: 220,
      intervalSeconds: 10,
      rows: 10,
      sheets: ["https://cdn.example/s-0.jpg"],
    };
    expect(
      descendants(
        WatchScreen({
          ...props,
          seekPreview: storyboard,
          target: recordedTarget,
        }),
      ).some((node) => node.props.seekPreview === storyboard),
    ).toBe(true);
    const onScrubbingChange = () => undefined;
    expect(
      descendants(WatchScreen({ ...props, onScrubbingChange })).some(
        (node) => node.props.onScrubbingChange === onScrubbingChange,
      ),
    ).toBe(true);
    if (props.peek?.kind !== "active") throw new Error("Missing active player");
    const fullscreen = descendants(
      WatchScreen({
        ...props,
        peek: {
          ...props.peek,
          presentation: {
            ...props.peek.presentation,
            presentation: "fullscreen",
            previous: "watch",
          },
        },
        toolSheet: { ...props.toolSheet, active: null },
      }),
    );
    fullscreen
      .find((node) => node.props.testID === "watch-back")
      ?.props.onPress?.();
    expect(selected.at(-1)).toBe("fullscreen");
    expect(selected).not.toContain("back");
    const hidden = descendants(
      WatchScreen({
        ...props,
        controlsVisible: false,
        toolSheet: { ...props.toolSheet, active: null },
      }),
    );
    expect(hidden.some((node) => node.props.testID === "watch-back")).toBe(
      false,
    );
  });

  it("hides Watch chrome while Picture-in-Picture owns the surface", () => {
    const playback = {
      integration: "twitch-gql-usher" as const,
      kind: "active" as const,
      phase: "playing" as const,
      policySequence: 1,
      protection: { kind: "normal" as const },
      session: { pictureInPictureEligible: true, sessionId: "watch:1" },
      target,
    };
    const root = WatchScreen({
      toolSheet: { active: "more", onChange: () => undefined },
      PlayerSurface: () => null,
      chat: {
        detail: "Connecting guest chat.",
        kind: "connecting",
      },
      inspection: null,
      onMute: () => undefined,
      onOpenRelated: () => undefined,
      onPlayPause: () => undefined,
      onQualityPress: () => undefined,
      onRetry: () => undefined,
      onSelectTab: () => undefined,
      onToggleControls: () => undefined,
      onToggleFullscreen: () => undefined,
      peek: {
        adsDetected: false,
        kind: "active",
        muted: false,
        presentation: {
          pip: "active",
          presentation: "pip",
          previous: "watch",
          snapRegion: "bottom-end",
        },
        quality: "auto",
        qualities: ["auto"],
        progress: { durationMs: 0, positionMs: 0, seekable: false },
        state: playback,
        volume: 1,
      },
      playback,
      tab: "info",
      target,
    });
    const nodes = descendants(root);
    expect(nodes.some((node) => node.props.testID === "watch-player")).toBe(
      true,
    );
    expect(
      nodes.some((node) => node.props.testID === "player-play-pause"),
    ).toBe(false);
    expect(nodes.some((node) => node.props.testID === "watch-target")).toBe(
      false,
    );
    expect(nodes.some((node) => node.props.testID === "watch-tools")).toBe(
      false,
    );
    expect(
      nodes.some((node) => node.props.testID === "watch-tools-sheet-menu"),
    ).toBe(false);
  });

  it("shows only the player and its controls in fullscreen", () => {
    const playback = {
      integration: "twitch-gql-usher" as const,
      kind: "active" as const,
      phase: "playing" as const,
      policySequence: 1,
      protection: { kind: "normal" as const },
      session: { pictureInPictureEligible: true, sessionId: "watch:1" },
      target,
    };
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: { detail: "Connecting guest chat.", kind: "connecting" },
        inspection: null,
        onMute: () => undefined,
        onOpenRelated: () => undefined,
        onPlayPause: () => undefined,
        onQualityPress: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        onToggleControls: () => undefined,
        onToggleFullscreen: () => undefined,
        peek: {
          adsDetected: false,
          kind: "active",
          muted: false,
          presentation: {
            pip: "idle",
            presentation: "fullscreen",
            previous: "watch",
            snapRegion: "bottom-end",
          },
          quality: "auto",
          qualities: ["auto"],
          progress: { durationMs: 0, positionMs: 0, seekable: false },
          state: playback,
          volume: 1,
        },
        playback,
        tab: "info",
        target,
      }),
    );
    expect(nodes.some((node) => node.props.testID === "watch-player")).toBe(
      true,
    );
    expect(
      nodes.some((node) => node.props.testID === "player-fullscreen"),
    ).toBe(true);
    expect(
      nodes.some((node) => node.props.testID === "watch-channel-chrome"),
    ).toBe(false);
    expect(
      nodes.some((node) => node.props.testID === "watch-under-player"),
    ).toBe(false);
  });

  it("shows an on-player adblock shield instead of an under-player status card", () => {
    const playback = {
      integration: "twitch-gql-usher" as const,
      kind: "active" as const,
      phase: "playing" as const,
      policySequence: 1,
      protection: { kind: "normal" as const },
      session: { pictureInPictureEligible: true, sessionId: "watch:1" },
      target,
    };
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        adblockView: {
          canary: false,
          detail: "Twitch live playlists strip known ad markers in the player.",
          enabled: true,
          kickSupported: false,
          method: "strip",
          policyAllowed: true,
          title: "Twitch ads are filtered",
          twitchSupported: true,
        },
        chat: {
          detail: "Connecting guest chat.",
          kind: "connecting",
        },
        inspection: null,
        onMute: () => undefined,
        onOpenRelated: () => undefined,
        onPlayPause: () => undefined,
        onQualityPress: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        onToggleControls: () => undefined,
        onToggleFullscreen: () => undefined,
        peek: {
          adsDetected: false,
          kind: "active",
          muted: false,
          presentation: {
            pip: "unavailable",
            presentation: "watch",
            previous: null,
            snapRegion: "bottom-end",
          },
          quality: "auto",
          qualities: ["auto"],
          progress: { durationMs: 0, positionMs: 0, seekable: false },
          state: playback,
          volume: 1,
        },
        playback,
        tab: "chat",
        target,
      }),
    );
    expect(
      nodes.some((node) => node.props.testID === "player-adblock-shield"),
    ).toBe(true);
    expect(
      nodes.some((node) => node.props.testID === "watch-adblock-status"),
    ).toBe(false);
  });

  it("keeps secondary tools off a player that is not active", () => {
    const video = {
      ...target,
      media: {
        durationSeconds: 90,
        id: "vod-1",
        kind: "video" as const,
        title: "VOD",
      },
    };
    const liveNodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Connecting guest chat.",
          kind: "connecting",
        },
        download: {
          busy: false,
          eligibility: { kind: "hidden" },
          job: null,
          onCommand: () => undefined,
          onDelete: () => undefined,
          onExport: () => undefined,
          onOpenArtifact: () => undefined,
        },
        recording: {
          busy: false,
          eligibility: {
            kind: "eligible",
            jobId: "rec-twitch-twitch-1" as never,
            label: "Record",
          },
          job: null,
          onCommand: () => undefined,
          onDelete: () => undefined,
          onExport: () => undefined,
          onOpenArtifact: () => undefined,
        },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "info",
        target,
      }),
    );
    expect(
      liveNodes.some((node) => node.props.testID === "watch-download-start"),
    ).toBe(false);
    expect(
      liveNodes.some((node) => node.props.testID === "watch-tool-media"),
    ).toBe(false);
    const videoNodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Connecting guest chat.",
          kind: "connecting",
        },
        download: {
          busy: false,
          eligibility: {
            kind: "eligible",
            jobId: "dl-twitch-video-vod-1" as never,
            label: "Download video",
          },
          job: null,
          onCommand: () => undefined,
          onDelete: () => undefined,
          onExport: () => undefined,
          onOpenArtifact: () => undefined,
        },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target: video },
        tab: "info",
        target: video,
      }),
    );
    expect(
      videoNodes.some((node) => node.props.testID === "watch-tool-media"),
    ).toBe(false);
    expect(
      videoNodes.some((node) => node.props.testID === "watch-recording-start"),
    ).toBe(false);
  });

  it.each(["watch:1", "previous-watch"])(
    "fences caption overlay and controls to player %s",
    (captionSessionId) => {
      const nodes = descendants(
        WatchScreen({
          toolSheet: { active: null, onChange: () => undefined },
          PlayerSurface: () => null,
          captions: {
            busy: false,
            cueText: "English model 43.11 MiB. No microphone. No upload.",
            eligibility: {
              kind: "eligible",
              label: "Captions",
              sessionId: captionSessionId,
            },
            model: {
              audioUploadAttempts: 0,
              displaySize: "43.11 MiB",
              downloadedBytes: 45_202_074,
              expectedBytes: 45_202_074,
              installed: true,
              languageLabel: "English",
              license: "Apache-2.0",
              modelId: "english-v1",
              pack: "fixture",
              phase: "ready",
              sha256Verified: true,
              statusMessage:
                "English model ready offline. 43.11 MiB. Audio stays on this device.",
            },
            onInstall: () => undefined,
            onRemove: () => undefined,
            onStart: () => undefined,
            onStop: () => undefined,
            session: {
              audioLeftDevice: false,
              audioUploadAttempts: 0,
              cueText: "English model 43.11 MiB. No microphone. No upload.",
              microphonePermissionRequested: false,
              pcmBytesProcessed: 640,
              sessionId: captionSessionId,
              state: "active",
            },
          },
          chat: {
            detail: "Connecting guest chat.",
            kind: "connecting",
          },
          inspection: null,
          onOpenRelated: () => undefined,
          onRetry: () => undefined,
          onSelectTab: () => undefined,
          playback: {
            kind: "active",
            phase: "playing",
            integration: "twitch-gql-usher",
            policySequence: 1,
            protection: { kind: "normal" },
            session: { pictureInPictureEligible: true, sessionId: "watch:1" },
            target,
          },
          tab: "info",
          target,
        }),
      );
      expect(
        nodes.some((node) => node.props.testID === "watch-caption-overlay"),
      ).toBe(captionSessionId === "watch:1");
      expect(
        nodes.some((node) => node.props.testID === "watch-tool-captions"),
      ).toBe(false);
      expect(
        nodes.some((node) => node.props.testID === "watch-caption-stop"),
      ).toBe(false);
    },
  );

  it("renders the empty Watch panel without repeating the shell title", () => {
    const nodes = descendants(WatchEmptyState());
    const title = nodes.find((node) => node.props.children === "Watch");
    expect(title).toBeUndefined();
    expect(nodes.some((node) => node.props.testID === "watch-empty")).toBe(
      true,
    );
    expect(
      nodes.some((node) => node.props.children === "Nothing playing"),
    ).toBe(true);
    expect(
      nodes.some((node) =>
        String(node.props.children).includes(
          "Pick a live stream or recording from Search or Following",
        ),
      ),
    ).toBe(true);
  });

  it("defaults under-player to chat without Info/Related/Chat chips", () => {
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Guest chat is live. Sending stays locked.",
          kind: "live",
          messages: [
            { badges: [], displayName: "Ada", id: "msg-1", text: "hello" },
          ],
        },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "chat",
        target,
      }),
    );
    expect(
      nodes.some((node) => node.props.testID === "watch-under-player"),
    ).toBe(true);
    expect(nodes.some((node) => node.props.testID === "watch-chat")).toBe(true);
    expect(nodes.some((node) => node.props.testID === "watch-tab-info")).toBe(
      false,
    );
    expect(
      nodes.some((node) => node.props.testID === "watch-tab-related"),
    ).toBe(false);
    expect(nodes.some((node) => node.props.testID === "watch-tab-chat")).toBe(
      false,
    );
  });

  it("toggles player controls while keeping chat under the card", () => {
    const tabs: string[] = [];
    const playback = {
      integration: "twitch-gql-usher" as const,
      kind: "active" as const,
      phase: "playing" as const,
      policySequence: 1,
      protection: { kind: "normal" as const },
      session: { pictureInPictureEligible: true, sessionId: "watch:1" },
      target,
    };
    const root = WatchScreen({
      toolSheet: { active: null, onChange: () => undefined },
      PlayerSurface: () => null,
      chat: {
        detail: "Connecting guest chat.",
        kind: "connecting",
      },
      inspection: null,
      onMute: () => undefined,
      onOpenRelated: () => undefined,
      onPlayPause: () => undefined,
      onQualityPress: () => undefined,
      onRetry: () => undefined,
      onSelectTab: () => undefined,
      onToggleControls: () => {
        tabs.push("controls");
      },
      onToggleFullscreen: () => undefined,
      peek: {
        adsDetected: false,
        kind: "active",
        muted: false,
        presentation: {
          pip: "unavailable",
          presentation: "watch",
          previous: null,
          snapRegion: "bottom-end",
        },
        quality: "auto",
        qualities: ["auto"],
        progress: { durationMs: 0, positionMs: 0, seekable: false },
        state: playback,
        volume: 1,
      },
      playback,
      tab: "chat",
      target,
    });
    const nodes = descendants(root);
    nodes
      .find((node) => node.props.testID === "player-chrome-toggle")
      ?.props.onPress?.();
    expect(tabs).toEqual(["controls"]);
    expect(
      nodes.some((node) => node.props.testID === "watch-channel-expanded"),
    ).toBe(true);
    expect(nodes.some((node) => node.props.testID === "watch-chat")).toBe(true);
    const infoNodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Connecting guest chat.",
          kind: "connecting",
        },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: (tab) => {
          tabs.push(tab);
        },
        playback: { kind: "ready", target },
        tab: "info",
        target,
      }),
    );
    expect(infoNodes.some((node) => node.props.testID === "watch-info")).toBe(
      true,
    );
    expect(
      infoNodes.some((node) => node.props.testID === "watch-show-chat"),
    ).toBe(true);
  });

  it("opens the channel surface from the profile row", () => {
    const opened: string[] = [];
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Connecting guest chat.",
          kind: "connecting",
        },
        inspection: null,
        onOpenChannel: () => {
          opened.push("channel");
        },
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "chat",
        target,
      }),
    );
    expect(
      nodes.some((node) => node.props.testID === "watch-open-channel"),
    ).toBe(true);
    nodes
      .find((node) => node.props.testID === "watch-open-channel")
      ?.props.onPress?.();
    expect(opened).toEqual(["channel"]);
  });

  it("uses comments under the player for recorded media", () => {
    const video = {
      ...target,
      media: {
        durationSeconds: 90,
        id: "vod-1",
        kind: "video" as const,
        title: "VOD",
      },
    };
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Comments are unavailable offline.",
          kind: "unavailable",
        },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target: video },
        tab: "comments",
        target: video,
      }),
    );
    expect(nodes.some((node) => node.props.testID === "watch-comments")).toBe(
      true,
    );
    expect(
      nodes.some((node) => node.props.testID === "watch-tab-comments"),
    ).toBe(false);
  });

  it("wires Watch empty to Home live discovery when a discovery session is provided", () => {
    const source = readFileSync(
      new URL("../components/watch-screen.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("HomeLiveDiscoveryScreen");
    expect(source).toContain('title={t("navigation.watch")}');
    expect(source).toContain("onSelectStream");
    expect(source).not.toContain("WatchRecentList");
    expect(source).not.toContain("continueWatching");
    expect(source).toContain("watch-empty-open-search");
    const route = readFileSync(
      new URL("../components/watch-route.tsx", import.meta.url),
      "utf8",
    );
    expect(route).toContain("onSelectStream: onOpenRelated");
    expect(route).toContain("discovery.session");
  });

  it("renders readable chat usernames beside badges and native emotes", () => {
    const nodes = descendants(
      ChatPanel({
        platform: "twitch",
        chat: {
          kind: "live",
          detail: "Live",
          messages: [
            {
              id: "styled",
              displayName: "Ada",
              username: "ada",
              text: "Kappa",
              badges: [
                {
                  setId: "moderator",
                  version: "1",
                  imageUrl: "https://badges/mod",
                  title: "Moderator",
                },
              ],
              parts: [
                {
                  kind: "emote",
                  text: "Kappa",
                  imageUrl: "https://emotes/kappa",
                },
              ],
            },
          ],
        },
      }),
    );
    expect(
      nodes.find((node) => node.props.testID === "watch-chat-chrome-styled")
        ?.props,
    ).toMatchObject({
      style: { alignItems: "center", flexDirection: "row" },
    });
    expect(
      nodes.find(
        (node) => node.props.testID === "watch-chat-badge-styled-moderator",
      )?.props,
    ).toMatchObject({
      accessibilityLabel: "Moderator",
      source: { uri: "https://badges/mod" },
      style: { width: 18, height: 18 },
    });
    expect(
      nodes.find((node) => node.props.testID === "watch-chat-username-styled")
        ?.props.children,
    ).toBe("Ada");
    expect(
      nodes.some(
        (node) =>
          (node.props as Record<string, unknown>).accessibilityLabel ===
          "Kappa",
      ),
    ).toBe(true);
  });

  it("stacks the mounted player before channel metadata and chat", () => {
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        adblockView: {
          canary: false,
          detail: "Twitch live playlists strip known ad markers in the player.",
          enabled: true,
          kickSupported: false,
          method: "strip",
          policyAllowed: true,
          title: "Twitch ads are filtered",
          twitchSupported: true,
        },
        captions: {
          busy: false,
          cueText: "",
          eligibility: {
            kind: "eligible",
            label: "Captions",
            sessionId: "cap-1",
          },
          model: null,
          onInstall: () => undefined,
          onRemove: () => undefined,
          onStart: () => undefined,
          onStop: () => undefined,
          session: null,
        },
        chat: {
          detail: "Guest chat is live. Sending stays locked.",
          kind: "live",
          messages: [
            { badges: [], displayName: "Ada", id: "msg-1", text: "hello" },
          ],
        },
        recording: {
          busy: false,
          eligibility: {
            kind: "eligible",
            jobId: "rec-1" as never,
            label: "Record",
          },
          job: null,
          onCommand: () => undefined,
          onDelete: () => undefined,
          onExport: () => undefined,
          onOpenArtifact: () => undefined,
          onStart: () => undefined,
        },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "chat",
        target,
      }),
    );
    const ids = nodes
      .map((node) => node.props.testID)
      .filter((id): id is string => typeof id === "string");
    const meta = ids.indexOf("watch-open-channel");
    const player = ids.indexOf("watch-player-stage");
    const under = ids.indexOf("watch-under-player");
    const chat = ids.indexOf("watch-chat");
    expect(meta).toBeGreaterThanOrEqual(0);
    expect(meta).toBeGreaterThan(player);
    expect(under).toBeGreaterThan(player);
    expect(chat).toBeGreaterThan(under);
    expect(ids.includes("watch-tools")).toBe(false);
    expect(ids.includes("watch-adblock-status")).toBe(false);
    expect(ids.includes("watch-captions-privacy")).toBe(false);
  });

  it("shows a Twitch-like channel identity card when info is under the player", () => {
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Connecting guest chat.",
          kind: "connecting",
        },
        inspection: {
          info: {
            channel: {
              avatarUrl: "https://cdn.example/avatar.png",
              displayName: "Ada",
              id: "1",
              isLive: true,
              isPartner: false,
              isVerified: true,
              platform: "twitch",
              username: "ada",
            },
            kind: "live",
            stream: {
              categoryId: "cat",
              categoryName: "Just Chatting",
              channelAvatar: "https://cdn.example/avatar.png",
              channelDisplayName: "Ada",
              channelId: "1",
              channelIsVerified: true,
              channelName: "ada",
              id: "s1",
              isLive: true,
              language: "en",
              platform: "twitch",
              startedAt: "2026-01-01T00:00:00.000Z",
              tags: ["english"],
              thumbnailUrl: "https://cdn.example/thumb.png",
              title: "Building StreamFusion",
              viewerCount: 42,
            },
          },
          related: { kind: "empty" },
          target,
        },
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "info",
        target,
      }),
    );
    expect(nodes.some((node) => node.props.testID === "watch-info")).toBe(true);
    expect(
      nodes.some((node) => node.props.testID === "watch-info-avatar"),
    ).toBe(true);
    expect(
      nodes.some(
        (node) =>
          node.props.testID === "watch-info-display-name" &&
          String(node.props.children).includes("Ada"),
      ),
    ).toBe(true);
    expect(
      nodes.some(
        (node) =>
          node.props.testID === "watch-info-title" &&
          String(node.props.children).includes("Building StreamFusion"),
      ),
    ).toBe(true);
    expect(nodes.some((node) => node.props.testID === "watch-show-chat")).toBe(
      true,
    );
  });

  it("rings the current live channel while watching its recording", () => {
    const recordedTarget: WatchTarget = {
      ...target,
      media: {
        durationSeconds: 120,
        id: "video-1",
        kind: "video",
        title: "Earlier recording",
      },
    };
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: { detail: "Comments unavailable.", kind: "unavailable" },
        inspection: {
          info: {
            channel: {
              avatarUrl: "https://cdn.example/ada.png",
              displayName: "Ada",
              id: "1",
              isLive: true,
              isPartner: false,
              isVerified: false,
              platform: "twitch",
              username: "ada",
            },
            durationSeconds: 120,
            kind: "recorded",
            mediaKind: "video",
            title: "Earlier recording",
          },
          related: { kind: "empty" },
          target: recordedTarget,
        },
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target: recordedTarget },
        tab: "info",
        target: recordedTarget,
      }),
    );
    const avatars = nodes.filter(
      (node) =>
        node.props.accessibilityLabel === "Ada" &&
        node.props.accessibilityRole === "image",
    );
    expect(
      avatars.map((node) => {
        const style = Array.isArray(node.props.style)
          ? Object.assign({}, ...node.props.style)
          : {};
        return [style.width, style.borderColor];
      }),
    ).toEqual([
      [48, "#9146ff"],
      [64, "#9146ff"],
    ]);
    expect(
      nodes.some((node) => node.props.testID === "watch-info-avatar"),
    ).toBe(true);
  });

  it.each([
    [true, true],
    [false, false],
  ])(
    "offers Watch Live on a recording when the channel is live (%s)",
    (isLive, shown) => {
      const opened: unknown[] = [];
      const recordedTarget: WatchTarget = {
        ...target,
        media: {
          durationSeconds: 120,
          id: "video-1",
          kind: "video",
          title: "Earlier recording",
        },
      };
      const nodes = descendants(
        WatchScreen({
          toolSheet: { active: null, onChange: () => undefined },
          PlayerSurface: () => null,
          chat: { detail: "Comments unavailable.", kind: "unavailable" },
          inspection: {
            info: {
              channel: {
                avatarUrl: null,
                displayName: "Ada",
                id: "1",
                isLive,
                isPartner: false,
                isVerified: false,
                platform: "twitch",
                username: "ada",
              },
              durationSeconds: 120,
              kind: "recorded",
              mediaKind: "video",
              title: "Earlier recording",
            },
            related: { kind: "empty" },
            target: recordedTarget,
          },
          onOpenRelated: (channel) => opened.push(channel),
          onRetry: () => undefined,
          onSelectTab: () => undefined,
          playback: { kind: "ready", target: recordedTarget },
          tab: "info",
          target: recordedTarget,
        }),
      );
      const watchLive = nodes.find(
        (node) => node.props.testID === "watch-live-link",
      );
      expect(watchLive !== undefined).toBe(shown);
      if (!watchLive) return;
      expect(watchLive.props.accessibilityLabel).toBe("Watch Live");
      watchLive.props.onPress();
      expect(opened).toEqual([
        {
          channelId: target.channelId,
          channelName: target.channelName,
          platform: target.platform,
        },
      ]);
    },
  );

  it.each([true, false])(
    "offers the full video of a clip when its source is known (%s)",
    (known) => {
      const opened: WatchTarget[] = [];
      const clipTarget: WatchTarget = {
        ...target,
        media: { durationSeconds: 30, id: "slug", kind: "clip", title: "Clip" },
      };
      const fullVideo: WatchTarget = {
        ...target,
        media: {
          durationSeconds: 26_400,
          id: "2961991314",
          kind: "video",
          resumePositionSeconds: 13_592,
          title: "Full VOD",
        },
      };
      const nodes = descendants(
        WatchScreen({
          toolSheet: { active: null, onChange: () => undefined },
          PlayerSurface: () => null,
          chat: { detail: "Comments unavailable.", kind: "unavailable" },
          clipSourceVideo: known ? fullVideo : null,
          inspection: null,
          onOpenMedia: (next) => opened.push(next),
          onOpenRelated: () => undefined,
          onRetry: () => undefined,
          onSelectTab: () => undefined,
          playback: { kind: "ready", target: clipTarget },
          tab: "info",
          target: clipTarget,
        }),
      );
      const link = nodes.find(
        (node) => node.props.testID === "watch-full-video-link",
      );
      expect(link !== undefined).toBe(known);
      if (!link) return;
      expect(link.props.accessibilityLabel).toBe("Watch Full Video");
      link.props.onPress();
      expect(opened).toEqual([fullVideo]);
    },
  );

  it("renders Twitch-like top channel chrome with avatar name and Follow", () => {
    const followed: string[] = [];
    const nodes = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: {
          detail: "Connecting guest chat.",
          kind: "connecting",
        },
        followed: false,
        inspection: {
          info: {
            channel: {
              avatarUrl: "https://cdn.example/avatar.png",
              displayName: "Ada",
              id: "1",
              isLive: true,
              isPartner: false,
              isVerified: true,
              platform: "twitch",
              username: "ada",
            },
            kind: "live",
            stream: {
              categoryId: "cat",
              categoryName: "Just Chatting",
              channelAvatar: "https://cdn.example/avatar.png",
              channelDisplayName: "Ada",
              channelId: "1",
              channelIsVerified: true,
              channelName: "ada",
              id: "s1",
              isLive: true,
              language: "en",
              platform: "twitch",
              startedAt: "2026-01-01T00:00:00.000Z",
              tags: ["english"],
              thumbnailUrl: "https://cdn.example/thumb.png",
              title: "Building StreamFusion",
              viewerCount: 50_443,
            },
          },
          related: { kind: "empty" },
          target,
        },
        onBack: () => undefined,
        onFollow: () => {
          followed.push("follow");
        },
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ready", target },
        tab: "chat",
        target,
      }),
    );
    expect(
      nodes.some((node) => node.props.testID === "watch-channel-chrome"),
    ).toBe(true);
    expect(
      nodes.some((node) => node.props.testID === "watch-meta-viewers"),
    ).toBe(false);
    expect(nodes.some((node) => node.props.testID === "watch-back")).toBe(true);
    expect(
      nodes.some((node) => node.props.testID === "watch-open-channel"),
    ).toBe(true);
    expect(nodes.some((node) => node.props.testID === "watch-follow")).toBe(
      true,
    );
    expect(
      nodes.some(
        (node) =>
          node.props.testID === "watch-target" &&
          String(node.props.children).includes("Ada"),
      ),
    ).toBe(true);
    nodes
      .find((node) => node.props.testID === "watch-follow")
      ?.props.onPress?.();
    expect(followed).toEqual(["follow"]);
    const ids = nodes
      .map((node) => node.props.testID)
      .filter((id): id is string => typeof id === "string");
    expect(
      nodes.some((node) => node.props.testID === "watch-channel-expanded"),
    ).toBe(true);
    expect(nodes.some((node) => node.props.testID === "watch-info-tags")).toBe(
      true,
    );
    expect(
      nodes.some((node) => node.props.testID === "watch-info-category"),
    ).toBe(true);
    expect(ids.indexOf("watch-channel-chrome")).toBeGreaterThan(
      ids.indexOf("watch-player-stage"),
    );
    expect(ids.indexOf("watch-player-stage")).toBeLessThan(
      ids.indexOf("watch-under-player"),
    );
  });

  it("does not offer Open provider page on failed or ended Watch chrome", () => {
    const failed = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: { detail: "Connecting guest chat.", kind: "connecting" },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: {
          failure: {
            detail: "Player unavailable.",
            integration: "twitch-gql-usher",
            kind: "native-unavailable",
            lastSuccessfulStage: "source-resolved",
            platform: "twitch",
            recovery: ["retry", "open-provider"],
          },
          kind: "failed",
          target,
        },
        tab: "chat",
        target,
      }),
    );
    expect(
      failed.some((node) => node.props.testID === "watch-open-provider"),
    ).toBe(false);
    expect(failed.some((node) => node.props.testID === "watch-retry")).toBe(
      true,
    );

    const ended = descendants(
      WatchScreen({
        toolSheet: { active: null, onChange: () => undefined },
        PlayerSurface: () => null,
        chat: { detail: "Connecting guest chat.", kind: "connecting" },
        inspection: null,
        onOpenRelated: () => undefined,
        onRetry: () => undefined,
        onSelectTab: () => undefined,
        playback: { kind: "ended", target },
        tab: "chat",
        target,
      }),
    );
    expect(
      ended.some((node) => node.props.testID === "watch-open-provider"),
    ).toBe(false);
  });
});
