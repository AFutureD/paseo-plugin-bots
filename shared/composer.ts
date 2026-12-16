import { resolveMentionedBotIds } from "./mentions.ts";
import type { Bot, Channel } from "./types.ts";

export interface AutocompleteTrigger {
  kind: "mention" | "channel";
  query: string;
  start: number;
  end: number;
}

export interface MentionCandidateItem {
  kind: "mention";
  bot: Bot;
  inChannel: boolean;
}

export interface ChannelCandidateItem {
  kind: "channel";
  channel: Channel;
  isCurrent: boolean;
}

export type AutocompleteItem = MentionCandidateItem | ChannelCandidateItem;

const MENTION_TRIGGER_RE = /(?:^|[\s(\[{"'])(@([A-Za-z0-9_-]*))$/;
const CHANNEL_TRIGGER_RE = /(?:^|[\s(\[{"'])(#([A-Za-z0-9_-]*))$/;

/**
 * Detect whether the cursor sits inside an active `@handle` or `#channel`
 * autocomplete token (inspired by Raft's autocomplete triggers).
 */
export function detectAutocompleteTrigger(text: string, cursor: number): AutocompleteTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, safeCursor);

  const mentionMatch = MENTION_TRIGGER_RE.exec(before);
  if (mentionMatch) {
    const token = mentionMatch[1]!;
    const query = mentionMatch[2] ?? "";
    return {
      kind: "mention",
      query,
      start: safeCursor - token.length,
      end: safeCursor,
    };
  }

  const channelMatch = CHANNEL_TRIGGER_RE.exec(before);
  if (channelMatch) {
    const token = channelMatch[1]!;
    const query = channelMatch[2] ?? "";
    return {
      kind: "channel",
      query,
      start: safeCursor - token.length,
      end: safeCursor,
    };
  }

  return null;
}

function scoreMatch(haystack: string, needle: string): number {
  if (!needle) return 1;
  const lower = haystack.toLowerCase();
  if (lower === needle) return 4;
  if (lower.startsWith(needle)) return 3;
  if (lower.includes(needle)) return 2;
  return 0;
}

/**
 * Rank `@` mention candidates into two groups:
 * 1. `inChannel`: bots currently in this channel (woken immediately)
 * 2. `notInChannel`: other workspace bots (picking one auto-joins & mentions)
 */
export function rankMentionCandidates(
  bots: readonly Bot[],
  memberBotIds: readonly string[],
  query: string,
): {
  inChannel: MentionCandidateItem[];
  notInChannel: MentionCandidateItem[];
  items: MentionCandidateItem[];
} {
  const needle = query.trim().toLowerCase();
  const memberSet = new Set(memberBotIds);

  const scored = bots
    .filter((b) => !b.archived)
    .map((bot) => {
      const score = Math.max(scoreMatch(bot.handle, needle), scoreMatch(bot.name, needle));
      return { bot, score, inChannel: memberSet.has(bot.id) };
    })
    .filter((entry) => entry.score > 0);

  scored.sort((a, b) => {
    if (a.inChannel !== b.inChannel) return a.inChannel ? -1 : 1;
    if (a.score !== b.score) return b.score - a.score;
    return a.bot.handle.localeCompare(b.bot.handle);
  });

  const inChannel: MentionCandidateItem[] = [];
  const notInChannel: MentionCandidateItem[] = [];
  for (const entry of scored) {
    const item: MentionCandidateItem = {
      kind: "mention",
      bot: entry.bot,
      inChannel: entry.inChannel,
    };
    if (entry.inChannel) inChannel.push(item);
    else notInChannel.push(item);
  }

  return {
    inChannel,
    notInChannel,
    items: [...inChannel, ...notInChannel],
  };
}

/**
 * Rank `#` channel reference candidates by name / description match.
 */
export function rankChannelCandidates(
  channels: readonly Channel[],
  currentChannelId: string,
  query: string,
): ChannelCandidateItem[] {
  const needle = query.trim().toLowerCase();
  const scored = channels
    .filter((c) => !c.archived)
    .map((channel) => {
      const score = Math.max(
        scoreMatch(channel.name, needle),
        channel.description ? Math.min(2, scoreMatch(channel.description, needle)) : 0,
      );
      return { channel, score, isCurrent: channel.id === currentChannelId };
    })
    .filter((entry) => entry.score > 0);

  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? 1 : -1;
    return a.channel.name.localeCompare(b.channel.name);
  });

  return scored.map((entry) => ({
    kind: "channel",
    channel: entry.channel,
    isCurrent: entry.isCurrent,
  }));
}

/**
 * Replace an active trigger token with the chosen `@handle` or `#channel`
 * followed by a trailing space (unless a space already follows).
 */
export function applyAutocompleteSelection(
  text: string,
  trigger: AutocompleteTrigger,
  replacement: string,
): { nextText: string; nextCursor: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  const needsSpace = after.length === 0 || !/^\s/.test(after);
  const inserted = needsSpace ? `${replacement} ` : replacement;
  const nextText = `${before}${inserted}${after}`;
  return {
    nextText,
    nextCursor: before.length + inserted.length,
  };
}

/**
 * Return the list of member bots that will be woken if the current draft is sent.
 */
export function extractWillWakeBots(text: string, memberBots: readonly Bot[]): Bot[] {
  const ids = new Set(resolveMentionedBotIds(text, memberBots));
  return memberBots.filter((b) => ids.has(b.id));
}
