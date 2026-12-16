import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { BotSchema, DEFAULT_BOT_COLORS, type Bot } from "../shared/types.ts";
import { getPluginDatabase, type PluginDatabase } from "./db.ts";
import {
  botDailyLogDir,
  botMemoryPath,
  botRootDir,
  botWorkspaceDir,
  writeTextAtomic,
} from "./storage.ts";

const MEMORY_MAX_LINES = 200;
const MEMORY_MAX_BYTES = 24_000;

function todayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function rowToBot(row: Record<string, unknown>): Bot {
  return BotSchema.parse({
    id: String(row.id),
    handle: String(row.handle),
    name: String(row.name),
    role: String(row.role ?? ""),
    color: String(row.color ?? DEFAULT_BOT_COLORS[0]),
    provider: (row.provider as string | null) ?? undefined,
    model: (row.model as string | null) ?? undefined,
    modeId: (row.mode_id as string | null) ?? undefined,
    mainAgentId: (row.main_agent_id as string | null) ?? null,
    workspaceId: (row.workspace_id as string | null) ?? null,
    customCwd: (row.custom_cwd as string | null) ?? null,
    sessionTurns: Number(row.session_turns ?? 0),
    lastContextTokens: Number(row.last_context_tokens ?? 0),
    lastTurnEndedAt: (row.last_turn_ended_at as string | null) ?? null,
    dormantAt: (row.dormant_at as string | null) ?? null,
    constructedResets: Number(row.constructed_resets ?? 0),
    archived: Boolean(row.archived),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });
}

export class BotStore {
  private readonly db: PluginDatabase;

  constructor(
    private readonly dataDir: string,
    private readonly seedDefault = true,
    db?: PluginDatabase,
  ) {
    this.db = db ?? getPluginDatabase(dataDir);
  }

  async init(): Promise<void> {
    const countRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM bots").get() as { cnt: number };
    if (Number(countRow.cnt) === 0 && this.seedDefault) {
      const now = new Date().toISOString();
      this.db
        .prepare(`
          INSERT OR IGNORE INTO bots (
            id, handle, name, role, color, main_agent_id, workspace_id, custom_cwd,
            session_turns, last_context_tokens, last_turn_ended_at, dormant_at, constructed_resets,
            archived, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, 0, 0, NULL, NULL, 0, 0, ?, ?)
        `)
        .run(
          "bot-ally",
          "ally",
          "Ally",
          "You are Ally, a reliable generalist AI coworker in Paseo. Be concise, proactive, and use channel tools, tasks, background jobs, and reminders when work should continue asynchronously.",
          DEFAULT_BOT_COLORS[0],
          now,
          now,
        );
    }
    const bots = await this.list(true);
    for (const bot of bots) {
      await mkdir(botWorkspaceDir(this.dataDir, bot.id), { recursive: true, mode: 0o700 });
    }
  }

  async list(includeArchived = false): Promise<Bot[]> {
    const rows = includeArchived
      ? this.db.prepare("SELECT * FROM bots ORDER BY created_at ASC").all()
      : this.db.prepare("SELECT * FROM bots WHERE archived = 0 ORDER BY created_at ASC").all();
    return rows.map(rowToBot);
  }

  async get(botId: string): Promise<Bot | null> {
    const row = this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId);
    return row ? rowToBot(row) : null;
  }

  async getByHandle(handle: string): Promise<Bot | null> {
    const normalized = handle.trim().toLowerCase();
    const row = this.db
      .prepare("SELECT * FROM bots WHERE handle = ? AND archived = 0 LIMIT 1")
      .get(normalized);
    return row ? rowToBot(row) : null;
  }

  async getByAgentId(agentId: string): Promise<Bot | null> {
    const row = this.db
      .prepare("SELECT * FROM bots WHERE main_agent_id = ? LIMIT 1")
      .get(agentId);
    return row ? rowToBot(row) : null;
  }

  async create(input: {
    handle: string;
    name: string;
    role?: string;
    color?: string;
    provider?: string;
    model?: string;
    modeId?: string;
    customCwd?: string | null;
  }): Promise<Bot> {
    const now = new Date().toISOString();
    const bot = this.db.transaction(() => {
      const normalizedHandle = input.handle.trim().toLowerCase();
      const taken = this.db
        .prepare("SELECT id FROM bots WHERE handle = ? AND archived = 0 LIMIT 1")
        .get(normalizedHandle);
      if (taken) throw new Error(`Handle @${normalizedHandle} is already taken.`);

      const countRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM bots").get() as { cnt: number };
      const color =
        input.color || DEFAULT_BOT_COLORS[Number(countRow.cnt) % DEFAULT_BOT_COLORS.length]!;
      const created = BotSchema.parse({
        id: `bot-${randomUUID().slice(0, 8)}`,
        handle: normalizedHandle,
        name: input.name.trim(),
        role: input.role ?? "",
        color,
        provider: input.provider,
        model: input.model,
        modeId: input.modeId,
        mainAgentId: null,
        workspaceId: null,
        customCwd: input.customCwd?.trim() || null,
        archived: false,
        createdAt: now,
        updatedAt: now,
      });

      this.db
        .prepare(`
          INSERT INTO bots (
            id, handle, name, role, color, provider, model, mode_id,
            main_agent_id, workspace_id, custom_cwd,
            session_turns, last_context_tokens, last_turn_ended_at, dormant_at, constructed_resets,
            archived, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0, 0, NULL, NULL, 0, 0, ?, ?)
        `)
        .run(
          created.id,
          created.handle,
          created.name,
          created.role,
          created.color,
          created.provider ?? null,
          created.model ?? null,
          created.modeId ?? null,
          created.customCwd,
          created.createdAt,
          created.updatedAt,
        );
      return created;
    });
    await mkdir(botWorkspaceDir(this.dataDir, bot.id), { recursive: true, mode: 0o700 });
    return bot;
  }

  async update(
    botId: string,
    patch: {
      name?: string;
      role?: string;
      color?: string;
      provider?: string | null;
      model?: string | null;
      modeId?: string | null;
      customCwd?: string | null;
      archived?: boolean;
    },
  ): Promise<Bot> {
    return this.db.transaction(() => {
      const existingRow = this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId);
      if (!existingRow) throw new Error(`Bot not found: ${botId}`);
      const bot = rowToBot(existingRow);

      const nextName = patch.name !== undefined ? patch.name.trim() : bot.name;
      const nextRole = patch.role !== undefined ? patch.role : bot.role;
      const nextColor = patch.color !== undefined ? patch.color : bot.color;
      const nextProvider = patch.provider !== undefined ? (patch.provider ?? null) : (bot.provider ?? null);
      const nextModel = patch.model !== undefined ? (patch.model ?? null) : (bot.model ?? null);
      const nextModeId = patch.modeId !== undefined ? (patch.modeId ?? null) : (bot.modeId ?? null);
      const nextCustomCwd =
        patch.customCwd !== undefined ? (patch.customCwd?.trim() || null) : bot.customCwd;
      const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : bot.archived ? 1 : 0;
      const now = new Date().toISOString();

      this.db
        .prepare(`
          UPDATE bots SET
            name = ?, role = ?, color = ?, provider = ?, model = ?, mode_id = ?,
            custom_cwd = ?, archived = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(
          nextName,
          nextRole,
          nextColor,
          nextProvider,
          nextModel,
          nextModeId,
          nextCustomCwd,
          nextArchived,
          now,
          botId,
        );
      return rowToBot(this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId)!);
    });
  }

  async bindAgent(
    botId: string,
    agentId: string | null,
    workspaceId: string | null,
    options?: {
      resetSessionStats?: boolean;
      incrementConstructedResets?: boolean;
      clearDormant?: boolean;
    },
  ): Promise<Bot> {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId);
      if (!row) throw new Error(`Bot not found: ${botId}`);
      const bot = rowToBot(row);
      const now = new Date().toISOString();
      const nextWorkspace = workspaceId !== null ? workspaceId : bot.workspaceId;
      const nextTurns = options?.resetSessionStats ? 0 : bot.sessionTurns;
      const nextTokens = options?.resetSessionStats ? 0 : bot.lastContextTokens;
      const nextResets = options?.incrementConstructedResets
        ? bot.constructedResets + 1
        : bot.constructedResets;
      const nextDormant = options?.clearDormant || agentId !== null ? null : bot.dormantAt;

      this.db
        .prepare(`
          UPDATE bots SET
            main_agent_id = ?, workspace_id = ?, session_turns = ?, last_context_tokens = ?,
            constructed_resets = ?, dormant_at = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(agentId, nextWorkspace, nextTurns, nextTokens, nextResets, nextDormant, now, botId);

      return rowToBot(this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId)!);
    });
  }

  async markDormant(botId: string, dormantAt = new Date().toISOString()): Promise<Bot | null> {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId);
      if (!row) return null;
      this.db
        .prepare("UPDATE bots SET main_agent_id = NULL, dormant_at = ?, updated_at = ? WHERE id = ?")
        .run(dormantAt, dormantAt, botId);
      return rowToBot(this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId)!);
    });
  }

  async recordTurnCompleted(
    botId: string,
    info?: { contextTokens?: number | null; endedAt?: string },
  ): Promise<Bot | null> {
    const endedAt = info?.endedAt ?? new Date().toISOString();
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId);
      if (!row) return null;
      const bot = rowToBot(row);
      const nextTokens =
        typeof info?.contextTokens === "number" &&
        Number.isFinite(info.contextTokens) &&
        info.contextTokens >= 0
          ? Math.round(info.contextTokens)
          : bot.lastContextTokens;
      this.db
        .prepare(`
          UPDATE bots SET
            session_turns = session_turns + 1,
            last_context_tokens = ?,
            last_turn_ended_at = ?,
            dormant_at = NULL,
            updated_at = ?
          WHERE id = ?
        `)
        .run(nextTokens, endedAt, endedAt, botId);
      return rowToBot(this.db.prepare("SELECT * FROM bots WHERE id = ?").get(botId)!);
    });
  }

  // ---------------------------------------------------------------- memory & daily log (filesystem)

  async readMemory(botId: string): Promise<{ text: string; updatedAt: string | null; todayLog: string }> {
    const file = botMemoryPath(this.dataDir, botId);
    let text = "";
    let updatedAt: string | null = null;
    try {
      text = await readFile(file, "utf8");
      const info = await stat(file);
      updatedAt = info.mtime.toISOString();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const logFile = join(botDailyLogDir(this.dataDir, botId), `${todayKey()}.md`);
    const todayLog = await readFile(logFile, "utf8").catch(() => "");
    return { text, updatedAt, todayLog };
  }

  async writeMemory(botId: string, text: string): Promise<void> {
    await mkdir(botRootDir(this.dataDir, botId), { recursive: true, mode: 0o700 });
    await writeTextAtomic(botMemoryPath(this.dataDir, botId), text);
  }

  async injectedMemory(botId: string): Promise<string> {
    const { text } = await this.readMemory(botId);
    if (!text.trim()) return "";
    const lines = text.split("\n").slice(0, MEMORY_MAX_LINES);
    let out = "";
    for (const line of lines) {
      const candidate = out ? `${out}\n${line}` : line;
      if (Buffer.byteLength(candidate, "utf8") > MEMORY_MAX_BYTES) break;
      out = candidate;
    }
    return out;
  }

  async appendDailyLog(botId: string, entry: string): Promise<void> {
    const dir = botDailyLogDir(this.dataDir, botId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const time = new Date().toLocaleTimeString("en-GB", { hour12: false });
    await appendFile(join(dir, `${todayKey()}.md`), `- [${time}] ${entry.replace(/\s+/g, " ").trim()}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }
}
