import type { WatchChatPinnedMessage } from "../capabilities/watch-chat";
import { parseTwitchPinnedMessage } from "../domain/chat-pins";

const GQL_URL = "https://gql.twitch.tv/gql";
const CLIENT_ID = "kd1unb4b3q4t58fwlpcbzcbnm76a8fp";
const POLL_MS = 10_000;
const QUERY = `query PinnedMessagesByChannel($login: String!) {
  channel(name: $login) {
    pinnedChatMessages {
      edges {
        node {
          id
          endsAt
          pinnedBy { displayName }
          pinnedMessage {
            id
            sender { login displayName chatColor }
            content { text }
          }
        }
      }
    }
  }
}`;

/** Twitch IRC has no pin events, so this polls GraphQL like desktop and reports changes. */
export function watchTwitchPinnedMessage(input: {
  readonly fetch: typeof globalThis.fetch;
  readonly login: string;
  readonly signal: AbortSignal;
  readonly onPinned: (pin: WatchChatPinnedMessage | null) => void;
}): void {
  const login = input.login.trim().toLowerCase();
  let last: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poll = async () => {
    try {
      const response = await input.fetch(GQL_URL, {
        method: "POST",
        headers: { "Client-ID": CLIENT_ID, "Content-Type": "application/json" },
        body: JSON.stringify({
          operationName: "PinnedMessagesByChannel",
          variables: { login },
          query: QUERY,
        }),
        signal: input.signal,
      });
      if (response.ok && !input.signal.aborted) {
        const pin = parseTwitchPinnedMessage(await response.json());
        const signature = JSON.stringify(pin);
        if (signature !== last && !input.signal.aborted) {
          last = signature;
          input.onPinned(pin);
        }
      }
    } catch {
      // A failed poll keeps the last pin; the next poll retries.
    }
    if (!input.signal.aborted) timer = setTimeout(() => void poll(), POLL_MS);
  };
  input.signal.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });
  void poll();
}
