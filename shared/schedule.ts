import type { ReminderSchedule } from "./types";

/** Overdue reminders older than 12 hours are marked missed instead of replayed. */
export const REMINDER_CATCH_UP_MS = 12 * 60 * 60_000;

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

interface CalendarParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function partsInZone(date: Date, timeZone: string): CalendarParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const hour = Number(map.hour ?? "0") % 24;
  return {
    year: Number(map.year ?? "1970"),
    month: Number(map.month ?? "1"),
    day: Number(map.day ?? "1"),
    hour,
    minute: Number(map.minute ?? "0"),
    weekday: WEEKDAY_MAP[map.weekday ?? "Sun"] ?? 0,
  };
}

interface ParsedCron {
  minute: Set<number>;
  hour: Set<number>;
  dayOfMonth: Set<number>;
  month: Set<number>;
  dayOfWeek: Set<number>;
}

const CRON_BOUNDS = [
  { min: 0, max: 59, name: "minute" },
  { min: 0, max: 23, name: "hour" },
  { min: 1, max: 31, name: "day-of-month" },
  { min: 1, max: 12, name: "month" },
  { min: 0, max: 6, name: "day-of-week" },
] as const;

function parseField(source: string, bounds: (typeof CRON_BOUNDS)[number]): Set<number> {
  const values = new Set<number>();
  for (const raw of source.split(",")) {
    const part = raw.trim();
    if (!part) throw new Error(`Invalid cron ${bounds.name}`);
    const segments = part.split("/");
    if (segments.length > 2) throw new Error(`Invalid cron ${bounds.name} step`);
    const [base = "", stepStr] = segments;
    const step = stepStr === undefined ? 1 : Number.parseInt(stepStr, 10);
    if (!Number.isInteger(step) || step <= 0 || (stepStr !== undefined && String(step) !== stepStr.trim())) {
      throw new Error(`Invalid cron ${bounds.name} step`);
    }
    let start: number;
    let end: number;
    const range = /^(\d+)-(\d+)$/.exec(base);
    if (base === "*") {
      start = bounds.min;
      end = bounds.max;
    } else if (range) {
      start = Number.parseInt(range[1]!, 10);
      end = Number.parseInt(range[2]!, 10);
      if (start > end || start < bounds.min || end > bounds.max) {
        throw new Error(`Invalid cron ${bounds.name} range`);
      }
    } else if (/^\d+$/.test(base)) {
      start = Number.parseInt(base, 10);
      if (start < bounds.min || start > bounds.max) {
        throw new Error(`Invalid cron ${bounds.name} value`);
      }
      end = start;
    } else {
      throw new Error(`Invalid cron ${bounds.name} value`);
    }
    for (let v = start; v <= end; v += step) values.add(v);
  }
  return values;
}

export function parseCron(expression: string): ParsedCron {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("Cron expression must have 5 fields");
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts.map((p, i) => parseField(p, CRON_BOUNDS[i]!));
  return { minute: minute!, hour: hour!, dayOfMonth: dayOfMonth!, month: month!, dayOfWeek: dayOfWeek! };
}

export function validateCronExpression(expression: string): string | null {
  try {
    parseCron(expression);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid cron expression";
  }
}

function matchesCron(cron: ParsedCron, parts: CalendarParts): boolean {
  return (
    cron.month.has(parts.month) &&
    cron.dayOfMonth.has(parts.day) &&
    cron.dayOfWeek.has(parts.weekday) &&
    cron.hour.has(parts.hour) &&
    cron.minute.has(parts.minute)
  );
}

/**
 * Computes the next scheduled Date strictly after `after`.
 * Uses minute-stepping with fast day-skipping for cron/daily schedules (up to 366 days).
 */
export function nextFireDate(schedule: ReminderSchedule, since: Date, after: Date): Date | null {
  if (!Number.isFinite(since.getTime()) || !Number.isFinite(after.getTime())) return null;
  switch (schedule.kind) {
    case "once": {
      const target = new Date(schedule.fireAt);
      if (!Number.isFinite(target.getTime())) return null;
      return target > since && target > after ? target : null;
    }
    case "interval": {
      const periodMs = schedule.minutes * 60_000;
      const base = Math.max(since.getTime(), after.getTime() - periodMs);
      const steps = Math.floor((after.getTime() - since.getTime()) / periodMs) + 1;
      const candidate = new Date(since.getTime() + Math.max(1, steps) * periodMs);
      return candidate > after ? candidate : new Date(base + periodMs);
    }
    case "daily": {
      const zone = schedule.timeZone && validTimeZone(schedule.timeZone) ? schedule.timeZone : localTimeZone();
      const [targetHour, targetMinute] = schedule.time.split(":").map(Number) as [number, number];
      const startMs = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
      const maxSteps = 8 * 24 * 60;
      for (let m = 0; m < maxSteps; m++) {
        const candidate = new Date(startMs + m * 60_000);
        const p = partsInZone(candidate, zone);
        if (schedule.weekdays.includes(p.weekday) && p.hour === targetHour && p.minute === targetMinute) {
          return candidate;
        }
      }
      return null;
    }
    case "cron": {
      let cron: ParsedCron;
      try {
        cron = parseCron(schedule.expression);
      } catch {
        return null;
      }
      const zone = schedule.timeZone && validTimeZone(schedule.timeZone) ? schedule.timeZone : localTimeZone();
      const startMs = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
      const limitMs = startMs + 366 * 24 * 60 * 60_000;
      let cursor = startMs;
      while (cursor <= limitMs) {
        const candidate = new Date(cursor);
        const p = partsInZone(candidate, zone);
        if (!cron.month.has(p.month) || !cron.dayOfMonth.has(p.day) || !cron.dayOfWeek.has(p.weekday)) {
          // Jump to next hour/day boundary safely (23h - p.hour hours ahead or +60m near midnight)
          const remainingHours = Math.max(1, 23 - p.hour);
          cursor += remainingHours * 60 * 60_000 - p.minute * 60_000;
          continue;
        }
        if (!cron.hour.has(p.hour)) {
          cursor += (60 - p.minute) * 60_000;
          continue;
        }
        if (matchesCron(cron, p)) return candidate;
        cursor += 60_000;
      }
      return null;
    }
  }
}

export type DueDecision =
  | { action: "fire"; dueAt: Date }
  | { action: "missed"; dueAt: Date }
  | { action: "wait" };

/**
 * Decides whether a reminder with `nextFireAt` should fire now, be marked missed
 * (older than 12 hours), or keep waiting.
 */
export function decideReminderDue(nextFireAt: string | null, now: Date): DueDecision {
  if (!nextFireAt) return { action: "wait" };
  const due = new Date(nextFireAt);
  if (!Number.isFinite(due.getTime()) || due > now) return { action: "wait" };
  return now.getTime() - due.getTime() <= REMINDER_CATCH_UP_MS
    ? { action: "fire", dueAt: due }
    : { action: "missed", dueAt: due };
}

/** Parses short human durations like `30s`, `15m`, `2h`, `1d` into milliseconds. */
export function parseDurationMs(input: string): number | null {
  const match = /^(\d+)\s*(s|m|h|d)$/i.exec(input.trim());
  if (!match) return null;
  const amount = Number.parseInt(match[1]!, 10);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  switch (match[2]!.toLowerCase()) {
    case "s": return amount * 1_000;
    case "m": return amount * 60_000;
    case "h": return amount * 3_600_000;
    case "d": return amount * 86_400_000;
    default: return null;
  }
}

const SHORT_WEEKDAYS: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

/**
 * Parses Raft-style repeat rules:
 * - `every:15m`, `every:2h`, `every:1d`
 * - `daily@09:00`
 * - `weekly:mon,wed,fri@09:30`
 * - 5-field cron expression
 */
export function parseRepeatRule(rule: string, timeZone?: string): ReminderSchedule {
  const trimmed = rule.trim();
  const tz = timeZone ? { timeZone } : {};
  const every = /^every:(\d+)(m|h|d)$/i.exec(trimmed);
  if (every) {
    const n = Number.parseInt(every[1]!, 10);
    const unit = every[2]!.toLowerCase();
    const minutes = unit === "m" ? n : unit === "h" ? n * 60 : n * 1440;
    if (minutes < 1 || minutes > 10080) throw new Error("Interval must be between 1 minute and 7 days.");
    return { kind: "interval", minutes };
  }
  const daily = /^daily@([01]\d|2[0-3]):([0-5]\d)$/i.exec(trimmed);
  if (daily) {
    return { kind: "daily", time: `${daily[1]}:${daily[2]}`, weekdays: [0, 1, 2, 3, 4, 5, 6], ...tz };
  }
  const weekly = /^weekly:([a-z,]+)@([01]\d|2[0-3]):([0-5]\d)$/i.exec(trimmed);
  if (weekly) {
    const days = [...new Set(weekly[1]!.toLowerCase().split(",").map((d) => {
      const idx = SHORT_WEEKDAYS[d.trim()];
      if (idx === undefined) throw new Error(`Unknown weekday: ${d}`);
      return idx;
    }))].sort();
    if (days.length === 0) throw new Error("Provide at least one weekday.");
    return { kind: "daily", time: `${weekly[2]}:${weekly[3]}`, weekdays: days, ...tz };
  }
  const cronErr = validateCronExpression(trimmed);
  if (cronErr) throw new Error(cronErr);
  return { kind: "cron", expression: trimmed, ...tz };
}

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function describeSchedule(schedule: ReminderSchedule): string {
  switch (schedule.kind) {
    case "once":
      return `Once at ${new Date(schedule.fireAt).toLocaleString()}`;
    case "interval":
      return schedule.minutes % 60 === 0
        ? `Every ${schedule.minutes / 60}h`
        : `Every ${schedule.minutes}m`;
    case "daily": {
      const sorted = [...schedule.weekdays].sort();
      const label =
        sorted.length === 7
          ? "Daily"
          : sorted.join(",") === "1,2,3,4,5"
            ? "Weekdays"
            : sorted.map((d) => WEEKDAY_LABELS[d]).join(", ");
      return `${label} @ ${schedule.time}`;
    }
    case "cron":
      return `Cron (${schedule.expression})`;
  }
}
