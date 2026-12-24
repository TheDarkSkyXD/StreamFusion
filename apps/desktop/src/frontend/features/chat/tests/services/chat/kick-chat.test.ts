import { chatChannelLifecycle } from "@/features/chat/components/state/chat-channel-lifecycle";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// pusher-js is loaded at module-init time by kick-chat.ts but only used inside
// connect() / joinChannel(). These tests bypass those paths by populating the
// internal channels map directly, so a no-op mock is enough to import the file.
vi.mock("pusher-js", () => ({
  default: vi.fn(),
}));

vi.mock("@shared/utils/cross-logger", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// The kick-chat service now goes through `window.electronAPI.kickChat` for all
// send-window operations (the direct kick-send-window import was leaking
// electron + better-sqlite3 into the renderer bundle). Stub the window surface
// here so the tests can assert on the bridge surface instead of the underlying
// module. See `apps/desktop/src/backend/ipc/handlers/kick-chat-handlers.ts`.
const kickChatApi = {
  getRealtimeConnection: vi.fn(() => Promise.resolve({ appKey: "current-key", cluster: "us2" })),
  setSendWindowComposerRetention: vi.fn(() => Promise.resolve()),
  ensureSendWindowReady: vi.fn(() => Promise.resolve()),
  sendMessage: vi.fn(),
  disposeSendWindow: vi.fn(() => Promise.resolve()),
};

vi.stubGlobal("window", {
  electronAPI: {
    kickChat: kickChatApi,
  },
} as unknown as Window);

import { KickChatService } from "@backend/../frontend/features/chat/adapters/browser/kick-chat";
import { buildChannelKey, useChatStore } from "@/features/chat/components/state/chat-store";
import type { ChatMessage, KickPoll } from "@shared/chat-types";
import type { KickChatMessageEvent } from "@backend/../frontend/features/chat/adapters/browser/kick-parser";
import Pusher from "pusher-js";

// Guards: Kick chat sends use the page-context v2 transport with the chatroom id only.
// Guards: 401 must surface a user-actionable message naming the recovery path
// (disconnect/reconnect Kick), not a bare "401 Unauthorized".

interface InternalChannelInfo {
  slug: string;
  chatroomId: number;
  broadcasterUserId?: number;
  subscription:
    | { kind: "idle" }
    | {
        kind: "subscribed";
        channel: { unbind_all: () => void };
        legacyChannel: { unbind_all: () => void };
      };
}

interface ServiceInternals {
  channels: Map<string, InternalChannelInfo>;
  channelUsers: Map<string, number>;
  senderPresentationCache: Map<
    string,
    Map<
      string,
      {
        color: string;
        badges: Array<{ setId: string; version: string; imageUrl: string; title: string }>;
      }
    >
  >;
  handleChatMessage(event: KickChatMessageEvent, channel: string): void;
  pusher: {
    connection: {
      state: string;
      bind?: (...args: unknown[]) => void;
      unbind?: (...args: unknown[]) => void;
    };
    subscribe?: (name: string) => ReturnType<typeof makeFakePusherChannel>;
    unsubscribe?: (name: string) => void;
  } | null;
  connectionState: string;
}

function makeService(): { service: KickChatService; internals: ServiceInternals } {
  const service = new KickChatService(chatChannelLifecycle);
  const internals = service as unknown as ServiceInternals;
  return { service, internals };
}

function makeInternalChannelInfo(
  slug: string,
  chatroomId: number,
  broadcasterUserId?: number,
  channel?: { unbind_all: () => void }
): InternalChannelInfo {
  return {
    slug,
    chatroomId,
    broadcasterUserId,
    subscription: channel
      ? {
          kind: "subscribed",
          channel,
          legacyChannel: { unbind_all: vi.fn() },
        }
      : { kind: "idle" },
  };
}

function makeChatMessage(id: string, channel: string): ChatMessage {
  return {
    id,
    platform: "kick",
    channel,
    userId: "user-1",
    username: "tester",
    displayName: "Tester",
    color: "#fff",
    content: [{ type: "text", content: "hello" }],
    badges: [],
    rawContent: "hello",
    timestamp: new Date(),
    type: "message",
    isDeleted: false,
    isHighlighted: false,
    isAction: false,
  };
}

function seedKickBucket(channel: string): string {
  const channelKey = buildChannelKey("kick", channel);
  const message = makeChatMessage("m-1", channel);
  useChatStore.setState({
    messagesByChannel: { [channelKey]: [message] },
    pausedChannels: new Set([channelKey]),
  });
  return channelKey;
}

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(Pusher).mockReset();
  kickChatApi.getRealtimeConnection.mockReset();
  kickChatApi.getRealtimeConnection.mockResolvedValue({ appKey: "current-key", cluster: "us2" });
  useChatStore.setState({
    messagesByChannel: {},
    pausedChannels: new Set(),
  });
});

function makeReconnectPusher(initialState: "connected" | "disconnected" | "failed") {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const channels = new Map<string, ReturnType<typeof makeFakePusherChannel>>();
  const synchronousFailures = new Set<string>();
  const pusher = {
    connection: {
      state: initialState,
      bind: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
        const listeners = handlers.get(event) ?? new Set();
        listeners.add(handler);
        handlers.set(event, listeners);
      }),
      unbind: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
        handlers.get(event)?.delete(handler);
      }),
      unbind_all: vi.fn(() => handlers.clear()),
    },
    disconnect: vi.fn(),
    subscribe: vi.fn((name: string) => {
      const channel = makeFakePusherChannel();
      if (synchronousFailures.delete(name)) {
        channel.subscriptionPending = false;
      }
      channels.set(name, channel);
      return channel;
    }),
    unsubscribe: vi.fn((name: string) => {
      channels.delete(name);
    }),
    __emitConnection(event: string, ...args: unknown[]) {
      if (event === "connected" || event === "disconnected" || event === "failed") {
        this.connection.state = event;
      }
      for (const listener of handlers.get(event) ?? []) listener(...args);
    },
    __emitChannel(name: string, event: string, ...args: unknown[]) {
      channels.get(name)?.emit(event, ...args);
    },
    __getChannel(name: string) {
      return channels.get(name);
    },
    __failNextSubscriptionSynchronously(name: string) {
      synchronousFailures.add(name);
    },
  };
  return pusher;
}

function makeFakePusherChannel() {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const channel = {
    subscribed: false,
    subscriptionPending: true,
    subscriptionCancelled: false,
    bind: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      const listeners = handlers.get(event) ?? new Set();
      listeners.add(handler);
      handlers.set(event, listeners);
    }),
    unbind_all: vi.fn(() => handlers.clear()),
    emit(event: string, ...args: unknown[]) {
      if (event === "pusher:subscription_succeeded") {
        channel.subscribed = true;
        channel.subscriptionPending = false;
      } else if (event === "pusher:subscription_error") {
        channel.subscribed = false;
        channel.subscriptionPending = false;
      }
      for (const listener of handlers.get(event) ?? []) listener(...args);
    },
  };
  return channel;
}

describe("KickChatService reconnect lifecycle", () => {
  it("replaces a key rejected during the initial handshake without waiting for the connection timeout", async () => {
    vi.useFakeTimers();
    const rejectedPusher = makeReconnectPusher("disconnected");
    const replacementPusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher)
      .mockImplementationOnce(function makeRejectedPusher() {
        return rejectedPusher as unknown as Pusher;
      })
      .mockImplementationOnce(function makeReplacementPusher() {
        return replacementPusher as unknown as Pusher;
      });
    kickChatApi.getRealtimeConnection
      .mockResolvedValueOnce({ appKey: "rejected-key", cluster: "us2" })
      .mockResolvedValueOnce({ appKey: "accepted-key", cluster: "eu" });
    const service = new KickChatService(chatChannelLifecycle);

    const initialConnection = service.connect();
    await Promise.resolve();
    rejectedPusher.__emitConnection("error", {
      type: "PusherError",
      data: { code: 4001, message: "Application does not exist" },
    });
    await initialConnection;
    expect(rejectedPusher.disconnect).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(5_000);
    replacementPusher.__emitConnection("connected");
    await vi.advanceTimersByTimeAsync(0);

    expect(kickChatApi.getRealtimeConnection).toHaveBeenCalledTimes(2);
    expect(Pusher).toHaveBeenNthCalledWith(
      2,
      "accepted-key",
      expect.objectContaining({ cluster: "eu" })
    );
    expect(service.getConnectionStatus().state).toBe("connected");
  });

  it("renegotiates a rejected key and receives chat through the replacement client", async () => {
    vi.useFakeTimers();
    const initialPusher = makeReconnectPusher("disconnected");
    const replacementPusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher)
      .mockImplementationOnce(function makeInitialPusher() {
        return initialPusher as unknown as Pusher;
      })
      .mockImplementationOnce(function makeReplacementPusher() {
        return replacementPusher as unknown as Pusher;
      });
    kickChatApi.getRealtimeConnection
      .mockResolvedValueOnce({ appKey: "expired-key", cluster: "us2" })
      .mockResolvedValueOnce({ appKey: "rotated-key", cluster: "eu" });

    const service = new KickChatService(chatChannelLifecycle);
    const received: ChatMessage[] = [];
    service.on("message", (message) => received.push(message));
    const connecting = service.connect();
    await Promise.resolve();
    initialPusher.__emitConnection("connected");
    await connecting;
    await service.joinChannel("xqc", 123, 456);

    initialPusher.__emitConnection("error", {
      type: "PusherError",
      data: { code: 4001, message: "Application does not exist" },
    });
    await vi.advanceTimersByTimeAsync(5_000);
    replacementPusher.__emitConnection("connected");
    await vi.advanceTimersByTimeAsync(0);
    replacementPusher.__emitChannel("chatrooms.123.v2", "pusher:subscription_succeeded");
    replacementPusher.__emitChannel("chatrooms.123.v2", "App\\Events\\ChatMessageEvent", {
      id: "rotated-message",
      chatroom_id: 123,
      content: "hello after rotation",
      type: "message",
      created_at: "2026-10-12T12:00:00Z",
      sender: {
        id: 1,
        username: "viewer",
        slug: "viewer",
        identity: { color: "#53FC18", badges: [] },
      },
    });

    expect(Pusher).toHaveBeenNthCalledWith(
      1,
      "expired-key",
      expect.objectContaining({ cluster: "us2" })
    );
    expect(Pusher).toHaveBeenNthCalledWith(
      2,
      "rotated-key",
      expect.objectContaining({ cluster: "eu" })
    );
    expect(initialPusher.disconnect).toHaveBeenCalledOnce();
    expect(received).toMatchObject([{ id: "rotated-message", rawContent: "hello after rotation" }]);
  });

  it("coalesces concurrent connection requests before configuration resolves", async () => {
    let resolveConfig!: (value: { appKey: string; cluster: string }) => void;
    kickChatApi.getRealtimeConnection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveConfig = resolve;
        })
    );
    const pusher = makeReconnectPusher("connected");
    vi.mocked(Pusher).mockImplementationOnce(function makePusher() {
      return pusher as unknown as Pusher;
    });
    const service = new KickChatService(chatChannelLifecycle);

    const first = service.connect();
    const second = service.connect();
    resolveConfig({ appKey: "fresh-key", cluster: "eu" });
    await Promise.all([first, second]);

    expect(kickChatApi.getRealtimeConnection).toHaveBeenCalledTimes(1);
    expect(Pusher).toHaveBeenCalledTimes(1);
  });

  it("surfaces configuration failure and allows a later connection attempt", async () => {
    kickChatApi.getRealtimeConnection.mockRejectedValueOnce(new Error("Kick config unavailable"));
    const pusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher).mockImplementationOnce(function makePusher() {
      return pusher as unknown as Pusher;
    });
    const service = new KickChatService(chatChannelLifecycle);
    const errors: Error[] = [];
    service.on("error", (error) => errors.push(error));

    await expect(service.connect()).rejects.toThrow("Kick config unavailable");
    expect(errors).toHaveLength(1);
    const retry = service.connect();
    await Promise.resolve();
    pusher.__emitConnection("connected");
    await retry;

    expect(kickChatApi.getRealtimeConnection).toHaveBeenCalledTimes(2);
    expect(Pusher).toHaveBeenCalledTimes(1);
    expect(service.getConnectionStatus().state).toBe("connected");
  });

  it.each(["disconnect", "forceShutdown"] as const)(
    "%s during configuration lookup does not create a stale client",
    async (teardown) => {
      let resolveConfig!: (value: { appKey: string; cluster: string }) => void;
      kickChatApi.getRealtimeConnection.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveConfig = resolve;
          })
      );
      const service = new KickChatService(chatChannelLifecycle);

      const connecting = service.connect();
      await service[teardown]();
      resolveConfig({ appKey: "stale-key", cluster: "us2" });
      await connecting;

      expect(Pusher).not.toHaveBeenCalled();
      expect(service.getConnectionStatus().state).toBe("disconnected");
    }
  );

  it("ignores a late configuration response after a newer connection succeeds", async () => {
    let resolveOldConfig!: (value: { appKey: string; cluster: string }) => void;
    kickChatApi.getRealtimeConnection
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOldConfig = resolve;
          })
      )
      .mockResolvedValueOnce({ appKey: "new-key", cluster: "eu" });
    const pusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher).mockImplementationOnce(function makePusher() {
      return pusher as unknown as Pusher;
    });
    const service = new KickChatService(chatChannelLifecycle);

    const oldConnection = service.connect();
    await service.disconnect();
    const newerConnection = service.connect();
    await Promise.resolve();
    pusher.__emitConnection("connected");
    await newerConnection;
    resolveOldConfig({ appKey: "old-key", cluster: "us2" });
    await oldConnection;

    expect(Pusher).toHaveBeenCalledOnce();
    expect(Pusher).toHaveBeenCalledWith("new-key", expect.objectContaining({ cluster: "eu" }));
    expect(service.getConnectionStatus().state).toBe("connected");
  });
  // Guards: active Kick chat survives outages longer than the former ten-attempt cutoff and keeps retrying at the capped cadence.
  it("retries active chat forever with 5s, 10s, 15s, then capped 30s delays", async () => {
    vi.useFakeTimers();
    const initialPusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher).mockImplementationOnce(function makeInitialPusher() {
      return initialPusher as unknown as Pusher;
    });

    const service = new KickChatService(chatChannelLifecycle);
    const errors: Error[] = [];
    service.on("error", (error) => errors.push(error));
    const initialConnect = service.connect();
    await Promise.resolve();
    initialPusher.__emitConnection("connected");
    await initialConnect;

    vi.mocked(Pusher).mockImplementation(function makeFailingPusher() {
      const pusher = makeReconnectPusher("disconnected");
      queueMicrotask(() => pusher.__emitConnection("failed"));
      return pusher as unknown as Pusher;
    });

    initialPusher.__emitConnection("disconnected");
    await vi.advanceTimersByTimeAsync(4_999);
    expect(Pusher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(Pusher).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(Pusher).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(Pusher).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(Pusher).toHaveBeenCalledTimes(5);

    await vi.advanceTimersByTimeAsync(8 * 30_000);
    expect(Pusher).toHaveBeenCalledTimes(13);
    expect(service.getConnectionStatus().state).toBe("reconnecting");
    expect(errors.some((error) => /max reconnection attempts/i.test(error.message))).toBe(false);
  });

  // Guards: duplicate Pusher disconnect notifications cannot fan out into competing reconnect attempts.
  it("coalesces duplicate disconnect notifications into one reconnect", async () => {
    vi.useFakeTimers();
    const initialPusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher).mockImplementationOnce(function makeInitialPusher() {
      return initialPusher as unknown as Pusher;
    });
    vi.mocked(Pusher).mockImplementation(function makeFailingPusher() {
      const pusher = makeReconnectPusher("disconnected");
      queueMicrotask(() => pusher.__emitConnection("failed"));
      return pusher as unknown as Pusher;
    });

    const service = new KickChatService(chatChannelLifecycle);
    const initialConnect = service.connect();
    await Promise.resolve();
    initialPusher.__emitConnection("connected");
    await initialConnect;

    initialPusher.__emitConnection("disconnected");
    initialPusher.__emitConnection("disconnected");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(Pusher).toHaveBeenCalledTimes(2);
  });

  // Guards: an intentional Kick shutdown physically clears pending recovery and never resurrects Pusher.
  it("clears the pending reconnect timer and does not reconnect after intentional shutdown", async () => {
    vi.useFakeTimers();
    const initialPusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher).mockImplementationOnce(function makeInitialPusher() {
      return initialPusher as unknown as Pusher;
    });

    const service = new KickChatService(chatChannelLifecycle);
    const initialConnect = service.connect();
    await Promise.resolve();
    initialPusher.__emitConnection("connected");
    await initialConnect;

    initialPusher.__emitConnection("disconnected");
    expect(vi.getTimerCount()).toBe(1);
    await service.forceShutdown();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(Pusher).toHaveBeenCalledTimes(1);
    expect(service.getConnectionStatus().state).toBe("disconnected");
  });

  // Guards: replacement Kick sockets must resubscribe every desired Pusher channel retained across an outage.
  it("resubscribes tracked channels on the replacement Pusher client", async () => {
    vi.useFakeTimers();
    const initialPusher = makeReconnectPusher("disconnected");
    const replacementPusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher)
      .mockImplementationOnce(function makeInitialPusher() {
        return initialPusher as unknown as Pusher;
      })
      .mockImplementationOnce(function makeReplacementPusher() {
        return replacementPusher as unknown as Pusher;
      });

    const service = new KickChatService(chatChannelLifecycle);
    const initialConnect = service.connect();
    await Promise.resolve();
    initialPusher.__emitConnection("connected");
    await initialConnect;
    await service.joinChannel("xqc", 123, 456);
    vi.mocked(replacementPusher.subscribe).mockClear();

    initialPusher.__emitConnection("disconnected");
    await vi.advanceTimersByTimeAsync(5_000);
    replacementPusher.__emitConnection("connected");
    await vi.advanceTimersByTimeAsync(0);

    expect(replacementPusher.subscribe).toHaveBeenCalledWith("chatrooms.123.v2");
    expect(replacementPusher.subscribe).toHaveBeenCalledWith("chatrooms.123");
  });

  // Guards: a channel join arriving during reconnect replaces the stale socket and waits for readiness instead of surfacing a false "Not connected" error.
  it("waits for a replacement socket when join arrives during reconnect", async () => {
    vi.useFakeTimers();
    const initialPusher = makeReconnectPusher("disconnected");
    const replacementPusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher)
      .mockImplementationOnce(function makeInitialPusher() {
        return initialPusher as unknown as Pusher;
      })
      .mockImplementationOnce(function makeReplacementPusher() {
        return replacementPusher as unknown as Pusher;
      });

    const service = new KickChatService(chatChannelLifecycle);
    const initialConnect = service.connect();
    await Promise.resolve();
    initialPusher.__emitConnection("connected");
    await initialConnect;
    initialPusher.__emitConnection("disconnected");

    const joining = service.joinChannel("xqc", 123, 456);
    await Promise.resolve();
    replacementPusher.__emitConnection("connected");
    await joining;

    expect(initialPusher.connection.unbind_all).toHaveBeenCalledOnce();
    expect(initialPusher.disconnect).toHaveBeenCalledOnce();
    expect(replacementPusher.subscribe).toHaveBeenCalledWith("chatrooms.123.v2");
    expect(vi.getTimerCount()).toBe(0);
  });
});

// Guards: a failed Kick room subscription retries only that desired room while healthy rooms stay active.
// Guards: a room becomes active only after Pusher acknowledges its current subscription attempt.
// Guards: leaving or shutting down cancels a failed room's pending retry.
// Guards: acknowledgements from replaced Pusher channel objects cannot revive stale subscription state.
// Guards: a room retry that expires offline resumes when the current Pusher client reconnects.
// Guards: synchronous Pusher authorization failure is observed even when it fires before handlers bind.
// Guards: the current Pusher channel can acknowledge its automatic resubscription after reconnecting.
describe("KickChatService room subscription recovery", () => {
  async function connectWith(pusher: ReturnType<typeof makeReconnectPusher>) {
    vi.mocked(Pusher).mockImplementationOnce(function makePusher() {
      return pusher as unknown as Pusher;
    });
    const service = new KickChatService(chatChannelLifecycle);
    const connecting = service.connect();
    await Promise.resolve();
    pusher.__emitConnection("connected");
    await connecting;
    return service;
  }

  it("retries only the failed room and activates it after acknowledgement", async () => {
    vi.useFakeTimers();
    const pusher = makeReconnectPusher("disconnected");
    const service = await connectWith(pusher);
    const messages: ChatMessage[] = [];
    service.on("message", (message) => messages.push(message));
    await service.joinChannel("healthy", 111, 1);
    await service.joinChannel("flaky", 222, 2);

    pusher.__emitChannel("chatrooms.111.v2", "pusher:subscription_succeeded");
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_succeeded");
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_error", {
      status: 503,
    });

    expect(service.getConnectionStatus().channels).toEqual(["healthy"]);
    pusher.subscribe.mockClear();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(pusher.subscribe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(pusher.subscribe.mock.calls.map(([name]) => name)).toEqual([
      "chatrooms.222.v2",
      "chatrooms.222",
    ]);

    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_succeeded");
    pusher.__emitChannel("chatrooms.222.v2", "App\\Events\\ChatMessageEvent", {
      id: "recovered-message",
      chatroom_id: 222,
      content: "recovered",
      type: "message",
      created_at: "2026-09-05T12:00:00Z",
      sender: {
        id: 7,
        username: "RecoveredUser",
        slug: "recovered-user",
        identity: { color: "#53FC18", badges: [] },
      },
    } satisfies KickChatMessageEvent);

    expect(service.getConnectionStatus().channels).toEqual(["healthy", "flaky"]);
    expect(messages).toEqual([
      expect.objectContaining({ id: "recovered-message", channel: "flaky" }),
    ]);
  });

  it("cancels a failed room retry when that room leaves", async () => {
    vi.useFakeTimers();
    const pusher = makeReconnectPusher("disconnected");
    const service = await connectWith(pusher);
    await service.joinChannel("flaky", 222, 2);
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_error", {
      status: 503,
    });
    expect(vi.getTimerCount()).toBe(1);
    pusher.subscribe.mockClear();

    await service.leaveChannel("flaky");
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pusher.subscribe).not.toHaveBeenCalled();
    expect(service.isInChannel("flaky")).toBe(false);
  });

  it("cancels failed room retries during final shutdown", async () => {
    vi.useFakeTimers();
    const pusher = makeReconnectPusher("disconnected");
    const service = await connectWith(pusher);
    await service.joinChannel("flaky", 222, 2);
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_error", {
      status: 503,
    });
    expect(vi.getTimerCount()).toBe(1);
    pusher.subscribe.mockClear();

    await service.forceShutdown();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pusher.subscribe).not.toHaveBeenCalled();
    expect(service.getConnectionStatus()).toMatchObject({ state: "disconnected", channels: [] });
  });

  it("ignores a late acknowledgement from a replaced subscription attempt", async () => {
    vi.useFakeTimers();
    const pusher = makeReconnectPusher("disconnected");
    const service = await connectWith(pusher);
    await service.joinChannel("flaky", 222, 2);
    const staleChannel = pusher.__getChannel("chatrooms.222.v2");
    if (!staleChannel) throw new Error("Expected the first room subscription");
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_error", {
      status: 503,
    });

    await vi.advanceTimersByTimeAsync(5_000);
    staleChannel.emit("pusher:subscription_succeeded");

    expect(service.getConnectionStatus().channels).toEqual([]);
  });

  it("resumes an expired room retry when the current Pusher client reconnects", async () => {
    vi.useFakeTimers();
    const pusher = makeReconnectPusher("disconnected");
    const service = await connectWith(pusher);
    await service.joinChannel("flaky", 222, 2);
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_error", {
      status: 503,
    });
    pusher.connection.state = "disconnected";
    await vi.advanceTimersByTimeAsync(5_000);
    pusher.subscribe.mockClear();

    pusher.__emitConnection("connected");

    expect(pusher.subscribe.mock.calls.map(([name]) => name)).toEqual([
      "chatrooms.222.v2",
      "chatrooms.222",
    ]);
  });

  it("retries when Pusher reports authorization failure before handlers bind", async () => {
    vi.useFakeTimers();
    const pusher = makeReconnectPusher("disconnected");
    pusher.__failNextSubscriptionSynchronously("chatrooms.222.v2");
    const service = await connectWith(pusher);

    await service.joinChannel("flaky", 222, 2);

    expect(service.getConnectionStatus().channels).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("accepts acknowledgement after the current Pusher client reconnects", async () => {
    vi.useFakeTimers();
    const pusher = makeReconnectPusher("disconnected");
    const service = await connectWith(pusher);
    await service.joinChannel("flaky", 222, 2);
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_succeeded");

    pusher.__emitConnection("disconnected");
    expect(service.getConnectionStatus().channels).toEqual([]);
    pusher.__emitConnection("connected");
    pusher.__emitChannel("chatrooms.222.v2", "pusher:subscription_succeeded");

    expect(service.getConnectionStatus().channels).toEqual(["flaky"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("KickChatService polls", () => {
  it("emits the poll Kick wraps in the PollUpdateEvent body", async () => {
    const pusher = makeReconnectPusher("disconnected");
    vi.mocked(Pusher).mockImplementationOnce(function makePusher() {
      return pusher as unknown as Pusher;
    });
    const service = new KickChatService(chatChannelLifecycle);
    const connecting = service.connect();
    await Promise.resolve();
    pusher.__emitConnection("connected");
    await connecting;
    const polls: KickPoll[] = [];
    service.on("pollUpdate", (poll) => polls.push(poll));
    await service.joinChannel("ahapulco", 222, 2);

    pusher.__emitChannel("chatrooms.222.v2", "App\\Events\\PollUpdateEvent", {
      poll: {
        title: "What next?",
        options: [
          { id: 0, label: "Stream", votes: 19 },
          { id: 1, label: "Family", votes: 10 },
        ],
        duration: 300,
        remaining: 38,
        result_display_duration: 300,
        has_voted: false,
        voted_option_id: null,
      },
    });

    expect(polls).toEqual([
      expect.objectContaining({ title: "What next?", remaining: 38, channel: "ahapulco" }),
    ]);
  });
});

describe("KickChatService channel-scoped release eviction", () => {
  it("keeps a channel bucket while another panel still holds it, then evicts on the last release", async () => {
    const { service, internals } = makeService();
    const channelKey = seedKickBucket("xqc");
    const pusherChannel = { unbind_all: vi.fn() };
    internals.channels.set("xqc", makeInternalChannelInfo("xqc", 1, 2, pusherChannel));

    service.acquire("xqc");
    service.acquire("xqc");

    await service.release("xqc");

    expect(useChatStore.getState().messagesByChannel[channelKey]).toHaveLength(1);
    expect(useChatStore.getState().pausedChannels.has(channelKey)).toBe(true);
    expect(internals.channels.has("xqc")).toBe(true);
    expect(pusherChannel.unbind_all).not.toHaveBeenCalled();

    await service.release("xqc");

    expect(useChatStore.getState().messagesByChannel[channelKey]).toBeUndefined();
    expect(useChatStore.getState().pausedChannels.has(channelKey)).toBe(false);
    expect(internals.channels.has("xqc")).toBe(false);
  });

  it("evicts active channel buckets during force shutdown", async () => {
    const { service, internals } = makeService();
    const channelKey = seedKickBucket("xqc");
    const pusher = {
      connection: { unbind_all: vi.fn() },
      disconnect: vi.fn(),
    };
    (service as unknown as { pusher: typeof pusher }).pusher = pusher;
    internals.channels.set("xqc", makeInternalChannelInfo("xqc", 1, 2, { unbind_all: vi.fn() }));
    service.acquire("xqc");

    await service.forceShutdown();

    expect(useChatStore.getState().messagesByChannel[channelKey]).toBeUndefined();
    expect(useChatStore.getState().pausedChannels.has(channelKey)).toBe(false);
    expect(internals.channelUsers.has("xqc")).toBe(false);
  });
});

// Guards: pending Kick sends reserve rolling-window capacity before the IPC transport settles.
// Guards: failed Kick sends release their reservation, while successful sends consume exactly one slot.
// Guards: optimistic Kick echoes use learned Pusher presentation or a stable non-white fallback and identify their provenance.
describe("KickChatService.sendMessage", () => {
  beforeEach(() => {
    kickChatApi.sendMessage.mockResolvedValue({
      ok: true,
      messageId: "01JAXK8N",
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    kickChatApi.sendMessage.mockReset();
    kickChatApi.ensureSendWindowReady.mockClear();
    kickChatApi.disposeSendWindow.mockClear();
    kickChatApi.setSendWindowComposerRetention.mockClear();
  });

  it("sends the chatroom id and content through the page-context transport", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    await service.sendMessage("ac7ionman", "hello");
    expect(kickChatApi.sendMessage).toHaveBeenCalledWith(999_111, "hello", "ac7ionman");
    const [firstArg] = kickChatApi.sendMessage.mock.calls[0]!;
    expect(firstArg).not.toBe(42);
  });

  it("rejects the 11th concurrent send before transport while 10 sends are pending", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const pendingSends: Array<{
      resolve: (result: { ok: true; messageId: string }) => void;
    }> = [];
    kickChatApi.sendMessage.mockImplementation(
      () =>
        new Promise<{ ok: true; messageId: string }>((resolve) => pendingSends.push({ resolve }))
    );

    const sends = Array.from({ length: 10 }, (_, index) =>
      service.sendMessage("ac7ionman", `message-${index}`)
    );

    const rejectedSend = service.sendMessage("ac7ionman", "message-10");
    expect(kickChatApi.sendMessage).toHaveBeenCalledTimes(10);
    await expect(rejectedSend).rejects.toThrow("Message rate limit exceeded");

    pendingSends.forEach(({ resolve }, index) =>
      resolve({ ok: true, messageId: `message-${index}` })
    );
    await Promise.all(sends);
  });

  it("restores capacity after a failed send and counts each successful send once", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));

    kickChatApi.sendMessage.mockRejectedValueOnce(new Error("transport failed"));
    await expect(service.sendMessage("ac7ionman", "failed-message")).rejects.toThrow(
      "transport failed"
    );

    kickChatApi.sendMessage.mockResolvedValue({ ok: true, messageId: "sent" });
    for (let index = 0; index < 10; index += 1) {
      await expect(service.sendMessage("ac7ionman", `message-${index}`)).resolves.toBeUndefined();
    }

    await expect(service.sendMessage("ac7ionman", "message-10")).rejects.toThrow(
      "Message rate limit exceeded"
    );
    expect(kickChatApi.sendMessage).toHaveBeenCalledTimes(11);
  });

  it("surfaces auth-expired as an actionable error with reconnect hint", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    kickChatApi.sendMessage.mockResolvedValueOnce({
      ok: false,
      kind: "auth-expired",
      message: "Kick session expired — reconnect Kick in Settings.",
    });
    await expect(service.sendMessage("ac7ionman", "hi")).rejects.toThrow(/reconnect Kick/i);
  });

  it("optimistic echo uses pre-rendered fragments when provided (emote images, not raw text)", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const messages: ChatMessage[] = [];
    service.on("message", (m) => messages.push(m));
    const fragments = [
      { type: "text" as const, content: "hi " },
      {
        type: "emote" as const,
        id: "12345",
        name: "PeepoClap",
        url: "https://files.kick.com/emotes/12345/fullsize",
        isAnimated: false,
        isZeroWidth: false,
      },
    ];
    await service.sendMessage(
      "ac7ionman",
      "hi PeepoClap",
      { id: 7, username: "me", slug: "me" },
      fragments
    );
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toEqual(fragments);
    // rawContent stays the wire string for parity with the inbound Pusher shape.
    expect(messages[0].rawContent).toBe("hi PeepoClap");
  });

  // Guards: local Kick reply echoes must render with the same replyTo row as incoming Kick/Twitch replies.
  it("optimistic echo includes local reply metadata when provided", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const messages: ChatMessage[] = [];
    service.on("message", (m) => messages.push(m));
    const replyTo = {
      parentMessageId: "parent-1",
      parentUserId: "parent-user",
      parentUsername: "alice",
      parentDisplayName: "Alice",
      parentMessageBody: "hello there",
    };
    const fragments = [{ type: "text" as const, content: "hi back" }];

    await service.sendMessage(
      "ac7ionman",
      "@alice hi back",
      { id: 7, username: "me", slug: "me" },
      fragments,
      replyTo
    );

    expect(messages).toHaveLength(1);
    expect(messages[0].content).toEqual(fragments);
    expect(messages[0].rawContent).toBe("@alice hi back");
    expect(messages[0].replyTo).toEqual(replyTo);
  });

  it("optimistic echo falls back to a single text fragment when fragments are omitted", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const messages: ChatMessage[] = [];
    service.on("message", (m) => messages.push(m));
    await service.sendMessage("ac7ionman", "hi", { id: 7, username: "me", slug: "me" });
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toEqual([{ type: "text", content: "hi" }]);
  });

  it("optimistic echo uses a deterministic username color and marks its provenance", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const messages: ChatMessage[] = [];
    service.on("message", (message) => messages.push(message));

    await service.sendMessage("ac7ionman", "hi", { id: 7, username: "Me", slug: "me" });

    expect(messages[0]).toMatchObject({
      color: expect.not.stringMatching(/^#fff(?:fff)?$/i),
      isOptimistic: true,
    });
  });

  it("optimistic echo reuses authoritative Pusher color even when the sender has no badges", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const messages: ChatMessage[] = [];
    service.on("message", (message) => messages.push(message));
    internals.handleChatMessage(
      {
        id: "authoritative-1",
        chatroom_id: 999_111,
        content: "first",
        type: "message",
        created_at: "2026-08-30T12:00:00Z",
        sender: {
          id: 7,
          username: "Me",
          slug: "me",
          identity: { color: "#53FC18", badges: [] },
        },
      },
      "ac7ionman"
    );

    await service.sendMessage("ac7ionman", "second", { id: 7, username: "Me", slug: "me" });

    expect(messages[1]).toMatchObject({ color: "#53FC18", badges: [], isOptimistic: true });
  });

  it("optimistic echo does not synthesize a moderator badge for the signed-in Kick user", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const messages: ChatMessage[] = [];
    service.on("message", (m) => messages.push(m));

    service.setModeratorState("ac7ionman", true);
    await service.sendMessage("ac7ionman", "mod hi", { id: 7, username: "me", slug: "me" });

    service.setModeratorState("ac7ionman", false);
    await service.sendMessage("ac7ionman", "viewer hi", { id: 7, username: "me", slug: "me" });

    expect(messages[0].badges.some((badge: { setId: string }) => badge.setId === "moderator")).toBe(
      false
    );
    expect(messages[1].badges.some((badge: { setId: string }) => badge.setId === "moderator")).toBe(
      false
    );
  });

  it("optimistic echo strips stale cached moderator badges but keeps ordinary badges", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    const messages: ChatMessage[] = [];
    service.on("message", (m) => messages.push(m));
    const cachedPresentation = new Map<
      string,
      {
        color: string;
        badges: Array<{ setId: string; version: string; imageUrl: string; title: string }>;
      }
    >([
      [
        "7",
        {
          color: "#53FC18",
          badges: [
            { setId: "subscriber", version: "1", imageUrl: "", title: "Subscriber" },
            { setId: "moderator", version: "1", imageUrl: "", title: "Moderator" },
          ],
        },
      ],
    ]);
    internals.senderPresentationCache.set("ac7ionman", cachedPresentation);

    service.setModeratorState("ac7ionman", true);
    await service.sendMessage("ac7ionman", "cached badge hi", {
      id: 7,
      username: "me",
      slug: "me",
    });

    expect(messages[0].badges.map((badge: { setId: string }) => badge.setId)).toEqual([
      "subscriber",
    ]);
  });

  it("incoming broadcaster messages drop Kick moderator badges before rendering and caching", () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 7));
    const messages: ChatMessage[] = [];
    service.on("message", (m) => messages.push(m));
    const event: KickChatMessageEvent = {
      id: "msg-broadcaster-1",
      chatroom_id: 999_111,
      content: "broadcaster hi",
      type: "message",
      created_at: "2026-06-28T20:00:00Z",
      sender: {
        id: 7,
        username: "Me",
        slug: "me",
        identity: {
          color: "#53FC18",
          badges: [
            { type: "broadcaster", text: "Broadcaster" },
            { type: "moderator", text: "Moderator" },
            { type: "subscriber", text: "Sub", count: 3 },
          ],
        },
      },
    };

    internals.handleChatMessage(event, "ac7ionman");

    expect(messages).toHaveLength(1);
    expect(messages[0].badges.map((badge: { setId: string }) => badge.setId)).toEqual([
      "broadcaster",
      "subscriber",
    ]);
    const cache = internals.senderPresentationCache.get("ac7ionman")?.get("7")?.badges;
    if (!cache) throw new Error("Expected sender badge cache entry");
    expect(cache.map((badge: { setId: string }) => badge.setId)).toEqual([
      "broadcaster",
      "subscriber",
    ]);
  });

  it("surfaces rate-limited cleanly", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    kickChatApi.sendMessage.mockResolvedValueOnce({
      ok: false,
      kind: "rate-limited",
      message: "Slow down — Kick rate limit.",
      retryAfterSeconds: 5,
    });
    await expect(service.sendMessage("ac7ionman", "hi")).rejects.toThrow(/Slow down/);
  });
});

describe("KickChatService send-window retention", () => {
  // Guards: read-only Kick chat must not retain the hidden kick.com send window during Home startup.
  // Guards: composer retention is ref-counted so one composer unmount cannot release another composer's warm send path.
  beforeEach(() => {
    kickChatApi.ensureSendWindowReady.mockClear();
    kickChatApi.disposeSendWindow.mockClear();
    kickChatApi.setSendWindowComposerRetention.mockClear();
  });

  it("joining receive chat does not retain the hidden send window", async () => {
    const { service, internals } = makeService();
    internals.pusher = {
      connection: { state: "connected" },
      subscribe: vi.fn(() => makeFakePusherChannel()),
    };
    internals.connectionState = "connected";
    await service.joinChannel("ac7ionman", 999_111, 42);
    expect(kickChatApi.ensureSendWindowReady).not.toHaveBeenCalled();
    expect(kickChatApi.setSendWindowComposerRetention).not.toHaveBeenCalled();
    expect(internals.channels.has("ac7ionman")).toBe(true);
  });

  it("retains the send window while any composer is mounted", () => {
    const { service } = makeService();

    service.acquireSendWindowRetention();
    service.acquireSendWindowRetention();
    service.releaseSendWindowRetention();

    expect(kickChatApi.setSendWindowComposerRetention).toHaveBeenCalledTimes(1);
    expect(kickChatApi.setSendWindowComposerRetention).toHaveBeenCalledWith({
      kind: "retain",
      leaseId: "kick-chat-service",
    });

    service.releaseSendWindowRetention();

    expect(kickChatApi.setSendWindowComposerRetention).toHaveBeenCalledTimes(2);
    expect(kickChatApi.setSendWindowComposerRetention).toHaveBeenLastCalledWith({
      kind: "release",
      leaseId: "kick-chat-service",
    });
  });

  it("leaveChannel does not release composer-owned send-window retention", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    internals.pusher = {
      connection: { state: "connected" },
      unsubscribe: vi.fn(),
    };
    await service.leaveChannel("ac7ionman");
    expect(kickChatApi.setSendWindowComposerRetention).not.toHaveBeenCalled();
    expect(kickChatApi.disposeSendWindow).not.toHaveBeenCalled();
  });

  it("leaveChannel that leaves other channels active does NOT dispose", async () => {
    const { service, internals } = makeService();
    internals.channels.set("ac7ionman", makeInternalChannelInfo("ac7ionman", 999_111, 42));
    internals.channels.set("xqc", makeInternalChannelInfo("xqc", 1, 2));
    internals.pusher = {
      connection: { state: "connected" },
      unsubscribe: vi.fn(),
    };
    kickChatApi.disposeSendWindow.mockClear();
    await service.leaveChannel("ac7ionman");
    expect(kickChatApi.disposeSendWindow).not.toHaveBeenCalled();
  });

  it("forceShutdown disposes the window", async () => {
    const { service } = makeService();
    service.acquireSendWindowRetention();
    kickChatApi.disposeSendWindow.mockClear();
    kickChatApi.setSendWindowComposerRetention.mockClear();
    await service.forceShutdown();
    expect(kickChatApi.disposeSendWindow).toHaveBeenCalled();
    expect(kickChatApi.setSendWindowComposerRetention).toHaveBeenCalledWith({
      kind: "release",
      leaseId: "kick-chat-service",
    });
    kickChatApi.setSendWindowComposerRetention.mockClear();
    service.releaseSendWindowRetention();
    expect(kickChatApi.setSendWindowComposerRetention).not.toHaveBeenCalled();
  });
});

describe("KickChatService teardown does not race the Pusher socket close", () => {
  // Guards: leaveChannel must skip pusher.unsubscribe when connection.state is not 'connected' — pusher-js otherwise tries to flush the unsubscribe frame on a closing/closed socket and logs "WebSocket is already in CLOSING or CLOSED state"
  // Guards: leaveChannel must also skip pusher.unsubscribe when the raw WebSocket is already CLOSING/CLOSED even if Pusher's public state still says connected
  // Guards: final-user release must not enqueue channel unsubscribe frames immediately before shutdown closes the shared Pusher socket
  // Guards: disconnect() must defer closing a CONNECTING raw WebSocket until it opens, preventing the browser-level "WebSocket is closed before the connection is established" console error
  // Guards: disconnect() must not call pusher.unsubscribe per channel — closing the socket implicitly unsubscribes server-side, and the explicit frame races the close
  // Guards: forceShutdown() must keep per-channel unbind_all() (local closure cleanup) but drop pusher.unsubscribe (socket-touching frame that races the disconnect)
  function makePusherStub(
    state: "connected" | "disconnected" | "connecting" | "unavailable" | "failed",
    socketReadyState: number = 1
  ) {
    const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
    return {
      connection: {
        state,
        connection: {
          transport: {
            state: socketReadyState === 1 ? "open" : "connecting",
            socket: { readyState: socketReadyState },
          },
        },
        bind: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
          const existing = handlers.get(event) ?? new Set();
          existing.add(handler);
          handlers.set(event, existing);
        }),
        unbind: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
          handlers.get(event)?.delete(handler);
        }),
        unbind_all: vi.fn(() => handlers.clear()),
      },
      unsubscribe: vi.fn(),
      disconnect: vi.fn(),
      __emitConnection: (event: string, ...args: unknown[]) => {
        for (const handler of handlers.get(event) ?? []) handler(...args);
      },
    };
  }

  function joinFakeChannel(
    internals: ServiceInternals,
    slug: string,
    chatroomId: number,
    pusherChannel: { unbind_all: () => void }
  ): void {
    internals.channels.set(
      slug,
      makeInternalChannelInfo(slug, chatroomId, chatroomId + 1, pusherChannel)
    );
  }

  it.each(["disconnect", "forceShutdown"] as const)(
    "%s cancels an in-flight connection wait without a delayed timeout error",
    async (teardown) => {
      vi.useFakeTimers();
      const pusher = makePusherStub("connecting", 0);
      vi.mocked(Pusher).mockImplementationOnce(function makeConnectingPusher() {
        return pusher as unknown as Pusher;
      });
      const service = new KickChatService(chatChannelLifecycle);
      const errors: Error[] = [];
      service.on("error", (error) => errors.push(error));

      const connection = service.connect();
      await Promise.resolve();
      expect(vi.getTimerCount()).toBe(1);

      await service[teardown]();
      expect(vi.getTimerCount()).toBe(0);
      await expect(connection).resolves.toBeUndefined();

      await vi.advanceTimersByTimeAsync(45_000);

      expect(errors).toEqual([]);
      expect(pusher.connection.unbind).toHaveBeenCalledWith("connected", expect.any(Function));
      expect(pusher.connection.unbind).toHaveBeenCalledWith("failed", expect.any(Function));
    }
  );

  it("leaveChannel does not call pusher.unsubscribe when the socket is already disconnected", async () => {
    const { service, internals } = makeService();
    const pusher = makePusherStub("disconnected");
    (service as unknown as { pusher: typeof pusher }).pusher = pusher;
    const pusherChannel = { unbind_all: vi.fn() };
    joinFakeChannel(internals, "ac7ionman", 999_111, pusherChannel);

    await service.leaveChannel("ac7ionman");

    expect(pusher.unsubscribe).not.toHaveBeenCalled();
    expect(internals.channels.has("ac7ionman")).toBe(false);
    expect(pusherChannel.unbind_all).toHaveBeenCalledOnce();
  });

  it("leaveChannel does not call pusher.unsubscribe when Pusher still says connected but the raw socket is closing", async () => {
    const { service, internals } = makeService();
    const pusher = makePusherStub("connected", 2);
    (service as unknown as { pusher: typeof pusher }).pusher = pusher;
    const pusherChannel = { unbind_all: vi.fn() };
    joinFakeChannel(internals, "ac7ionman", 999_111, pusherChannel);

    await service.leaveChannel("ac7ionman");

    expect(pusher.unsubscribe).not.toHaveBeenCalled();
    expect(internals.channels.has("ac7ionman")).toBe(false);
    expect(pusherChannel.unbind_all).toHaveBeenCalledOnce();
  });

  it("release does not enqueue unsubscribe frames when the final user is about to disconnect the socket", async () => {
    const { service, internals } = makeService();
    const pusher = makePusherStub("connected");
    (service as unknown as { pusher: typeof pusher }).pusher = pusher;
    const pusherChannel = { unbind_all: vi.fn() };
    joinFakeChannel(internals, "ac7ionman", 999_111, pusherChannel);
    service.acquire("ac7ionman");

    await service.release("ac7ionman");

    expect(pusher.unsubscribe).not.toHaveBeenCalled();
    expect(pusher.disconnect).toHaveBeenCalledOnce();
    expect(internals.channels.has("ac7ionman")).toBe(false);
    expect(pusherChannel.unbind_all).toHaveBeenCalledOnce();
  });

  it("disconnect does not call pusher.unsubscribe per channel; only pusher.disconnect", async () => {
    const { service, internals } = makeService();
    const pusher = makePusherStub("connected");
    (service as unknown as { pusher: typeof pusher }).pusher = pusher;
    joinFakeChannel(internals, "ac7ionman", 999_111, { unbind_all: vi.fn() });
    joinFakeChannel(internals, "xqc", 1_234, { unbind_all: vi.fn() });

    await service.disconnect();

    expect(pusher.unsubscribe).not.toHaveBeenCalled();
    expect(pusher.disconnect).toHaveBeenCalledOnce();
  });

  it("disconnect waits for a connecting raw socket to open before closing Pusher", async () => {
    const { service, internals } = makeService();
    const pusher = makePusherStub("connecting", 0);
    (service as unknown as { pusher: typeof pusher }).pusher = pusher;
    joinFakeChannel(internals, "ac7ionman", 999_111, { unbind_all: vi.fn() });

    await service.disconnect();

    expect(pusher.unsubscribe).not.toHaveBeenCalled();
    expect(pusher.disconnect).not.toHaveBeenCalled();
    expect(pusher.connection.bind).toHaveBeenCalledWith("connected", expect.any(Function));

    pusher.connection.state = "connected";
    pusher.connection.connection.transport.state = "open";
    pusher.connection.connection.transport.socket.readyState = 1;
    pusher.__emitConnection("connected");

    expect(pusher.disconnect).toHaveBeenCalledOnce();
    expect(pusher.connection.unbind).toHaveBeenCalledWith("connected", expect.any(Function));
    expect(pusher.connection.unbind).toHaveBeenCalledWith("failed", expect.any(Function));
    expect(pusher.connection.unbind).toHaveBeenCalledWith("disconnected", expect.any(Function));
  });

  it("forceShutdown unbinds per-channel handlers but does not call pusher.unsubscribe", async () => {
    const { service, internals } = makeService();
    const pusher = makePusherStub("connected");
    (service as unknown as { pusher: typeof pusher }).pusher = pusher;
    const chan1 = { unbind_all: vi.fn() };
    const chan2 = { unbind_all: vi.fn() };
    joinFakeChannel(internals, "ac7ionman", 999_111, chan1);
    joinFakeChannel(internals, "xqc", 1_234, chan2);

    await service.forceShutdown();

    expect(chan1.unbind_all).toHaveBeenCalledOnce();
    expect(chan2.unbind_all).toHaveBeenCalledOnce();
    expect(pusher.connection.unbind_all).toHaveBeenCalledOnce();
    expect(pusher.unsubscribe).not.toHaveBeenCalled();
    expect(pusher.disconnect).toHaveBeenCalledOnce();
  });
});
