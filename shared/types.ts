import { z } from "zod";

export const PLUGIN_ID = "paseo-plugin-bots";
export const BOT_LABEL = "paseo-plugin-bots.bot";
export const BOT_METADATA_KEY = "paseo-plugin-bots.bot";

export const REMINDER_CARD_KIND = "raft-bots-reminder";
export const PROC_ALERT_CARD_KIND = "raft-bots-proc-alert";
export const CHANNEL_RELAY_CARD_KIND = "raft-bots-channel-relay";

export const DEFAULT_BOT_COLORS = [
  "#6366F1", // indigo
  "#10B981", // emerald
  "#F59E0B", // amber
  "#EC4899", // pink
  "#0EA5E9", // sky
  "#8B5CF6", // violet
  "#EF4444", // red
  "#14B8A6", // teal
] as const;

export const HandleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "Handle must use lowercase letters, digits, - or _");

export const ChannelNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Channel name must use lowercase letters, digits, - or _");

export const ProcNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/, "Job name must use letters, digits, - or _");

export const BotSchema = z.object({
  id: z.string().min(1),
  handle: HandleSchema,
  name: z.string().trim().min(1).max(64),
  role: z.string().max(8000).default(""),
  color: z.string().default(DEFAULT_BOT_COLORS[0]),
  provider: z.string().optional(),
  model: z.string().optional(),
  modeId: z.string().optional(),
  mainAgentId: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
  customCwd: z.string().nullable().default(null),
  sessionTurns: z.number().int().min(0).default(0),
  lastContextTokens: z.number().int().min(0).default(0),
  lastTurnEndedAt: z.string().nullable().default(null),
  dormantAt: z.string().nullable().default(null),
  constructedResets: z.number().int().min(0).default(0),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Bot = z.infer<typeof BotSchema>;

export const ChannelSchema = z.object({
  id: z.string().min(1),
  name: ChannelNameSchema,
  description: z.string().max(500).default(""),
  projectPath: z.string().nullable().default(null),
  memberBotIds: z.array(z.string()).default([]),
  version: z.number().int().min(0).default(0),
  humanLastReadVersion: z.number().int().min(0).default(0),
  botSeenVersions: z.record(z.string(), z.number().int().min(0)).default({}),
  isDefault: z.boolean().default(false),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Channel = z.infer<typeof ChannelSchema>;

export const MessageReactionSchema = z.object({
  emoji: z.string().min(1).max(16),
  actorIds: z.array(z.string()).default([]),
});
export type MessageReaction = z.infer<typeof MessageReactionSchema>;

export const MessageAttachmentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  path: z.string().min(1),
  mimeType: z.string().default("application/octet-stream"),
  sizeBytes: z.number().int().min(0).default(0),
});
export type MessageAttachment = z.infer<typeof MessageAttachmentSchema>;

export const MessageReadReceiptSchema = z.object({
  botId: z.string().min(1),
  readAt: z.string(),
});
export type MessageReadReceipt = z.infer<typeof MessageReadReceiptSchema>;

export const ChannelMessageSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  version: z.number().int().min(0).default(0),
  authorKind: z.enum(["human", "bot", "system"]),
  authorId: z.string().min(1),
  authorName: z.string().min(1),
  authorHandle: z.string().optional(),
  authorColor: z.string().optional(),
  text: z.string(),
  mentions: z.array(z.string()).default([]),
  sourceKind: z.enum(["chat", "reminder", "proc", "relay"]).default("chat"),
  replyToId: z.string().nullable().default(null),
  reactions: z.array(MessageReactionSchema).default([]),
  attachments: z.array(MessageAttachmentSchema).default([]),
  readBy: z.array(MessageReadReceiptSchema).default([]),
  editedAt: z.string().nullable().default(null),
  deleted: z.boolean().default(false),
  createdAt: z.string(),
});
export type ChannelMessage = z.infer<typeof ChannelMessageSchema>;

export const TaskStatusSchema = z.enum(["backlog", "todo", "in_progress", "done", "closed"]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskCommentSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["comment", "event", "handoff"]).default("comment"),
  authorId: z.string().min(1),
  authorName: z.string().min(1),
  authorHandle: z.string().optional(),
  text: z.string(),
  createdAt: z.string(),
});
export type TaskComment = z.infer<typeof TaskCommentSchema>;

export const TaskSchema = z.object({
  id: z.string().min(1),
  number: z.number().int().min(1).default(1),
  title: z.string().trim().min(1).max(300),
  description: z.string().max(10_000).default(""),
  status: TaskStatusSchema.default("todo"),
  /** "human" when waiting on the user, a bot id when assigned to a bot, or null if unassigned */
  assigneeId: z.string().nullable().default(null),
  channelId: z.string().nullable().default(null),
  sourceChannelId: z.string().nullable().default(null),
  sourceMessageId: z.string().nullable().default(null),
  sourcePreview: z.string().nullable().default(null),
  createdBy: z.string().default("You"),
  revision: z.number().int().min(1).default(1),
  comments: z.array(TaskCommentSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof TaskSchema>;

export const SearchHitSchema = z.object({
  channelId: z.string(),
  channelName: z.string(),
  message: ChannelMessageSchema,
  before: z.array(ChannelMessageSchema).default([]),
  after: z.array(ChannelMessageSchema).default([]),
});
export type SearchHit = z.infer<typeof SearchHitSchema>;

export const HeldDraftSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  botId: z.string().min(1),
  text: z.string().min(1),
  baseVersion: z.number().int().min(0),
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type HeldDraft = z.infer<typeof HeldDraftSchema>;

export const ProcRestartPolicySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("no") }),
  z.object({ kind: z.literal("always") }),
  z.object({
    kind: z.literal("on-failure"),
    maxRetries: z.number().int().min(1).max(1000).optional(),
  }),
]);
export type ProcRestartPolicy = z.infer<typeof ProcRestartPolicySchema>;

export const ProcExitReasonSchema = z.enum([
  "normal",
  "error",
  "signal",
  "memory_limit",
  "user_stop",
  "bot_stop",
  "unknown",
]);
export type ProcExitReason = z.infer<typeof ProcExitReasonSchema>;

export const ProcJobSchema = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  name: ProcNameSchema,
  command: z.string().min(1),
  cwd: z.string().min(1),
  pid: z.number().int().nullable(),
  pgid: z.number().int().nullable(),
  state: z.enum(["running", "restarting", "exited"]),
  restart: ProcRestartPolicySchema,
  restartCount: z.number().int().min(0).default(0),
  nextRestartAt: z.string().nullable().default(null),
  startedAt: z.string(),
  exitedAt: z.string().nullable().default(null),
  exitCode: z.number().int().nullable().default(null),
  exitSignal: z.string().nullable().default(null),
  exitReason: ProcExitReasonSchema.nullable().default(null),
  rssBytes: z.number().int().min(0).nullable().default(null),
  memoryMaxBytes: z.number().int().min(0),
  channelId: z.string().nullable().default(null),
});
export type ProcJob = z.infer<typeof ProcJobSchema>;

export const ReminderScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), fireAt: z.string() }),
  z.object({ kind: z.literal("interval"), minutes: z.number().int().min(1).max(10080) }),
  z.object({
    kind: z.literal("daily"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    timeZone: z.string().optional(),
  }),
  z.object({
    kind: z.literal("cron"),
    expression: z.string().min(1).max(100),
    timeZone: z.string().optional(),
  }),
]);
export type ReminderSchedule = z.infer<typeof ReminderScheduleSchema>;

export const ReminderSchema = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  title: z.string().trim().min(1).max(500),
  prompt: z.string().max(10000).default(""),
  schedule: ReminderScheduleSchema,
  targetChannelId: z.string().nullable().default(null),
  status: z.enum(["scheduled", "fired", "paused", "canceled"]),
  nextFireAt: z.string().nullable().default(null),
  lastFiredAt: z.string().nullable().default(null),
  lastWokenAt: z.string().nullable().default(null),
  revision: z.number().int().min(1).default(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Reminder = z.infer<typeof ReminderSchema>;

export const InboxItemSchema = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  kind: z.enum(["mention", "channel_activity", "reminder", "proc_alert", "system"]),
  sourceKey: z.string().min(1),
  title: z.string().min(1),
  body: z.string(),
  channelId: z.string().nullable().default(null),
  messageId: z.string().nullable().default(null),
  count: z.number().int().min(1).default(1),
  unread: z.boolean().default(true),
  deliveryState: z.enum(["pending", "woken", "acked"]).default("pending"),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InboxItem = z.infer<typeof InboxItemSchema>;

export const BotActivityStatusSchema = z.enum([
  "idle",
  "working",
  "waiting_permission",
  "stuck",
  "crash_loop",
  "error",
]);
export type BotActivityStatus = z.infer<typeof BotActivityStatusSchema>;

export const BotDiagnosticSchema = z.object({
  botId: z.string().min(1),
  status: BotActivityStatusSchema,
  sessionState: z.enum(["dormant", "live", "working", "stuck"]).default("dormant"),
  activeAgentId: z.string().nullable().default(null),
  turnStartedAt: z.number().nullable().default(null),
  lastProgressAt: z.number().nullable().default(null),
  stuckSinceMs: z.number().nullable().default(null),
  stuckThresholdMs: z.number().int().min(1000).default(5 * 60_000),
  pendingPermissionId: z.string().nullable().default(null),
  pendingPermissionTitle: z.string().nullable().default(null),
  currentAction: z.string().nullable().default(null),
  consecutiveFailures: z.number().int().min(0).default(0),
  lastError: z.string().nullable().default(null),
  contextTokens: z.number().int().min(0).default(0),
  sessionTurns: z.number().int().min(0).default(0),
  constructedResets: z.number().int().min(0).default(0),
  runningJobs: z.number().int().min(0).default(0),
  unreadInbox: z.number().int().min(0).default(0),
  pendingReminders: z.number().int().min(0).default(0),
  activeChannelIds: z.array(z.string()).default([]),
});
export type BotDiagnostic = z.infer<typeof BotDiagnosticSchema>;

export const SummaryFrameSchema = z.object({
  serverSeq: z.number().int().min(0),
  bots: z.array(BotSchema),
  channels: z.array(ChannelSchema),
  diagnostics: z.array(BotDiagnosticSchema),
  tasks: z.array(TaskSchema).default([]),
});
export type SummaryFrame = z.infer<typeof SummaryFrameSchema>;

export const BotDetailFrameSchema = z.object({
  serverSeq: z.number().int().min(0),
  botId: z.string().min(1),
  diagnostic: BotDiagnosticSchema,
  jobs: z.array(ProcJobSchema),
  reminders: z.array(ReminderSchema),
  inbox: z.array(InboxItemSchema),
});
export type BotDetailFrame = z.infer<typeof BotDetailFrameSchema>;

export const ChannelUpdateFrameSchema = z.object({
  serverSeq: z.number().int().min(0),
  channelId: z.string().min(1),
  messages: z.array(ChannelMessageSchema),
});
export type ChannelUpdateFrame = z.infer<typeof ChannelUpdateFrameSchema>;

export const ReminderCardDataSchema = z.object({
  reminderId: z.string(),
  title: z.string(),
  firedAt: z.string(),
  channelName: z.string().nullable().optional(),
  status: z.enum(["fired", "woken", "failed"]),
});
export type ReminderCardData = z.infer<typeof ReminderCardDataSchema>;

export const ProcAlertCardDataSchema = z.object({
  jobName: z.string(),
  botName: z.string(),
  reason: ProcExitReasonSchema,
  detail: z.string(),
  at: z.string(),
});
export type ProcAlertCardData = z.infer<typeof ProcAlertCardDataSchema>;

export const ChannelRelayCardDataSchema = z.object({
  channelId: z.string(),
  channelName: z.string(),
  authorName: z.string(),
  preview: z.string(),
  at: z.string(),
});
export type ChannelRelayCardData = z.infer<typeof ChannelRelayCardDataSchema>;

export const PluginConfigSchema = z.object({
  stuckThresholdMinutes: z.number().int().min(1).max(120).default(5),
  procMemoryMaxMb: z.number().int().min(0).max(65536).default(4096),
  maxMentionDepth: z.number().int().min(1).max(12).default(4),
  coldWakeIdleMinutes: z.number().int().min(5).max(1440).default(60),
  coldWakeMinTurns: z.number().int().min(1).max(200).default(12),
  coldWakeMinTokens: z.number().int().min(0).max(1_000_000).default(64_000),
  idleHibernateEnabled: z.boolean().default(true),
  enableHeldDrafts: z.boolean().default(true),
});
export type PluginConfig = z.infer<typeof PluginConfigSchema>;
