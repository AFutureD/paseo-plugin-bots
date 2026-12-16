import type { PaseoApi } from "@getpaseo/client";
import type { PluginTurnOutcome } from "@getpaseo/plugin/server";
import type {
  Bot,
  BotDetailFrame,
  BotDiagnostic,
  ChannelUpdateFrame,
  SummaryFrame,
} from "../shared/types";
import type { BotStore } from "./bot-store";
import type { ChannelStore } from "./channels";
import type { HostBridge } from "./host-bridge";
import type { InboxManager } from "./inbox";
import type { ProcJobManager } from "./proc-jobs";
import type { ReminderEngine } from "./reminders";
import type { TaskStore } from "./tasks";

interface RuntimeTurnState {
  activeAgentId: string | null;
  working: boolean;
  turnStartedAt: number | null;
  lastProgressAt: number | null;
  lastTimelineSeq: number | null;
  stuckSinceMs: number | null;
  pendingPermissionId: string | null;
  pendingPermissionTitle: string | null;
  currentAction: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  activeChannelIds: Set<string>;
}

const CHECK_INTERVAL_MS = 15_000;

/**
 * Tracks per-bot live turn diagnostics (working, waiting permission, tool-stuck,
 * crash-loop), increments a monotonic `serverSeq`, and fans out coarse summary
 * frames and on-demand per-bot/per-channel detail frames.
 */
export class ActivityMonitor {
  private seq = 0;
  private readonly turns = new Map<string, RuntimeTurnState>();
  private readonly summaryListeners = new Set<(frame: SummaryFrame) => void>();
  private readonly detailListeners = new Map<string, Set<(frame: BotDetailFrame) => void>>();
  private readonly channelListeners = new Map<string, Set<(frame: ChannelUpdateFrame) => void>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly bots: BotStore,
    private readonly channels: ChannelStore,
    private readonly procJobs: ProcJobManager,
    private readonly reminders: ReminderEngine,
    private readonly inbox: InboxManager,
    private readonly tasks: TaskStore,
    private readonly host: HostBridge,
    private readonly getStuckThresholdMs: () => number,
  ) {}

  private ensureTurn(botId: string): RuntimeTurnState {
    let state = this.turns.get(botId);
    if (!state) {
      state = {
        activeAgentId: null,
        working: false,
        turnStartedAt: null,
        lastProgressAt: null,
        lastTimelineSeq: null,
        stuckSinceMs: null,
        pendingPermissionId: null,
        pendingPermissionTitle: null,
        currentAction: null,
        consecutiveFailures: 0,
        lastError: null,
        activeChannelIds: new Set(),
      };
      this.turns.set(botId, state);
    }
    return state;
  }

  nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => {
      void this.checkStuckTurns().catch(() => {});
    }, CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.summaryListeners.clear();
    this.detailListeners.clear();
    this.channelListeners.clear();
  }

  isWorking(botId: string): boolean {
    const turn = this.turns.get(botId);
    return Boolean(turn?.working || turn?.pendingPermissionId);
  }

  markChannelWake(botId: string, channelId: string | null): void {
    if (!channelId) return;
    const turn = this.ensureTurn(botId);
    turn.activeChannelIds.add(channelId);
    void this.emitBotChange(botId);
  }

  onTurnStarted(botId: string, agentId: string): void {
    const now = Date.now();
    const turn = this.ensureTurn(botId);
    turn.activeAgentId = agentId;
    turn.working = true;
    turn.turnStartedAt = now;
    turn.lastProgressAt = now;
    turn.stuckSinceMs = null;
    turn.pendingPermissionId = null;
    turn.pendingPermissionTitle = null;
    turn.currentAction = "思考中…";
    turn.lastError = null;
    void this.emitBotChange(botId);
  }

  onCurrentAction(botId: string, label: string): void {
    const turn = this.ensureTurn(botId);
    if (!turn.working) return;
    turn.currentAction = label.slice(0, 80);
    turn.lastProgressAt = Date.now();
    turn.stuckSinceMs = null;
    void this.emitBotChange(botId);
  }

  onPermissionRequested(botId: string, requestId: string, title: string): void {
    const turn = this.ensureTurn(botId);
    turn.pendingPermissionId = requestId;
    turn.pendingPermissionTitle = title;
    turn.stuckSinceMs = null;
    turn.lastProgressAt = Date.now();
    void this.emitBotChange(botId);
  }

  onPermissionResolved(botId: string, requestId: string): void {
    const turn = this.ensureTurn(botId);
    if (turn.pendingPermissionId === requestId) {
      turn.pendingPermissionId = null;
      turn.pendingPermissionTitle = null;
      turn.lastProgressAt = Date.now();
      void this.emitBotChange(botId);
    }
  }

  onTurnEnded(botId: string, outcome: PluginTurnOutcome): void {
    const turn = this.ensureTurn(botId);
    turn.working = false;
    turn.turnStartedAt = null;
    turn.lastProgressAt = Date.now();
    turn.stuckSinceMs = null;
    turn.pendingPermissionId = null;
    turn.pendingPermissionTitle = null;
    turn.currentAction = null;
    turn.activeChannelIds.clear();
    if (outcome.kind === "failed") {
      turn.consecutiveFailures += 1;
      turn.lastError = outcome.error.message;
    } else if (outcome.kind === "completed") {
      turn.consecutiveFailures = 0;
      turn.lastError = null;
    }
    void this.emitBotChange(botId);
  }

  async interruptTurn(paseo: PaseoApi, bot: Bot): Promise<{ interrupted: boolean; detail: string }> {
    const turn = this.ensureTurn(bot.id);
    const agentId = turn.activeAgentId ?? bot.mainAgentId;
    if (!agentId) return { interrupted: false, detail: "Bot has no active session." };

    const handle = paseo.agents.ref(agentId);
    const snapshot = await handle.refresh().catch(() => null);
    if (!snapshot?.agent) return { interrupted: false, detail: "Bot session is not reachable." };

    const permission = snapshot.agent.pendingPermissions?.[0];
    if (permission) {
      await handle.respondToPermission({
        requestId: permission.id,
        response: {
          behavior: "deny",
          interrupt: true,
          message: "Interrupted by user from Raft Bots.",
        },
      });
      turn.pendingPermissionId = null;
      turn.pendingPermissionTitle = null;
      turn.stuckSinceMs = null;
      turn.working = false;
      void this.emitBotChange(bot.id);
      return { interrupted: true, detail: "Denied pending permission and interrupted current turn." };
    }

    if (snapshot.agent.status === "running" || snapshot.agent.status === "initializing" || turn.working) {
      await handle.reload();
      turn.working = false;
      turn.stuckSinceMs = null;
      turn.turnStartedAt = null;
      turn.activeChannelIds.clear();
      void this.emitBotChange(bot.id);
      return { interrupted: true, detail: "Interrupted current turn and kept background jobs running." };
    }

    return { interrupted: false, detail: "Bot is already idle." };
  }

  private async checkStuckTurns(): Promise<void> {
    if (this.stopped) return;
    const paseo = this.host.paseo;
    const thresholdMs = this.getStuckThresholdMs();
    const now = Date.now();

    for (const [botId, turn] of this.turns) {
      if (!turn.working || turn.pendingPermissionId || !turn.activeAgentId) continue;
      if (paseo) {
        try {
          const handle = paseo.agents.ref(turn.activeAgentId);
          const page = await handle.timeline.refetch({ direction: "tail", projection: "projected", limit: 2 });
          const latestSeq = page.entries.at(-1)?.seqEnd ?? null;
          if (latestSeq !== null && latestSeq !== turn.lastTimelineSeq) {
            turn.lastTimelineSeq = latestSeq;
            turn.lastProgressAt = now;
            if (turn.stuckSinceMs !== null) {
              turn.stuckSinceMs = null;
              void this.emitBotChange(botId);
            }
            continue;
          }
        } catch {
          // Ignore transient read failure and rely on lastProgressAt.
        }
      }
      const quietSince = turn.lastProgressAt ?? turn.turnStartedAt ?? now;
      if (now - quietSince >= thresholdMs && turn.stuckSinceMs === null) {
        turn.stuckSinceMs = quietSince;
        void this.emitBotChange(botId);
      }
    }
  }

  async buildDiagnostic(bot: Bot): Promise<BotDiagnostic> {
    const turn = this.ensureTurn(bot.id);
    const jobs = await this.procJobs.list(bot.id);
    const reminders = await this.reminders.list(bot.id, false);
    const inboxItems = await this.inbox.list(bot.id, true);
    const runningJobs = jobs.filter((j) => j.state === "running" || j.state === "restarting").length;
    const thresholdMs = this.getStuckThresholdMs();

    let status: BotDiagnostic["status"] = "idle";
    if (turn.pendingPermissionId) status = "waiting_permission";
    else if (turn.stuckSinceMs !== null) status = "stuck";
    else if (turn.working) status = "working";
    else if (turn.consecutiveFailures >= 3) status = "crash_loop";
    else if (turn.lastError) status = "error";

    const activeAgentId = turn.activeAgentId ?? bot.mainAgentId;
    const sessionState: BotDiagnostic["sessionState"] =
      status === "stuck"
        ? "stuck"
        : status === "working" || status === "waiting_permission"
          ? "working"
          : activeAgentId && !bot.dormantAt
            ? "live"
            : "dormant";

    return {
      botId: bot.id,
      status,
      sessionState,
      activeAgentId,
      turnStartedAt: turn.turnStartedAt,
      lastProgressAt: turn.lastProgressAt,
      stuckSinceMs: turn.stuckSinceMs,
      stuckThresholdMs: thresholdMs,
      pendingPermissionId: turn.pendingPermissionId,
      pendingPermissionTitle: turn.pendingPermissionTitle,
      currentAction: turn.currentAction,
      consecutiveFailures: turn.consecutiveFailures,
      lastError: turn.lastError,
      contextTokens: bot.lastContextTokens ?? 0,
      sessionTurns: bot.sessionTurns ?? 0,
      constructedResets: bot.constructedResets ?? 0,
      runningJobs,
      unreadInbox: inboxItems.length,
      pendingReminders: reminders.filter((r) => r.status === "scheduled").length,
      activeChannelIds: [...turn.activeChannelIds],
    };
  }

  async buildSummaryFrame(): Promise<SummaryFrame> {
    const [bots, channels, tasks] = await Promise.all([
      this.bots.list(false),
      this.channels.list(false),
      this.tasks.list(),
    ]);
    const diagnostics = await Promise.all(bots.map((bot) => this.buildDiagnostic(bot)));
    return {
      serverSeq: this.seq,
      bots,
      channels,
      diagnostics,
      tasks,
    };
  }

  async buildDetailFrame(botId: string): Promise<BotDetailFrame> {
    const bot = await this.bots.get(botId);
    if (!bot) throw new Error(`Bot not found: ${botId}`);
    const [diagnostic, jobs, reminders, inbox] = await Promise.all([
      this.buildDiagnostic(bot),
      this.procJobs.list(botId),
      this.reminders.list(botId, true),
      this.inbox.list(botId, false),
    ]);
    return {
      serverSeq: this.seq,
      botId,
      diagnostic,
      jobs,
      reminders,
      inbox,
    };
  }

  async emitSummary(): Promise<void> {
    this.nextSeq();
    if (this.summaryListeners.size === 0) return;
    const frame = await this.buildSummaryFrame();
    for (const listener of this.summaryListeners) listener(frame);
  }

  async emitBotChange(botId: string): Promise<void> {
    this.nextSeq();
    if (this.summaryListeners.size > 0) {
      const summary = await this.buildSummaryFrame();
      for (const listener of this.summaryListeners) listener(summary);
    }
    const detailSubs = this.detailListeners.get(botId);
    if (detailSubs && detailSubs.size > 0) {
      const detail = await this.buildDetailFrame(botId).catch(() => null);
      if (detail) {
        for (const listener of detailSubs) listener(detail);
      }
    }
  }

  async emitChannelChange(channelId: string): Promise<void> {
    this.nextSeq();
    const subs = this.channelListeners.get(channelId);
    if (subs && subs.size > 0) {
      const messages = await this.channels.listMessages(channelId, { limit: 150 });
      const frame: ChannelUpdateFrame = { serverSeq: this.seq, channelId, messages };
      for (const listener of subs) listener(frame);
    }
    if (this.summaryListeners.size > 0) {
      const summary = await this.buildSummaryFrame();
      for (const listener of this.summaryListeners) listener(summary);
    }
  }

  subscribeSummary(listener: (frame: SummaryFrame) => void): () => void {
    this.summaryListeners.add(listener);
    return () => {
      this.summaryListeners.delete(listener);
    };
  }

  subscribeDetail(botId: string, listener: (frame: BotDetailFrame) => void): () => void {
    let set = this.detailListeners.get(botId);
    if (!set) {
      set = new Set();
      this.detailListeners.set(botId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.detailListeners.delete(botId);
    };
  }

  subscribeChannel(channelId: string, listener: (frame: ChannelUpdateFrame) => void): () => void {
    let set = this.channelListeners.get(channelId);
    if (!set) {
      set = new Set();
      this.channelListeners.set(channelId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.channelListeners.delete(channelId);
    };
  }
}
