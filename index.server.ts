import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  addTaskCommentRpc,
  approveBotPermissionRpc,
  cancelReminderRpc,
  createBotRpc,
  createChannelRpc,
  createReminderRpc,
  createTaskRpc,
  deleteChannelMessageRpc,
  deleteTaskRpc,
  editChannelMessageRpc,
  getBotDetailRpc,
  getSummaryRpc,
  interruptBotTurnRpc,
  listChannelMessagesRpc,
  listProvidersRpc,
  markChannelReadRpc,
  markChannelUnreadRpc,
  openBotChatRpc,
  pluginSettings,
  postChannelMessageRpc,
  reactChannelMessageRpc,
  readMemoryRpc,
  readProcLogsRpc,
  resetBotSessionRpc,
  restartBotSessionRpc,
  searchMessagesRpc,
  startProcJobRpc,
  stopProcJobRpc,
  subscribeBotDetailSub,
  subscribeChannelSub,
  subscribeSummarySub,
  toggleReminderRpc,
  updateBotRpc,
  updateChannelRpc,
  updateTaskRpc,
  uploadChannelAttachmentRpc,
  writeMemoryRpc,
} from "./shared/contracts";
import { resolveMentionedBotIds } from "./shared/mentions";
import { buildOpenUiInstructions, OPENUI_MARKER } from "./shared/openui/prompt";
import {
  BOT_LABEL,
  BOT_METADATA_KEY,
  PROC_ALERT_CARD_KIND,
  REMINDER_CARD_KIND,
  type Bot,
  type PluginConfig,
} from "./shared/types";
import { ActivityMonitor } from "./server/activity-monitor";
import { BotStore } from "./server/bot-store";
import { ChannelRouter } from "./server/channel-router";
import { ChannelStore } from "./server/channels";
import {
  ActionLogStore,
  buildConstructedInitialContext,
  shouldRotateSession,
} from "./server/constructed-init";
import { getPluginDatabase } from "./server/db";
import { HostBridge } from "./server/host-bridge";
import { InboxManager } from "./server/inbox";
import { ProcJobManager } from "./server/proc-jobs";
import { ReminderEngine } from "./server/reminders";
import { pluginDataDir } from "./server/storage";
import { TaskStore } from "./server/tasks";
import { buildBotTools } from "./server/tools";

const COLD_WAKE_SWEEP_MS = 10 * 60_000;

export default function contribute(server: PluginServerContext) {
  process.env.OPENUI_TELEMETRY_DISABLED = "1";
  let cachedOpenUiInstructions: string | null = null;
  const getOpenUiInstructions = () => {
    if (!cachedOpenUiInstructions) {
      cachedOpenUiInstructions = buildOpenUiInstructions({ reactiveState: true });
    }
    return cachedOpenUiInstructions;
  };
  const settings = server.registerSettings(pluginSettings);
  let config: PluginConfig = {
    stuckThresholdMinutes: 5,
    procMemoryMaxMb: 4096,
    maxMentionDepth: 4,
    coldWakeIdleMinutes: 60,
    coldWakeMinTurns: 12,
    coldWakeMinTokens: 64_000,
    idleHibernateEnabled: true,
    enableHeldDrafts: true,
  };

  const refreshConfig = async () => {
    const state = await settings.read().catch(() => null);
    if (state?.status === "ready") config = state.values;
  };
  void refreshConfig();
  const stopSettingsSub = settings.subscribe((state) => {
    if (state.status === "ready") config = state.values;
  });

  const dataDir = pluginDataDir();
  const db = getPluginDatabase(dataDir);
  const host = new HostBridge(dataDir);
  const bots = new BotStore(dataDir, true, db);
  const channels = new ChannelStore(dataDir, db);
  const tasks = new TaskStore(dataDir, db);
  const actionLogs = new ActionLogStore(dataDir, db);
  const pendingRotationBots = new Set<string>();

  let monitor!: ActivityMonitor;
  let router!: ChannelRouter;

  const isEligibleForColdRotation = (
    bot: Bot,
    extra?: {
      contextTokens?: number | null;
      backgroundWorkCount?: number;
      queuedInputsCount?: number;
      hasPendingDelivery?: boolean;
    },
  ): boolean => {
    const idleAnchor = bot.lastTurnEndedAt ?? bot.updatedAt;
    const idleMs = Math.max(0, Date.now() - Date.parse(idleAnchor));
    return shouldRotateSession({
      hasExistingSession: Boolean(bot.mainAgentId),
      isDormant: Boolean(bot.dormantAt),
      isWorking: monitor ? monitor.isWorking(bot.id) : false,
      backgroundWorkCount: extra?.backgroundWorkCount ?? 0,
      queuedInputsCount: extra?.queuedInputsCount ?? 0,
      hasPendingDelivery: extra?.hasPendingDelivery ?? false,
      idleMs,
      sessionTurns: bot.sessionTurns ?? 0,
      contextTokens: extra?.contextTokens ?? bot.lastContextTokens ?? 0,
      idleThresholdMs: config.coldWakeIdleMinutes * 60_000,
      minTurns: config.coldWakeMinTurns,
      minTokens: config.coldWakeMinTokens,
    });
  };

  const inbox = new InboxManager(
    dataDir,
    bots,
    host,
    {
      onBotWoken: (botId, channelId) => {
        monitor.markChannelWake(botId, channelId);
      },
      onInboxChanged: (botId) => {
        void monitor.emitBotChange(botId);
      },
      shouldColdRotate: (bot) => {
        if (monitor?.isWorking(bot.id)) return false;
        if (pendingRotationBots.has(bot.id) && Boolean(bot.mainAgentId)) return true;
        return isEligibleForColdRotation(bot);
      },
      buildColdWakePrompt: async (bot, wakePrompt) => {
        const [recentMessages, recentActions] = await Promise.all([
          channels.listRecentMessagesForBot(bot.id, 25),
          actionLogs.list(bot.id),
        ]);
        return buildConstructedInitialContext({
          dataDir,
          bot,
          recentMessages,
          recentActions,
          wakeMessage: wakePrompt,
        });
      },
      onBotRotated: (botId) => {
        pendingRotationBots.delete(botId);
        void monitor.emitBotChange(botId);
      },
    },
    db,
  );

  const procJobs = new ProcJobManager(
    dataDir,
    {
      getMemoryMaxBytes: () => config.procMemoryMaxMb * 1024 * 1024,
      onChange: (botId) => {
        void monitor.emitBotChange(botId);
      },
      onAlert: (event) => {
        void handleProcAlert(event);
      },
    },
    db,
  );

  const reminders = new ReminderEngine(
    dataDir,
    {
      onChange: (botId) => {
        void monitor.emitBotChange(botId);
      },
      onFire: async ({ reminder, dueAt }) => {
      const targetChannel = reminder.targetChannelId ? await channels.get(reminder.targetChannelId) : null;
      const wakePrompt = [
        `[Scheduled reminder fired: ${reminder.title}]`,
        `Scheduled for: ${dueAt.toISOString()}`,
        reminder.prompt ? `\nInstructions:\n${reminder.prompt}` : "",
        targetChannel
          ? `\nReport your result to #${targetChannel.name} using \`channel_post\` with channel="${targetChannel.name}".`
          : "\nRespond here in your main chat with the result.",
      ]
        .filter(Boolean)
        .join("\n");

      await inbox.enqueueAndWake({
        botId: reminder.botId,
        kind: "reminder",
        sourceKey: `reminder:${reminder.id}`,
        title: `Reminder: ${reminder.title}`,
        body: reminder.prompt || reminder.title,
        wakePrompt,
        channelId: targetChannel?.id ?? null,
      });
      await reminders.markWoken(reminder.id);

      const bot = await bots.get(reminder.botId);
      const paseo = host.paseo;
      if (bot?.mainAgentId && paseo) {
        await paseo.agents
          .ref(bot.mainAgentId)
          .timeline.append({
            type: "plugin",
            id: `rem:${reminder.id}:${reminder.revision}`,
            kind: REMINDER_CARD_KIND,
            version: 1,
            data: {
              reminderId: reminder.id,
              title: reminder.title,
              firedAt: new Date().toISOString(),
              channelName: targetChannel?.name ?? null,
              status: "woken",
            },
          })
          .catch(() => {});
      }
        if (server.notifications) {
          await server.notifications
            .send({
              title: `${bot?.name ?? "Bot"} · Reminder`,
              body: reminder.title,
              key: `reminder:${reminder.id}:${reminder.revision}`,
            })
            .catch(() => {});
        }
      },
    },
    db,
  );

  monitor = new ActivityMonitor(
    bots,
    channels,
    procJobs,
    reminders,
    inbox,
    tasks,
    host,
    () => config.stuckThresholdMinutes * 60_000,
  );
  router = new ChannelRouter(
    bots,
    channels,
    inbox,
    monitor,
    () => config.maxMentionDepth,
    () => config.enableHeldDrafts,
    ({ channelName, message }) => {
      if (server.notifications) {
        void server.notifications
          .send({
            title: `#${channelName} · ${message.authorName}`,
            body: message.text.replace(/\s+/g, " ").trim().slice(0, 140),
            key: `channel:${message.channelId}:${message.id}`,
          })
          .catch(() => {});
      }
    },
  );

  // Periodic 10-minute idle sweep (Raft idle-stop / hibernation pattern):
  // checks unified idle facts (no active turn, provider background work, queued
  // prompts, or pending wake debt). Eligible oversized sessions are archived
  // cleanly and marked dormant so they wake next time with Constructed Initial
  // Context (detached `proc` OS jobs keep running untouched).
  const coldWakeSweepTimer = setInterval(() => {
    void (async () => {
      const paseo = host.paseo;
      const activeBots = await bots.list(false);
      for (const bot of activeBots) {
        if (!bot.mainAgentId || monitor.isWorking(bot.id)) continue;
        const hasPendingDelivery = await inbox.hasPendingDebt(bot.id);
        if (hasPendingDelivery) continue;

        let facts = {
          alive: true,
          archived: false,
          status: null as string | null,
          contextTokens: bot.lastContextTokens ?? 0,
          backgroundWorkCount: 0,
          queuedInputsCount: 0,
        };
        if (paseo) {
          const live = await host.inspectSessionFacts(paseo, bot.mainAgentId);
          facts = {
            ...live,
            contextTokens: live.contextTokens ?? bot.lastContextTokens ?? 0,
          };
          if (live.status === "running" || live.status === "initializing") continue;
        }

        const eligible = isEligibleForColdRotation(bot, {
          contextTokens: facts.contextTokens,
          backgroundWorkCount: facts.backgroundWorkCount,
          queuedInputsCount: facts.queuedInputsCount,
          hasPendingDelivery,
        });
        if (!eligible) continue;

        if (config.idleHibernateEnabled && paseo) {
          const oldAgentId = bot.mainAgentId;
          await host.retireAgentSession(paseo, oldAgentId);
          await bots.markDormant(bot.id);
          pendingRotationBots.delete(bot.id);
          await bots
            .appendDailyLog(
              bot.id,
              `Hibernated idle session ${oldAgentId.slice(0, 8)} (${bot.sessionTurns} turns, ${facts.contextTokens} tokens).`,
            )
            .catch(() => {});
          await monitor.emitBotChange(bot.id);
        } else {
          pendingRotationBots.add(bot.id);
        }
      }
    })().catch(() => {});
  }, COLD_WAKE_SWEEP_MS);
  coldWakeSweepTimer.unref?.();

  async function handleProcAlert(event: { job: { botId: string; name: string; channelId?: string | null }; reason: string; detail: string }) {
    const bot = await bots.get(event.job.botId);
    if (!bot) return;
    const channel = event.job.channelId ? await channels.get(event.job.channelId) : null;
    await inbox.enqueueAndWake({
      botId: bot.id,
      kind: "proc_alert",
      sourceKey: `proc:${bot.id}:${event.job.name}:${event.reason}`,
      title: `Background job "${event.job.name}" stopped (${event.reason})`,
      body: event.detail,
      wakePrompt: `[Background job alert]\n${event.detail}\nCheck logs with \`proc_logs\` (name="${event.job.name}")${
        channel ? ` and report in #${channel.name} with \`channel_post\`.` : "."
      }`,
      channelId: channel?.id ?? null,
    });
    if (channel) {
      await router
        .postMessage({
          channelId: channel.id,
          text: `⚠️ **${bot.name}** background job \`${event.job.name}\`: ${event.detail}`,
          authorKind: "system",
          authorId: "system",
          authorName: "System",
          sourceKind: "proc",
        })
        .catch(() => {});
    }
    if (bot.mainAgentId && host.paseo) {
      await host.paseo.agents
        .ref(bot.mainAgentId)
        .timeline.append({
          type: "plugin",
          id: `proc:${event.job.name}:${Date.now()}`,
          kind: PROC_ALERT_CARD_KIND,
          version: 1,
          data: {
            jobName: event.job.name,
            botName: bot.name,
            reason: event.reason,
            detail: event.detail,
            at: new Date().toISOString(),
          },
        })
        .catch(() => {});
    }
  }

  const ready = (async () => {
    await bots.init();
    const initialBots = await bots.list(false);
    await channels.init(initialBots.map((b) => b.id));
    await procJobs.startMonitor();
    inbox.start();
    reminders.start();
    monitor.start();
  })();

  async function resolveBotForAgent(agent: {
    id: string;
    metadata?: Readonly<Record<string, unknown>>;
    labels?: Readonly<Record<string, string>>;
  }): Promise<Bot | null> {
    const metaId = agent.metadata?.[BOT_METADATA_KEY];
    if (typeof metaId === "string") {
      const found = await bots.get(metaId);
      if (found) return found;
    }
    const labelId = agent.labels?.[BOT_LABEL];
    if (typeof labelId === "string") {
      const found = await bots.get(labelId);
      if (found) return found;
    }
    return bots.getByAgentId(agent.id);
  }

  // ------------------------------------------------------------------ RPCs & Subscriptions

  server.handle(getSummaryRpc, async (_input, context) => {
    host.attach(context.paseo);
    await ready;
    return monitor.buildSummaryFrame();
  });

  server.handle(subscribeSummarySub, async (_input, context) => {
    host.attach(context.paseo);
    await ready;
    const unsub = monitor.subscribeSummary((frame) => {
      if (!context.signal.aborted) void context.push(frame).catch(() => {});
    });
    if (!context.signal.aborted) {
      void context.push(await monitor.buildSummaryFrame()).catch(() => {});
    }
    return unsub;
  });

  server.handle(getBotDetailRpc, async ({ botId }, context) => {
    host.attach(context.paseo);
    await ready;
    return monitor.buildDetailFrame(botId);
  });

  server.handle(subscribeBotDetailSub, async ({ botId }, context) => {
    host.attach(context.paseo);
    await ready;
    if (!botId) return () => {};
    const unsub = monitor.subscribeDetail(botId, (frame) => {
      if (!context.signal.aborted) void context.push(frame).catch(() => {});
    });
    if (!context.signal.aborted) {
      const initial = await monitor.buildDetailFrame(botId).catch(() => null);
      if (initial) void context.push(initial).catch(() => {});
    }
    return unsub;
  });

  server.handle(listProvidersRpc, async (_input, context) => {
    host.attach(context.paseo);
    return { providers: await host.listProviders(context.paseo) };
  });

  server.handle(createBotRpc, async (input, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await bots.create(input);
    await channels.addBotToDefaultChannel(bot.id);
    await monitor.emitSummary();
    return { bot };
  });

  server.handle(updateBotRpc, async ({ botId, ...patch }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await bots.update(botId, patch);
    if (patch.archived) {
      await procJobs.stopAllForBot(botId, "bot_stop").catch(() => {});
    }
    await monitor.emitBotChange(bot.id);
    return { bot };
  });

  server.handle(openBotChatRpc, async ({ botId, forceNew }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await bots.get(botId);
    if (!bot || bot.archived) throw new Error("Bot not found.");
    const { agentId } = await host.ensureMainAgent(
      context.paseo,
      bot,
      async (boundAgentId, workspaceId) => {
        await bots.bindAgent(bot.id, boundAgentId, workspaceId, {
          resetSessionStats: Boolean(forceNew),
          clearDormant: true,
        });
      },
      { forceNew, archivePrevious: Boolean(forceNew) },
    );
    if (forceNew) pendingRotationBots.delete(bot.id);
    const updated = (await bots.get(botId)) ?? bot;
    await monitor.emitBotChange(botId);
    return { agentId, bot: updated };
  });

  server.handle(interruptBotTurnRpc, async ({ botId }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await bots.get(botId);
    if (!bot) throw new Error("Bot not found.");
    return monitor.interruptTurn(context.paseo, bot);
  });

  server.handle(restartBotSessionRpc, async ({ botId }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await bots.get(botId);
    if (!bot || bot.archived) throw new Error("Bot not found.");
    const result = await host.restartAgentSession(context.paseo, bot);
    if (result.restarted) {
      await bots.appendDailyLog(bot.id, "Restarted bot runtime process (kept session context).").catch(() => {});
      await monitor.emitBotChange(bot.id);
    }
    return result;
  });

  server.handle(resetBotSessionRpc, async ({ botId, openImmediately }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await bots.get(botId);
    if (!bot || bot.archived) throw new Error("Bot not found.");

    const previousAgentId = bot.mainAgentId;
    pendingRotationBots.delete(bot.id);

    if (openImmediately) {
      const { agentId, archivedPreviousId } = await host.ensureMainAgent(
        context.paseo,
        bot,
        async (boundAgentId, workspaceId) => {
          await bots.bindAgent(bot.id, boundAgentId, workspaceId, {
            resetSessionStats: true,
            incrementConstructedResets: true,
            clearDormant: true,
          });
        },
        { forceNew: true, archivePrevious: true },
      );
      const updated = (await bots.get(botId)) ?? bot;
      await bots.appendDailyLog(bot.id, "Reset session: archived old context and started a fresh session.").catch(() => {});
      await monitor.emitBotChange(bot.id);
      return {
        agentId,
        archivedAgentId: archivedPreviousId ?? previousAgentId,
        bot: updated,
        detail: "已重置并开启全新会话（身份、工作区、记忆和后台任务均已保留）。",
      };
    }

    const archived = previousAgentId ? await host.retireAgentSession(context.paseo, previousAgentId) : false;
    await bots.bindAgent(bot.id, null, bot.workspaceId, {
      resetSessionStats: true,
      incrementConstructedResets: true,
    });
    const dormant = (await bots.markDormant(bot.id)) ?? bot;
    await bots.appendDailyLog(bot.id, "Reset session to dormant (fresh context on next wake).").catch(() => {});
    await monitor.emitBotChange(bot.id);
    return {
      agentId: null,
      archivedAgentId: archived ? previousAgentId : null,
      bot: dormant,
      detail: "已归档旧会话并进入休眠（下次唤醒将使用 Constructed Initial Context 开启全新会话）。",
    };
  });

  server.handle(approveBotPermissionRpc, async ({ botId, decision, message }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await bots.get(botId);
    if (!bot || bot.archived) throw new Error("Bot not found.");
    const res = await host.respondToPendingPermission(context.paseo, bot, { decision, message });
    if (res.ok && res.requestId) {
      monitor.onPermissionResolved(bot.id, res.requestId);
    }
    return { ok: res.ok, detail: res.detail };
  });

  server.handle(createChannelRpc, async (input, context) => {
    host.attach(context.paseo);
    await ready;
    const channel = await channels.create(input);
    await monitor.emitSummary();
    return { channel };
  });

  server.handle(updateChannelRpc, async ({ channelId, ...patch }, context) => {
    host.attach(context.paseo);
    await ready;
    const channel = await channels.update(channelId, patch);
    await monitor.emitChannelChange(channel.id);
    return { channel };
  });

  server.handle(listChannelMessagesRpc, async ({ channelId, limit, beforeVersion }, context) => {
    host.attach(context.paseo);
    await ready;
    const page = await channels.listMessagesPage(channelId, { limit, beforeVersion });
    const summary = await monitor.buildSummaryFrame();
    return { serverSeq: summary.serverSeq, messages: page.messages, hasMore: page.hasMore };
  });

  server.handle(subscribeChannelSub, async ({ channelId }, context) => {
    host.attach(context.paseo);
    await ready;
    if (!channelId) return () => {};
    const unsub = monitor.subscribeChannel(channelId, (frame) => {
      if (!context.signal.aborted) void context.push(frame).catch(() => {});
    });
    if (!context.signal.aborted) {
      const messages = await channels.listMessages(channelId, { limit: 150 });
      const summary = await monitor.buildSummaryFrame();
      void context.push({ serverSeq: summary.serverSeq, channelId, messages }).catch(() => {});
    }
    return unsub;
  });

  server.handle(postChannelMessageRpc, async ({ channelId, text, replyToId, attachments }, context) => {
    host.attach(context.paseo);
    await ready;
    if (!text.trim() && (!attachments || attachments.length === 0)) {
      throw new Error("Message cannot be empty.");
    }
    return router.postMessage({
      channelId,
      text: text.trim() || "(attachment)",
      authorKind: "human",
      authorId: "human",
      authorName: "You",
      replyToId: replyToId ?? null,
      attachments: attachments ?? [],
    });
  });

  server.handle(markChannelReadRpc, async ({ channelId }, context) => {
    host.attach(context.paseo);
    await ready;
    const channel = await channels.markHumanRead(channelId);
    await monitor.emitSummary();
    return { channel };
  });

  server.handle(markChannelUnreadRpc, async ({ channelId, beforeVersion }, context) => {
    host.attach(context.paseo);
    await ready;
    const channel = await channels.markHumanUnread(channelId, beforeVersion);
    await monitor.emitSummary();
    return { channel };
  });

  server.handle(editChannelMessageRpc, async ({ channelId, messageId, text }, context) => {
    host.attach(context.paseo);
    await ready;
    const message = await router.editMessage(channelId, messageId, "human", text);
    return { message };
  });

  server.handle(deleteChannelMessageRpc, async ({ channelId, messageId }, context) => {
    host.attach(context.paseo);
    await ready;
    const message = await router.deleteMessage(channelId, messageId, "human");
    return { message };
  });

  server.handle(reactChannelMessageRpc, async ({ channelId, messageId, emoji }, context) => {
    host.attach(context.paseo);
    await ready;
    const message = await router.toggleReaction(channelId, messageId, emoji, "human");
    return { message };
  });

  server.handle(searchMessagesRpc, async ({ query, channelId, limit }, context) => {
    host.attach(context.paseo);
    await ready;
    const hits = await channels.searchMessages({
      query,
      channelIds: channelId ? [channelId] : undefined,
      limit,
    });
    return { hits };
  });

  server.handle(uploadChannelAttachmentRpc, async ({ channelId, name, mimeType, base64 }, context) => {
    host.attach(context.paseo);
    await ready;
    const attachment = await channels.saveAttachment(channelId, { name, mimeType, base64 });
    return { attachment };
  });

  async function notifyTaskBot(
    botId: string,
    task: { id: string; number: number; title: string; status: string; channelId: string | null },
    heading: string,
    detail: string,
  ) {
    const targetBot = await bots.get(botId);
    if (!targetBot || targetBot.archived) return;
    await inbox.enqueueAndWake({
      botId: targetBot.id,
      kind: "system",
      sourceKey: `task:${task.id}`,
      title: `Task #${task.number} · ${task.title}`,
      body: detail,
      wakePrompt: [
        `[Inbox · Task #${task.number} (${task.status})]`,
        `${heading}: ${detail}`,
        "",
        `Call \`task_view\` (task="#${task.number}") to read the full task description and discussion before acting.`,
        `Post updates with \`task_comment\` and update status/hand-off with \`task_update\`.`,
      ].join("\n"),
      channelId: task.channelId,
    });
  }

  server.handle(createTaskRpc, async (input, context) => {
    host.attach(context.paseo);
    await ready;
    const task = await tasks.create({
      ...input,
      createdBy: "You",
      actorId: "human",
    });
    if (task.assigneeId && task.assigneeId !== "human") {
      await notifyTaskBot(task.assigneeId, task, "Assigned to you", task.title);
    }
    await monitor.emitSummary();
    return { task };
  });

  server.handle(updateTaskRpc, async ({ taskId, ...patch }, context) => {
    host.attach(context.paseo);
    await ready;
    let assigneeLabel: string | undefined;
    if (patch.assigneeId !== undefined) {
      if (patch.assigneeId === null) assigneeLabel = "未指派";
      else if (patch.assigneeId === "human") assigneeLabel = "You";
      else {
        const target = await bots.get(patch.assigneeId);
        assigneeLabel = target ? `@${target.handle}` : patch.assigneeId;
      }
    }
    const { task, assigneeChanged } = await tasks.update(taskId, {
      ...patch,
      assigneeLabel,
      actorId: "human",
      actorName: "You",
    });
    if (assigneeChanged && task.assigneeId && task.assigneeId !== "human") {
      await notifyTaskBot(
        task.assigneeId,
        task,
        "Task handed off to you",
        patch.reason ? `${task.title} — ${patch.reason}` : task.title,
      );
    }
    await monitor.emitSummary();
    return { task };
  });

  server.handle(addTaskCommentRpc, async ({ taskId, text }, context) => {
    host.attach(context.paseo);
    await ready;
    const { task } = await tasks.addComment(taskId, {
      authorId: "human",
      authorName: "You",
      text,
    });
    const allBots = await bots.list(false);
    const mentionedIds = new Set(resolveMentionedBotIds(text, allBots));
    if (task.assigneeId && task.assigneeId !== "human") {
      mentionedIds.add(task.assigneeId);
    }
    for (const botId of mentionedIds) {
      await notifyTaskBot(botId, task, "New comment from You", text.slice(0, 200));
    }
    await monitor.emitSummary();
    return { task };
  });

  server.handle(deleteTaskRpc, async ({ taskId }, context) => {
    host.attach(context.paseo);
    await ready;
    const deleted = await tasks.delete(taskId);
    await monitor.emitSummary();
    return { deleted };
  });

  server.handle(startProcJobRpc, async (input, context) => {
    host.attach(context.paseo);
    await ready;
    const job = await procJobs.start(input);
    return { job };
  });

  server.handle(stopProcJobRpc, async ({ botId, name, force }, context) => {
    host.attach(context.paseo);
    await ready;
    const job = await procJobs.stop(botId, name, "user_stop", force ?? false);
    return { job };
  });

  server.handle(readProcLogsRpc, async ({ botId, name, tail }, context) => {
    host.attach(context.paseo);
    await ready;
    return procJobs.readLogs(botId, name, tail);
  });

  server.handle(createReminderRpc, async (input, context) => {
    host.attach(context.paseo);
    await ready;
    const reminder = await reminders.create(input);
    return { reminder };
  });

  server.handle(cancelReminderRpc, async ({ botId, reminderId }, context) => {
    host.attach(context.paseo);
    await ready;
    const reminder = await reminders.cancel(botId, reminderId);
    return { reminder };
  });

  server.handle(toggleReminderRpc, async ({ botId, reminderId, paused }, context) => {
    host.attach(context.paseo);
    await ready;
    const reminder = await reminders.togglePaused(botId, reminderId, paused);
    return { reminder };
  });

  server.handle(readMemoryRpc, async ({ botId }, context) => {
    host.attach(context.paseo);
    await ready;
    return bots.readMemory(botId);
  });

  server.handle(writeMemoryRpc, async ({ botId, text }, context) => {
    host.attach(context.paseo);
    await ready;
    await bots.writeMemory(botId, text);
    return { ok: true };
  });

  // ------------------------------------------------------------------ Lifecycle Hooks

  server.addHook("agent.open.before", async ({ request }, context) => {
    host.attach(context.paseo);
    await ready;
    if (request.background) return;
    const bot = await resolveBotForAgent({
      id: request.agentId,
      metadata: request.metadata,
      labels: request.labels,
    });
    if (!bot || bot.archived) return;

    const [memory, allChannels, allBots, unread] = await Promise.all([
      bots.injectedMemory(bot.id),
      channels.list(false),
      bots.list(false),
      inbox.list(bot.id, true),
    ]);
    const myChannels = allChannels.filter((c) => c.memberBotIds.includes(bot.id));
    const teammates = allBots.filter((b) => b.id !== bot.id && !b.archived);

    const channelProjects = myChannels
      .filter((c) => c.projectPath)
      .map((c) => `#${c.name} -> ${c.projectPath}`)
      .join(", ");

    const instructions = [
      `# Identity: ${bot.name} (@${bot.handle})`,
      bot.role.trim() || "You are a persistent AI coworker collaborating with the user and teammate bots in Paseo.",
      "",
      "## Workspace Collaboration & Long-Running Tools",
      `- Your channels: ${myChannels.map((c) => `#${c.name}`).join(", ") || "(none)"}. (Use \`channel_list\` / \`channel_join\` to discover or join other channels.)`,
      bot.customCwd ? `- Bound project directory: ${bot.customCwd}` : "",
      channelProjects ? `- Channel project directories: ${channelProjects}` : "",
      `- Teammate bots: ${teammates.map((b) => `@${b.handle} (${b.name})`).join(", ") || "(none yet)"}.`,
      "- You see new messages in your channels automatically (even without @mentions). When notified, call `channel_read` to check context, then reply with `channel_post`, react quietly with `channel_react` (e.g. 👀/✅), or stay silent if no reply is needed.",
      "- `channel_post` is freshness-checked: if the room moves while you are drafting, your draft is held so you can revise, send with `channel_draft_send`, or stay silent with `channel_draft_discard`. Use `channel_edit` to update progress in place and `channel_search` to search older history.",
      "- Channels natively render OpenUI Lang (` ```openui-lang `) blocks inline (charts, tables, KPIs, steps, tabs, forms, option cards, buttons). When structured visuals or interactive user choices beat plain prose in `channel_post`, embed an `openui-lang` block after a short plain summary; user clicks/form submissions return as channel replies starting with `[OpenUI]`.",
      "- Use `task_list` / `task_view` / `task_create` / `task_update` / `task_comment` to track work on the shared Tasks board. Always call `task_view` before claiming or implementing; when waiting on the user, keep status `in_progress` and hand off (`assignee=\"human\"`) with a clear `reason`.",
      "- For any command that must outlive your turn (dev servers, watchers, polling scripts), use `proc_start` instead of `nohup` or `&`.",
      "- For future checks or recurring work, use `reminder_schedule` instead of `sleep`.",
      unread.length > 0 ? `- You currently have ${unread.length} unread inbox item(s); call \`inbox_check\` if needed.` : "",
      memory ? `\n## Durable Memory (MEMORY.md)\n${memory}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const tools = buildBotTools({
      bot,
      bots,
      channels,
      router,
      inbox,
      procJobs,
      reminders,
      tasks,
      onChannelsChanged: () => {
        void monitor.emitSummary();
      },
      onChannelMessagesChanged: (channelId) => {
        void monitor.emitChannelChange(channelId);
      },
      onTasksChanged: () => {
        void monitor.emitSummary();
      },
      onAction: (entry) => {
        monitor.onCurrentAction(bot.id, entry.summary);
        void actionLogs.record(bot.id, entry).catch(() => {});
      },
    });

    const existingPrompts = request.appendSystemPrompt ?? [];
    const needsOpenUiPrompt = !existingPrompts.some((entry) => entry.includes(OPENUI_MARKER));
    const appendedPrompts = needsOpenUiPrompt
      ? [...existingPrompts, instructions, getOpenUiInstructions()]
      : [...existingPrompts, instructions];

    return {
      ...request,
      ...(request.capabilities.appendSystemPrompt
        ? { appendSystemPrompt: appendedPrompts }
        : {}),
      ...(request.capabilities.tools ? { tools: [...request.tools, ...tools] } : {}),
    };
  });

  server.addHook("agent.turn.before", async ({ agent }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await resolveBotForAgent(agent);
    if (bot) monitor.onTurnStarted(bot.id, agent.id);
  });

  server.addHook("agent.permission.before", async ({ agent, request }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await resolveBotForAgent(agent);
    if (bot) {
      const title = request.title ?? "Permission required";
      monitor.onPermissionRequested(bot.id, request.id, title);
      if (server.notifications) {
        void server.notifications
          .send({
            title: `@${bot.handle} 等待你的权限审批`,
            body: title,
            key: `perm:${bot.id}:${request.id}`,
          })
          .catch(() => {});
      }
    }
  });

  server.addHook("agent.permission.after", async ({ agent, requestId }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await resolveBotForAgent(agent);
    if (bot) monitor.onPermissionResolved(bot.id, requestId);
  });

  server.addHook("agent.turn.after", async ({ agent, outcome }, context) => {
    host.attach(context.paseo);
    await ready;
    const bot = await resolveBotForAgent(agent);
    if (!bot) return;
    monitor.onTurnEnded(bot.id, outcome);
    const liveFacts = await host.inspectSessionFacts(context.paseo, agent.id).catch(() => null);
    await bots
      .recordTurnCompleted(bot.id, { contextTokens: liveFacts?.contextTokens ?? null })
      .catch(() => {});
    const note =
      outcome.kind === "completed"
        ? `Turn completed in "${agent.title ?? bot.name}".`
        : outcome.kind === "failed"
          ? `Turn failed: ${outcome.error.message.slice(0, 160)}`
          : `Turn canceled (${outcome.reason}).`;
    await Promise.all([
      bots.appendDailyLog(bot.id, note).catch(() => {}),
      actionLogs
        .record(bot.id, {
          summary: note,
          mutating: false,
          failed: outcome.kind === "failed",
        })
        .catch(() => {}),
    ]);
    await monitor.emitBotChange(bot.id);
  });

  return async () => {
    clearInterval(coldWakeSweepTimer);
    stopSettingsSub();
    monitor.stop();
    reminders.stop();
    inbox.stop();
    await procJobs.stopMonitor();
    await host.stop();
    db.close();
  };
}
