import { readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, join, relative } from "node:path";
import type { Bot, ChannelMessage } from "../shared/types.ts";
import { getPluginDatabase, type PluginDatabase } from "./db.ts";
import { botMemoryPath, botWorkspaceDir } from "./storage.ts";

export interface BotActionRecord {
  summary: string;
  mutating: boolean;
  failed: boolean;
  at: string;
}

export interface AgentIdleCheckFacts {
  isWorking: boolean;
  backgroundWorkCount?: number;
  queuedInputsCount?: number;
  hasPendingDelivery?: boolean;
}

export interface RotationDecisionInput {
  hasExistingSession: boolean;
  isDormant?: boolean;
  isWorking: boolean;
  backgroundWorkCount?: number;
  queuedInputsCount?: number;
  hasPendingDelivery?: boolean;
  idleMs: number;
  sessionTurns: number;
  contextTokens?: number;
  idleThresholdMs: number;
  minTurns: number;
  minTokens?: number;
}

export interface UsageLike {
  inputTokens?: number;
  cachedInputTokens?: number;
  contextWindowUsedTokens?: number;
}

export interface ConstructedContextInput {
  dataDir: string;
  bot: Bot;
  recentMessages: ReadonlyArray<{ channelName: string; message: ChannelMessage }>;
  recentActions: readonly BotActionRecord[];
  wakeMessage: string;
  nowMs?: number;
}

const MAX_STORED_ACTIONS = 50;
const INCLUDED_ACTIONS = 12;
const MEMORY_INDEX_MAX_BYTES = 16 * 1024;
const RECENT_FILE_WINDOW_MS = 2 * 60 * 60_000; // 2 hours
const MAX_OBJECTS_IN_PLAY = 16;
const MAX_SCAN_DEPTH = 3;
const MAX_INLINE_FILE_BYTES = 32 * 1024;
const MAX_SNIPPET_CHARS = 400;
const MAX_SNIPPET_LINES = 10;

const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", ".cache", "__pycache__"]);

const BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".mp3",
  ".mp4",
  ".mov",
  ".woff",
  ".woff2",
  ".sqlite",
  ".db",
]);

/**
 * Exclude sensitive filenames/paths so Constructed Initial Context never leaks
 * secrets or credentials into a fresh session prompt.
 */
export function isSensitivePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").toLowerCase();
  const base = basename(normalized);
  if (base === ".ds_store") return true;
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base.startsWith("credentials") || base.startsWith("id_rsa") || base.startsWith("id_ed25519")) {
    return true;
  }
  if (/\.(pem|p12|pfx|key|jks|keystore)$/i.test(base)) return true;
  if (/(^|[._/-])(secret|secrets|token|tokens|apikey|api_key|private_key|password|passwd)([._/-]|$)/i.test(normalized)) {
    return true;
  }
  return false;
}

/**
 * Extract current context size (tokens) from a Paseo `AgentUsage` snapshot.
 * Prefers `contextWindowUsedTokens` when reported by the provider, falling back
 * to `inputTokens + cachedInputTokens`.
 */
export function extractContextTokens(usage: UsageLike | null | undefined): number | null {
  if (!usage) return null;
  if (typeof usage.contextWindowUsedTokens === "number" && Number.isFinite(usage.contextWindowUsedTokens)) {
    return Math.max(0, Math.round(usage.contextWindowUsedTokens));
  }
  const input = typeof usage.inputTokens === "number" && Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0;
  const cached =
    typeof usage.cachedInputTokens === "number" && Number.isFinite(usage.cachedInputTokens)
      ? usage.cachedInputTokens
      : 0;
  const total = input + cached;
  return total > 0 ? Math.round(total) : null;
}

/**
 * Unified idle gate (inspired by Raft's `agentIdle.ts`):
 * a bot's conversation session may be hibernated or rotated only when no turn,
 * provider background work, queued input, or pending wake delivery is active.
 * Detached `proc` OS jobs do NOT block session idle/hibernation.
 */
export function isBotSessionIdle(facts: AgentIdleCheckFacts): boolean {
  if (facts.isWorking) return false;
  if ((facts.backgroundWorkCount ?? 0) > 0) return false;
  if ((facts.queuedInputsCount ?? 0) > 0) return false;
  if (facts.hasPendingDelivery) return false;
  return true;
}

/**
 * Pure cold-wake session rotation / idle-hibernation check:
 * - Waking from dormancy always seeds with Constructed Initial Context.
 * - A live session rotates/hibernates when strictly idle, quiet past the
 *   prompt-cache TTL (`idleThresholdMs`), AND large enough by either real
 *   context tokens (`contextTokens >= minTokens`) or turn count (`sessionTurns >= minTurns`).
 */
export function shouldRotateSession(input: RotationDecisionInput): boolean {
  if (
    !isBotSessionIdle({
      isWorking: input.isWorking,
      backgroundWorkCount: input.backgroundWorkCount,
      queuedInputsCount: input.queuedInputsCount,
      hasPendingDelivery: input.hasPendingDelivery,
    })
  ) {
    return false;
  }
  if (!input.hasExistingSession) {
    return Boolean(input.isDormant);
  }
  if (input.idleMs < input.idleThresholdMs) return false;
  const minTokens = input.minTokens ?? 0;
  const contextTokens = input.contextTokens ?? 0;
  const largeByTokens = minTokens > 0 && contextTokens >= minTokens;
  const largeByTurns = input.sessionTurns >= input.minTurns;
  return largeByTokens || largeByTurns;
}

function formatAge(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s ago`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)}h ago`;
  return `${Math.round(ms / 86_400_000)}d ago`;
}

function formatTimeShort(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "--:--";
  const hh = String(dt.getHours()).padStart(2, "0");
  const mm = String(dt.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

async function scanWorkspaceFiles(
  rootDir: string,
  currentDir: string,
  depth: number,
  out: Array<{ relPath: string; absPath: string; mtimeMs: number; size: number }>,
): Promise<void> {
  if (depth > MAX_SCAN_DEPTH || out.length >= 80) return;
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= 80) break;
    const absPath = join(currentDir, entry.name);
    const relPath = relative(rootDir, absPath).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || isSensitivePath(relPath)) continue;
      await scanWorkspaceFiles(rootDir, absPath, depth + 1, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (isSensitivePath(relPath)) continue;
    try {
      const info = await stat(absPath);
      out.push({ relPath, absPath, mtimeMs: info.mtimeMs, size: info.size });
    } catch {
      // Skip vanished files
    }
  }
}

async function readMemoryIndexBlock(dataDir: string, botId: string): Promise<string | null> {
  const file = botMemoryPath(dataDir, botId);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const totalBytes = Buffer.byteLength(trimmed, "utf8");
  let content = trimmed;
  let complete = true;
  if (totalBytes > MEMORY_INDEX_MAX_BYTES) {
    complete = false;
    content = Buffer.from(trimmed, "utf8").subarray(0, MEMORY_INDEX_MAX_BYTES).toString("utf8");
  }
  return [
    `<memory-index file="MEMORY.md" size="${totalBytes}B" complete="${complete}" note="no need to re-read MEMORY.md unless you change it">`,
    content,
    "</memory-index>",
  ].join("\n");
}

function buildRecentMessagesBlock(
  recentMessages: ReadonlyArray<{ channelName: string; message: ChannelMessage }>,
): string | null {
  if (recentMessages.length === 0) return null;
  const deduped: Array<{ channelName: string; message: ChannelMessage }> = [];
  const seen = new Set<string>();
  for (const item of recentMessages) {
    if (seen.has(item.message.id)) continue;
    seen.add(item.message.id);
    deduped.push(item);
  }
  const tail = deduped.slice(-25);
  const lines = tail.map(({ channelName, message }) => {
    const who = message.authorHandle ? `@${message.authorHandle}` : message.authorName;
    const text = message.text.replace(/\s+/g, " ").trim().slice(0, 320);
    return `[${formatTimeShort(message.createdAt)} #${channelName} ${message.id}] ${who}: ${text}`;
  });
  return [
    `<recent-messages count="${tail.length}" order="newest last" note="recent tail only; older messages not shown">`,
    ...lines,
    "</recent-messages>",
  ].join("\n");
}

async function buildObjectsInPlayBlock(
  dataDir: string,
  botId: string,
  nowMs: number,
): Promise<string | null> {
  const root = botWorkspaceDir(dataDir, botId);
  const found: Array<{ relPath: string; absPath: string; mtimeMs: number; size: number }> = [];
  await scanWorkspaceFiles(root, root, 0, found);
  if (found.length === 0) return null;

  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const top = found.slice(0, MAX_OBJECTS_IN_PLAY);
  const lines: string[] = [];

  for (const file of top) {
    const ageMs = Math.max(0, nowMs - file.mtimeMs);
    const isFresh = ageMs <= RECENT_FILE_WINDOW_MS;
    const header = `- ${file.relPath} (${file.size}B, modified ${formatAge(ageMs)})`;
    if (
      isFresh &&
      file.size > 0 &&
      file.size <= MAX_INLINE_FILE_BYTES &&
      !BINARY_EXTS.has(extname(file.relPath).toLowerCase())
    ) {
      try {
        const text = await readFile(file.absPath, "utf8");
        if (!text.includes("\0")) {
          const snippet = text
            .split("\n")
            .slice(0, MAX_SNIPPET_LINES)
            .join("\n")
            .trim()
            .slice(0, MAX_SNIPPET_CHARS);
          if (snippet) {
            lines.push(`${header}\n  ${snippet.replace(/\n/g, "\n  ")}`);
            continue;
          }
        }
      } catch {
        // Fall through to pointer-only entry
      }
    }
    lines.push(header);
  }

  return [
    `<objects-in-play workspace="${root}" note="files modified within 2h include a brief snippet; older files are path pointers only">`,
    ...lines,
    "</objects-in-play>",
  ].join("\n");
}

function buildRecentActionsBlock(recentActions: readonly BotActionRecord[]): string | null {
  if (recentActions.length === 0) return null;
  const total = recentActions.length;
  const tail = recentActions.slice(-INCLUDED_ACTIONS);
  const lines = tail.map((action) => {
    const flags = `${action.mutating ? "*" : ""}${action.failed ? "!" : ""}` || "·";
    return `${formatTimeShort(action.at)} [${flags}] ${action.summary}`;
  });
  return [
    `<recent-actions span="${tail.length} of ${total}" order="oldest first" legend="* mutating, ! failed">`,
    ...lines,
    "</recent-actions>",
  ].join("\n");
}

/**
 * Assemble a bounded Constructed Initial Context (no LLM summarization) and
 * attach the original wake message untouched.
 *
 * Follows Raft's three design rules:
 * 1. Never announce a session reset or context clear.
 * 2. Never hoist an "unresolved failures" header (mark failures inline with `!`).
 * 3. Keep blocks independent, bounded, and pointer-only for older files.
 */
export async function buildConstructedInitialContext(input: ConstructedContextInput): Promise<string> {
  const nowMs = input.nowMs ?? Date.now();
  const [memoryBlock, objectsBlock] = await Promise.all([
    readMemoryIndexBlock(input.dataDir, input.bot.id),
    buildObjectsInPlayBlock(input.dataDir, input.bot.id, nowMs),
  ]);
  const messagesBlock = buildRecentMessagesBlock(input.recentMessages);
  const actionsBlock = buildRecentActionsBlock(input.recentActions);

  const blocks = [memoryBlock, messagesBlock, objectsBlock, actionsBlock].filter(
    (b): b is string => Boolean(b),
  );

  if (blocks.length === 0) {
    return input.wakeMessage;
  }

  return `${blocks.join("\n\n")}\n\n${input.wakeMessage}`;
}

export class ActionLogStore {
  private readonly db: PluginDatabase;

  constructor(dataDir: string, db?: PluginDatabase) {
    this.db = db ?? getPluginDatabase(dataDir);
  }

  async record(botId: string, entry: { summary: string; mutating: boolean; failed: boolean }): Promise<void> {
    const cleanSummary = entry.summary.replace(/\s+/g, " ").trim().slice(0, 240);
    if (!cleanSummary) return;
    this.db.transaction(() => {
      this.db
        .prepare("INSERT INTO bot_actions (bot_id, summary, mutating, failed, at) VALUES (?, ?, ?, ?, ?)")
        .run(botId, cleanSummary, entry.mutating ? 1 : 0, entry.failed ? 1 : 0, new Date().toISOString());
      this.db
        .prepare(`
          DELETE FROM bot_actions
          WHERE bot_id = ? AND seq NOT IN (
            SELECT seq FROM bot_actions WHERE bot_id = ? ORDER BY seq DESC LIMIT ?
          )
        `)
        .run(botId, botId, MAX_STORED_ACTIONS);
    });
  }

  async list(botId: string): Promise<BotActionRecord[]> {
    const rows = this.db
      .prepare("SELECT summary, mutating, failed, at FROM bot_actions WHERE bot_id = ? ORDER BY seq ASC")
      .all(botId);
    return rows.map((r) => ({
      summary: String(r.summary),
      mutating: Boolean(r.mutating),
      failed: Boolean(r.failed),
      at: String(r.at),
    }));
  }
}
