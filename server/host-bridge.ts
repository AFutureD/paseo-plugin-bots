import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createPaseoApi, type PaseoApi } from "@getpaseo/client";
import { createHostClient } from "@getpaseo/client/node";
import { execCommand } from "@getpaseo/plugin/server";
import { BOT_LABEL, BOT_METADATA_KEY, type Bot } from "../shared/types";
import { extractContextTokens } from "./constructed-init";
import { botWorkspaceDir, createKeyedSerialQueue, paseoHomeDir } from "./storage";

export interface PaseoSessionFacts {
  alive: boolean;
  archived: boolean;
  status: string | null;
  contextTokens: number | null;
  backgroundWorkCount: number;
  queuedInputsCount: number;
}

type AttachListener = (paseo: PaseoApi) => void;

async function discoverLocalEndpoint(home: string): Promise<string> {
  const args = ["daemon", "status", "--home", home, "--json"];
  const { stdout } = await execCommand("paseo", args, { timeout: 8_000 }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" || process.platform !== "darwin") throw error;
      return execCommand("/Applications/Paseo.app/Contents/Resources/bin/paseo", args, { timeout: 8_000 });
    },
  );
  const parsed = JSON.parse(stdout) as { listen?: string; connectedDaemon?: string };
  if (!parsed.listen || parsed.connectedDaemon !== "reachable") {
    throw new Error("Local Paseo daemon is not reachable.");
  }
  return parsed.listen.replace(/^(0\.0\.0\.0|localhost):/, "127.0.0.1:");
}

/**
 * Provides a `PaseoApi` for both interactive RPC/hooks and unattended background
 * wakes (reminders, proc alerts, channel mentions). Prefers the plugin's own
 * borrowed `context.paseo`, falling back to a local daemon connection until attached.
 */
export class HostBridge {
  private api: PaseoApi | null = null;
  private hasPluginApi = false;
  private stopped = false;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private closeFallback: (() => Promise<void>) | null = null;
  private readonly listeners = new Set<AttachListener>();
  private readonly agentQueue = createKeyedSerialQueue();
  readonly home = paseoHomeDir();

  constructor(private readonly dataDir: string) {
    this.scheduleFallback(1_000);
  }

  get paseo(): PaseoApi | null {
    return this.api;
  }

  requirePaseo(): PaseoApi {
    if (!this.api) throw new Error("Paseo daemon API is not ready yet. Try again in a moment.");
    return this.api;
  }

  attach(paseo: PaseoApi, isFallback = false): void {
    if (isFallback && this.hasPluginApi) return;
    if (!isFallback) {
      this.hasPluginApi = true;
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
    }
    if (this.api === paseo) return;
    this.api = paseo;
    for (const listener of this.listeners) {
      try {
        listener(paseo);
      } catch {
        // Ignore individual listener errors.
      }
    }
  }

  onAttach(listener: AttachListener): () => void {
    this.listeners.add(listener);
    if (this.api) listener(this.api);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private scheduleFallback(delayMs: number): void {
    if (this.stopped || this.hasPluginApi) return;
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = null;
      void this.connectFallback();
    }, delayMs);
    this.fallbackTimer.unref?.();
  }

  private async connectFallback(): Promise<void> {
    if (this.stopped || this.hasPluginApi) return;
    try {
      const endpoint = await discoverLocalEndpoint(this.home);
      if (this.stopped || this.hasPluginApi) return;
      const password = process.env.PASEO_PASSWORD?.trim() || undefined;
      const client = createHostClient(endpoint, {
        clientId: `raft-bots-${randomUUID().slice(0, 8)}`,
        clientType: "cli",
        appVersion: "0.21.5",
        connectTimeoutMs: 8_000,
        reconnect: { enabled: true },
        ...(password ? { password } : {}),
        localCredential: async () =>
          (await readFile(join(this.home, "local-credential"), "utf8").catch(() => "")).trim() || undefined,
      });
      const api = createPaseoApi(client);
      this.closeFallback = async () => {
        await api.dispose().catch(() => {});
        await client.close().catch(() => {});
      };
      await client.connect();
      if (this.stopped || this.hasPluginApi) {
        await this.releaseFallback();
        return;
      }
      this.attach(api, true);
    } catch {
      await this.releaseFallback();
      this.scheduleFallback(15_000);
    }
  }

  private async releaseFallback(): Promise<void> {
    const close = this.closeFallback;
    this.closeFallback = null;
    if (close) await close();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    this.listeners.clear();
    await this.releaseFallback();
  }

  async listProviders(paseoOverride?: PaseoApi) {
    const paseo = paseoOverride ?? this.requirePaseo();
    const snapshot = await paseo.providers.snapshot();
    return snapshot.entries.map((entry) => ({
      id: entry.provider,
      label: entry.label ?? entry.provider,
      models: (entry.models ?? [])
        .filter((model) => model.isSelectable !== false)
        .map((model) => ({
          id: model.id,
          label: model.label ?? model.id,
          isDefault: model.isDefault,
        })),
    }));
  }

  async resolveAgentConfig(paseo: PaseoApi, bot: Bot, cwd: string) {
    const snapshot = await paseo.providers.snapshot();
    const entries = snapshot.entries;
    if (entries.length === 0) {
      throw new Error("No Paseo agent providers are configured on this host.");
    }

    const explicitProvider = bot.provider?.includes("/")
      ? bot.provider.split("/")[0]
      : bot.provider;
    const explicitModel = bot.model ?? (bot.provider?.includes("/") ? bot.provider.slice(bot.provider.indexOf("/") + 1) : undefined);

    const chosen =
      (explicitProvider ? entries.find((entry) => entry.provider === explicitProvider) : undefined) ??
      entries.find((entry) => (entry.models?.length ?? 0) > 0) ??
      entries[0]!;
    const models = chosen.models ?? [];
    const model =
      explicitModel ??
      models.find((m) => m.isDefault)?.id ??
      models.find((m) => m.isSelectable !== false)?.id ??
      models[0]?.id;

    if (!model) {
      throw new Error(`Provider "${chosen.provider}" has no models available. Configure a model or choose another provider.`);
    }

    return {
      provider: `${chosen.provider}/${model}`,
      cwd,
      ...(bot.modeId ? { modeId: bot.modeId } : {}),
    };
  }

  resolveBotCwd(bot: Bot): string {
    const custom = bot.customCwd?.trim();
    if (!custom) return botWorkspaceDir(this.dataDir, bot.id);
    if (custom === "~") return homedir();
    if (custom.startsWith("~/")) return resolve(homedir(), custom.slice(2));
    return resolve(custom);
  }

  async ensureBotWorkspace(paseo: PaseoApi, bot: Bot): Promise<{ workspaceId: string; cwd: string }> {
    const cwd = this.resolveBotCwd(bot);
    await mkdir(cwd, { recursive: true, mode: 0o700 });

    if (bot.workspaceId) {
      const existing = await paseo.workspaces.ref(bot.workspaceId).refresh().catch(() => null);
      if (
        existing &&
        !existing.archivingAt &&
        (existing.workspaceDirectory === cwd || existing.projectRootPath === cwd)
      ) {
        return { workspaceId: existing.id, cwd };
      }
    }

    const listed = await paseo.workspaces.list({ includeBackground: true, page: { limit: 100 } });
    const match = listed.entries.find(
      (ws) =>
        !ws.archivingAt &&
        (ws.workspaceDirectory === cwd || ws.projectRootPath === cwd),
    );
    if (match) {
      return { workspaceId: match.id, cwd };
    }

    const created = await paseo.workspaces.create({
      source: { kind: "directory", path: cwd },
      title: bot.customCwd ? `Bot · ${bot.name} (${cwd.split("/").pop()})` : `Bot · ${bot.name}`,
      background: true,
    });
    return { workspaceId: created.id, cwd };
  }

  async respondToPendingPermission(
    paseo: PaseoApi,
    bot: Bot,
    input: { decision: "allow" | "deny"; message?: string },
  ): Promise<{ ok: boolean; detail: string; requestId: string | null }> {
    if (!bot.mainAgentId) {
      return { ok: false, detail: "Bot 当前没有运行中的会话。", requestId: null };
    }
    const handle = paseo.agents.ref(bot.mainAgentId);
    const snapshot = await handle.refresh().catch(() => null);
    const permission = snapshot?.agent?.pendingPermissions?.[0];
    if (!permission) {
      return { ok: false, detail: "当前没有待处理的权限请求。", requestId: null };
    }
    await handle.respondToPermission({
      requestId: permission.id,
      response:
        input.decision === "allow"
          ? { behavior: "allow" }
          : {
              behavior: "deny",
              interrupt: false,
              message: input.message || "Denied by user from Raft Bots channel.",
            },
    });
    return {
      ok: true,
      detail:
        input.decision === "allow"
          ? `已允许 @${bot.handle} 的权限请求（${permission.title ?? "Permission"}）。`
          : `已拒绝 @${bot.handle} 的权限请求。`,
      requestId: permission.id,
    };
  }

  /**
   * Inspect a Paseo agent session's live status, context token usage, active
   * provider background work, and queued inbound prompts (used by our unified
   * idle/hibernation gate and turn-end token tracking).
   */
  async inspectSessionFacts(paseo: PaseoApi, agentId: string): Promise<PaseoSessionFacts> {
    const handle = paseo.agents.ref(agentId);
    const snapshot = await handle.refresh().catch(() => null);
    if (!snapshot?.agent) {
      return {
        alive: false,
        archived: false,
        status: null,
        contextTokens: null,
        backgroundWorkCount: 0,
        queuedInputsCount: 0,
      };
    }
    const [bgItems, queueState] = await Promise.all([
      handle.backgroundWork.list().catch(() => []),
      handle.queue.list().catch(() => ({ items: [] as unknown[] })),
    ]);
    const queuedItems = Array.isArray((queueState as { items?: unknown[] })?.items)
      ? (queueState as { items: unknown[] }).items.length
      : 0;
    return {
      alive: true,
      archived: Boolean(snapshot.agent.archivedAt),
      status: snapshot.agent.status ?? null,
      contextTokens: extractContextTokens(snapshot.agent.lastUsage),
      backgroundWorkCount: Array.isArray(bgItems) ? bgItems.length : 0,
      queuedInputsCount: queuedItems,
    };
  }

  /**
   * Archive a superseded or idle-hibernated Paseo agent session so zombie
   * sessions do not pile up on the host.
   */
  async retireAgentSession(paseo: PaseoApi, agentId: string | null | undefined): Promise<boolean> {
    if (!agentId) return false;
    try {
      await paseo.agents.ref(agentId).archive();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Restart the underlying provider process while preserving the same Paseo
   * session & conversation context (matches Raft's "Restart" action).
   */
  async restartAgentSession(
    paseo: PaseoApi,
    bot: Bot,
  ): Promise<{ restarted: boolean; detail: string; agentId: string | null }> {
    if (!bot.mainAgentId) {
      return {
        restarted: false,
        detail: "当前处于休眠状态，没有运行中的会话进程（下次发消息时会自动拉起）。",
        agentId: null,
      };
    }
    const handle = paseo.agents.ref(bot.mainAgentId);
    const snapshot = await handle.refresh().catch(() => null);
    if (!snapshot?.agent || snapshot.agent.archivedAt) {
      return {
        restarted: false,
        detail: "原会话已归档或不可达，请使用「重置会话」开启新会话。",
        agentId: null,
      };
    }
    await handle.reload();
    return {
      restarted: true,
      detail: "已重启底层会话进程，对话上下文和后台任务均已保留。",
      agentId: bot.mainAgentId,
    };
  }

  /**
   * Ensures the bot has an active persistent main Paseo agent, creating one if
   * needed (or if `forceNew` is set or the old agent was archived).
   */
  async ensureMainAgent(
    paseo: PaseoApi,
    bot: Bot,
    onBound: (agentId: string, workspaceId: string) => Promise<void>,
    options: { forceNew?: boolean; archivePrevious?: boolean } = {},
  ): Promise<{ agentId: string; workspaceId: string; cwd: string; archivedPreviousId: string | null }> {
    return this.agentQueue(bot.id, async () => {
      const { workspaceId, cwd } = await this.ensureBotWorkspace(paseo, bot);
      if (!options.forceNew && bot.mainAgentId) {
        const snapshot = await paseo.agents.ref(bot.mainAgentId).refresh().catch(() => null);
        if (snapshot?.agent && !snapshot.agent.archivedAt) {
          if (bot.workspaceId !== workspaceId) {
            await onBound(snapshot.agent.id, workspaceId);
          }
          return { agentId: snapshot.agent.id, workspaceId, cwd, archivedPreviousId: null };
        }
      }
      const previousAgentId = bot.mainAgentId;
      const config = await this.resolveAgentConfig(paseo, bot, cwd);
      const handle = await paseo.workspaces.ref(workspaceId).agents.create({
        config,
        title: `${bot.name} (@${bot.handle})`,
        labels: { [BOT_LABEL]: bot.id },
        metadata: { [BOT_METADATA_KEY]: bot.id },
      });
      await onBound(handle.id, workspaceId);
      let archivedPreviousId: string | null = null;
      if (options.archivePrevious && previousAgentId && previousAgentId !== handle.id) {
        const archived = await this.retireAgentSession(paseo, previousAgentId);
        if (archived) archivedPreviousId = previousAgentId;
      }
      return { agentId: handle.id, workspaceId, cwd, archivedPreviousId };
    });
  }
}
