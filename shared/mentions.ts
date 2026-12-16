/**
 * Extracts `@handle` mentions from markdown prose while skipping fenced code
 * blocks, inline code spans, and blockquotes. Matches handles composed of
 * lowercase ASCII letters, digits, `_` and `-`, including when followed
 * directly by CJK punctuation or characters (e.g. `@ops帮我看一下`).
 */
export function extractMentionHandles(text: string): string[] {
  const handles = new Set<string>();
  const lines = text.split(/\r?\n/);
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (/^```|^~~~/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    // Skip markdown blockquotes so quoted messages do not re-trigger mentions.
    if (trimmed.startsWith(">")) continue;

    // Strip inline code spans (`...`) on this line before scanning.
    const prose = line.replace(/`[^`]*`/g, " ");
    const pattern = /(^|[^A-Za-z0-9_@/-])@([A-Za-z0-9][A-Za-z0-9_-]{0,31})/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(prose)) !== null) {
      const candidate = match[2]!.toLowerCase();
      // Ignore broadcast-style pseudo handles.
      if (candidate === "all" || candidate === "here" || candidate === "channel" || candidate === "everyone") {
        continue;
      }
      handles.add(candidate);
    }
  }
  return [...handles];
}

export interface MentionTarget {
  id: string;
  handle: string;
}

/**
 * Resolves extracted `@handle` tokens against a channel's member bots.
 * Supports CJK text glued after a handle (e.g. `@dev看下日志` resolves `dev`).
 */
export function resolveMentionedBotIds(text: string, members: readonly MentionTarget[]): string[] {
  if (members.length === 0) return [];
  const byHandle = new Map(members.map((member) => [member.handle.toLowerCase(), member.id]));
  const raw = extractMentionHandles(text);
  const resolved = new Set<string>();
  for (const token of raw) {
    const exact = byHandle.get(token);
    if (exact) resolved.add(exact);
  }
  return [...resolved];
}
