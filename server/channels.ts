import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { resolveMentionedBotIds } from "../shared/mentions.ts";
import {
  ChannelMessageSchema,
  ChannelSchema,
  HeldDraftSchema,
  MessageAttachmentSchema,
  type Bot,
  type Channel,
  type ChannelMessage,
  type HeldDraft,
  type MessageAttachment,
  type MessageReaction,
  type MessageReadReceipt,
  type SearchHit,
} from "../shared/types.ts";
import { getPluginDatabase, type PluginDatabase, type SQLInputValue } from "./db.ts";

const DEFAULT_CHANNEL_ID = "ch-all";
const DRAFT_TTL_MS = 30 * 60_000;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MiB

function escapeFtsPhrase(token: string): string {
  return `"${token.replace(/"/g, '""')}"`;
}

export class ChannelStore {
  private readonly db: PluginDatabase;

  constructor(private readonly dataDir: string, db?: PluginDatabase) {
    this.db = db ?? getPluginDatabase(dataDir);
  }

  private attachmentsDir(channelId: string): string {
    return join(this.dataDir, "attachments", channelId);
  }

  private hydrateChannel(row: Record<string, unknown>): Channel {
    const id = String(row.id);
    const members = this.db
      .prepare("SELECT bot_id FROM channel_members WHERE channel_id = ? ORDER BY bot_id ASC")
      .all(id)
      .map((r) => String(r.bot_id));
    const cursorRows = this.db
      .prepare("SELECT bot_id, seen_version FROM channel_seen_cursors WHERE channel_id = ?")
      .all(id);
    const botSeenVersions: Record<string, number> = {};
    for (const cr of cursorRows) {
      botSeenVersions[String(cr.bot_id)] = Number(cr.seen_version ?? 0);
    }
    return ChannelSchema.parse({
      id,
      name: String(row.name),
      description: String(row.description ?? ""),
      projectPath: (row.project_path as string | null) ?? null,
      memberBotIds: members,
      version: Number(row.version ?? 0),
      humanLastReadVersion: Number(row.human_last_read_version ?? 0),
      botSeenVersions,
      isDefault: Boolean(row.is_default),
      archived: Boolean(row.archived),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    });
  }

  private hydrateMessages(rows: Record<string, unknown>[]): ChannelMessage[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => String(r.id));
    const placeholders = ids.map(() => "?").join(",");

    const reactionRows = this.db
      .prepare(
        `SELECT message_id, emoji, actor_id FROM message_reactions WHERE message_id IN (${placeholders})`,
      )
      .all(...ids);
    const reactionsByMsg = new Map<string, Map<string, string[]>>();
    for (const rr of reactionRows) {
      const msgId = String(rr.message_id);
      const emoji = String(rr.emoji);
      const actorId = String(rr.actor_id);
      let emojiMap = reactionsByMsg.get(msgId);
      if (!emojiMap) {
        emojiMap = new Map();
        reactionsByMsg.set(msgId, emojiMap);
      }
      const list = emojiMap.get(emoji) ?? [];
      list.push(actorId);
      emojiMap.set(emoji, list);
    }

    const attRows = this.db
      .prepare(
        `SELECT id, message_id, name, path, mime_type, size_bytes FROM message_attachments WHERE message_id IN (${placeholders})`,
      )
      .all(...ids);
    const attsByMsg = new Map<string, MessageAttachment[]>();
    for (const ar of attRows) {
      const msgId = String(ar.message_id);
      const list = attsByMsg.get(msgId) ?? [];
      list.push({
        id: String(ar.id),
        name: String(ar.name),
        path: String(ar.path),
        mimeType: String(ar.mime_type),
        sizeBytes: Number(ar.size_bytes ?? 0),
      });
      attsByMsg.set(msgId, list);
    }

    const readRows = this.db
      .prepare(
        `SELECT message_id, bot_id, read_at FROM message_reads WHERE message_id IN (${placeholders}) ORDER BY read_at ASC`,
      )
      .all(...ids);
    const readsByMsg = new Map<string, MessageReadReceipt[]>();
    for (const rr of readRows) {
      const msgId = String(rr.message_id);
      const list = readsByMsg.get(msgId) ?? [];
      list.push({
        botId: String(rr.bot_id),
        readAt: String(rr.read_at),
      });
      readsByMsg.set(msgId, list);
    }

    return rows.map((r) => {
      const msgId = String(r.id);
      const emojiMap = reactionsByMsg.get(msgId);
      const reactions: MessageReaction[] = emojiMap
        ? [...emojiMap.entries()].map(([emoji, actorIds]) => ({ emoji, actorIds }))
        : [];
      let mentions: string[] = [];
      try {
        const parsed = JSON.parse(String(r.mentions_json ?? "[]"));
        if (Array.isArray(parsed)) mentions = parsed.map(String);
      } catch {
        mentions = [];
      }
      return ChannelMessageSchema.parse({
        id: msgId,
        channelId: String(r.channel_id),
        version: Number(r.version ?? 0),
        authorKind: String(r.author_kind),
        authorId: String(r.author_id),
        authorName: String(r.author_name),
        authorHandle: (r.author_handle as string | null) ?? undefined,
        authorColor: (r.author_color as string | null) ?? undefined,
        text: String(r.text ?? ""),
        mentions,
        sourceKind: String(r.source_kind ?? "chat"),
        replyToId: (r.reply_to_id as string | null) ?? null,
        reactions,
        attachments: attsByMsg.get(msgId) ?? [],
        readBy: readsByMsg.get(msgId) ?? [],
        editedAt: (r.edited_at as string | null) ?? null,
        deleted: Boolean(r.deleted),
        createdAt: String(r.created_at),
      });
    });
  }

  private getMessageById(messageId: string): ChannelMessage | null {
    const row = this.db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(messageId);
    if (!row) return null;
    return this.hydrateMessages([row])[0] ?? null;
  }

  async init(initialBotIds: string[]): Promise<void> {
    this.db.transaction(() => {
      const def = this.db
        .prepare("SELECT id FROM channels WHERE id = ? OR is_default = 1 LIMIT 1")
        .get(DEFAULT_CHANNEL_ID) as { id?: string } | undefined;
      let defId = def?.id;
      if (!defId) {
        const now = new Date().toISOString();
        this.db
          .prepare(`
            INSERT INTO channels (
              id, name, description, project_path, version, human_last_read_version,
              is_default, archived, created_at, updated_at
            ) VALUES (?, 'all', 'Default workspace channel — every bot is a member here.', NULL, 0, 0, 1, 0, ?, ?)
          `)
          .run(DEFAULT_CHANNEL_ID, now, now);
        defId = DEFAULT_CHANNEL_ID;
      }
      const addStmt = this.db.prepare(
        "INSERT OR IGNORE INTO channel_members (channel_id, bot_id) VALUES (?, ?)",
      );
      for (const botId of initialBotIds) {
        addStmt.run(defId, botId);
      }
      this.db.prepare("DELETE FROM held_drafts WHERE expires_at <= ?").run(new Date().toISOString());
    });
  }

  async list(includeArchived = false): Promise<Channel[]> {
    const rows = includeArchived
      ? this.db.prepare("SELECT * FROM channels ORDER BY is_default DESC, created_at ASC").all()
      : this.db
          .prepare("SELECT * FROM channels WHERE archived = 0 ORDER BY is_default DESC, created_at ASC")
          .all();
    return rows.map((r) => this.hydrateChannel(r));
  }

  async get(channelId: string): Promise<Channel | null> {
    const row = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId);
    return row ? this.hydrateChannel(row) : null;
  }

  async getByName(name: string): Promise<Channel | null> {
    const slug = name.trim().replace(/^#/, "").toLowerCase();
    const row = this.db
      .prepare("SELECT * FROM channels WHERE name = ? AND archived = 0 LIMIT 1")
      .get(slug);
    return row ? this.hydrateChannel(row) : null;
  }

  async create(input: {
    name: string;
    description?: string;
    projectPath?: string | null;
    memberBotIds?: string[];
  }): Promise<Channel> {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const slug = input.name.trim().replace(/^#/, "").toLowerCase();
      const exists = this.db
        .prepare("SELECT id FROM channels WHERE name = ? AND archived = 0 LIMIT 1")
        .get(slug);
      if (exists) throw new Error(`Channel #${slug} already exists.`);

      const created = ChannelSchema.parse({
        id: `ch-${randomUUID().slice(0, 8)}`,
        name: slug,
        description: input.description?.trim() ?? "",
        projectPath: input.projectPath?.trim() || null,
        memberBotIds: [...new Set(input.memberBotIds ?? [])],
        version: 0,
        humanLastReadVersion: 0,
        isDefault: false,
        archived: false,
        createdAt: now,
        updatedAt: now,
      });

      this.db
        .prepare(`
          INSERT INTO channels (
            id, name, description, project_path, version, human_last_read_version,
            is_default, archived, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?, ?)
        `)
        .run(
          created.id,
          created.name,
          created.description,
          created.projectPath,
          created.createdAt,
          created.updatedAt,
        );

      const memStmt = this.db.prepare(
        "INSERT OR IGNORE INTO channel_members (channel_id, bot_id) VALUES (?, ?)",
      );
      for (const botId of created.memberBotIds) memStmt.run(created.id, botId);
      return created;
    });
  }

  async update(
    channelId: string,
    patch: {
      name?: string;
      description?: string;
      projectPath?: string | null;
      memberBotIds?: string[];
      archived?: boolean;
    },
  ): Promise<Channel> {
    return this.db.transaction(() => {
      const existingRow = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId);
      if (!existingRow) throw new Error(`Channel not found: ${channelId}`);
      const channel = this.hydrateChannel(existingRow);

      let nextName = channel.name;
      if (patch.name !== undefined) {
        const slug = patch.name.trim().replace(/^#/, "").toLowerCase();
        if (channel.isDefault && slug !== channel.name) {
          throw new Error("Cannot rename the default #all channel.");
        }
        const dup = this.db
          .prepare("SELECT id FROM channels WHERE name = ? AND archived = 0 AND id != ? LIMIT 1")
          .get(slug, channelId);
        if (dup) throw new Error(`Channel #${slug} already exists.`);
        nextName = slug;
      }

      if (channel.isDefault && patch.archived) {
        throw new Error("Cannot archive #all channel.");
      }

      const nextDesc = patch.description !== undefined ? patch.description : channel.description;
      const nextProj =
        patch.projectPath !== undefined ? (patch.projectPath?.trim() || null) : channel.projectPath;
      const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : channel.archived ? 1 : 0;
      const now = new Date().toISOString();

      this.db
        .prepare(
          "UPDATE channels SET name = ?, description = ?, project_path = ?, archived = ?, updated_at = ? WHERE id = ?",
        )
        .run(nextName, nextDesc, nextProj, nextArchived, now, channelId);

      if (patch.memberBotIds !== undefined) {
        this.db.prepare("DELETE FROM channel_members WHERE channel_id = ?").run(channelId);
        const memStmt = this.db.prepare(
          "INSERT OR IGNORE INTO channel_members (channel_id, bot_id) VALUES (?, ?)",
        );
        for (const botId of new Set(patch.memberBotIds)) memStmt.run(channelId, botId);
      }

      return this.hydrateChannel(this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId)!);
    });
  }

  async addMember(channelId: string, botId: string): Promise<Channel> {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId);
      if (!row) throw new Error(`Channel not found: ${channelId}`);
      this.db
        .prepare("INSERT OR IGNORE INTO channel_members (channel_id, bot_id) VALUES (?, ?)")
        .run(channelId, botId);
      this.db
        .prepare("UPDATE channels SET updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), channelId);
      return this.hydrateChannel(this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId)!);
    });
  }

  async removeMember(channelId: string, botId: string): Promise<Channel> {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId);
      if (!row) throw new Error(`Channel not found: ${channelId}`);
      if (row.is_default) throw new Error("Bots cannot leave the default #all channel.");
      this.db
        .prepare("DELETE FROM channel_members WHERE channel_id = ? AND bot_id = ?")
        .run(channelId, botId);
      this.db
        .prepare("UPDATE channels SET updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), channelId);
      return this.hydrateChannel(this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId)!);
    });
  }

  async markHumanRead(channelId: string): Promise<Channel> {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId);
      if (!row) throw new Error(`Channel not found: ${channelId}`);
      const ver = Number(row.version ?? 0);
      this.db
        .prepare("UPDATE channels SET human_last_read_version = MAX(human_last_read_version, ?) WHERE id = ?")
        .run(ver, channelId);
      return this.hydrateChannel(this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId)!);
    });
  }

  async markHumanUnread(channelId: string, beforeVersion: number): Promise<Channel> {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId);
      if (!row) throw new Error(`Channel not found: ${channelId}`);
      const target = Math.max(0, Math.min(Number(row.version ?? 0), beforeVersion - 1));
      this.db
        .prepare("UPDATE channels SET human_last_read_version = ? WHERE id = ?")
        .run(target, channelId);
      return this.hydrateChannel(this.db.prepare("SELECT * FROM channels WHERE id = ?").get(channelId)!);
    });
  }

  async addBotToDefaultChannel(botId: string): Promise<void> {
    this.db.transaction(() => {
      const def = this.db
        .prepare("SELECT id FROM channels WHERE is_default = 1 LIMIT 1")
        .get() as { id?: string } | undefined;
      if (def?.id) {
        this.db
          .prepare("INSERT OR IGNORE INTO channel_members (channel_id, bot_id) VALUES (?, ?)")
          .run(def.id, botId);
        this.db
          .prepare("UPDATE channels SET updated_at = ? WHERE id = ?")
          .run(new Date().toISOString(), def.id);
      }
    });
  }

  async readAllMessages(channelId: string): Promise<ChannelMessage[]> {
    const rows = this.db
      .prepare("SELECT * FROM channel_messages WHERE channel_id = ? ORDER BY version ASC")
      .all(channelId);
    return this.hydrateMessages(rows);
  }

  async listMessages(
    channelId: string,
    options: { limit?: number; beforeVersion?: number } = {},
  ): Promise<ChannelMessage[]> {
    const { messages } = await this.listMessagesPage(channelId, options);
    return messages;
  }

  async listMessagesPage(
    channelId: string,
    options: { limit?: number; beforeVersion?: number } = {},
  ): Promise<{ messages: ChannelMessage[]; hasMore: boolean }> {
    const limit = Math.max(1, options.limit ?? 100);
    const rows =
      options.beforeVersion !== undefined
        ? this.db
            .prepare(
              "SELECT * FROM channel_messages WHERE channel_id = ? AND version < ? ORDER BY version DESC LIMIT ?",
            )
            .all(channelId, options.beforeVersion, limit + 1)
        : this.db
            .prepare("SELECT * FROM channel_messages WHERE channel_id = ? ORDER BY version DESC LIMIT ?")
            .all(channelId, limit + 1);

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    sliced.reverse();
    return {
      messages: this.hydrateMessages(sliced),
      hasMore,
    };
  }

  async getSeenVersion(channelId: string, botId: string): Promise<number> {
    const row = this.db
      .prepare("SELECT seen_version FROM channel_seen_cursors WHERE channel_id = ? AND bot_id = ?")
      .get(channelId, botId) as { seen_version?: number } | undefined;
    return Number(row?.seen_version ?? 0);
  }

  async markSeen(channelId: string, botId: string, version?: number): Promise<number> {
    return this.db.transaction(() => {
      const ch = this.db.prepare("SELECT version FROM channels WHERE id = ?").get(channelId) as
        | { version?: number }
        | undefined;
      if (!ch) throw new Error(`Channel not found: ${channelId}`);
      const currentVersion = Number(ch.version ?? 0);
      const target = version !== undefined ? Math.min(version, currentVersion) : currentVersion;
      this.db
        .prepare(`
          INSERT INTO channel_seen_cursors (channel_id, bot_id, seen_version)
          VALUES (?, ?, ?)
          ON CONFLICT(channel_id, bot_id) DO UPDATE SET
            seen_version = MAX(channel_seen_cursors.seen_version, excluded.seen_version)
        `)
        .run(channelId, botId, target);
      const row = this.db
        .prepare("SELECT seen_version FROM channel_seen_cursors WHERE channel_id = ? AND bot_id = ?")
        .get(channelId, botId) as { seen_version: number };
      return Number(row.seen_version);
    });
  }

  /**
   * Record explicit per-message read receipts for a bot on the exact messages
   * it has read (survives crashes/skips so the UI accurately shows which bots
   * actually read each user message vs which bots missed it).
   */
  async markMessagesRead(
    channelId: string,
    botId: string,
    messageIds: readonly string[],
  ): Promise<number> {
    const unique = [...new Set(messageIds.filter(Boolean))];
    if (unique.length === 0) return 0;
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const stmt = this.db.prepare(`
        INSERT OR IGNORE INTO message_reads (message_id, channel_id, bot_id, read_at)
        SELECT id, channel_id, ?, ?
        FROM channel_messages
        WHERE id = ? AND channel_id = ? AND deleted = 0 AND author_id != ?
      `);
      let inserted = 0;
      for (const msgId of unique) {
        const res = stmt.run(botId, now, msgId, channelId, botId);
        inserted += Number(res.changes);
      }
      return inserted;
    });
  }

  async getMessagesAfterVersion(
    channelId: string,
    afterVersion: number,
    excludeAuthorId?: string,
  ): Promise<ChannelMessage[]> {
    const rows = excludeAuthorId
      ? this.db
          .prepare(
            "SELECT * FROM channel_messages WHERE channel_id = ? AND deleted = 0 AND version > ? AND author_id != ? ORDER BY version ASC",
          )
          .all(channelId, afterVersion, excludeAuthorId)
      : this.db
          .prepare(
            "SELECT * FROM channel_messages WHERE channel_id = ? AND deleted = 0 AND version > ? ORDER BY version ASC",
          )
          .all(channelId, afterVersion);
    return this.hydrateMessages(rows);
  }

  async listRecentMessagesForBot(
    botId: string,
    limit = 25,
  ): Promise<Array<{ channelName: string; message: ChannelMessage }>> {
    const rows = this.db
      .prepare(`
        SELECT m.*, c.name AS channel_name
        FROM channel_messages m
        INNER JOIN channels c ON c.id = m.channel_id
        INNER JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.bot_id = ?
        WHERE c.archived = 0 AND m.deleted = 0
        ORDER BY m.created_at DESC
        LIMIT ?
      `)
      .all(botId, limit);

    rows.reverse();
    const channelNames = rows.map((r) => String(r.channel_name));
    const hydrated = this.hydrateMessages(rows);
    return hydrated.map((message, idx) => ({
      channelName: channelNames[idx]!,
      message,
    }));
  }

  /**
   * Indexed SQLite FTS5 (trigram) cross-channel search with automatic LIKE
   * fallback for 1-2 character queries, returning match-local `before` / `after`
   * neighboring messages (Raft AX Search).
   */
  async searchMessages(input: {
    query: string;
    channelIds?: readonly string[];
    limit?: number;
  }): Promise<SearchHit[]> {
    const tokens = input.query
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return [];
    const limit = Math.min(50, Math.max(1, input.limit ?? 20));

    const canUseFts = tokens.every((t) => [...t].length >= 3);
    const channelScope = input.channelIds && input.channelIds.length > 0 ? [...input.channelIds] : null;
    const channelFilterSql = channelScope
      ? ` AND m.channel_id IN (${channelScope.map(() => "?").join(",")})`
      : "";

    let matchedRows: Record<string, unknown>[] = [];
    if (canUseFts) {
      const ftsQuery = tokens.map(escapeFtsPhrase).join(" AND ");
      const params: SQLInputValue[] = [ftsQuery, ...(channelScope ?? []), limit];
      try {
        matchedRows = this.db
          .prepare(`
            SELECT m.*, c.name AS channel_name
            FROM messages_fts f
            INNER JOIN channel_messages m ON m.id = f.message_id
            INNER JOIN channels c ON c.id = m.channel_id
            WHERE messages_fts MATCH ? AND c.archived = 0 AND m.deleted = 0${channelFilterSql}
            ORDER BY m.created_at DESC
            LIMIT ?
          `)
          .all(...params);
      } catch {
        matchedRows = [];
      }
    }

    if (!canUseFts || matchedRows.length === 0) {
      const likeClauses = tokens
        .map(
          () =>
            "(LOWER(m.text) LIKE ? OR LOWER(m.author_name) LIKE ? OR LOWER(COALESCE(m.author_handle, '')) LIKE ?)",
        )
        .join(" AND ");
      const likeParams: SQLInputValue[] = [];
      for (const tok of tokens) {
        const pat = `%${tok.toLowerCase()}%`;
        likeParams.push(pat, pat, pat);
      }
      const params: SQLInputValue[] = [...likeParams, ...(channelScope ?? []), limit];
      matchedRows = this.db
        .prepare(`
          SELECT m.*, c.name AS channel_name
          FROM channel_messages m
          INNER JOIN channels c ON c.id = m.channel_id
          WHERE c.archived = 0 AND m.deleted = 0 AND ${likeClauses}${channelFilterSql}
          ORDER BY m.created_at DESC
          LIMIT ?
        `)
        .all(...params);
    }

    const hydratedMatches = this.hydrateMessages(matchedRows);
    const hits: SearchHit[] = [];

    for (let i = 0; i < hydratedMatches.length; i++) {
      const msg = hydratedMatches[i]!;
      const channelName = String(matchedRows[i]!.channel_name);
      const prevRows = this.db
        .prepare(
          "SELECT * FROM channel_messages WHERE channel_id = ? AND deleted = 0 AND version < ? ORDER BY version DESC LIMIT 1",
        )
        .all(msg.channelId, msg.version);
      const nextRows = this.db
        .prepare(
          "SELECT * FROM channel_messages WHERE channel_id = ? AND deleted = 0 AND version > ? ORDER BY version ASC LIMIT 1",
        )
        .all(msg.channelId, msg.version);
      hits.push({
        channelId: msg.channelId,
        channelName,
        message: msg,
        before: this.hydrateMessages(prevRows),
        after: this.hydrateMessages(nextRows),
      });
    }

    return hits;
  }

  async saveAttachment(
    channelId: string,
    input: { name: string; mimeType: string; base64: string },
  ): Promise<MessageAttachment> {
    const channel = await this.get(channelId);
    if (!channel) throw new Error(`Channel not found: ${channelId}`);
    const cleanB64 = input.base64.includes(",") ? input.base64.slice(input.base64.indexOf(",") + 1) : input.base64;
    const buffer = Buffer.from(cleanB64, "base64");
    if (buffer.byteLength === 0) throw new Error("Attachment is empty.");
    if (buffer.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachment exceeds 10 MB limit (${Math.round(buffer.byteLength / (1024 * 1024))} MB).`);
    }
    const id = `att-${randomUUID().slice(0, 8)}`;
    const safeName = basename(input.name).replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 100) || "file";
    const dir = this.attachmentsDir(channelId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const filePath = join(dir, `${id}-${safeName}`);
    await writeFile(filePath, buffer, { mode: 0o600 });
    return MessageAttachmentSchema.parse({
      id,
      name: input.name.slice(0, 200),
      path: filePath,
      mimeType: input.mimeType || "application/octet-stream",
      sizeBytes: buffer.byteLength,
    });
  }

  async editMessage(
    channelId: string,
    messageId: string,
    actorId: string,
    newText: string,
  ): Promise<ChannelMessage> {
    return this.db.transaction(() => {
      const target = this.getMessageById(messageId);
      if (!target || target.channelId !== channelId) throw new Error(`Message not found: ${messageId}`);
      if (target.deleted) throw new Error("Cannot edit a deleted message.");
      if (target.authorId !== actorId) throw new Error("You can only edit your own messages.");
      const now = new Date().toISOString();
      this.db
        .prepare("UPDATE channel_messages SET text = ?, edited_at = ? WHERE id = ?")
        .run(newText, now, messageId);
      this.db.upsertMessageFts({
        messageId,
        channelId,
        authorText: `${target.authorName} ${target.authorHandle ?? ""}`.trim(),
        body: newText,
        attachmentsText: target.attachments.map((a) => a.name).join(" "),
      });
      return this.getMessageById(messageId)!;
    });
  }

  async deleteMessage(
    channelId: string,
    messageId: string,
    actorId: string,
  ): Promise<ChannelMessage> {
    return this.db.transaction(() => {
      const target = this.getMessageById(messageId);
      if (!target || target.channelId !== channelId) throw new Error(`Message not found: ${messageId}`);
      if (actorId !== "human" && target.authorId !== actorId) {
        throw new Error("You can only delete your own messages.");
      }
      const now = new Date().toISOString();
      this.db
        .prepare("UPDATE channel_messages SET deleted = 1, text = '', edited_at = ? WHERE id = ?")
        .run(now, messageId);
      this.db.deleteMessageFts(messageId);
      return this.getMessageById(messageId)!;
    });
  }

  async toggleReaction(
    channelId: string,
    messageId: string,
    emoji: string,
    actorId: string,
  ): Promise<ChannelMessage> {
    const cleanEmoji = emoji.trim();
    if (!cleanEmoji) throw new Error("Emoji cannot be empty.");
    return this.db.transaction(() => {
      const target = this.getMessageById(messageId);
      if (!target || target.channelId !== channelId) throw new Error(`Message not found: ${messageId}`);
      if (target.deleted) throw new Error("Cannot react to a deleted message.");
      const existing = this.db
        .prepare(
          "SELECT 1 FROM message_reactions WHERE message_id = ? AND emoji = ? AND actor_id = ?",
        )
        .get(messageId, cleanEmoji, actorId);
      if (existing) {
        this.db
          .prepare(
            "DELETE FROM message_reactions WHERE message_id = ? AND emoji = ? AND actor_id = ?",
          )
          .run(messageId, cleanEmoji, actorId);
      } else {
        this.db
          .prepare(
            "INSERT INTO message_reactions (message_id, channel_id, emoji, actor_id) VALUES (?, ?, ?, ?)",
          )
          .run(messageId, channelId, cleanEmoji, actorId);
      }
      return this.getMessageById(messageId)!;
    });
  }

  async holdDraft(input: {
    channelId: string;
    botId: string;
    text: string;
    baseVersion: number;
  }): Promise<HeldDraft> {
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + DRAFT_TTL_MS).toISOString();
    return this.db.transaction(() => {
      this.db.prepare("DELETE FROM held_drafts WHERE expires_at <= ?").run(createdAt);
      const draft = HeldDraftSchema.parse({
        id: `drf-${randomUUID().slice(0, 8)}`,
        channelId: input.channelId,
        botId: input.botId,
        text: input.text,
        baseVersion: input.baseVersion,
        createdAt,
        expiresAt,
      });
      this.db
        .prepare(`
          INSERT INTO held_drafts (id, channel_id, bot_id, text, base_version, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          draft.id,
          draft.channelId,
          draft.botId,
          draft.text,
          draft.baseVersion,
          draft.createdAt,
          draft.expiresAt,
        );
      return draft;
    });
  }

  async getDraft(botId: string, draftId: string): Promise<HeldDraft | null> {
    const now = new Date().toISOString();
    const row = this.db
      .prepare("SELECT * FROM held_drafts WHERE id = ? AND bot_id = ? AND expires_at > ?")
      .get(draftId, botId, now);
    if (!row) return null;
    return HeldDraftSchema.parse({
      id: String(row.id),
      channelId: String(row.channel_id),
      botId: String(row.bot_id),
      text: String(row.text),
      baseVersion: Number(row.base_version),
      createdAt: String(row.created_at),
      expiresAt: String(row.expires_at),
    });
  }

  async deleteDraft(botId: string, draftId: string): Promise<boolean> {
    const res = this.db
      .prepare("DELETE FROM held_drafts WHERE id = ? AND bot_id = ?")
      .run(draftId, botId);
    return Number(res.changes) > 0;
  }

  async listDrafts(botId: string): Promise<HeldDraft[]> {
    const now = new Date().toISOString();
    const rows = this.db
      .prepare("SELECT * FROM held_drafts WHERE bot_id = ? AND expires_at > ? ORDER BY created_at DESC")
      .all(botId, now);
    return rows.map((row) =>
      HeldDraftSchema.parse({
        id: String(row.id),
        channelId: String(row.channel_id),
        botId: String(row.bot_id),
        text: String(row.text),
        baseVersion: Number(row.base_version),
        createdAt: String(row.created_at),
        expiresAt: String(row.expires_at),
      }),
    );
  }

  async appendMessage(input: {
    channelId: string;
    text: string;
    authorKind: "human" | "bot" | "system";
    authorId: string;
    authorName: string;
    authorHandle?: string;
    authorColor?: string;
    memberBots: readonly Bot[];
    sourceKind?: "chat" | "reminder" | "proc" | "relay";
    replyToId?: string | null;
    attachments?: readonly MessageAttachment[];
  }): Promise<{ message: ChannelMessage; mentionedBotIds: string[]; channelVersion: number }> {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const chRow = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(input.channelId);
      if (!chRow) throw new Error(`Channel not found: ${input.channelId}`);
      const channel = this.hydrateChannel(chRow);
      if (channel.archived) throw new Error(`Channel #${channel.name} is archived.`);

      const nextVersion = channel.version + 1;
      const nextHumanRead = input.authorKind === "human" ? nextVersion : channel.humanLastReadVersion;
      this.db
        .prepare("UPDATE channels SET version = ?, human_last_read_version = ?, updated_at = ? WHERE id = ?")
        .run(nextVersion, nextHumanRead, now, channel.id);

      if (input.authorKind === "bot") {
        this.db
          .prepare(`
            INSERT INTO channel_seen_cursors (channel_id, bot_id, seen_version)
            VALUES (?, ?, ?)
            ON CONFLICT(channel_id, bot_id) DO UPDATE SET
              seen_version = MAX(channel_seen_cursors.seen_version, excluded.seen_version)
          `)
          .run(channel.id, input.authorId, nextVersion);
      }

      const mentionedBotIds = resolveMentionedBotIds(
        input.text,
        input.memberBots.filter((b) => !b.archived && channel.memberBotIds.includes(b.id)),
      ).filter((id) => id !== input.authorId);

      const message = ChannelMessageSchema.parse({
        id: `msg-${randomUUID().slice(0, 10)}`,
        channelId: channel.id,
        version: nextVersion,
        authorKind: input.authorKind,
        authorId: input.authorId,
        authorName: input.authorName,
        authorHandle: input.authorHandle,
        authorColor: input.authorColor,
        text: input.text,
        mentions: mentionedBotIds,
        sourceKind: input.sourceKind ?? "chat",
        replyToId: input.replyToId ?? null,
        reactions: [],
        attachments: [...(input.attachments ?? [])],
        editedAt: null,
        deleted: false,
        createdAt: now,
      });

      this.db
        .prepare(`
          INSERT INTO channel_messages (
            id, channel_id, version, author_kind, author_id, author_name, author_handle, author_color,
            text, mentions_json, source_kind, reply_to_id, edited_at, deleted, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)
        `)
        .run(
          message.id,
          message.channelId,
          message.version,
          message.authorKind,
          message.authorId,
          message.authorName,
          message.authorHandle ?? null,
          message.authorColor ?? null,
          message.text,
          JSON.stringify(message.mentions),
          message.sourceKind,
          message.replyToId,
          message.createdAt,
        );

      const attStmt = this.db.prepare(
        "INSERT INTO message_attachments (id, message_id, channel_id, name, path, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?)",
      );
      for (const att of message.attachments) {
        attStmt.run(att.id, message.id, message.channelId, att.name, att.path, att.mimeType, att.sizeBytes);
      }

      this.db.upsertMessageFts({
        messageId: message.id,
        channelId: message.channelId,
        authorText: `${message.authorName} ${message.authorHandle ?? ""}`.trim(),
        body: message.text,
        attachmentsText: message.attachments.map((a) => a.name).join(" "),
      });

      return { message, mentionedBotIds, channelVersion: nextVersion };
    });
  }
}
