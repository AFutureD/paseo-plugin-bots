import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import {
  BotDetailFrameSchema,
  BotSchema,
  ChannelMessageSchema,
  ChannelNameSchema,
  ChannelSchema,
  ChannelUpdateFrameSchema,
  HandleSchema,
  MessageAttachmentSchema,
  PluginConfigSchema,
  ProcJobSchema,
  ProcNameSchema,
  ProcRestartPolicySchema,
  ReminderScheduleSchema,
  ReminderSchema,
  SearchHitSchema,
  SummaryFrameSchema,
  TaskSchema,
  TaskStatusSchema,
} from "./types";

export const pluginSettings = defineSettings({
  id: "raft-bots-config",
  scope: "host",
  version: 1,
  schema: PluginConfigSchema,
});

// ------------------------------------------------------------------ bootstrap & state

export const getSummaryRpc = defineRpc({
  name: "bots.summary",
  input: z.object({}),
  output: SummaryFrameSchema,
});

export const subscribeSummarySub = defineSubscription({
  name: "bots.summary.stream",
  input: z.object({}),
  event: SummaryFrameSchema,
});

export const getBotDetailRpc = defineRpc({
  name: "bots.detail",
  input: z.object({ botId: z.string().min(1) }),
  output: BotDetailFrameSchema,
});

export const subscribeBotDetailSub = defineSubscription({
  name: "bots.detail.stream",
  input: z.object({ botId: z.string().min(1).nullable() }),
  event: BotDetailFrameSchema,
});

export const listProvidersRpc = defineRpc({
  name: "bots.providers",
  input: z.object({}),
  output: z.object({
    providers: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        models: z.array(z.object({ id: z.string(), label: z.string(), isDefault: z.boolean().optional() })),
      }),
    ),
  }),
});

// ------------------------------------------------------------------ bots

export const createBotRpc = defineRpc({
  name: "bots.create",
  input: z.object({
    handle: HandleSchema,
    name: z.string().trim().min(1).max(64),
    role: z.string().max(8000).default(""),
    color: z.string().optional(),
    provider: z.string().optional(),
    model: z.string().optional(),
    modeId: z.string().optional(),
    customCwd: z.string().nullable().optional(),
  }),
  output: z.object({ bot: BotSchema }),
});

export const updateBotRpc = defineRpc({
  name: "bots.update",
  input: z.object({
    botId: z.string().min(1),
    name: z.string().trim().min(1).max(64).optional(),
    role: z.string().max(8000).optional(),
    color: z.string().optional(),
    provider: z.string().nullable().optional(),
    model: z.string().nullable().optional(),
    modeId: z.string().nullable().optional(),
    customCwd: z.string().nullable().optional(),
    archived: z.boolean().optional(),
  }),
  output: z.object({ bot: BotSchema }),
});

export const openBotChatRpc = defineRpc({
  name: "bots.open-chat",
  input: z.object({ botId: z.string().min(1), forceNew: z.boolean().optional() }),
  output: z.object({ agentId: z.string(), bot: BotSchema }),
});

export const interruptBotTurnRpc = defineRpc({
  name: "bots.interrupt-turn",
  input: z.object({ botId: z.string().min(1) }),
  output: z.object({ interrupted: z.boolean(), detail: z.string() }),
});

export const restartBotSessionRpc = defineRpc({
  name: "bots.restart-session",
  input: z.object({ botId: z.string().min(1) }),
  output: z.object({ restarted: z.boolean(), detail: z.string(), agentId: z.string().nullable() }),
});

export const resetBotSessionRpc = defineRpc({
  name: "bots.reset-session",
  input: z.object({
    botId: z.string().min(1),
    openImmediately: z.boolean().optional(),
  }),
  output: z.object({
    agentId: z.string().nullable(),
    archivedAgentId: z.string().nullable(),
    bot: BotSchema,
    detail: z.string(),
  }),
});

export const approveBotPermissionRpc = defineRpc({
  name: "bots.approve-permission",
  input: z.object({
    botId: z.string().min(1),
    decision: z.enum(["allow", "deny"]),
    message: z.string().optional(),
  }),
  output: z.object({ ok: z.boolean(), detail: z.string() }),
});

// ------------------------------------------------------------------ channels

export const createChannelRpc = defineRpc({
  name: "channels.create",
  input: z.object({
    name: ChannelNameSchema,
    description: z.string().max(500).default(""),
    projectPath: z.string().nullable().optional(),
    memberBotIds: z.array(z.string()).default([]),
  }),
  output: z.object({ channel: ChannelSchema }),
});

export const updateChannelRpc = defineRpc({
  name: "channels.update",
  input: z.object({
    channelId: z.string().min(1),
    name: ChannelNameSchema.optional(),
    description: z.string().max(500).optional(),
    projectPath: z.string().nullable().optional(),
    memberBotIds: z.array(z.string()).optional(),
    archived: z.boolean().optional(),
  }),
  output: z.object({ channel: ChannelSchema }),
});

export const listChannelMessagesRpc = defineRpc({
  name: "channels.messages",
  input: z.object({
    channelId: z.string().min(1),
    limit: z.number().int().min(1).max(200).optional(),
    beforeVersion: z.number().int().min(1).optional(),
  }),
  output: z.object({
    serverSeq: z.number().int().min(0),
    messages: z.array(ChannelMessageSchema),
    hasMore: z.boolean().default(false),
  }),
});

export const subscribeChannelSub = defineSubscription({
  name: "channels.stream",
  input: z.object({ channelId: z.string().min(1).nullable() }),
  event: ChannelUpdateFrameSchema,
});

export const postChannelMessageRpc = defineRpc({
  name: "channels.post",
  input: z.object({
    channelId: z.string().min(1),
    text: z.string().max(20000),
    replyToId: z.string().nullable().optional(),
    attachments: z.array(MessageAttachmentSchema).optional(),
  }),
  output: z.object({
    message: ChannelMessageSchema,
    wokenBotIds: z.array(z.string()),
  }),
});

export const markChannelReadRpc = defineRpc({
  name: "channels.mark-read",
  input: z.object({ channelId: z.string().min(1) }),
  output: z.object({ channel: ChannelSchema }),
});

export const markChannelUnreadRpc = defineRpc({
  name: "channels.mark-unread",
  input: z.object({
    channelId: z.string().min(1),
    beforeVersion: z.number().int().min(1),
  }),
  output: z.object({ channel: ChannelSchema }),
});

export const editChannelMessageRpc = defineRpc({
  name: "channels.edit-message",
  input: z.object({
    channelId: z.string().min(1),
    messageId: z.string().min(1),
    text: z.string().trim().min(1).max(20000),
  }),
  output: z.object({ message: ChannelMessageSchema }),
});

export const deleteChannelMessageRpc = defineRpc({
  name: "channels.delete-message",
  input: z.object({
    channelId: z.string().min(1),
    messageId: z.string().min(1),
  }),
  output: z.object({ message: ChannelMessageSchema }),
});

export const reactChannelMessageRpc = defineRpc({
  name: "channels.react",
  input: z.object({
    channelId: z.string().min(1),
    messageId: z.string().min(1),
    emoji: z.string().min(1).max(16),
  }),
  output: z.object({ message: ChannelMessageSchema }),
});

export const searchMessagesRpc = defineRpc({
  name: "channels.search",
  input: z.object({
    query: z.string().trim().min(1).max(200),
    channelId: z.string().nullable().optional(),
    limit: z.number().int().min(1).max(50).default(20),
  }),
  output: z.object({ hits: z.array(SearchHitSchema) }),
});

export const uploadChannelAttachmentRpc = defineRpc({
  name: "channels.upload-attachment",
  input: z.object({
    channelId: z.string().min(1),
    name: z.string().min(1).max(200),
    mimeType: z.string().default("application/octet-stream"),
    base64: z.string().min(1),
  }),
  output: z.object({ attachment: MessageAttachmentSchema }),
});

// ------------------------------------------------------------------ tasks

export const createTaskRpc = defineRpc({
  name: "tasks.create",
  input: z.object({
    title: z.string().trim().min(1).max(300),
    description: z.string().max(10_000).default(""),
    status: TaskStatusSchema.default("todo"),
    assigneeId: z.string().nullable().optional(),
    channelId: z.string().nullable().optional(),
    sourceChannelId: z.string().nullable().optional(),
    sourceMessageId: z.string().nullable().optional(),
    sourcePreview: z.string().nullable().optional(),
  }),
  output: z.object({ task: TaskSchema }),
});

export const updateTaskRpc = defineRpc({
  name: "tasks.update",
  input: z.object({
    taskId: z.string().min(1),
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(10_000).optional(),
    status: TaskStatusSchema.optional(),
    assigneeId: z.string().nullable().optional(),
    channelId: z.string().nullable().optional(),
    reason: z.string().trim().max(500).optional(),
  }),
  output: z.object({ task: TaskSchema }),
});

export const addTaskCommentRpc = defineRpc({
  name: "tasks.comment",
  input: z.object({
    taskId: z.string().min(1),
    text: z.string().trim().min(1).max(10_000),
  }),
  output: z.object({ task: TaskSchema }),
});

export const deleteTaskRpc = defineRpc({
  name: "tasks.delete",
  input: z.object({ taskId: z.string().min(1) }),
  output: z.object({ deleted: z.boolean() }),
});

// ------------------------------------------------------------------ proc jobs

export const startProcJobRpc = defineRpc({
  name: "proc.start",
  input: z.object({
    botId: z.string().min(1),
    name: ProcNameSchema.optional(),
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    cwd: z.string().optional(),
    restart: ProcRestartPolicySchema.optional(),
    channelId: z.string().nullable().optional(),
  }),
  output: z.object({ job: ProcJobSchema }),
});

export const stopProcJobRpc = defineRpc({
  name: "proc.stop",
  input: z.object({
    botId: z.string().min(1),
    name: z.string().min(1),
    force: z.boolean().optional(),
  }),
  output: z.object({ job: ProcJobSchema }),
});

export const readProcLogsRpc = defineRpc({
  name: "proc.logs",
  input: z.object({
    botId: z.string().min(1),
    name: z.string().min(1),
    tail: z.number().int().min(1).max(2000).default(100),
  }),
  output: z.object({ lines: z.string(), totalBytes: z.number().int().min(0) }),
});

// ------------------------------------------------------------------ reminders

export const createReminderRpc = defineRpc({
  name: "reminders.create",
  input: z.object({
    botId: z.string().min(1),
    title: z.string().trim().min(1).max(500),
    prompt: z.string().max(10000).default(""),
    schedule: ReminderScheduleSchema,
    targetChannelId: z.string().nullable().optional(),
  }),
  output: z.object({ reminder: ReminderSchema }),
});

export const cancelReminderRpc = defineRpc({
  name: "reminders.cancel",
  input: z.object({ botId: z.string().min(1), reminderId: z.string().min(1) }),
  output: z.object({ reminder: ReminderSchema }),
});

export const toggleReminderRpc = defineRpc({
  name: "reminders.toggle",
  input: z.object({ botId: z.string().min(1), reminderId: z.string().min(1), paused: z.boolean() }),
  output: z.object({ reminder: ReminderSchema }),
});

// ------------------------------------------------------------------ memory

export const readMemoryRpc = defineRpc({
  name: "memory.read",
  input: z.object({ botId: z.string().min(1) }),
  output: z.object({
    text: z.string(),
    updatedAt: z.string().nullable(),
    todayLog: z.string(),
  }),
});

export const writeMemoryRpc = defineRpc({
  name: "memory.write",
  input: z.object({ botId: z.string().min(1), text: z.string().max(200_000) }),
  output: z.object({ ok: z.boolean() }),
});
