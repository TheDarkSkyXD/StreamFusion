import type { WatchChatMessage } from "../capabilities/watch-chat";

export type MentionRange = {
  readonly start: number;
  readonly end: number;
  readonly query: string;
};

export type MentionCandidate = {
  readonly username: string;
  readonly displayName: string;
};

const NAME_CHARACTER = /[A-Za-z0-9_]/;
const SUGGESTION_LIMIT = 5;

export function mentionsUser(text: string, username: string | undefined) {
  if (!username) return false;
  const name = username.toLowerCase();
  for (const match of text.matchAll(/(?:^|\s)@([A-Za-z0-9_]+)/g))
    if (match[1]?.toLowerCase() === name) return true;
  return false;
}

/** The `@name` word the cursor sits in, matching desktop chat completion. */
export function mentionRange(
  value: string,
  cursor: number,
): MentionRange | null {
  if (cursor < 1 || cursor > value.length) return null;
  let start = cursor - 1;
  while (start >= 0 && NAME_CHARACTER.test(value.charAt(start))) start -= 1;
  if (value.charAt(start) !== "@") return null;
  if (start > 0 && !/\s/.test(value.charAt(start - 1))) return null;
  let end = cursor;
  while (end < value.length && NAME_CHARACTER.test(value.charAt(end))) end += 1;
  return { start, end, query: value.slice(start + 1, cursor) };
}

/** Recent chatters matching `query`, newest first, with name prefix matches ahead. */
export function mentionSuggestions(
  messages: readonly WatchChatMessage[],
  query: string,
  viewer: string | undefined,
): readonly MentionCandidate[] {
  const wanted = query.toLowerCase();
  const self = viewer?.toLowerCase();
  const seen = new Set<string>();
  const prefix: MentionCandidate[] = [];
  const inner: MentionCandidate[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const username = message?.username;
    if (!message || !username || message.kind === "notice") continue;
    const key = username.toLowerCase();
    if (key === self || seen.has(key)) continue;
    seen.add(key);
    const display = message.displayName.toLowerCase();
    const candidate = { username, displayName: message.displayName };
    if (key.startsWith(wanted) || display.startsWith(wanted))
      prefix.push(candidate);
    else if (key.includes(wanted) || display.includes(wanted))
      inner.push(candidate);
    if (prefix.length >= SUGGESTION_LIMIT) break;
  }
  return [...prefix, ...inner].slice(0, SUGGESTION_LIMIT);
}

export function completeMention(
  value: string,
  range: MentionRange,
  username: string,
) {
  const after = value.slice(range.end).replace(/^ /, "");
  const insertion = `@${username} `;
  const text = `${value.slice(0, range.start)}${insertion}${after}`;
  return { text, cursor: range.start + insertion.length };
}
