import { randomUUID } from "node:crypto";
import { decideReminderDue, describeSchedule, nextFireDate } from "../shared/schedule.ts";
import { ReminderSchema, type Reminder, type ReminderSchedule } from "../shared/types.ts";
import { getPluginDatabase, type PluginDatabase } from "./db.ts";

const TICK_MS = 10_000;

export interface ReminderFireEvent {
  reminder: Reminder;
  dueAt: Date;
}

function rowToReminder(row: Record<string, unknown>): Reminder {
  return ReminderSchema.parse({
    id: String(row.id),
    botId: String(row.bot_id),
    title: String(row.title),
    prompt: String(row.prompt ?? ""),
    schedule: JSON.parse(String(row.schedule_json)) as ReminderSchedule,
    targetChannelId: (row.target_channel_id as string | null) ?? null,
    status: String(row.status),
    nextFireAt: (row.next_fire_at as string | null) ?? null,
    lastFiredAt: (row.last_fired_at as string | null) ?? null,
    lastWokenAt: (row.last_woken_at as string | null) ?? null,
    revision: Number(row.revision ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });
}

/**
 * SQLite-backed agent-authored & user-manageable reminder scheduler.
 * Supports one-time, interval, daily/weekly, and cron schedules with 12-hour
 * overdue catch-up on daemon restart.
 */
export class ReminderEngine {
  private readonly db: PluginDatabase;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private stopped = false;

  constructor(
    dataDir: string,
    private readonly callbacks: {
      onFire: (event: ReminderFireEvent) => Promise<void>;
      onChange?: (botId: string) => void;
    },
    db?: PluginDatabase,
  ) {
    this.db = db ?? getPluginDatabase(dataDir);
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() => {});
    }, TICK_MS);
    this.timer.unref?.();
    void this.tick().catch(() => {});
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async list(botId?: string, includeInactive = false): Promise<Reminder[]> {
    const activeClause = includeInactive ? "" : "status IN ('scheduled', 'paused')";
    const clauses: string[] = [];
    const params: string[] = [];
    if (botId) {
      clauses.push("bot_id = ?");
      params.push(botId);
    }
    if (activeClause) clauses.push(activeClause);
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM reminders ${where} ORDER BY COALESCE(next_fire_at, updated_at) ASC`)
      .all(...params);
    return rows.map(rowToReminder);
  }

  async create(input: {
    botId: string;
    title: string;
    prompt?: string;
    schedule: ReminderSchedule;
    targetChannelId?: string | null;
  }): Promise<Reminder> {
    const now = new Date();
    const initialNext =
      input.schedule.kind === "once"
        ? new Date(input.schedule.fireAt)
        : nextFireDate(input.schedule, now, now);
    if (!initialNext || !Number.isFinite(initialNext.getTime())) {
      throw new Error("Could not compute the next fire time for this reminder schedule.");
    }
    const created = ReminderSchema.parse({
      id: `rem-${randomUUID().slice(0, 8)}`,
      botId: input.botId,
      title: input.title.trim(),
      prompt: input.prompt?.trim() ?? "",
      schedule: input.schedule,
      targetChannelId: input.targetChannelId ?? null,
      status: "scheduled",
      nextFireAt: initialNext.toISOString(),
      lastFiredAt: null,
      lastWokenAt: null,
      revision: 1,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    this.db
      .prepare(`
        INSERT INTO reminders (
          id, bot_id, title, prompt, schedule_json, target_channel_id, status,
          next_fire_at, last_fired_at, last_woken_at, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?, NULL, NULL, 1, ?, ?)
      `)
      .run(
        created.id,
        created.botId,
        created.title,
        created.prompt,
        JSON.stringify(created.schedule),
        created.targetChannelId,
        created.nextFireAt,
        created.createdAt,
        created.updatedAt,
      );
    this.callbacks.onChange?.(created.botId);
    return created;
  }

  private findBotReminder(botId: string, reminderId: string): Reminder {
    const exact = this.db
      .prepare("SELECT * FROM reminders WHERE bot_id = ? AND id = ?")
      .get(botId, reminderId);
    if (exact) return rowToReminder(exact);
    const prefix = this.db
      .prepare("SELECT * FROM reminders WHERE bot_id = ? AND id LIKE ? LIMIT 1")
      .get(botId, `${reminderId}%`);
    if (prefix) return rowToReminder(prefix);
    throw new Error(`Reminder not found: ${reminderId}`);
  }

  async snooze(botId: string, reminderId: string, delayMs: number): Promise<Reminder> {
    const target = new Date(Date.now() + delayMs);
    const updated = this.db.transaction(() => {
      const reminder = this.findBotReminder(botId, reminderId);
      if (reminder.status === "canceled") throw new Error("Canceled reminder cannot be snoozed.");
      const now = new Date().toISOString();
      this.db
        .prepare(
          "UPDATE reminders SET status = 'scheduled', next_fire_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
        )
        .run(target.toISOString(), now, reminder.id);
      return rowToReminder(this.db.prepare("SELECT * FROM reminders WHERE id = ?").get(reminder.id)!);
    });
    this.callbacks.onChange?.(botId);
    return updated;
  }

  async togglePaused(botId: string, reminderId: string, paused: boolean): Promise<Reminder> {
    const updated = this.db.transaction(() => {
      const reminder = this.findBotReminder(botId, reminderId);
      if (reminder.status === "canceled" || reminder.status === "fired") {
        throw new Error(`Reminder is already ${reminder.status}.`);
      }
      const now = new Date();
      let nextFire = reminder.nextFireAt;
      if (!paused && reminder.schedule.kind !== "once") {
        nextFire = nextFireDate(reminder.schedule, now, now)?.toISOString() ?? null;
      }
      this.db
        .prepare(
          "UPDATE reminders SET status = ?, next_fire_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
        )
        .run(paused ? "paused" : "scheduled", nextFire, now.toISOString(), reminder.id);
      return rowToReminder(this.db.prepare("SELECT * FROM reminders WHERE id = ?").get(reminder.id)!);
    });
    this.callbacks.onChange?.(botId);
    return updated;
  }

  async cancel(botId: string, reminderId: string): Promise<Reminder> {
    const updated = this.db.transaction(() => {
      const reminder = this.findBotReminder(botId, reminderId);
      const now = new Date().toISOString();
      this.db
        .prepare(
          "UPDATE reminders SET status = 'canceled', next_fire_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?",
        )
        .run(now, reminder.id);
      return rowToReminder(this.db.prepare("SELECT * FROM reminders WHERE id = ?").get(reminder.id)!);
    });
    this.callbacks.onChange?.(botId);
    return updated;
  }

  async markWoken(reminderId: string): Promise<void> {
    this.db
      .prepare("UPDATE reminders SET last_woken_at = ? WHERE id = ?")
      .run(new Date().toISOString(), reminderId);
  }

  async tick(now = new Date()): Promise<void> {
    if (this.stopped || this.ticking) return;
    this.ticking = true;
    try {
      const dueEvents: ReminderFireEvent[] = [];
      const changedBots = new Set<string>();

      this.db.transaction(() => {
        const rows = this.db
          .prepare("SELECT * FROM reminders WHERE status = 'scheduled' AND next_fire_at IS NOT NULL")
          .all();
        for (const row of rows) {
          const reminder = rowToReminder(row);
          const decision = decideReminderDue(reminder.nextFireAt, now);
          if (decision.action === "wait") continue;

          changedBots.add(reminder.botId);
          const nowIso = now.toISOString();
          let nextStatus: Reminder["status"] = reminder.status;
          let nextFireAt: string | null = reminder.nextFireAt;
          let lastFiredAt: string | null = reminder.lastFiredAt;

          if (decision.action === "fire") {
            lastFiredAt = nowIso;
            if (reminder.schedule.kind === "once") {
              nextStatus = "fired";
              nextFireAt = null;
            } else {
              nextFireAt = nextFireDate(reminder.schedule, decision.dueAt, now)?.toISOString() ?? null;
              if (!nextFireAt) nextStatus = "fired";
            }
            this.db
              .prepare(
                "UPDATE reminders SET status = ?, next_fire_at = ?, last_fired_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
              )
              .run(nextStatus, nextFireAt, lastFiredAt, nowIso, reminder.id);
            dueEvents.push({
              reminder: rowToReminder(this.db.prepare("SELECT * FROM reminders WHERE id = ?").get(reminder.id)!),
              dueAt: decision.dueAt,
            });
          } else {
            if (reminder.schedule.kind === "once") {
              nextStatus = "fired";
              nextFireAt = null;
            } else {
              nextFireAt = nextFireDate(reminder.schedule, now, now)?.toISOString() ?? null;
            }
            this.db
              .prepare(
                "UPDATE reminders SET status = ?, next_fire_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
              )
              .run(nextStatus, nextFireAt, nowIso, reminder.id);
          }
        }
      });

      for (const botId of changedBots) this.callbacks.onChange?.(botId);
      for (const event of dueEvents) {
        if (this.stopped) break;
        await this.callbacks.onFire(event).catch((err) => {
          console.error(`paseo-plugin-bots: reminder fire failed (${describeSchedule(event.reminder.schedule)})`, err);
        });
      }
    } finally {
      this.ticking = false;
    }
  }
}
