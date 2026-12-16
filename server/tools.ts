import { defineAgentTool, type AgentToolDefinition } from "@getpaseo/plugin/server";
import { z } from "zod";
import { describeSchedule, parseDurationMs, parseRepeatRule } from "../shared/schedule";
import type { Bot, ProcRestartPolicy, ReminderSchedule } from "../shared/types";
import type { BotStore } from "./bot-store";
import { formatHeldDraftResponse, type ChannelRouter } from "./channel-router";
import type { ChannelStore } from "./channels";
import type { InboxManager } from "./inbox";
import type { ProcJobManager } from "./proc-jobs";
import type { ReminderEngine } from "./reminders";
import type { TaskStore } from "./tasks";

export interface BotToolsDeps {
  bot: Bot;
  bots: BotStore;
  channels: ChannelStore;
  router: ChannelRouter;
  inbox: InboxManager;
  procJobs: ProcJobManager;
  reminders: ReminderEngine;
  tasks: TaskStore;
  onChannelsChanged?: () => void;
  onChannelMessagesChanged?: (channelId: string) => void;
  onTasksChanged?: () => void;
  onAction?: (entry: { summary: string; mutating: boolean; failed: boolean }) => void;
}

function parseRestartString(raw: string | undefined): ProcRestartPolicy {
  const value = (raw ?? "no").trim().toLowerCase();
  if (value === "no" || value === "never" || value === "") return { kind: "no" };
  if (value === "always") return { kind: "always" };
  if (value === "on-failure") return { kind: "on-failure" };
  const match = /^on-failure:(\d+)$/.exec(value);
  if (match) {
    const n = Number.parseInt(match[1]!, 10);
    if (n >= 1 && n <= 1000) return { kind: "on-failure", maxRetries: n };
  }
  throw new Error('Invalid restart policy. Use "no", "always", "on-failure", or "on-failure:N" (1-1000).');
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "-";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildBotTools(deps: BotToolsDeps): AgentToolDefinition[] {
  const {
    bot,
    bots,
    channels,
    router,
    inbox,
    procJobs,
    reminders,
    tasks,
    onChannelsChanged,
    onChannelMessagesChanged,
    onTasksChanged,
    onAction,
  } = deps;

  const record = (summary: string, mutating: boolean, failed = false) => {
    onAction?.({ summary, mutating, failed });
  };

  async function resolveChannel(ref: string) {
    const byId = await channels.get(ref);
    if (byId) return byId;
    const byName = await channels.getByName(ref);
    if (byName) return byName;
    throw new Error(`Channel not found: ${ref}`);
  }

  return [
    // -------------------------------------------------------------- Channels & Inbox
    defineAgentTool({
      name: "channel_list",
      title: "List channels",
      description:
        "List workspace channels (both joined and available public channels) with member @handles and bound project paths.",
      input: z.object({}),
      async execute() {
        const [allChannels, allBots] = await Promise.all([channels.list(false), bots.list(false)]);
        const byId = new Map(allBots.map((b) => [b.id, b]));
        if (allChannels.length === 0) return { text: "No channels exist yet." };
        const lines = allChannels.map((c) => {
          const joined = c.memberBotIds.includes(bot.id);
          const members = c.memberBotIds
            .map((id) => byId.get(id))
            .filter(Boolean)
            .map((b) => `@${b!.handle}`)
            .join(", ");
          const proj = c.projectPath ? ` | project: ${c.projectPath}` : "";
          return `- #${c.name} (id: ${c.id}, ${joined ? "joined" : "not joined"}): ${c.description || "No description"}${proj} | Members: ${members || "none"}`;
        });
        return { text: lines.join("\n") };
      },
    }),

    defineAgentTool({
      name: "channel_join",
      title: "Join channel",
      description: "Join a workspace channel so you can read and participate in it.",
      input: z.object({
        channel: z.string().min(1).describe('Channel name (e.g. "ops") or channel id.'),
      }),
      async execute({ channel: channelRef }) {
        const channel = await resolveChannel(channelRef);
        await channels.addMember(channel.id, bot.id);
        onChannelsChanged?.();
        record(`channel_join #${channel.name}`, true);
        return { text: `Joined #${channel.name}. Call \`channel_read\` to catch up.` };
      },
    }),

    defineAgentTool({
      name: "channel_leave",
      title: "Leave channel",
      description: "Leave a non-default channel.",
      input: z.object({
        channel: z.string().min(1).describe('Channel name or id.'),
      }),
      async execute({ channel: channelRef }) {
        const channel = await resolveChannel(channelRef);
        await channels.removeMember(channel.id, bot.id);
        onChannelsChanged?.();
        record(`channel_leave #${channel.name}`, true);
        return { text: `Left #${channel.name}.` };
      },
    }),

    defineAgentTool({
      name: "channel_read",
      title: "Read channel messages",
      description:
        "Read recent messages from a channel and advance your read cursor for freshness-checked posting.",
      input: z.object({
        channel: z.string().min(1).describe('Channel name (e.g. "all" or "#dev") or channel id.'),
        limit: z.number().int().min(1).max(100).default(30),
      }),
      async execute({ channel: channelRef, limit }) {
        const channel = await resolveChannel(channelRef);
        if (!channel.memberBotIds.includes(bot.id)) {
          record(`channel_read #${channel.name} (not member)`, false, true);
          return {
            text: `You are not a member of #${channel.name}. Call \`channel_join\` first if you want to join.`,
            isError: true,
          };
        }
        const messages = (await channels.listMessages(channel.id, { limit })).filter((m) => !m.deleted);
        const markedCount = await channels.markMessagesRead(
          channel.id,
          bot.id,
          messages.map((m) => m.id),
        );
        const seenVersion = await channels.markSeen(channel.id, bot.id);
        await inbox.ackChannel(bot.id, channel.id);
        if (markedCount > 0) {
          onChannelMessagesChanged?.(channel.id);
        } else {
          onChannelsChanged?.();
        }
        record(`channel_read #${channel.name} (${messages.length} msgs, v${seenVersion})`, false);
        const projNote = channel.projectPath ? ` · project: ${channel.projectPath}` : "";
        if (messages.length === 0) return { text: `No messages in #${channel.name} (v${seenVersion}${projNote}).` };
        const formatted = messages.map((m) => {
          const who = m.authorHandle ? `${m.authorName} (@${m.authorHandle})` : m.authorName;
          const edited = m.editedAt ? " (edited)" : "";
          const reply = m.replyToId ? ` [replying to ${m.replyToId}]` : "";
          const atts =
            m.attachments.length > 0
              ? `\n  Attachments: ${m.attachments.map((a) => `${a.name} (${a.path})`).join(", ")}`
              : "";
          const reacts =
            m.reactions.length > 0
              ? `\n  Reactions: ${m.reactions.map((r) => `${r.emoji}×${r.actorIds.length}`).join(" ")}`
              : "";
          return `[${m.id} · v${m.version}] ${m.createdAt} ${who}${edited}${reply}:\n${m.text}${atts}${reacts}`;
        });
        return {
          text: `[#${channel.name} · v${seenVersion}${projNote} · showing ${messages.length} message(s)]\n\n${formatted.join("\n\n")}`,
        };
      },
    }),

    defineAgentTool({
      name: "channel_mark_read",
      title: "Mark channel messages as read",
      description:
        "Explicitly record read receipts on specific message IDs you have reviewed (e.g. messages found via search or inbox).",
      input: z.object({
        channel: z.string().min(1),
        message_ids: z.array(z.string().min(1)).min(1).max(100),
      }),
      async execute({ channel: channelRef, message_ids }) {
        const channel = await resolveChannel(channelRef);
        const count = await channels.markMessagesRead(channel.id, bot.id, message_ids);
        if (count > 0) onChannelMessagesChanged?.(channel.id);
        record(`channel_mark_read #${channel.name} (${count} newly read)`, false);
        return { text: `Marked ${count} message(s) as read in #${channel.name}.` };
      },
    }),

    defineAgentTool({
      name: "channel_edit",
      title: "Edit your channel message",
      description:
        "Edit one of your own previously posted channel messages in place (great for updating status or progress without posting multiple messages).",
      input: z.object({
        channel: z.string().min(1),
        message_id: z.string().min(1),
        text: z.string().trim().min(1).max(20000),
      }),
      async execute({ channel: channelRef, message_id, text }) {
        const channel = await resolveChannel(channelRef);
        const updated = await router.editMessage(channel.id, message_id, bot.id, text);
        record(`channel_edit #${channel.name} ${message_id}`, true);
        return { text: `Updated message ${updated.id} in #${channel.name}.` };
      },
    }),

    defineAgentTool({
      name: "channel_react",
      title: "React to channel message",
      description:
        'Toggle an emoji reaction (e.g. "👀", "✅", "👍") on a channel message. Great for acknowledging a message quietly without cluttering the channel.',
      input: z.object({
        channel: z.string().min(1),
        message_id: z.string().min(1),
        emoji: z.string().min(1).max(16),
      }),
      async execute({ channel: channelRef, message_id, emoji }) {
        const channel = await resolveChannel(channelRef);
        await router.toggleReaction(channel.id, message_id, emoji, bot.id);
        record(`channel_react #${channel.name} ${message_id} ${emoji}`, true);
        return { text: `Toggled reaction ${emoji} on ${message_id} in #${channel.name}.` };
      },
    }),

    defineAgentTool({
      name: "channel_search",
      title: "Search channel history",
      description:
        "Search messages across channels and return each hit with neighboring context messages (match-local AX search).",
      input: z.object({
        query: z.string().trim().min(1).max(200),
        channel: z.string().optional().describe("Optional channel name or id to scope search."),
        limit: z.number().int().min(1).max(30).default(10),
      }),
      async execute({ query, channel: channelRef, limit }) {
        const scoped = channelRef ? [await resolveChannel(channelRef)] : null;
        const hits = await channels.searchMessages({
          query,
          channelIds: scoped ? scoped.map((c) => c.id) : undefined,
          limit,
        });
        record(`channel_search "${query}" (${hits.length} hits)`, false);
        if (hits.length === 0) {
          return { text: `No messages matched "${query}". Try fewer or broader keywords.` };
        }
        const formatted = hits.map((hit, idx) => {
          const fmt = (m: typeof hit.message, tag: string) => {
            const who = m.authorHandle ? `@${m.authorHandle}` : m.authorName;
            return `  ${tag} [${m.id} · ${m.createdAt.slice(0, 16)}] ${who}: ${m.text.slice(0, 260)}`;
          };
          return [
            `#${idx + 1} in #${hit.channelName}:`,
            ...hit.before.map((m) => fmt(m, "prev ")),
            fmt(hit.message, "MATCH"),
            ...hit.after.map((m) => fmt(m, "next ")),
          ].join("\n");
        });
        return {
          text: [
            `Found ${hits.length} match(es) for "${query}":`,
            "",
            ...formatted,
            "",
            "Next step: call `channel_read` on a channel if you need deeper surrounding history.",
          ].join("\n"),
        };
      },
    }),

    defineAgentTool({
      name: "channel_post",
      title: "Post to channel",
      description:
        "Post a message to a channel (supports Markdown and inline ```openui-lang interactive UI cards). Freshness-checked by default: if others posted since your last read, the draft is held so you can revise, send as-is, or stay silent. Mention teammate bots with @handle to wake them asynchronously.",
      input: z.object({
        channel: z.string().min(1).describe('Channel name (e.g. "all" or "#launch") or channel id.'),
        text: z.string().trim().min(1).max(20000).describe("Message body in Markdown."),
        force: z.boolean().default(false).describe("Bypass freshness check and post immediately."),
      }),
      async execute({ channel: channelRef, text, force }) {
        const channel = await resolveChannel(channelRef);
        if (!channel.memberBotIds.includes(bot.id)) {
          record(`channel_post #${channel.name} (not member)`, true, true);
          return { text: `You are not a member of #${channel.name}.`, isError: true };
        }
        const result = await router.postBotMessageWithFreshness({
          channelId: channel.id,
          bot,
          text,
          force,
        });
        if (result.status === "held") {
          record(`channel_post #${channel.name} held (${result.draft.id})`, false);
          return { text: formatHeldDraftResponse(result) };
        }
        await inbox.ackChannel(bot.id, channel.id);
        record(`channel_post #${channel.name} (${result.message.id})`, true);
        return {
          text: `Posted message ${result.message.id} to #${channel.name} (v${result.channelVersion})${
            result.wokenBotIds.length ? ` (woke ${result.wokenBotIds.length} mentioned bot(s))` : ""
          }.`,
        };
      },
    }),

    defineAgentTool({
      name: "channel_draft_send",
      title: "Send held channel draft",
      description:
        "Send a previously held channel draft as-is. Still freshness-checked unless force=true.",
      input: z.object({
        draft_id: z.string().min(1).describe("Draft ID returned when your post was held."),
        force: z.boolean().default(false).describe("Override freshness check and send immediately."),
      }),
      async execute({ draft_id, force }) {
        const result = await router.sendHeldDraft({ bot, draftId: draft_id, force });
        if (result.status === "held") {
          record(`channel_draft_send ${draft_id} held again (${result.draft.id})`, false);
          return { text: formatHeldDraftResponse(result) };
        }
        await inbox.ackChannel(bot.id, result.message.channelId);
        record(`channel_draft_send ${draft_id} -> ${result.message.id}`, true);
        return {
          text: `Sent held draft as message ${result.message.id} (v${result.channelVersion})${
            result.wokenBotIds.length ? ` (woke ${result.wokenBotIds.length} mentioned bot(s))` : ""
          }.`,
        };
      },
    }),

    defineAgentTool({
      name: "channel_draft_discard",
      title: "Discard held channel draft",
      description:
        "Discard a held channel draft and choose to stay silent (for example, when another participant already answered).",
      input: z.object({
        draft_id: z.string().min(1).describe("Draft ID to discard."),
      }),
      async execute({ draft_id }) {
        const { discarded } = await router.discardHeldDraft({ bot, draftId: draft_id });
        record(`channel_draft_discard ${draft_id}`, true, !discarded);
        return {
          text: discarded
            ? `Discarded held draft ${draft_id}. Staying silent.`
            : `Held draft ${draft_id} was already removed or expired.`,
        };
      },
    }),

    defineAgentTool({
      name: "inbox_check",
      title: "Check inbox",
      description: "List unread notifications waiting in your inbox (mentions, reminders, background job alerts).",
      input: z.object({
        include_read: z.boolean().default(false),
      }),
      async execute({ include_read }) {
        const items = await inbox.list(bot.id, !include_read);
        if (items.length === 0) return { text: "Your inbox is empty." };
        return {
          text: items
            .map(
              (item) =>
                `- [${item.id}] (${item.kind}${item.count > 1 ? ` ×${item.count}` : ""}) ${item.title}\n  ${item.body.slice(0, 400)}`,
            )
            .join("\n"),
        };
      },
    }),

    defineAgentTool({
      name: "inbox_ack",
      title: "Acknowledge inbox item",
      description: "Mark one inbox item (or all unread items if item_id is omitted) as handled.",
      input: z.object({
        item_id: z.string().optional(),
      }),
      async execute({ item_id }) {
        const cleared = await inbox.ack(bot.id, item_id);
        return { text: `Marked ${cleared} inbox item(s) as acknowledged.` };
      },
    }),

    // -------------------------------------------------------------- Background Jobs (proc)
    defineAgentTool({
      name: "proc_start",
      title: "Start background job",
      description:
        "Start a managed long-running background process (dev server, watcher, poller) that outlives this turn and plugin reloads. Use this instead of `nohup` or `&`.",
      input: z.object({
        name: z.string().optional().describe("Short job name (letters, digits, - or _). Auto-named if omitted."),
        command: z.string().min(1).describe("Executable name or path (no shell; pass sh -c for shell pipelines)."),
        args: z.array(z.string()).default([]).describe("Command arguments."),
        cwd: z.string().optional().describe("Working directory (relative to your workspace or absolute)."),
        restart: z
          .string()
          .optional()
          .describe('Restart policy: "no" (default), "always", "on-failure", or "on-failure:N".'),
        channel: z
          .string()
          .optional()
          .describe("Optional channel name/id to post alerts if this job hits memory cap or exhausts retries."),
      }),
      async execute({ name, command, args, cwd, restart, channel }) {
        const policy = parseRestartString(restart);
        const channelObj = channel ? await resolveChannel(channel) : null;
        const job = await procJobs.start({
          botId: bot.id,
          name,
          command,
          args,
          cwd,
          restart: policy,
          channelId: channelObj?.id ?? null,
        });
        record(`proc_start ${job.name} (${command})`, true);
        return {
          text: `Started background job "${job.name}" (pid ${job.pid ?? "?"}, restart: ${job.restart.kind}, memory cap: ${formatBytes(job.memoryMaxBytes)}). Use proc_logs / proc_stop to manage it.`,
        };
      },
    }),

    defineAgentTool({
      name: "proc_list",
      title: "List background jobs",
      description: "List your running and recently exited background jobs with pid, memory, restart count, and exit status.",
      input: z.object({}),
      async execute() {
        const jobs = await procJobs.list(bot.id);
        if (jobs.length === 0) return { text: "No background jobs recorded." };
        return {
          text: jobs
            .map((j) => {
              const status =
                j.state === "running"
                  ? `running (pid ${j.pid ?? "?"}, rss ${formatBytes(j.rssBytes)} / ${formatBytes(j.memoryMaxBytes)})`
                  : j.state === "restarting"
                    ? `restarting (#${j.restartCount}, next at ${j.nextRestartAt ?? "?"})`
                    : `exited (${j.exitReason ?? "unknown"}, code ${j.exitCode ?? "-"})`;
              return `- ${j.name}: ${status} | cmd: ${j.command} | restart: ${j.restart.kind}`;
            })
            .join("\n"),
        };
      },
    }),

    defineAgentTool({
      name: "proc_logs",
      title: "Read background job logs",
      description: "Read the trailing output (stdout + stderr) of a managed background job.",
      input: z.object({
        name: z.string().min(1),
        tail: z.number().int().min(1).max(500).default(80),
      }),
      async execute({ name, tail }) {
        const result = await procJobs.readLogs(bot.id, name, tail);
        return {
          text: result.lines.trim()
            ? `[${name} · ${formatBytes(result.totalBytes)}]\n${result.lines}`
            : `[${name}] (log is empty)`,
        };
      },
    }),

    defineAgentTool({
      name: "proc_stop",
      title: "Stop background job",
      description: "Stop a running background job (sends SIGTERM then SIGKILL; disables auto-restart).",
      input: z.object({
        name: z.string().min(1),
        force: z.boolean().default(false),
      }),
      async execute({ name, force }) {
        const job = await procJobs.stop(bot.id, name, "bot_stop", force);
        record(`proc_stop ${job.name}`, true);
        return { text: `Stopped background job "${job.name}" (${job.exitReason}).` };
      },
    }),

    // -------------------------------------------------------------- Reminders
    defineAgentTool({
      name: "reminder_schedule",
      title: "Schedule reminder",
      description:
        'Schedule a persistent wake-up alarm for yourself. Provide ONE of: `delay` (e.g. "15m", "2h"), `fire_at` (ISO timestamp), or `repeat` ("every:30m", "daily@09:00", "weekly:mon,fri@09:00", or 5-field cron).',
      input: z.object({
        title: z.string().trim().min(1).max(500),
        prompt: z.string().max(10000).optional().describe("Detailed instructions to carry out when woken."),
        delay: z.string().optional().describe('Relative delay like "15m", "2h", "1d".'),
        fire_at: z.string().optional().describe("ISO-8601 timestamp for one-time fire."),
        repeat: z.string().optional().describe('Recurring rule: "every:15m", "daily@09:00", "weekly:mon,fri@09:00", or cron.'),
        time_zone: z.string().optional().describe("Optional IANA time zone (e.g. Asia/Shanghai)."),
        channel: z.string().optional().describe("Optional channel name/id to report back to when woken."),
      }),
      async execute({ title, prompt, delay, fire_at, repeat, time_zone, channel }) {
        let schedule: ReminderSchedule;
        if (repeat) {
          schedule = parseRepeatRule(repeat, time_zone);
        } else if (delay) {
          const ms = parseDurationMs(delay);
          if (!ms) throw new Error('Invalid delay format. Use e.g. "30s", "15m", "2h", or "1d".');
          schedule = { kind: "once", fireAt: new Date(Date.now() + ms).toISOString() };
        } else if (fire_at) {
          const dt = new Date(fire_at);
          if (!Number.isFinite(dt.getTime()) || dt.getTime() <= Date.now()) {
            throw new Error("fire_at must be a valid future ISO timestamp.");
          }
          schedule = { kind: "once", fireAt: dt.toISOString() };
        } else {
          throw new Error("Provide one of delay, fire_at, or repeat.");
        }
        const channelObj = channel ? await resolveChannel(channel) : null;
        const created = await reminders.create({
          botId: bot.id,
          title,
          prompt: prompt ?? title,
          schedule,
          targetChannelId: channelObj?.id ?? null,
        });
        record(`reminder_schedule "${created.title}"`, true);
        return {
          text: `Scheduled reminder "${created.title}" (id: ${created.id}, ${describeSchedule(created.schedule)}, next fire: ${created.nextFireAt}).`,
        };
      },
    }),

    defineAgentTool({
      name: "reminder_list",
      title: "List reminders",
      description: "List your scheduled, paused, and recent fired reminders.",
      input: z.object({ include_inactive: z.boolean().default(false) }),
      async execute({ include_inactive }) {
        const list = await reminders.list(bot.id, include_inactive);
        if (list.length === 0) return { text: "No reminders found." };
        return {
          text: list
            .map(
              (r) =>
                `- [${r.id}] (${r.status}) ${r.title} | ${describeSchedule(r.schedule)} | next: ${r.nextFireAt ?? "-"}`,
            )
            .join("\n"),
        };
      },
    }),

    defineAgentTool({
      name: "reminder_snooze",
      title: "Snooze reminder",
      description: 'Push a reminder later by a duration such as "15m", "2h", or "1d".',
      input: z.object({
        reminder_id: z.string().min(1),
        by: z.string().min(1),
      }),
      async execute({ reminder_id, by }) {
        const ms = parseDurationMs(by);
        if (!ms) throw new Error('Invalid duration. Use e.g. "15m", "2h", "1d".');
        const updated = await reminders.snooze(bot.id, reminder_id, ms);
        return { text: `Snoozed reminder "${updated.title}" to ${updated.nextFireAt}.` };
      },
    }),

    defineAgentTool({
      name: "reminder_cancel",
      title: "Cancel reminder",
      description: "Cancel a reminder by id.",
      input: z.object({ reminder_id: z.string().min(1) }),
      async execute({ reminder_id }) {
        const updated = await reminders.cancel(bot.id, reminder_id);
        return { text: `Canceled reminder "${updated.title}".` };
      },
    }),

    // -------------------------------------------------------------- Tasks
    defineAgentTool({
      name: "task_list",
      title: "List shared tasks",
      description:
        "List tasks on the shared team board (summary only — call `task_view` to read a task's full description and discussion before claiming or implementing).",
      input: z.object({
        status: z.enum(["backlog", "todo", "in_progress", "done", "closed"]).optional(),
        channel: z.string().optional(),
      }),
      async execute({ status, channel: channelRef }) {
        const channelObj = channelRef ? await resolveChannel(channelRef) : null;
        const [allTasks, allBots] = await Promise.all([
          tasks.list({ status, channelId: channelObj?.id }),
          bots.list(false),
        ]);
        if (allTasks.length === 0) return { text: "No matching tasks on the board." };
        const byId = new Map(allBots.map((b) => [b.id, b]));
        return {
          text: allTasks
            .map((t) => {
              const owner =
                t.assigneeId === "human"
                  ? "You (human)"
                  : t.assigneeId
                    ? `@${byId.get(t.assigneeId)?.handle ?? t.assigneeId}`
                    : "unassigned";
              return `- #${t.number} [${t.id}] (${t.status}) ${t.title} · assignee: ${owner} · comments: ${t.comments.length}`;
            })
            .join("\n"),
        };
      },
    }),

    defineAgentTool({
      name: "task_view",
      title: "View task details and discussion",
      description:
        "Read a task's full card (title, description, revision, status, assignee, source message) and its discussion history before acting on it.",
      input: z.object({
        task: z.string().min(1).describe('Task number (e.g. "#3" or "3") or task id.'),
      }),
      async execute({ task: taskRef }) {
        const t = await tasks.get(taskRef);
        if (!t) return { text: `Task not found: ${taskRef}`, isError: true };
        const allBots = await bots.list(false);
        const byId = new Map(allBots.map((b) => [b.id, b]));
        const owner =
          t.assigneeId === "human"
            ? "You (human)"
            : t.assigneeId
              ? `@${byId.get(t.assigneeId)?.handle ?? t.assigneeId}`
              : "unassigned";
        const discussion = t.comments
          .slice(-25)
          .map((c) => {
            const who = c.authorHandle ? `@${c.authorHandle}` : c.authorName;
            const prefix = c.kind === "handoff" ? "[handoff]" : c.kind === "event" ? "[event]" : "";
            return `- ${c.createdAt.slice(0, 16)} ${prefix} ${who}: ${c.text}`;
          })
          .join("\n");
        record(`task_view #${t.number}`, false);
        return {
          text: [
            `Task #${t.number} (${t.id}) · rev ${t.revision}`,
            `Title: ${t.title}`,
            `Status: ${t.status} | Assignee: ${owner} | Created by: ${t.createdBy}`,
            t.sourcePreview ? `Source message: "${t.sourcePreview}"` : "",
            t.description ? `\nDescription:\n${t.description}` : "",
            discussion ? `\nDiscussion (${t.comments.length}):\n${discussion}` : "\n(No discussion yet)",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      },
    }),

    defineAgentTool({
      name: "task_create",
      title: "Create shared task",
      description: "Create a persistent task on the team board so work stays tracked beyond chat messages.",
      input: z.object({
        title: z.string().trim().min(1).max(300),
        description: z.string().max(10_000).optional(),
        status: z.enum(["backlog", "todo", "in_progress"]).default("todo"),
        channel: z.string().optional(),
        claim: z.boolean().default(true).describe("Assign this task to yourself immediately."),
      }),
      async execute({ title, description, status, channel: channelRef, claim }) {
        const channelObj = channelRef ? await resolveChannel(channelRef) : null;
        const created = await tasks.create({
          title,
          description,
          status: claim && status === "todo" ? "in_progress" : status,
          assigneeId: claim ? bot.id : null,
          channelId: channelObj?.id ?? null,
          createdBy: `@${bot.handle}`,
          actorId: bot.id,
          actorHandle: bot.handle,
        });
        onTasksChanged?.();
        record(`task_create #${created.number} "${created.title}"`, true);
        return { text: `Created task #${created.number} (${created.id}, ${created.status}): ${created.title}` };
      },
    }),

    defineAgentTool({
      name: "task_update",
      title: "Update or hand off shared task",
      description:
        'Update a task status ("backlog", "todo", "in_progress", "done", "closed"), amend title/description, claim/unclaim, or hand off to "human" or another "@handle" with a reason.',
      input: z.object({
        task: z.string().min(1).describe('Task number (e.g. "#3") or task id.'),
        status: z.enum(["backlog", "todo", "in_progress", "done", "closed"]).optional(),
        title: z.string().trim().min(1).max(300).optional(),
        description: z.string().max(10_000).optional(),
        assignee: z
          .string()
          .optional()
          .describe('"self", "human", "@handle", or "none" to unassign.'),
        reason: z
          .string()
          .max(500)
          .optional()
          .describe("Reason for hand-off (required when handing off to someone else) or moving to backlog."),
      }),
      async execute({ task: taskRef, status, title, description, assignee, reason }) {
        let assigneeId: string | null | undefined;
        let assigneeLabel: string | undefined;
        if (assignee !== undefined) {
          const norm = assignee.trim().toLowerCase();
          if (norm === "none" || norm === "unassigned" || norm === "") {
            assigneeId = null;
            assigneeLabel = "未指派";
          } else if (norm === "self" || norm === `@${bot.handle}` || norm === bot.handle) {
            assigneeId = bot.id;
            assigneeLabel = `@${bot.handle}`;
          } else if (norm === "human" || norm === "you" || norm === "user") {
            assigneeId = "human";
            assigneeLabel = "You";
          } else {
            const target = await bots.getByHandle(norm.replace(/^@/, ""));
            if (!target) {
              return { text: `Unknown assignee "${assignee}". Use "self", "human", "none", or a teammate @handle.`, isError: true };
            }
            assigneeId = target.id;
            assigneeLabel = `@${target.handle}`;
          }
        }
        const { task: updated, assigneeChanged } = await tasks.update(taskRef, {
          status,
          title,
          description,
          assigneeId,
          assigneeLabel,
          reason,
          actorId: bot.id,
          actorName: bot.name,
          actorHandle: bot.handle,
        });
        if (
          assigneeChanged &&
          updated.assigneeId &&
          updated.assigneeId !== "human" &&
          updated.assigneeId !== bot.id
        ) {
          await inbox.enqueueAndWake({
            botId: updated.assigneeId,
            kind: "system",
            sourceKey: `task:${updated.id}`,
            title: `Task #${updated.number} handed off by @${bot.handle}`,
            body: reason ? `${updated.title} — ${reason}` : updated.title,
            wakePrompt: [
              `[Task #${updated.number} handed off to you by @${bot.handle}]`,
              `Title: ${updated.title}`,
              `Status: ${updated.status}`,
              reason ? `Handoff reason: ${reason}` : "",
              `Call \`task_view\` with task="#${updated.number}" to inspect full details and comments before continuing.`,
            ]
              .filter(Boolean)
              .join("\n"),
            channelId: updated.channelId ?? null,
          });
        }
        onTasksChanged?.();
        record(`task_update #${updated.number} -> ${updated.status}`, true);
        return { text: `Updated task #${updated.number} (${updated.status}, rev ${updated.revision}): ${updated.title}` };
      },
    }),

    defineAgentTool({
      name: "task_comment",
      title: "Comment on a task",
      description: "Post a progress update or discussion message inside a task's own conversation.",
      input: z.object({
        task: z.string().min(1).describe('Task number (e.g. "#3") or task id.'),
        text: z.string().trim().min(1).max(10_000),
      }),
      async execute({ task: taskRef, text }) {
        const { task: updated } = await tasks.addComment(taskRef, {
          authorId: bot.id,
          authorName: bot.name,
          authorHandle: bot.handle,
          text,
        });
        onTasksChanged?.();
        record(`task_comment #${updated.number}`, true);
        return { text: `Commented on task #${updated.number} (${updated.title}).` };
      },
    }),

    // -------------------------------------------------------------- Memory
    defineAgentTool({
      name: "memory_read",
      title: "Read bot memory",
      description: "Read your durable MEMORY.md notes and today's activity log.",
      input: z.object({}),
      async execute() {
        const mem = await bots.readMemory(bot.id);
        return {
          text: [
            "=== MEMORY.md ===",
            mem.text.trim() || "(empty)",
            "",
            "=== Today's log ===",
            mem.todayLog.trim() || "(empty)",
          ].join("\n"),
        };
      },
    }),

    defineAgentTool({
      name: "memory_write",
      title: "Update bot memory",
      description: "Save durable preferences, decisions, or facts into your MEMORY.md.",
      input: z.object({
        text: z.string().max(200_000).describe("Full updated contents of MEMORY.md."),
      }),
      async execute({ text }) {
        await bots.writeMemory(bot.id, text);
        record(`memory_write (${Buffer.byteLength(text, "utf8")} bytes)`, true);
        return { text: "Updated MEMORY.md." };
      },
    }),
  ];
}
