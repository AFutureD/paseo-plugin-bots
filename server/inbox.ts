import { randomUUID } from "node:crypto";
import type { PaseoApi } from "@getpaseo/client";
import { InboxItemSchema, type Bot, type InboxItem } from "../shared/types.ts";
import type { BotStore } from "./bot-store.ts";
import { getPluginDatabase, type PluginDatabase } from "./db.ts";
import type { HostBridge } from "./host-bridge.ts";
import { createKeyedSerialQueue } from "./storage.ts";

interface DeliveryDebtEntry {
  id: string;
  botId: string;
  inboxItemId: string;
  prompt: string;
  channelId: string | null;
  attempts: number;
  createdAt: string;
  lastAttemptAt: string | null;
}

const MAX_INBOX_ITEMS = 200;
const FLUSH_INTERVAL_MS = 10_000;

export interface WakeHookCallbacks {
  onBotWoken?: (botId: string, channelId: string | null) => void;
  onInboxChanged?: (botId: string) => void;
  shouldColdRotate?: (bot: Bot) => boolean;
  buildColdWakePrompt?: (bot: Bot, wakePrompt: string) => Promise<string>;
  onBotRotated?: (botId: string) => void;
}

function rowToInboxItem(row: Record<string, unknown>): InboxItem {
  return InboxItemSchema.parse({
    id: String(row.id),
    botId: String(row.bot_id),
    kind: String(row.kind),
    sourceKey: String(row.source_key),
    title: String(row.title),
    body: String(row.body ?? ""),
    channelId: (row.channel_id as string | null) ?? null,
    messageId: (row.message_id as string | null) ?? null,
    count: Number(row.count ?? 1),
    unread: Boolean(row.unread),
    deliveryState: String(row.delivery_state ?? "pending"),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });
}

function rowToDebt(row: Record<string, unknown>): DeliveryDebtEntry {
  return {
    id: String(row.id),
    botId: String(row.bot_id),
    inboxItemId: String(row.inbox_item_id),
    prompt: String(row.prompt),
    channelId: (row.channel_id as string | null) ?? null,
    attempts: Number(row.attempts ?? 0),
    createdAt: String(row.created_at),
    lastAttemptAt: (row.last_attempt_at as string | null) ?? null,
  };
}

/**
 * SQLite-backed per-bot Inbox + persistent Delivery Debt wake dispatcher.
 * Coalesces bursts cleanly and queues wakes safely via `activeTurnBehavior: "queue"`.
 */
export class InboxManager {
  private readonly db: PluginDatabase;
  private readonly wakeQueue = createKeyedSerialQueue();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    dataDir: string,
    private readonly bots: BotStore,
    private readonly host: HostBridge,
    private readonly callbacks: WakeHookCallbacks = {},
    db?: PluginDatabase,
  ) {
    this.db = db ?? getPluginDatabase(dataDir);
  }

  start(): void {
    if (this.flushTimer || this.stopped) return;
    this.flushTimer = setInterval(() => {
      void this.flushPendingWakes().catch(() => {});
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref?.();
    this.host.onAttach(() => {
      void this.flushPendingWakes().catch(() => {});
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
  }

  async list(botId: string, onlyUnread = false): Promise<InboxItem[]> {
    const rows = onlyUnread
      ? this.db
          .prepare("SELECT * FROM inbox_items WHERE bot_id = ? AND unread = 1 ORDER BY updated_at DESC")
          .all(botId)
      : this.db
          .prepare("SELECT * FROM inbox_items WHERE bot_id = ? ORDER BY updated_at DESC LIMIT ?")
          .all(botId, MAX_INBOX_ITEMS);
    return rows.map(rowToInboxItem);
  }

  async ack(botId: string, itemId?: string): Promise<number> {
    const now = new Date().toISOString();
    const res = itemId
      ? this.db
          .prepare(
            "UPDATE inbox_items SET unread = 0, delivery_state = 'acked', updated_at = ? WHERE bot_id = ? AND id = ? AND unread = 1",
          )
          .run(now, botId, itemId)
      : this.db
          .prepare(
            "UPDATE inbox_items SET unread = 0, delivery_state = 'acked', updated_at = ? WHERE bot_id = ? AND unread = 1",
          )
          .run(now, botId);
    const cleared = Number(res.changes);
    if (cleared > 0) this.callbacks.onInboxChanged?.(botId);
    return cleared;
  }

  async ackChannel(botId: string, channelId: string): Promise<number> {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        "UPDATE inbox_items SET unread = 0, delivery_state = 'acked', updated_at = ? WHERE bot_id = ? AND channel_id = ? AND unread = 1",
      )
      .run(now, botId, channelId);
    const cleared = Number(res.changes);
    if (cleared > 0) this.callbacks.onInboxChanged?.(botId);
    return cleared;
  }

  async enqueueAndWake(input: {
    botId: string;
    kind: InboxItem["kind"];
    sourceKey: string;
    title: string;
    body: string;
    wakePrompt: string;
    channelId?: string | null;
    messageId?: string | null;
    wake?: boolean;
  }): Promise<InboxItem> {
    const now = new Date().toISOString();
    const shouldQueueWake = input.wake !== false;

    const saved = this.db.transaction(() => {
      const existingRow = this.db
        .prepare(
          "SELECT * FROM inbox_items WHERE bot_id = ? AND source_key = ? AND unread = 1 ORDER BY updated_at DESC LIMIT 1",
        )
        .get(input.botId, input.sourceKey);

      let item: InboxItem;
      if (existingRow) {
        const existing = rowToInboxItem(existingRow);
        const mergedBody = `${existing.body}\n---\n${input.body}`.slice(-8000);
        const nextMsgId = input.messageId ?? existing.messageId;
        this.db
          .prepare(
            "UPDATE inbox_items SET count = count + 1, title = ?, body = ?, message_id = ?, updated_at = ? WHERE id = ?",
          )
          .run(input.title, mergedBody, nextMsgId, now, existing.id);
        item = rowToInboxItem(this.db.prepare("SELECT * FROM inbox_items WHERE id = ?").get(existing.id)!);
      } else {
        const created = InboxItemSchema.parse({
          id: `inb-${randomUUID().slice(0, 8)}`,
          botId: input.botId,
          kind: input.kind,
          sourceKey: input.sourceKey,
          title: input.title,
          body: input.body.slice(0, 8000),
          channelId: input.channelId ?? null,
          messageId: input.messageId ?? null,
          count: 1,
          unread: true,
          deliveryState: "pending",
          createdAt: now,
          updatedAt: now,
        });
        this.db
          .prepare(`
            INSERT INTO inbox_items (
              id, bot_id, kind, source_key, title, body, channel_id, message_id,
              count, unread, delivery_state, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'pending', ?, ?)
          `)
          .run(
            created.id,
            created.botId,
            created.kind,
            created.sourceKey,
            created.title,
            created.body,
            created.channelId,
            created.messageId,
            created.createdAt,
            created.updatedAt,
          );
        // Prune very old read rows beyond cap
        this.db
          .prepare(`
            DELETE FROM inbox_items
            WHERE bot_id = ? AND unread = 0 AND id NOT IN (
              SELECT id FROM inbox_items WHERE bot_id = ? ORDER BY updated_at DESC LIMIT ?
            )
          `)
          .run(input.botId, input.botId, MAX_INBOX_ITEMS);
        item = created;
      }

      if (shouldQueueWake) {
        const existingPending = input.channelId
          ? (this.db
              .prepare(
                "SELECT id FROM delivery_debt WHERE bot_id = ? AND channel_id = ? AND attempts = 0 LIMIT 1",
              )
              .get(input.botId, input.channelId) as { id?: string } | undefined)
          : undefined;

        if (existingPending?.id) {
          this.db
            .prepare("UPDATE delivery_debt SET inbox_item_id = ?, prompt = ? WHERE id = ?")
            .run(item.id, input.wakePrompt, existingPending.id);
        } else {
          this.db
            .prepare(`
              INSERT INTO delivery_debt (id, bot_id, inbox_item_id, prompt, channel_id, attempts, created_at, last_attempt_at)
              VALUES (?, ?, ?, ?, ?, 0, ?, NULL)
            `)
            .run(
              `wake-${randomUUID().slice(0, 10)}`,
              input.botId,
              item.id,
              input.wakePrompt,
              input.channelId ?? null,
              now,
            );
        }
      }

      return item;
    });

    this.callbacks.onInboxChanged?.(input.botId);
    if (shouldQueueWake) {
      void this.flushPendingWakes(input.botId).catch(() => {});
    }
    return saved;
  }

  async hasPendingDebt(botId: string): Promise<boolean> {
    const row = this.db
      .prepare("SELECT 1 FROM delivery_debt WHERE bot_id = ? LIMIT 1")
      .get(botId);
    return Boolean(row);
  }

  async flushPendingWakes(onlyBotId?: string): Promise<void> {
    if (this.stopped) return;
    const paseo = this.host.paseo;
    if (!paseo) return;
    const rows = onlyBotId
      ? this.db.prepare("SELECT * FROM delivery_debt WHERE bot_id = ? ORDER BY created_at ASC").all(onlyBotId)
      : this.db.prepare("SELECT * FROM delivery_debt ORDER BY created_at ASC").all();
    const entries = rows.map(rowToDebt);
    for (const entry of entries) {
      if (this.stopped) return;
      await this.wakeQueue(entry.botId, () => this.deliverDebt(paseo, entry));
    }
  }

  private async deliverDebt(paseo: PaseoApi, entry: DeliveryDebtEntry): Promise<void> {
    const bot = await this.bots.get(entry.botId);
    if (!bot || bot.archived) {
      this.removeDebt(entry.id);
      return;
    }
    try {
      const wakingFromDormant = Boolean(bot.dormantAt && !bot.mainAgentId);
      const rotate = wakingFromDormant || Boolean(this.callbacks.shouldColdRotate?.(bot));
      const { agentId } = await this.host.ensureMainAgent(
        paseo,
        bot,
        async (boundAgentId, workspaceId) => {
          await this.bots.bindAgent(bot.id, boundAgentId, workspaceId, {
            resetSessionStats: rotate,
            incrementConstructedResets: rotate,
            clearDormant: true,
          });
        },
        rotate ? { forceNew: true, archivePrevious: true } : undefined,
      );
      const finalPrompt =
        rotate && this.callbacks.buildColdWakePrompt
          ? await this.callbacks.buildColdWakePrompt(bot, entry.prompt)
          : entry.prompt;
      const ref = paseo.agents.ref(agentId);
      try {
        await ref.send(finalPrompt, {
          messageId: entry.id,
          activeTurnBehavior: "queue",
        });
      } catch {
        await ref.send(finalPrompt, { messageId: entry.id });
      }
      if (rotate) {
        this.callbacks.onBotRotated?.(bot.id);
      }
      this.removeDebt(entry.id);
      this.markWoken(bot, entry.inboxItemId);
      this.callbacks.onBotWoken?.(bot.id, entry.channelId);
    } catch {
      const now = new Date().toISOString();
      this.db.transaction(() => {
        const row = this.db.prepare("SELECT attempts FROM delivery_debt WHERE id = ?").get(entry.id) as
          | { attempts?: number }
          | undefined;
        if (!row) return;
        const nextAttempts = Number(row.attempts ?? 0) + 1;
        if (nextAttempts >= 20) {
          this.db.prepare("DELETE FROM delivery_debt WHERE id = ?").run(entry.id);
        } else {
          this.db
            .prepare("UPDATE delivery_debt SET attempts = ?, last_attempt_at = ? WHERE id = ?")
            .run(nextAttempts, now, entry.id);
        }
      });
    }
  }

  private removeDebt(id: string): void {
    this.db.prepare("DELETE FROM delivery_debt WHERE id = ?").run(id);
  }

  private markWoken(bot: Bot, inboxItemId: string): void {
    const res = this.db
      .prepare(
        "UPDATE inbox_items SET delivery_state = 'woken', updated_at = ? WHERE id = ? AND delivery_state = 'pending'",
      )
      .run(new Date().toISOString(), inboxItemId);
    if (Number(res.changes) > 0) {
      this.callbacks.onInboxChanged?.(bot.id);
    }
  }
}
