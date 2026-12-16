import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, copyFileSync, mkdirSync, openSync, statSync, truncateSync } from "node:fs";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  ProcJobSchema,
  ProcNameSchema,
  type ProcExitReason,
  type ProcJob,
  type ProcRestartPolicy,
} from "../shared/types.ts";
import { getPluginDatabase, type PluginDatabase } from "./db.ts";
import { botProcDir, botWorkspaceDir, writeJsonAtomic } from "./storage.ts";

const execFileAsync = promisify(execFile);

export const PROC_MAX_RUNNING_PER_BOT = 8;
export const PROC_EXITED_KEPT_PER_BOT = 8;
export const PROC_LOG_MAX_BYTES = 20 * 1024 * 1024; // 20 MiB
export const PROC_BACKOFF_MIN_MS = 1_000;
export const PROC_BACKOFF_MAX_MS = 60_000;
export const PROC_BACKOFF_RESET_MS = 10 * 60_000;
const MONITOR_INTERVAL_MS = 15_000;
const OVER_CAP_SAMPLES_TO_KILL = 2;
const STOP_GRACE_MS = 5_000;

interface StoredProcJob extends ProcJob {
  startIdentity: string | null;
}

interface ProcSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  channelId: string | null;
}

export interface ProcAlertEvent {
  job: ProcJob;
  reason: ProcExitReason;
  detail: string;
}

export function restartBackoffMs(consecutiveRestarts: number): number {
  const exp = Math.max(0, consecutiveRestarts - 1);
  return Math.min(PROC_BACKOFF_MAX_MS, PROC_BACKOFF_MIN_MS * 2 ** Math.min(exp, 10));
}

function shouldRestart(policy: ProcRestartPolicy, reason: ProcExitReason, exitCode: number | null, restartCount: number): boolean {
  if (reason === "user_stop" || reason === "bot_stop") return false;
  if (policy.kind === "no") return false;
  if (policy.kind === "always") return true;
  const failed = exitCode !== 0 || reason === "memory_limit" || reason === "signal" || reason === "error" || reason === "unknown";
  if (!failed) return false;
  if (policy.maxRetries !== undefined && restartCount >= policy.maxRetries) return false;
  return true;
}

async function readProcessStartIdentity(pid: number): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "lstart=", "-p", String(pid)], { timeout: 3_000 });
    const value = stdout.trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

async function sampleProcessGroupRssBytes(pgid: number, pid: number): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "rss=", "-g", String(pgid)], { timeout: 3_000 }).catch(() =>
      execFileAsync("ps", ["-o", "rss=", "-p", String(pid)], { timeout: 3_000 }),
    );
    let totalKb = 0;
    let found = false;
    for (const line of stdout.split(/\r?\n/)) {
      const n = Number.parseInt(line.trim(), 10);
      if (Number.isFinite(n) && n >= 0) {
        totalKb += n;
        found = true;
      }
    }
    return found ? totalKb * 1024 : null;
  } catch {
    return null;
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function sanitizeSpecEnv(env: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!env) return out;
  for (const [key, value] of Object.entries(env)) {
    if (/^(PASEO_|RAFT_|SLOCK_|CLAUDE_|CODEX_|ANTHROPIC_API_KEY|OPENAI_API_KEY)/i.test(key)) continue;
    out[key] = value;
  }
  return out;
}

function rotateLogIfNeeded(logPath: string): void {
  try {
    const info = statSync(logPath);
    if (info.size <= PROC_LOG_MAX_BYTES) return;
    copyFileSync(logPath, `${logPath}.1`);
    truncateSync(logPath, 0);
  } catch {
    // Missing log or race is harmless.
  }
}

function stripInternal(job: StoredProcJob): ProcJob {
  const { startIdentity: _ignored, ...pub } = job;
  return ProcJobSchema.parse(pub);
}

function rowToStoredProc(row: Record<string, unknown>): StoredProcJob {
  return {
    id: String(row.id),
    botId: String(row.bot_id),
    name: String(row.name),
    command: String(row.command),
    cwd: String(row.cwd),
    pid: row.pid === null || row.pid === undefined ? null : Number(row.pid),
    pgid: row.pgid === null || row.pgid === undefined ? null : Number(row.pgid),
    state: String(row.state) as ProcJob["state"],
    restart: JSON.parse(String(row.restart_json)) as ProcRestartPolicy,
    restartCount: Number(row.restart_count ?? 0),
    nextRestartAt: (row.next_restart_at as string | null) ?? null,
    startedAt: String(row.started_at),
    exitedAt: (row.exited_at as string | null) ?? null,
    exitCode: row.exit_code === null || row.exit_code === undefined ? null : Number(row.exit_code),
    exitSignal: (row.exit_signal as string | null) ?? null,
    exitReason: (row.exit_reason as ProcExitReason | null) ?? null,
    rssBytes: row.rss_bytes === null || row.rss_bytes === undefined ? null : Number(row.rss_bytes),
    memoryMaxBytes: Number(row.memory_max_bytes ?? 0),
    channelId: (row.channel_id as string | null) ?? null,
    startIdentity: (row.start_identity as string | null) ?? null,
  };
}

/**
 * OS-level managed background job supervisor backed by SQLite `proc_jobs` table
 * and append-only `proc/<name>.log` log files.
 */
export class ProcJobManager {
  private readonly db: PluginDatabase;
  private readonly children = new Map<string, ChildProcess>();
  private readonly restartTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly overCapStreaks = new Map<string, number>();
  private readonly stopping = new Set<string>();
  private monitorTimer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly dataDir: string,
    private readonly options: {
      getMemoryMaxBytes: () => number;
      onChange?: (botId: string) => void;
      onAlert?: (event: ProcAlertEvent) => void;
      monitorIntervalMs?: number;
    },
    db?: PluginDatabase,
  ) {
    this.db = db ?? getPluginDatabase(dataDir);
  }

  private logPath(botId: string, name: string): string {
    return join(botProcDir(this.dataDir, botId), `${name}.log`);
  }

  private specPath(botId: string, name: string): string {
    return join(botProcDir(this.dataDir, botId), `${name}.spec.json`);
  }

  async startMonitor(): Promise<void> {
    if (this.monitorTimer || this.stopped) return;
    await this.adoptExisting();
    this.monitorTimer = setInterval(() => {
      void this.monitorTick().catch(() => {});
    }, this.options.monitorIntervalMs ?? MONITOR_INTERVAL_MS);
    this.monitorTimer.unref?.();
  }

  async stopMonitor(): Promise<void> {
    this.stopped = true;
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    this.monitorTimer = null;
    for (const timer of this.restartTimers.values()) clearTimeout(timer);
    this.restartTimers.clear();
  }

  private readAllJobs(): StoredProcJob[] {
    return this.db.prepare("SELECT * FROM proc_jobs").all().map(rowToStoredProc);
  }

  private async adoptExisting(): Promise<void> {
    const jobs = this.readAllJobs();
    const toRestart: StoredProcJob[] = [];
    const changedBots = new Set<string>();

    for (const job of jobs) {
      if (job.state === "running" && job.pid) {
        const alive = isPidAlive(job.pid);
        const identity = alive ? await readProcessStartIdentity(job.pid) : null;
        const matches = alive && (!job.startIdentity || identity === job.startIdentity);
        if (!matches) {
          const now = new Date().toISOString();
          this.db
            .prepare(
              "UPDATE proc_jobs SET state = 'exited', exited_at = ?, exit_reason = 'unknown', rss_bytes = NULL WHERE id = ?",
            )
            .run(now, job.id);
          changedBots.add(job.botId);
          if (shouldRestart(job.restart, "unknown", null, job.restartCount)) {
            toRestart.push({ ...job });
          }
        }
      } else if (job.state === "restarting") {
        toRestart.push({ ...job });
      }
    }

    for (const botId of changedBots) this.options.onChange?.(botId);
    for (const job of toRestart) this.scheduleRestart(job.botId, job.name, 1_000);
  }

  async list(botId?: string): Promise<ProcJob[]> {
    const rows = botId
      ? this.db.prepare("SELECT * FROM proc_jobs WHERE bot_id = ?").all(botId)
      : this.db.prepare("SELECT * FROM proc_jobs").all();
    return rows
      .map(rowToStoredProc)
      .map(stripInternal)
      .sort((a, b) => {
        if (a.state !== b.state) return a.state === "running" ? -1 : b.state === "running" ? 1 : 0;
        return Date.parse(b.startedAt) - Date.parse(a.startedAt);
      });
  }

  async start(input: {
    botId: string;
    name?: string;
    command: string;
    args?: string[];
    cwd?: string;
    restart?: ProcRestartPolicy;
    env?: Record<string, string>;
    channelId?: string | null;
    restartCount?: number;
  }): Promise<ProcJob> {
    const botWork = botWorkspaceDir(this.dataDir, input.botId);
    const cwd = input.cwd ? resolve(botWork, input.cwd) : botWork;
    await mkdir(cwd, { recursive: true, mode: 0o700 });
    const procDir = botProcDir(this.dataDir, input.botId);
    mkdirSync(procDir, { recursive: true, mode: 0o700 });

    const restart: ProcRestartPolicy = input.restart ?? { kind: "no" };
    const active = this.db
      .prepare("SELECT * FROM proc_jobs WHERE bot_id = ? AND state IN ('running', 'restarting')")
      .all(input.botId)
      .map(rowToStoredProc);

    let name = input.name?.trim();
    if (name) {
      ProcNameSchema.parse(name);
      if (active.some((j) => j.name === name && input.restartCount === undefined)) {
        throw new Error(`Background job "${name}" is already running for this bot.`);
      }
    } else {
      const base = basename(input.command).replace(/[^A-Za-z0-9_-]/g, "") || "job";
      name = base.slice(0, 32);
      let suffix = 2;
      while (active.some((j) => j.name === name)) {
        name = `${base.slice(0, 28)}-${suffix++}`;
      }
    }

    if (input.restartCount === undefined && active.length >= PROC_MAX_RUNNING_PER_BOT) {
      throw new Error(`Limit of ${PROC_MAX_RUNNING_PER_BOT} running background jobs reached. Stop one first.`);
    }

    const logFile = this.logPath(input.botId, name);
    rotateLogIfNeeded(logFile);
    const fd = openSync(logFile, "a", 0o600);
    let child: ChildProcess;
    try {
      child = spawn(input.command, input.args ?? [], {
        cwd,
        detached: true,
        shell: false,
        stdio: ["ignore", fd, fd],
        env: { ...process.env, ...(input.env ?? {}) },
      });
    } finally {
      closeSync(fd);
    }

    if (!child.pid) {
      throw new Error(`Failed to spawn "${input.command}".`);
    }
    const pid = child.pid;
    child.unref();

    const startIdentity = await readProcessStartIdentity(pid);
    const memoryMaxBytes = Math.max(0, this.options.getMemoryMaxBytes());
    const now = new Date().toISOString();
    const record: StoredProcJob = {
      id: `proc-${randomUUID().slice(0, 8)}`,
      botId: input.botId,
      name,
      command: basename(input.command) || input.command,
      cwd,
      pid,
      pgid: pid,
      state: "running",
      restart,
      restartCount: input.restartCount ?? 0,
      nextRestartAt: null,
      startedAt: now,
      exitedAt: null,
      exitCode: null,
      exitSignal: null,
      exitReason: null,
      rssBytes: null,
      memoryMaxBytes,
      channelId: input.channelId ?? null,
      startIdentity,
    };

    if (restart.kind !== "no") {
      const spec: ProcSpec = {
        command: input.command,
        args: input.args ?? [],
        cwd,
        env: sanitizeSpecEnv(input.env),
        channelId: input.channelId ?? null,
      };
      await writeJsonAtomic(this.specPath(input.botId, name), spec, 0o600);
    }

    this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM proc_jobs WHERE bot_id = ? AND name = ? AND state = 'restarting'")
        .run(input.botId, name);
      this.db
        .prepare(`
          INSERT INTO proc_jobs (
            id, bot_id, name, command, cwd, pid, pgid, state, restart_json,
            restart_count, next_restart_at, started_at, exited_at, exit_code, exit_signal, exit_reason,
            rss_bytes, memory_max_bytes, channel_id, start_identity
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?)
        `)
        .run(
          record.id,
          record.botId,
          record.name,
          record.command,
          record.cwd,
          record.pid,
          record.pgid,
          JSON.stringify(record.restart),
          record.restartCount,
          record.startedAt,
          record.memoryMaxBytes,
          record.channelId,
          record.startIdentity,
        );
      this.pruneExited(input.botId);
    });

    const mapKey = `${input.botId}:${record.id}`;
    this.children.set(mapKey, child);
    child.once("exit", (code, signal) => {
      this.children.delete(mapKey);
      void this.handleExit(record.botId, record.id, code, signal).catch(() => {});
    });
    child.once("error", () => {
      this.children.delete(mapKey);
      void this.handleExit(record.botId, record.id, 1, null, "error").catch(() => {});
    });

    this.options.onChange?.(input.botId);
    return stripInternal(record);
  }

  async stop(botId: string, name: string, reason: "user_stop" | "bot_stop" = "user_stop", force = false): Promise<ProcJob> {
    const key = `${botId}:${name}`;
    const pendingTimer = this.restartTimers.get(key);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.restartTimers.delete(key);
    }
    this.stopping.add(key);

    try {
      const targetRow = this.db
        .prepare(
          "SELECT * FROM proc_jobs WHERE bot_id = ? AND name = ? AND state IN ('running', 'restarting') LIMIT 1",
        )
        .get(botId, name);
      if (!targetRow) throw new Error(`No running background job named "${name}".`);
      const target = rowToStoredProc(targetRow);

      if (target.pid && isPidAlive(target.pid)) {
        const identity = await readProcessStartIdentity(target.pid);
        if (!target.startIdentity || identity === target.startIdentity) {
          const pgid = target.pgid ?? target.pid;
          const sendGroup = (sig: NodeJS.Signals) => {
            try {
              process.kill(-pgid, sig);
            } catch {
              try {
                process.kill(target.pid!, sig);
              } catch {
                // Already exited.
              }
            }
          };
          if (force) {
            sendGroup("SIGKILL");
          } else {
            sendGroup("SIGTERM");
            const deadline = Date.now() + STOP_GRACE_MS;
            while (Date.now() < deadline && isPidAlive(target.pid)) {
              await new Promise((r) => setTimeout(r, 150));
            }
            if (isPidAlive(target.pid)) sendGroup("SIGKILL");
          }
        }
      }

      await rm(this.specPath(botId, name), { force: true }).catch(() => {});
      const updated = this.db.transaction(() => {
        const now = new Date().toISOString();
        this.db
          .prepare(
            "UPDATE proc_jobs SET state = 'exited', exited_at = ?, exit_reason = ?, next_restart_at = NULL, rss_bytes = NULL WHERE id = ?",
          )
          .run(now, reason, target.id);
        this.pruneExited(botId);
        const refreshed = this.db.prepare("SELECT * FROM proc_jobs WHERE id = ?").get(target.id);
        if (!refreshed) throw new Error(`Background job "${name}" disappeared.`);
        return stripInternal(rowToStoredProc(refreshed));
      });
      this.overCapStreaks.delete(target.id);
      this.options.onChange?.(botId);
      return updated;
    } finally {
      this.stopping.delete(key);
    }
  }

  async stopAllForBot(botId: string, reason: "user_stop" | "bot_stop" = "bot_stop"): Promise<void> {
    const active = (await this.list(botId)).filter((j) => j.state === "running" || j.state === "restarting");
    for (const job of active) {
      await this.stop(botId, job.name, reason).catch(() => {});
    }
  }

  async readLogs(botId: string, name: string, tailLines = 100): Promise<{ lines: string; totalBytes: number }> {
    const logFile = this.logPath(botId, name);
    rotateLogIfNeeded(logFile);
    let totalBytes = 0;
    let content = "";
    try {
      const info = await stat(logFile);
      totalBytes = info.size;
      const raw = await readFile(logFile, "utf8");
      content = raw.length > 512 * 1024 ? raw.slice(-512 * 1024) : raw;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { lines: "", totalBytes: 0 };
      throw error;
    }
    const allLines = content.split(/\r?\n/);
    const sliced = allLines.slice(-Math.min(2000, Math.max(1, tailLines))).join("\n");
    return { lines: sliced, totalBytes };
  }

  private async handleExit(
    botId: string,
    jobId: string,
    code: number | null,
    signal: NodeJS.Signals | null,
    explicitReason?: ProcExitReason,
  ): Promise<void> {
    let restartDelayMs: number | null = null;
    let jobNameForRestart: string | null = null;
    let alertEvent: ProcAlertEvent | null = null;

    this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM proc_jobs WHERE id = ?").get(jobId);
      if (!row) return;
      const job = rowToStoredProc(row);
      if (job.state !== "running") return;
      const stopKey = `${botId}:${job.name}`;
      if (this.stopping.has(stopKey)) return;

      const reason: ProcExitReason =
        explicitReason ??
        (signal ? "signal" : code === 0 ? "normal" : code !== null ? "error" : "unknown");
      const ranMs = Date.now() - Date.parse(job.startedAt);
      const effectiveRestarts = ranMs >= PROC_BACKOFF_RESET_MS ? 0 : job.restartCount;
      const willRestart = !this.stopped && shouldRestart(job.restart, reason, code, effectiveRestarts);
      const now = new Date().toISOString();

      if (willRestart) {
        const nextCount = effectiveRestarts + 1;
        restartDelayMs = restartBackoffMs(nextCount);
        const nextRestartAt = new Date(Date.now() + restartDelayMs).toISOString();
        this.db
          .prepare(
            "UPDATE proc_jobs SET state = 'restarting', restart_count = ?, next_restart_at = ?, exited_at = ?, exit_code = ?, exit_signal = ?, exit_reason = ?, rss_bytes = NULL WHERE id = ?",
          )
          .run(nextCount, nextRestartAt, now, code, signal, reason, job.id);
        jobNameForRestart = job.name;
      } else {
        this.db
          .prepare(
            "UPDATE proc_jobs SET state = 'exited', next_restart_at = NULL, exited_at = ?, exit_code = ?, exit_signal = ?, exit_reason = ?, rss_bytes = NULL WHERE id = ?",
          )
          .run(now, code, signal, reason, job.id);
        const updated = stripInternal(rowToStoredProc(this.db.prepare("SELECT * FROM proc_jobs WHERE id = ?").get(job.id)!));
        if (reason === "memory_limit") {
          alertEvent = {
            job: updated,
            reason,
            detail: `Background job "${job.name}" exceeded its memory cap (${Math.round(job.memoryMaxBytes / (1024 * 1024))} MB) and was stopped.`,
          };
        } else if (job.restart.kind === "on-failure" && job.restart.maxRetries && job.restartCount >= job.restart.maxRetries) {
          alertEvent = {
            job: updated,
            reason,
            detail: `Background job "${job.name}" exited (code ${code ?? "?"}) and reached its max restarts (${job.restart.maxRetries}).`,
          };
        }
      }
      this.pruneExited(botId);
    });

    this.overCapStreaks.delete(jobId);
    this.options.onChange?.(botId);

    if (restartDelayMs !== null && jobNameForRestart) {
      this.scheduleRestart(botId, jobNameForRestart, restartDelayMs);
    } else if (alertEvent) {
      await rm(this.specPath(botId, (alertEvent as ProcAlertEvent).job.name), { force: true }).catch(() => {});
      this.options.onAlert?.(alertEvent);
    }
  }

  private scheduleRestart(botId: string, name: string, delayMs: number): void {
    const key = `${botId}:${name}`;
    const prev = this.restartTimers.get(key);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      this.restartTimers.delete(key);
      void this.executeRestart(botId, name).catch(() => {});
    }, delayMs);
    timer.unref?.();
    this.restartTimers.set(key, timer);
  }

  private async executeRestart(botId: string, name: string): Promise<void> {
    if (this.stopped) return;
    const row = this.db
      .prepare("SELECT * FROM proc_jobs WHERE bot_id = ? AND name = ? AND state = 'restarting' LIMIT 1")
      .get(botId, name);
    if (!row) return;
    const record = rowToStoredProc(row);
    let spec: ProcSpec;
    try {
      spec = JSON.parse(await readFile(this.specPath(botId, name), "utf8")) as ProcSpec;
    } catch {
      this.db
        .prepare("UPDATE proc_jobs SET state = 'exited', next_restart_at = NULL WHERE id = ?")
        .run(record.id);
      this.options.onChange?.(botId);
      return;
    }
    await this.start({
      botId,
      name,
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      restart: record.restart,
      env: spec.env,
      channelId: spec.channelId,
      restartCount: record.restartCount,
    });
  }

  private async monitorTick(): Promise<void> {
    if (this.stopped) return;
    const running = this.db
      .prepare("SELECT * FROM proc_jobs WHERE state = 'running'")
      .all()
      .map(rowToStoredProc);
    if (running.length === 0) return;

    const changedBots = new Set<string>();
    for (const job of running) {
      if (this.stopped) return;
      rotateLogIfNeeded(this.logPath(job.botId, job.name));
      if (!job.pid) continue;

      const alive = isPidAlive(job.pid);
      const identity = alive ? await readProcessStartIdentity(job.pid) : null;
      if (!alive || (job.startIdentity && identity !== job.startIdentity)) {
        await this.handleExit(job.botId, job.id, null, null, "unknown");
        continue;
      }

      const rssBytes = await sampleProcessGroupRssBytes(job.pgid ?? job.pid, job.pid);
      if (rssBytes !== null) {
        this.db
          .prepare("UPDATE proc_jobs SET rss_bytes = ? WHERE id = ? AND state = 'running'")
          .run(rssBytes, job.id);
        changedBots.add(job.botId);

        if (job.memoryMaxBytes > 0 && rssBytes > job.memoryMaxBytes) {
          const streak = (this.overCapStreaks.get(job.id) ?? 0) + 1;
          this.overCapStreaks.set(job.id, streak);
          if (streak >= OVER_CAP_SAMPLES_TO_KILL) {
            try {
              process.kill(-(job.pgid ?? job.pid), "SIGKILL");
            } catch {
              try {
                process.kill(job.pid, "SIGKILL");
              } catch {
                // Already dead.
              }
            }
            await this.handleExit(job.botId, job.id, null, "SIGKILL", "memory_limit");
          }
        } else {
          this.overCapStreaks.delete(job.id);
        }
      }
    }
    for (const botId of changedBots) this.options.onChange?.(botId);
  }

  private pruneExited(botId: string): void {
    this.db
      .prepare(`
        DELETE FROM proc_jobs
        WHERE bot_id = ? AND state = 'exited' AND id NOT IN (
          SELECT id FROM proc_jobs
          WHERE bot_id = ? AND state = 'exited'
          ORDER BY COALESCE(exited_at, started_at) DESC
          LIMIT ?
        )
      `)
      .run(botId, botId, PROC_EXITED_KEPT_PER_BOT);
  }
}
