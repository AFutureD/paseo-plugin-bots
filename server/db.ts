import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  mode_id TEXT,
  main_agent_id TEXT,
  workspace_id TEXT,
  custom_cwd TEXT,
  session_turns INTEGER NOT NULL DEFAULT 0,
  last_context_tokens INTEGER NOT NULL DEFAULT 0,
  last_turn_ended_at TEXT,
  dormant_at TEXT,
  constructed_resets INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bots_handle ON bots(handle, archived);
CREATE INDEX IF NOT EXISTS idx_bots_agent ON bots(main_agent_id);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  project_path TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  human_last_read_version INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_channels_name ON channels(name, archived);

CREATE TABLE IF NOT EXISTS channel_members (
  channel_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  PRIMARY KEY (channel_id, bot_id),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS channel_seen_cursors (
  channel_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  seen_version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, bot_id),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS channel_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  author_kind TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_handle TEXT,
  author_color TEXT,
  text TEXT NOT NULL,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  source_kind TEXT NOT NULL DEFAULT 'chat',
  reply_to_id TEXT,
  edited_at TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_channel_ver ON channel_messages(channel_id, version);
CREATE INDEX IF NOT EXISTS idx_messages_created ON channel_messages(created_at DESC);

CREATE TABLE IF NOT EXISTS message_reactions (
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  PRIMARY KEY (message_id, emoji, actor_id),
  FOREIGN KEY (message_id) REFERENCES channel_messages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_reactions_channel ON message_reactions(channel_id, message_id);

CREATE TABLE IF NOT EXISTS message_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (message_id) REFERENCES channel_messages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_attachments_msg ON message_attachments(message_id);

CREATE TABLE IF NOT EXISTS message_reads (
  message_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (message_id, bot_id),
  FOREIGN KEY (message_id) REFERENCES channel_messages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_message_reads_channel ON message_reads(channel_id, message_id);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  message_id UNINDEXED,
  channel_id UNINDEXED,
  author_text,
  body,
  attachments_text,
  tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS held_drafts (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  text TEXT NOT NULL,
  base_version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_held_drafts_bot ON held_drafts(bot_id, expires_at);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  assignee_id TEXT,
  channel_id TEXT,
  source_channel_id TEXT,
  source_message_id TEXT,
  source_preview TEXT,
  created_by TEXT NOT NULL DEFAULT 'You',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_channel ON tasks(channel_id);
CREATE INDEX IF NOT EXISTS idx_tasks_source ON tasks(source_message_id);

CREATE TABLE IF NOT EXISTS task_comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'comment',
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_handle TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, created_at ASC);

CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  source_key TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  channel_id TEXT,
  message_id TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  unread INTEGER NOT NULL DEFAULT 1,
  delivery_state TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inbox_bot ON inbox_items(bot_id, unread, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_source ON inbox_items(bot_id, source_key, unread);

CREATE TABLE IF NOT EXISTS delivery_debt (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  inbox_item_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  channel_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_attempt_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_debt_bot ON delivery_debt(bot_id, created_at ASC);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL DEFAULT '',
  schedule_json TEXT NOT NULL,
  target_channel_id TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  next_fire_at TEXT,
  last_fired_at TEXT,
  last_woken_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(status, next_fire_at);
CREATE INDEX IF NOT EXISTS idx_reminders_bot ON reminders(bot_id, status);

CREATE TABLE IF NOT EXISTS proc_jobs (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  cwd TEXT NOT NULL,
  pid INTEGER,
  pgid INTEGER,
  state TEXT NOT NULL,
  restart_json TEXT NOT NULL,
  restart_count INTEGER NOT NULL DEFAULT 0,
  next_restart_at TEXT,
  started_at TEXT NOT NULL,
  exited_at TEXT,
  exit_code INTEGER,
  exit_signal TEXT,
  exit_reason TEXT,
  rss_bytes INTEGER,
  memory_max_bytes INTEGER NOT NULL DEFAULT 0,
  channel_id TEXT,
  start_identity TEXT
);
CREATE INDEX IF NOT EXISTS idx_proc_bot_state ON proc_jobs(bot_id, state);

CREATE TABLE IF NOT EXISTS bot_actions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  mutating INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_actions_bot ON bot_actions(bot_id, seq DESC);
`;

function safeReadJson<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function safeBackupPath(backupRoot: string, sourcePath: string, relName: string): void {
  if (!existsSync(sourcePath)) return;
  try {
    mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
    renameSync(sourcePath, join(backupRoot, relName));
  } catch {
    // Non-fatal if backup move fails.
  }
}

/**
 * Single-file SQLite WAL database (`bots.db`, powered by Node 24's built-in
 * `node:sqlite`) with FTS5 trigram full-text search and automatic one-time
 * migration from legacy JSON files.
 *
 * File-oriented artifacts (`MEMORY.md`, daily markdown logs, bot workspaces,
 * `proc/*.log`, and binary attachments) intentionally stay on the filesystem.
 */
export class PluginDatabase {
  readonly dbPath: string;
  readonly sqlite: DatabaseSync;
  private closed = false;
  private txDepth = 0;

  constructor(readonly dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.dbPath = join(dataDir, "bots.db");
    this.sqlite = new DatabaseSync(this.dbPath);
    this.sqlite.exec("PRAGMA journal_mode = WAL;");
    this.sqlite.exec("PRAGMA synchronous = NORMAL;");
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    this.sqlite.exec("PRAGMA busy_timeout = 5000;");
    this.sqlite.exec(SCHEMA_SQL);
    this.migrateLegacyJsonIfNeeded();
  }

  prepare(sql: string): StatementSync {
    return this.sqlite.prepare(sql);
  }

  exec(sql: string): void {
    this.sqlite.exec(sql);
  }

  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      this.txDepth += 1;
      try {
        return fn();
      } finally {
        this.txDepth -= 1;
      }
    }
    this.sqlite.exec("BEGIN IMMEDIATE;");
    this.txDepth = 1;
    try {
      const result = fn();
      this.sqlite.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        this.sqlite.exec("ROLLBACK;");
      } catch {
        // Ignore rollback error if already aborted.
      }
      throw err;
    } finally {
      this.txDepth = 0;
    }
  }

  upsertMessageFts(input: {
    messageId: string;
    channelId: string;
    authorText: string;
    body: string;
    attachmentsText: string;
  }): void {
    this.prepare("DELETE FROM messages_fts WHERE message_id = ?").run(input.messageId);
    this.prepare(
      "INSERT INTO messages_fts (message_id, channel_id, author_text, body, attachments_text) VALUES (?, ?, ?, ?, ?)",
    ).run(input.messageId, input.channelId, input.authorText, input.body, input.attachmentsText);
  }

  deleteMessageFts(messageId: string): void {
    this.prepare("DELETE FROM messages_fts WHERE message_id = ?").run(messageId);
  }

  getMeta(key: string): string | null {
    const row = this.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
      | { value?: string }
      | undefined;
    return typeof row?.value === "string" ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(key, value);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    dbCache.delete(this.dataDir);
    try {
      this.sqlite.close();
    } catch {
      // Ignore close errors during shutdown.
    }
  }

  private migrateLegacyJsonIfNeeded(): void {
    if (this.getMeta("legacy_json_migrated")) return;

    const legacyFiles = [
      "bots.json",
      "channels.json",
      "tasks.json",
      "reminders.json",
      "proc-jobs.json",
      "delivery-debt.json",
    ];
    const hasAnyLegacy = legacyFiles.some((f) => existsSync(join(this.dataDir, f)));
    if (!hasAnyLegacy) {
      this.setMeta("legacy_json_migrated", new Date().toISOString());
      return;
    }

    const now = new Date().toISOString();
    const backupDir = join(this.dataDir, "legacy-json-backup");

    this.transaction(() => {
      // 1. bots.json
      const botsData = safeReadJson<{ bots?: Array<Record<string, unknown>> }>(join(this.dataDir, "bots.json"));
      if (botsData?.bots) {
        const stmt = this.prepare(`
          INSERT OR IGNORE INTO bots (
            id, handle, name, role, color, provider, model, mode_id,
            main_agent_id, workspace_id, custom_cwd,
            session_turns, last_context_tokens, last_turn_ended_at, dormant_at, constructed_resets,
            archived, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const b of botsData.bots) {
          stmt.run(
            String(b.id),
            String(b.handle),
            String(b.name),
            String(b.role ?? ""),
            String(b.color ?? "#6366F1"),
            (b.provider as string | undefined) ?? null,
            (b.model as string | undefined) ?? null,
            (b.modeId as string | undefined) ?? null,
            (b.mainAgentId as string | null) ?? null,
            (b.workspaceId as string | null) ?? null,
            (b.customCwd as string | null) ?? null,
            Number(b.sessionTurns ?? 0),
            Number(b.lastContextTokens ?? 0),
            (b.lastTurnEndedAt as string | null) ?? null,
            (b.dormantAt as string | null) ?? null,
            Number(b.constructedResets ?? 0),
            b.archived ? 1 : 0,
            String(b.createdAt ?? now),
            String(b.updatedAt ?? now),
          );
        }
      }

      // 2. channels.json + channels/<id>.json
      const chData = safeReadJson<{
        channels?: Array<Record<string, unknown>>;
        seenVersions?: Record<string, Record<string, number>>;
        heldDrafts?: Array<Record<string, unknown>>;
      }>(join(this.dataDir, "channels.json"));

      if (chData?.channels) {
        const chStmt = this.prepare(`
          INSERT OR IGNORE INTO channels (
            id, name, description, project_path, version, human_last_read_version,
            is_default, archived, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const memStmt = this.prepare("INSERT OR IGNORE INTO channel_members (channel_id, bot_id) VALUES (?, ?)");
        const msgStmt = this.prepare(`
          INSERT OR IGNORE INTO channel_messages (
            id, channel_id, version, author_kind, author_id, author_name, author_handle, author_color,
            text, mentions_json, source_kind, reply_to_id, edited_at, deleted, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const reactStmt = this.prepare(
          "INSERT OR IGNORE INTO message_reactions (message_id, channel_id, emoji, actor_id) VALUES (?, ?, ?, ?)",
        );
        const attStmt = this.prepare(
          "INSERT OR IGNORE INTO message_attachments (id, message_id, channel_id, name, path, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?)",
        );

        for (const ch of chData.channels) {
          const chId = String(ch.id);
          const version = Number(ch.version ?? 0);
          const humanRead = ch.humanLastReadVersion !== undefined ? Number(ch.humanLastReadVersion) : version;
          chStmt.run(
            chId,
            String(ch.name),
            String(ch.description ?? ""),
            (ch.projectPath as string | null) ?? null,
            version,
            humanRead,
            ch.isDefault ? 1 : 0,
            ch.archived ? 1 : 0,
            String(ch.createdAt ?? now),
            String(ch.updatedAt ?? now),
          );
          for (const botId of (ch.memberBotIds as string[] | undefined) ?? []) {
            memStmt.run(chId, String(botId));
          }

          const msgs = safeReadJson<Array<Record<string, unknown>>>(join(this.dataDir, "channels", `${chId}.json`));
          if (Array.isArray(msgs)) {
            msgs.forEach((m, idx) => {
              const msgId = String(m.id);
              const ver = typeof m.version === "number" && m.version > 0 ? m.version : idx + 1;
              const text = String(m.text ?? "");
              const deleted = m.deleted ? 1 : 0;
              const authorName = String(m.authorName ?? "Unknown");
              const authorHandle = (m.authorHandle as string | undefined) ?? null;
              msgStmt.run(
                msgId,
                chId,
                ver,
                String(m.authorKind ?? "human"),
                String(m.authorId ?? "human"),
                authorName,
                authorHandle,
                (m.authorColor as string | undefined) ?? null,
                text,
                JSON.stringify(Array.isArray(m.mentions) ? m.mentions : []),
                String(m.sourceKind ?? "chat"),
                (m.replyToId as string | null) ?? null,
                (m.editedAt as string | null) ?? null,
                deleted,
                String(m.createdAt ?? now),
              );
              const atts = (m.attachments as Array<Record<string, unknown>> | undefined) ?? [];
              for (const a of atts) {
                attStmt.run(
                  String(a.id),
                  msgId,
                  chId,
                  String(a.name),
                  String(a.path),
                  String(a.mimeType ?? "application/octet-stream"),
                  Number(a.sizeBytes ?? 0),
                );
              }
              const reacts = (m.reactions as Array<{ emoji: string; actorIds?: string[] }> | undefined) ?? [];
              for (const r of reacts) {
                for (const actorId of r.actorIds ?? []) {
                  reactStmt.run(msgId, chId, String(r.emoji), String(actorId));
                }
              }
              if (!deleted) {
                this.upsertMessageFts({
                  messageId: msgId,
                  channelId: chId,
                  authorText: `${authorName} ${authorHandle ?? ""}`.trim(),
                  body: text,
                  attachmentsText: atts.map((a) => String(a.name ?? "")).join(" "),
                });
              }
            });
          }
        }

        const seenStmt = this.prepare(
          "INSERT OR IGNORE INTO channel_seen_cursors (channel_id, bot_id, seen_version) VALUES (?, ?, ?)",
        );
        for (const [chId, botMap] of Object.entries(chData.seenVersions ?? {})) {
          for (const [botId, ver] of Object.entries(botMap ?? {})) {
            seenStmt.run(chId, botId, Number(ver ?? 0));
          }
        }

        const draftStmt = this.prepare(`
          INSERT OR IGNORE INTO held_drafts (id, channel_id, bot_id, text, base_version, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const d of chData.heldDrafts ?? []) {
          draftStmt.run(
            String(d.id),
            String(d.channelId),
            String(d.botId),
            String(d.text),
            Number(d.baseVersion ?? 0),
            String(d.createdAt ?? now),
            String(d.expiresAt ?? now),
          );
        }
      }

      // 3. tasks.json
      const tasksData = safeReadJson<{ nextNumber?: number; tasks?: Array<Record<string, unknown>> }>(
        join(this.dataDir, "tasks.json"),
      );
      if (tasksData?.tasks) {
        const taskStmt = this.prepare(`
          INSERT OR IGNORE INTO tasks (
            id, number, title, description, status, assignee_id, channel_id,
            source_channel_id, source_message_id, source_preview, created_by, revision, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const commentStmt = this.prepare(`
          INSERT OR IGNORE INTO task_comments (id, task_id, kind, author_id, author_name, author_handle, text, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        let nextNum = 1;
        tasksData.tasks.forEach((t, idx) => {
          const num = typeof t.number === "number" && t.number >= 1 ? t.number : idx + 1;
          nextNum = Math.max(nextNum, num + 1);
          const rawStatus = String(t.status ?? "todo");
          const status = rawStatus === "needs_human" ? "in_progress" : rawStatus;
          const assigneeId =
            t.assigneeId !== undefined
              ? (t.assigneeId as string | null)
              : rawStatus === "needs_human"
                ? "human"
                : ((t.assigneeBotId as string | null) ?? null);
          taskStmt.run(
            String(t.id),
            num,
            String(t.title),
            String(t.description ?? ""),
            status,
            assigneeId,
            (t.channelId as string | null) ?? null,
            (t.sourceChannelId as string | null) ?? null,
            (t.sourceMessageId as string | null) ?? null,
            (t.sourcePreview as string | null) ?? null,
            String(t.createdBy ?? "You"),
            Number(t.revision ?? 1),
            String(t.createdAt ?? now),
            String(t.updatedAt ?? now),
          );
          const comments = (t.comments as Array<Record<string, unknown>> | undefined) ?? [];
          for (const c of comments) {
            commentStmt.run(
              String(c.id),
              String(t.id),
              String(c.kind ?? "comment"),
              String(c.authorId ?? "human"),
              String(c.authorName ?? "You"),
              (c.authorHandle as string | undefined) ?? null,
              String(c.text ?? ""),
              String(c.createdAt ?? now),
            );
          }
        });
        this.setMeta("task_next_number", String(Math.max(nextNum, Number(tasksData.nextNumber ?? 1))));
      }

      // 4. reminders.json
      const remData = safeReadJson<{ reminders?: Array<Record<string, unknown>> }>(join(this.dataDir, "reminders.json"));
      if (remData?.reminders) {
        const stmt = this.prepare(`
          INSERT OR IGNORE INTO reminders (
            id, bot_id, title, prompt, schedule_json, target_channel_id, status,
            next_fire_at, last_fired_at, last_woken_at, revision, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of remData.reminders) {
          stmt.run(
            String(r.id),
            String(r.botId),
            String(r.title),
            String(r.prompt ?? ""),
            JSON.stringify(r.schedule ?? { kind: "interval", minutes: 60 }),
            (r.targetChannelId as string | null) ?? null,
            String(r.status ?? "scheduled"),
            (r.nextFireAt as string | null) ?? null,
            (r.lastFiredAt as string | null) ?? null,
            (r.lastWokenAt as string | null) ?? null,
            Number(r.revision ?? 1),
            String(r.createdAt ?? now),
            String(r.updatedAt ?? now),
          );
        }
      }

      // 5. proc-jobs.json
      const procData = safeReadJson<{ jobs?: Array<Record<string, unknown>> }>(join(this.dataDir, "proc-jobs.json"));
      if (procData?.jobs) {
        const stmt = this.prepare(`
          INSERT OR IGNORE INTO proc_jobs (
            id, bot_id, name, command, cwd, pid, pgid, state, restart_json,
            restart_count, next_restart_at, started_at, exited_at, exit_code, exit_signal, exit_reason,
            rss_bytes, memory_max_bytes, channel_id, start_identity
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const j of procData.jobs) {
          stmt.run(
            String(j.id),
            String(j.botId),
            String(j.name),
            String(j.command),
            String(j.cwd),
            j.pid === null || j.pid === undefined ? null : Number(j.pid),
            j.pgid === null || j.pgid === undefined ? null : Number(j.pgid),
            String(j.state ?? "exited"),
            JSON.stringify(j.restart ?? { kind: "no" }),
            Number(j.restartCount ?? 0),
            (j.nextRestartAt as string | null) ?? null,
            String(j.startedAt ?? now),
            (j.exitedAt as string | null) ?? null,
            j.exitCode === null || j.exitCode === undefined ? null : Number(j.exitCode),
            (j.exitSignal as string | null) ?? null,
            (j.exitReason as string | null) ?? null,
            j.rssBytes === null || j.rssBytes === undefined ? null : Number(j.rssBytes),
            Number(j.memoryMaxBytes ?? 0),
            (j.channelId as string | null) ?? null,
            (j.startIdentity as string | null) ?? null,
          );
        }
      }

      // 6. delivery-debt.json
      const debtData = safeReadJson<{ entries?: Array<Record<string, unknown>> }>(
        join(this.dataDir, "delivery-debt.json"),
      );
      if (debtData?.entries) {
        const stmt = this.prepare(`
          INSERT OR IGNORE INTO delivery_debt (id, bot_id, inbox_item_id, prompt, channel_id, attempts, created_at, last_attempt_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const e of debtData.entries) {
          stmt.run(
            String(e.id),
            String(e.botId),
            String(e.inboxItemId),
            String(e.prompt),
            (e.channelId as string | null) ?? null,
            Number(e.attempts ?? 0),
            String(e.createdAt ?? now),
            (e.lastAttemptAt as string | null) ?? null,
          );
        }
      }

      // 7. Per-bot inbox.json & recent-actions.json
      const botsDir = join(this.dataDir, "bots");
      if (existsSync(botsDir)) {
        const inboxStmt = this.prepare(`
          INSERT OR IGNORE INTO inbox_items (
            id, bot_id, kind, source_key, title, body, channel_id, message_id,
            count, unread, delivery_state, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const actionStmt = this.prepare(
          "INSERT INTO bot_actions (bot_id, summary, mutating, failed, at) VALUES (?, ?, ?, ?, ?)",
        );
        for (const botId of readdirSync(botsDir)) {
          const inboxFile = join(botsDir, botId, "inbox.json");
          const inboxData = safeReadJson<{ items?: Array<Record<string, unknown>> }>(inboxFile);
          for (const item of inboxData?.items ?? []) {
            inboxStmt.run(
              String(item.id),
              String(item.botId ?? botId),
              String(item.kind ?? "system"),
              String(item.sourceKey ?? "legacy"),
              String(item.title ?? ""),
              String(item.body ?? ""),
              (item.channelId as string | null) ?? null,
              (item.messageId as string | null) ?? null,
              Number(item.count ?? 1),
              item.unread ? 1 : 0,
              String(item.deliveryState ?? "pending"),
              String(item.createdAt ?? now),
              String(item.updatedAt ?? now),
            );
          }

          const actionFile = join(botsDir, botId, "recent-actions.json");
          const actionData = safeReadJson<{ actions?: Array<Record<string, unknown>> }>(actionFile);
          for (const a of actionData?.actions ?? []) {
            actionStmt.run(
              botId,
              String(a.summary ?? ""),
              a.mutating ? 1 : 0,
              a.failed ? 1 : 0,
              String(a.at ?? now),
            );
          }
        }
      }

      this.setMeta("legacy_json_migrated", now);
    });

    // Move migrated top-level JSON files & channels dir into legacy-json-backup/
    for (const file of legacyFiles) {
      safeBackupPath(backupDir, join(this.dataDir, file), file);
    }
    safeBackupPath(backupDir, join(this.dataDir, "channels"), "channels");
    const botsDir = join(this.dataDir, "bots");
    if (existsSync(botsDir)) {
      for (const botId of readdirSync(botsDir)) {
        safeBackupPath(join(backupDir, "bots", botId), join(botsDir, botId, "inbox.json"), "inbox.json");
        safeBackupPath(
          join(backupDir, "bots", botId),
          join(botsDir, botId, "recent-actions.json"),
          "recent-actions.json",
        );
      }
    }
  }
}

const dbCache = new Map<string, PluginDatabase>();

export function getPluginDatabase(dataDir: string): PluginDatabase {
  let db = dbCache.get(dataDir);
  if (!db) {
    db = new PluginDatabase(dataDir);
    dbCache.set(dataDir, db);
  }
  return db;
}

export function closePluginDatabase(dataDir: string): void {
  const db = dbCache.get(dataDir);
  if (db) db.close();
}

export type { SQLInputValue };
