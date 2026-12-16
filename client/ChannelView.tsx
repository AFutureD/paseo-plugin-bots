import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView as RNScrollView,
} from "react-native";
import {
  approveBotPermissionRpc,
  createTaskRpc,
  deleteChannelMessageRpc,
  editChannelMessageRpc,
  interruptBotTurnRpc,
  listChannelMessagesRpc,
  markChannelReadRpc,
  markChannelUnreadRpc,
  postChannelMessageRpc,
  reactChannelMessageRpc,
  searchMessagesRpc,
  updateChannelRpc,
  uploadChannelAttachmentRpc,
} from "../shared/contracts";
import type {
  Bot,
  BotDiagnostic,
  Channel,
  ChannelMessage,
  MessageAttachment,
  SearchHit,
  Task,
  TaskStatus,
} from "../shared/types";
import { ChannelComposer } from "./ChannelComposer";
import { ChannelMessageBody } from "./ChannelMessageBody";
import { formatBytes, statusColor, statusLabel, useChannelMessages } from "./state";
import { isDesktopWebPlatform, pickLocalFilesWeb } from "./web";

interface ChannelViewProps {
  theme: PluginTheme;
  channel: Channel;
  allChannels: readonly Channel[];
  allBots: readonly Bot[];
  diagnostics: readonly BotDiagnostic[];
  tasks?: readonly Task[];
  compact?: boolean;
  onBack?: () => void;
  onOpenBotDm: (botId: string) => void;
  onSelectChannel?: (channelId: string) => void;
  onOpenTask?: (taskId: string) => void;
  onChannelArchived?: () => void;
}

const EMOJI_PICKER_LIST = ["👍", "❤️", "👀", "✅", "🎉", "🚀", "🤔", "🔥"] as const;

const TASK_STATUS_SHORT: Record<TaskStatus, string> = {
  backlog: "待规划",
  todo: "待办",
  in_progress: "进行中",
  done: "已完成",
  closed: "已关闭",
};

function dateBucketLabel(iso: string): string {
  const dt = new Date(iso);
  const now = new Date();
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = key(now);
  const yesterday = key(new Date(now.getTime() - 86_400_000));
  const target = key(dt);
  if (target === today) return "今天";
  if (target === yesterday) return "昨天";
  return target;
}

function ToolbarActionButton({
  icon,
  active = false,
  theme,
  onPress,
}: {
  icon: string;
  active?: boolean;
  theme: PluginTheme;
  onPress: () => void;
}) {
  const [btnHover, setBtnHover] = useState(false);
  return (
    <View onPointerEnter={() => setBtnHover(true)} onPointerLeave={() => setBtnHover(false)}>
      <Pressable
        onPress={onPress}
        style={{
          width: 26,
          height: 26,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: active || btnHover ? theme.colors.surface2 : "transparent",
        }}
      >
        <Icon
          name={icon}
          size={14}
          color={active ? theme.colors.accent : btnHover ? theme.colors.foreground : theme.colors.foregroundMuted}
        />
      </Pressable>
    </View>
  );
}

export function ChannelView({
  theme,
  channel,
  allChannels,
  allBots,
  diagnostics,
  tasks = [],
  compact = false,
  onBack,
  onOpenBotDm,
  onSelectChannel,
  onOpenTask,
  onChannelArchived,
}: ChannelViewProps) {
  const toast = useToast();
  const postMessage = useRpc(postChannelMessageRpc);
  const updateChannel = useRpc(updateChannelRpc);
  const interruptTurn = useRpc(interruptBotTurnRpc);
  const approvePermission = useRpc(approveBotPermissionRpc);
  const markRead = useRpc(markChannelReadRpc);
  const markUnread = useRpc(markChannelUnreadRpc);
  const editMessage = useRpc(editChannelMessageRpc);
  const deleteMessage = useRpc(deleteChannelMessageRpc);
  const reactMessage = useRpc(reactChannelMessageRpc);
  const listMessagesPage = useRpc(listChannelMessagesRpc);
  const searchMessages = useRpc(searchMessagesRpc);
  const uploadAttachment = useRpc(uploadChannelAttachmentRpc);
  const createTask = useRpc(createTaskRpc);

  const { messages: liveMessages, refresh } = useChannelMessages(channel.id);

  // Older paginated messages prepended ahead of the live tail
  const [olderMessages, setOlderMessages] = useState<ChannelMessage[]>([]);
  const [hasMoreOlder, setHasMoreOlder] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [stagedAttachments, setStagedAttachments] = useState<MessageAttachment[]>([]);
  const [replyTo, setReplyTo] = useState<ChannelMessage | null>(null);

  // Inline message edit & hover toolbar state
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [hoveredMsgId, setHoveredMsgId] = useState<string | null>(null);
  const hoveredMsgIdRef = useRef<string | null>(null);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [emojiPickerMsgId, setEmojiPickerMsgId] = useState<string | null>(null);
  const [moreMenuMsgId, setMoreMenuMsgId] = useState<string | null>(null);
  const [readDetailMsgId, setReadDetailMsgId] = useState<string | null>(null);
  const [mobileActionMsg, setMobileActionMsg] = useState<ChannelMessage | null>(null);

  const clearHoverTimer = () => {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  };

  const enterMessageHover = (msgId: string) => {
    clearHoverTimer();
    if (hoveredMsgIdRef.current !== msgId) {
      hoveredMsgIdRef.current = msgId;
      setHoveredMsgId(msgId);
    }
  };

  const leaveMessageHover = (msgId: string) => {
    clearHoverTimer();
    hoverLeaveTimerRef.current = setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      if (hoveredMsgIdRef.current === msgId) {
        hoveredMsgIdRef.current = null;
        setHoveredMsgId(null);
      }
    }, 120);
  };

  useEffect(() => () => clearHoverTimer(), []);

  // Create-task-from-message modal state
  const [taskFromMsg, setTaskFromMsg] = useState<ChannelMessage | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskStatus, setNewTaskStatus] = useState<TaskStatus>("todo");
  const [newTaskAssignee, setNewTaskAssignee] = useState<string | null>(null);

  // Search panel state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScopeAll, setSearchScopeAll] = useState(false);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  // Settings / Members modal state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editChName, setEditChName] = useState(channel.name);
  const [editChDesc, setEditChDesc] = useState(channel.description);
  const [editChProject, setEditChProject] = useState(channel.projectPath ?? "");

  // Scroll, read-divider & auto-scroll tracking
  const scrollRef = useRef<RNScrollView | null>(null);
  const isNearBottomRef = useRef(true);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const [unreadDividerAfter, setUnreadDividerAfter] = useState<number | null>(null);
  const manualUnreadRef = useRef(false);

  const [externalInsert, setExternalInsert] = useState<{ id: number; text: string } | null>(null);
  const insertCounterRef = useRef(0);

  // Reset per-channel transient state on channel switch
  useEffect(() => {
    setOlderMessages([]);
    setHasMoreOlder(true);
    setReplyTo(null);
    setStagedAttachments([]);
    setEditingMsgId(null);
    clearHoverTimer();
    hoveredMsgIdRef.current = null;
    setHoveredMsgId(null);
    setSelectedMsgId(null);
    setEmojiPickerMsgId(null);
    setMoreMenuMsgId(null);
    setReadDetailMsgId(null);
    setMobileActionMsg(null);
    setEditChName(channel.name);
    setEditChDesc(channel.description);
    setEditChProject(channel.projectPath ?? "");
    manualUnreadRef.current = false;
    setUnreadDividerAfter(
      channel.humanLastReadVersion < channel.version ? channel.humanLastReadVersion : null,
    );
    isNearBottomRef.current = true;
    setShowJumpBottom(false);
    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: false });
    }, 60);
  }, [channel.id]);

  // Keep settings form synced when modal opens
  useEffect(() => {
    if (settingsOpen) {
      setEditChName(channel.name);
      setEditChDesc(channel.description);
      setEditChProject(channel.projectPath ?? "");
    }
  }, [settingsOpen, channel.name, channel.description, channel.projectPath]);

  // Merge older paginated messages + live tail without duplicates
  const messages = useMemo(() => {
    const byId = new Map<string, ChannelMessage>();
    for (const m of olderMessages) byId.set(m.id, m);
    for (const m of liveMessages) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) => a.version - b.version);
  }, [olderMessages, liveMessages]);

  const msgById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  const tasksBySourceMsg = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.sourceMessageId) continue;
      const list = map.get(t.sourceMessageId) ?? [];
      list.push(t);
      map.set(t.sourceMessageId, list);
    }
    return map;
  }, [tasks]);

  const channelOpenTasks = useMemo(
    () => tasks.filter((t) => t.channelId === channel.id && t.status !== "done" && t.status !== "closed"),
    [tasks, channel.id],
  );

  // Mark channel as read whenever unread messages exist while user is viewing it
  // (unless the user explicitly clicked "从此处标为未读" in this visit)
  useEffect(() => {
    if (manualUnreadRef.current) return;
    if (channel.version > channel.humanLastReadVersion) {
      void markRead({ channelId: channel.id }).catch(() => {});
    }
  }, [channel.id, channel.version, channel.humanLastReadVersion, markRead]);

  // Auto-scroll to bottom when new messages arrive if near bottom
  const latestMsgId = messages.at(-1)?.id;
  useEffect(() => {
    if (!latestMsgId) return;
    if (isNearBottomRef.current) {
      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 40);
    } else {
      setShowJumpBottom(true);
    }
  }, [latestMsgId]);

  const diagMap = useMemo(() => new Map(diagnostics.map((d) => [d.botId, d])), [diagnostics]);
  const memberBots = useMemo(
    () => allBots.filter((b) => channel.memberBotIds.includes(b.id)),
    [allBots, channel.memberBotIds],
  );

  const firstUnreadMsgId = useMemo(() => {
    if (unreadDividerAfter === null) return null;
    const found = messages.find((m) => !m.deleted && m.version > unreadDividerAfter);
    return found?.id ?? null;
  }, [messages, unreadDividerAfter]);
  const permissionBots = memberBots.filter((b) => diagMap.get(b.id)?.status === "waiting_permission");
  const stuckBots = memberBots.filter((b) => diagMap.get(b.id)?.status === "stuck");
  const workingBots = memberBots.filter((b) => {
    const d = diagMap.get(b.id);
    return d?.status === "working" && (d.activeChannelIds.includes(channel.id) || d.activeChannelIds.length === 0);
  });

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
    const distanceFromBottom = contentSize.height - (layoutMeasurement.height + contentOffset.y);
    const nearBottom = distanceFromBottom < 80;
    isNearBottomRef.current = nearBottom;
    if (nearBottom && showJumpBottom) setShowJumpBottom(false);
  };

  const jumpToBottom = () => {
    isNearBottomRef.current = true;
    setShowJumpBottom(false);
    scrollRef.current?.scrollToEnd({ animated: true });
  };

  const loadOlder = async () => {
    if (loadingOlder || messages.length === 0) return;
    const oldestVersion = messages[0]!.version;
    if (oldestVersion <= 1) {
      setHasMoreOlder(false);
      return;
    }
    setLoadingOlder(true);
    try {
      const page = await listMessagesPage({
        channelId: channel.id,
        limit: 80,
        beforeVersion: oldestVersion,
      });
      if (page.messages.length > 0) {
        setOlderMessages((prev) => [...page.messages, ...prev]);
      }
      setHasMoreOlder(page.hasMore);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingOlder(false);
    }
  };

  const handlePickFiles = async () => {
    const picked = await pickLocalFilesWeb();
    if (picked.length === 0) return;
    setUploading(true);
    try {
      for (const file of picked) {
        const res = await uploadAttachment({
          channelId: channel.id,
          name: file.name,
          mimeType: file.mimeType,
          base64: file.base64,
        });
        setStagedAttachments((prev) => [...prev, res.attachment]);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const sendMain = async (rawText: string): Promise<boolean> => {
    const text = rawText.trim();
    if ((!text && stagedAttachments.length === 0) || sending) return false;
    setSending(true);
    try {
      await postMessage({
        channelId: channel.id,
        text,
        replyToId: replyTo?.id ?? null,
        attachments: stagedAttachments,
      });
      setReplyTo(null);
      setStagedAttachments([]);
      manualUnreadRef.current = false;
      setUnreadDividerAfter(null);
      isNearBottomRef.current = true;
      void refresh();
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSending(false);
    }
  };

  const addMemberBot = async (botId: string) => {
    if (channel.memberBotIds.includes(botId)) return;
    const bot = allBots.find((b) => b.id === botId);
    try {
      await updateChannel({ channelId: channel.id, memberBotIds: [...channel.memberBotIds, botId] });
      if (bot) {
        toast.show(`已将 @${bot.handle} 加入 #${channel.name}`, { variant: "success" });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleMember = async (botId: string) => {
    const next = channel.memberBotIds.includes(botId)
      ? channel.memberBotIds.filter((id) => id !== botId)
      : [...channel.memberBotIds, botId];
    try {
      await updateChannel({ channelId: channel.id, memberBotIds: next });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const saveChannelSettings = async () => {
    try {
      await updateChannel({
        channelId: channel.id,
        name: channel.isDefault ? undefined : editChName.trim().toLowerCase(),
        description: editChDesc.trim(),
        projectPath: editChProject.trim() || null,
      });
      toast.show("已保存频道设置", { variant: "success" });
      setSettingsOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const archiveThisChannel = async () => {
    try {
      await updateChannel({ channelId: channel.id, archived: true });
      toast.show(`已归档 #${channel.name}`, { variant: "success" });
      setSettingsOpen(false);
      onChannelArchived?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const runSearch = async () => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchHits([]);
      return;
    }
    setSearching(true);
    try {
      const res = await searchMessages({
        query: q,
        channelId: searchScopeAll ? null : channel.id,
        limit: 20,
      });
      setSearchHits(res.hits);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  const requestComposerInsert = (text: string) => {
    insertCounterRef.current += 1;
    setExternalInsert({ id: insertCounterRef.current, text });
  };

  const saveInlineEdit = async (msgId: string) => {
    const next = editingText.trim();
    if (!next) return;
    try {
      await editMessage({ channelId: channel.id, messageId: msgId, text: next });
      setEditingMsgId(null);
      setEditingText("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const openCreateTaskFromMessage = (msg: ChannelMessage) => {
    const firstLine = msg.text.split("\n").find((l) => l.trim())?.trim() ?? "新任务";
    setTaskFromMsg(msg);
    setNewTaskTitle(firstLine.slice(0, 120));
    setNewTaskStatus("todo");
    setNewTaskAssignee(msg.authorKind === "bot" ? msg.authorId : null);
    setMoreMenuMsgId(null);
  };

  const submitTaskFromMessage = async () => {
    if (!taskFromMsg || !newTaskTitle.trim()) return;
    try {
      const res = await createTask({
        title: newTaskTitle.trim(),
        description: taskFromMsg.text,
        status: newTaskStatus,
        assigneeId: newTaskAssignee,
        channelId: channel.id,
        sourceChannelId: channel.id,
        sourceMessageId: taskFromMsg.id,
        sourcePreview: taskFromMsg.text.replace(/\s+/g, " ").trim().slice(0, 140),
      });
      toast.show(`已创建任务 #${res.task.number}`, { variant: "success" });
      setTaskFromMsg(null);
      setNewTaskTitle("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const renderMessage = (msg: ChannelMessage, idx: number, totalCount: number, prevMsg: ChannelMessage | undefined) => {
    const isHuman = msg.authorKind === "human";
    const isSystem = msg.authorKind === "system";
    const avatarBg = isHuman
      ? theme.colors.accent
      : isSystem
        ? theme.colors.surface2
        : msg.authorColor || theme.colors.accent;
    const initial = msg.authorName.slice(0, 1).toUpperCase();
    const quoted = msg.replyToId ? msgById.get(msg.replyToId) : null;
    const linkedTasks = tasksBySourceMsg.get(msg.id) ?? [];

    const currentDate = dateBucketLabel(msg.createdAt);
    const prevDate = prevMsg ? dateBucketLabel(prevMsg.createdAt) : null;
    const showDateDivider = currentDate !== prevDate;
    const showUnreadDivider = firstUnreadMsgId === msg.id;
    const receiptMap = new Map((msg.readBy ?? []).map((r) => [r.botId, r.readAt]));
    const readBots = isHuman ? memberBots.filter((b) => receiptMap.has(b.id)) : [];
    const unreadBots = isHuman ? memberBots.filter((b) => !receiptMap.has(b.id)) : [];
    const readDetailOpen = readDetailMsgId === msg.id;
    const isEditing = editingMsgId === msg.id;

    const emojiOpen = emojiPickerMsgId === msg.id;
    const moreOpen = moreMenuMsgId === msg.id;
    const openUpward = idx >= Math.max(1, totalCount - 2);
    const useMobileSheet = compact || !isDesktopWebPlatform();
    const toolbarVisible =
      !useMobileSheet &&
      !msg.deleted &&
      !isSystem &&
      !isEditing &&
      (hoveredMsgId === msg.id || selectedMsgId === msg.id || emojiOpen || moreOpen);

    return (
      <View key={msg.id} style={{ position: "relative", zIndex: emojiOpen || moreOpen ? 30 : toolbarVisible ? 15 : 1 }}>
        {showDateDivider ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 8 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: theme.colors.border }} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              {currentDate}
            </Text>
            <View style={{ flex: 1, height: 1, backgroundColor: theme.colors.border }} />
          </View>
        ) : null}

        {showUnreadDivider ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 6 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: theme.colors.accent }} />
            <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "700" }}>
              以下为新消息
            </Text>
            {manualUnreadRef.current ? (
              <Pressable
                onPress={() => {
                  manualUnreadRef.current = false;
                  setUnreadDividerAfter(null);
                  void markRead({ channelId: channel.id }).catch(() => {});
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>标为已读</Text>
              </Pressable>
            ) : null}
            <View style={{ flex: 1, height: 1, backgroundColor: theme.colors.accent }} />
          </View>
        ) : null}

        <View
          onPointerEnter={() => enterMessageHover(msg.id)}
          onPointerLeave={() => leaveMessageHover(msg.id)}
          onPointerDown={() => {
            if (emojiPickerMsgId && emojiPickerMsgId !== msg.id) setEmojiPickerMsgId(null);
            if (moreMenuMsgId && moreMenuMsgId !== msg.id) setMoreMenuMsgId(null);
            if (selectedMsgId && selectedMsgId !== msg.id) setSelectedMsgId(null);
          }}
          style={{
            position: "relative",
            flexDirection: "row",
            gap: 10,
            paddingVertical: 8,
            paddingHorizontal: 14,
            borderRadius: 8,
            backgroundColor: isSystem
              ? theme.colors.surface1
              : toolbarVisible
                ? theme.colors.surface1
                : "transparent",
          }}
        >
          <Pressable
            onPress={() => {
              if (msg.authorKind === "bot") onOpenBotDm(msg.authorId);
            }}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              backgroundColor: avatarBg,
              alignItems: "center",
              justifyContent: "center",
              marginTop: 2,
            }}
          >
            <Text style={{ color: "#fff", fontWeight: "700", fontSize: 13 }}>{initial}</Text>
          </Pressable>

          <View style={{ flex: 1, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
                {msg.authorName}
              </Text>
              {msg.authorHandle ? (
                <Pressable onPress={() => requestComposerInsert(`@${msg.authorHandle} `)}>
                  <Text style={{ color: theme.colors.accent, fontSize: 12 }}>@{msg.authorHandle}</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  if (useMobileSheet && !msg.deleted && !isSystem) {
                    setMobileActionMsg(msg);
                  }
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </Text>
              </Pressable>
              {useMobileSheet && !msg.deleted && !isSystem ? (
                <Pressable
                  onPress={() => setMobileActionMsg(msg)}
                  hitSlop={10}
                  style={{ paddingHorizontal: 5, paddingVertical: 2 }}
                >
                  <Icon name="MoreHorizontal" size={14} color={theme.colors.foregroundMuted} />
                </Pressable>
              ) : null}
              {msg.editedAt && !msg.deleted ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>(已编辑)</Text>
              ) : null}

              {/* Per-message Bot Read Receipt (icon-only, click to inspect who read/missed) */}
              {isHuman && !msg.deleted && memberBots.length > 0 ? (() => {
                const allRead = unreadBots.length === 0;
                const noneRead = readBots.length === 0;
                const anyUnreadProblem = unreadBots.some((b) => {
                  const st = diagMap.get(b.id)?.status;
                  return st === "stuck" || st === "error" || st === "crash_loop" || st === "waiting_permission";
                });
                const toneColor = allRead
                  ? theme.colors.statusSuccess
                  : anyUnreadProblem
                    ? theme.colors.statusWarning
                    : noneRead
                      ? theme.colors.foregroundMuted
                      : theme.colors.accent;
                return (
                  <Pressable
                    onPress={() => setReadDetailMsgId((cur) => (cur === msg.id ? null : msg.id))}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 3,
                      paddingHorizontal: 5,
                      paddingVertical: 2,
                      borderRadius: 10,
                      backgroundColor: readDetailOpen ? theme.colors.surface2 : "transparent",
                    }}
                  >
                    <Icon
                      name={allRead ? "CheckCheck" : noneRead ? "Clock" : "Check"}
                      size={13}
                      color={toneColor}
                    />
                    {readBots.length > 0 ? (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                        {readBots.slice(0, 4).map((b) => (
                          <View
                            key={b.id}
                            style={{
                              width: 13,
                              height: 13,
                              borderRadius: 7,
                              backgroundColor: b.color,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ color: "#fff", fontSize: 8, fontWeight: "700" }}>
                              {b.name.slice(0, 1).toUpperCase()}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </Pressable>
                );
              })() : null}
            </View>

            {/* Quoted reply preview */}
            {quoted && !msg.deleted ? (
              <View
                style={{
                  borderLeftWidth: 2,
                  borderLeftColor: theme.colors.accent,
                  paddingLeft: 8,
                  paddingVertical: 2,
                  backgroundColor: theme.colors.surface2,
                  borderRadius: 4,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
                  回复 {quoted.authorHandle ? `@${quoted.authorHandle}` : quoted.authorName}:{" "}
                  {quoted.deleted ? "(消息已删除)" : quoted.text}
                </Text>
              </View>
            ) : null}

            {/* Body or inline editor */}
            {msg.deleted ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontStyle: "italic" }}>
                该消息已撤回
              </Text>
            ) : isEditing ? (
              <View style={{ gap: 6 }}>
                <TextInput
                  multiline
                  value={editingText}
                  onChangeText={setEditingText}
                  style={{
                    minHeight: 54,
                    color: theme.colors.foreground,
                    backgroundColor: theme.colors.surface0,
                    borderWidth: 1,
                    borderColor: theme.colors.accent,
                    borderRadius: 8,
                    padding: 8,
                    fontSize: 13,
                  }}
                />
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <Pressable
                    onPress={() => void saveInlineEdit(msg.id)}
                    style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.accent }}
                  >
                    <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>保存</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setEditingMsgId(null)}
                    style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
                  >
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>取消</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <ChannelMessageBody
                text={msg.text}
                channelId={channel.id}
                messageId={msg.id}
                authorHandle={msg.authorHandle}
                authorKind={msg.authorKind}
                theme={theme}
                compact={compact}
                onSendActionReply={async (replyText, replyToId) => {
                  await postMessage({
                    channelId: channel.id,
                    text: replyText,
                    replyToId,
                  });
                  isNearBottomRef.current = true;
                  setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 40);
                }}
              />
            )}

            {/* Attachments */}
            {!msg.deleted && msg.attachments.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                {msg.attachments.map((att) => (
                  <Pressable
                    key={att.id}
                    onPress={() =>
                      void copyText(att.path)
                        .then(() => toast.show("已复制附件路径", { variant: "info" }))
                        .catch(() => {})
                    }
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Icon
                      name={att.mimeType.startsWith("image/") ? "Image" : "FileText"}
                      size={13}
                      color={theme.colors.accent}
                    />
                    <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>{att.name}</Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                      {formatBytes(att.sizeBytes)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {/* Tasks created from this message (Raft task ref chips!) */}
            {!msg.deleted && linkedTasks.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                {linkedTasks.map((t) => (
                  <Pressable
                    key={t.id}
                    onPress={() => onOpenTask?.(t.id)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 6,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Icon name="CheckSquare" size={11} color={theme.colors.accent} />
                    <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                      #{t.number} {t.title}
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                      · {TASK_STATUS_SHORT[t.status]}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {/* Reaction pills (only shown when reactions actually exist!) */}
            {!msg.deleted && msg.reactions.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5, marginTop: 2 }}>
                {msg.reactions.map((r) => {
                  const mine = r.actorIds.includes("human");
                  return (
                    <Pressable
                      key={r.emoji}
                      onPress={() =>
                        void reactMessage({ channelId: channel.id, messageId: msg.id, emoji: r.emoji }).catch(() => {})
                      }
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingHorizontal: 7,
                        paddingVertical: 2,
                        borderRadius: 12,
                        backgroundColor: mine ? theme.colors.surface2 : theme.colors.surface1,
                        borderWidth: 1,
                        borderColor: mine ? theme.colors.accent : theme.colors.border,
                      }}
                    >
                      <Text style={{ fontSize: 12 }}>{r.emoji}</Text>
                      <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>{r.actorIds.length}</Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  onPress={() => setEmojiPickerMsgId((cur) => (cur === msg.id ? null : msg.id))}
                  style={{
                    width: 24,
                    height: 22,
                    borderRadius: 11,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Icon name="SmilePlus" size={12} color={theme.colors.foregroundMuted} />
                </Pressable>
              </View>
            ) : null}

            {/* Expandable Per-Message Read/Unread Breakdown */}
            {isHuman && !msg.deleted && readDetailOpen && memberBots.length > 0 ? (
              <View
                style={{
                  marginTop: 4,
                  padding: 8,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  gap: 6,
                }}
              >
                {readBots.length > 0 ? (
                  <View style={{ gap: 4 }}>
                    <Text style={{ color: theme.colors.statusSuccess, fontSize: 10, fontWeight: "700" }}>
                      已读 ({readBots.length})
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      {readBots.map((b) => {
                        const at = receiptMap.get(b.id);
                        const timeStr = at
                          ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                          : "";
                        return (
                          <Pressable
                            key={b.id}
                            onPress={() => onOpenBotDm(b.id)}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 4,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 6,
                              backgroundColor: theme.colors.surface1,
                            }}
                          >
                            <View
                              style={{
                                width: 13,
                                height: 13,
                                borderRadius: 7,
                                backgroundColor: b.color,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Text style={{ color: "#fff", fontSize: 8, fontWeight: "700" }}>
                                {b.name.slice(0, 1).toUpperCase()}
                              </Text>
                            </View>
                            <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>@{b.handle}</Text>
                            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{timeStr}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                {unreadBots.length > 0 ? (
                  <View style={{ gap: 4 }}>
                    <Text style={{ color: theme.colors.statusWarning, fontSize: 10, fontWeight: "700" }}>
                      尚未读取 ({unreadBots.length})
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      {unreadBots.map((b) => {
                        const diag = diagMap.get(b.id);
                        return (
                          <Pressable
                            key={b.id}
                            onPress={() => onOpenBotDm(b.id)}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 5,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 6,
                              backgroundColor: theme.colors.surface1,
                              borderWidth: 1,
                              borderColor: theme.colors.border,
                            }}
                          >
                            <View
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: 3,
                                backgroundColor: statusColor(diag?.status, theme),
                              }}
                            />
                            <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>@{b.handle}</Text>
                            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                              {statusLabel(diag?.status)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          {/* Floating Raft-style Hover Toolbar (rendered after content so always on top & clickable) */}
          {toolbarVisible ? (
            <View
              onPointerEnter={() => enterMessageHover(msg.id)}
              onPointerLeave={() => leaveMessageHover(msg.id)}
              style={{
                position: "absolute",
                top: 4,
                right: 12,
                zIndex: 40,
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
                paddingHorizontal: 4,
                paddingVertical: 3,
                borderRadius: 8,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <ToolbarActionButton
                icon="SmilePlus"
                active={emojiOpen}
                theme={theme}
                onPress={() => {
                  setMoreMenuMsgId(null);
                  setEmojiPickerMsgId((cur) => (cur === msg.id ? null : msg.id));
                }}
              />
              <ToolbarActionButton
                icon="CornerUpLeft"
                theme={theme}
                onPress={() => {
                  setEmojiPickerMsgId(null);
                  setMoreMenuMsgId(null);
                  setReplyTo(msg);
                }}
              />
              <ToolbarActionButton
                icon="Copy"
                theme={theme}
                onPress={() => {
                  setEmojiPickerMsgId(null);
                  setMoreMenuMsgId(null);
                  void copyText(msg.text)
                    .then(() => toast.show("已复制消息", { variant: "success" }))
                    .catch(() => {});
                }}
              />
              <ToolbarActionButton
                icon="MoreHorizontal"
                active={moreOpen}
                theme={theme}
                onPress={() => {
                  setEmojiPickerMsgId(null);
                  setMoreMenuMsgId((cur) => (cur === msg.id ? null : msg.id));
                }}
              />
            </View>
          ) : null}

          {/* Floating Emoji Picker Popover (opens upward near bottom of channel so never clipped) */}
          {emojiOpen ? (
            <View
              onPointerEnter={() => enterMessageHover(msg.id)}
              onPointerLeave={() => leaveMessageHover(msg.id)}
              style={{
                position: "absolute",
                ...(openUpward ? { bottom: 36 } : { top: 38 }),
                right: 12,
                zIndex: 50,
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
                paddingHorizontal: 6,
                paddingVertical: 4,
                borderRadius: 10,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              {EMOJI_PICKER_LIST.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => {
                    setEmojiPickerMsgId(null);
                    setSelectedMsgId(null);
                    void reactMessage({ channelId: channel.id, messageId: msg.id, emoji }).catch(() => {});
                  }}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 6,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 15 }}>{emoji}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {/* Floating More Actions Menu */}
          {moreOpen ? (
            <View
              onPointerEnter={() => enterMessageHover(msg.id)}
              onPointerLeave={() => leaveMessageHover(msg.id)}
              style={{
                position: "absolute",
                ...(openUpward ? { bottom: 36 } : { top: 38 }),
                right: 12,
                zIndex: 50,
                minWidth: 148,
                padding: 4,
                borderRadius: 8,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
                gap: 2,
              }}
            >
              <Pressable
                onPress={() => openCreateTaskFromMessage(msg)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 9,
                  paddingVertical: 7,
                  borderRadius: 6,
                }}
              >
                <Icon name="CheckSquare" size={13} color={theme.colors.accent} />
                <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>从消息创建任务</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMoreMenuMsgId(null);
                  manualUnreadRef.current = true;
                  setUnreadDividerAfter(Math.max(0, msg.version - 1));
                  void markUnread({ channelId: channel.id, beforeVersion: msg.version })
                    .then(() => toast.show("已从此处标为未读", { variant: "info" }))
                    .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 9,
                  paddingVertical: 7,
                  borderRadius: 6,
                }}
              >
                <Icon name="Mail" size={13} color={theme.colors.foregroundMuted} />
                <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>从此处标为未读</Text>
              </Pressable>
              {isHuman ? (
                <>
                  <Pressable
                    onPress={() => {
                      setMoreMenuMsgId(null);
                      setEditingMsgId(msg.id);
                      setEditingText(msg.text);
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingHorizontal: 9,
                      paddingVertical: 7,
                      borderRadius: 6,
                    }}
                  >
                    <Icon name="Pencil" size={13} color={theme.colors.foregroundMuted} />
                    <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>编辑消息</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setMoreMenuMsgId(null);
                      void deleteMessage({ channelId: channel.id, messageId: msg.id }).catch((err) =>
                        toast.error(err instanceof Error ? err.message : String(err)),
                      );
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingHorizontal: 9,
                      paddingVertical: 7,
                      borderRadius: 6,
                    }}
                  >
                    <Icon name="Trash2" size={13} color={theme.colors.statusDanger} />
                    <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>撤回消息</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
    >
      {/* Header */}
      <View
        style={{
          paddingHorizontal: compact ? 10 : 16,
          paddingVertical: compact ? 8 : 10,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
          {onBack ? (
            <Pressable
              onPress={onBack}
              hitSlop={8}
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="ChevronLeft" size={18} color={theme.colors.foreground} />
            </Pressable>
          ) : null}
          <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <Icon name="Hash" size={15} color={theme.colors.foreground} />
              <Text
                style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 15, flexShrink: 1 }}
                numberOfLines={1}
              >
                {channel.name}
              </Text>
              {!compact && channel.projectPath ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 6,
                    paddingVertical: 2,
                    borderRadius: 4,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <Icon name="Folder" size={11} color={theme.colors.accent} />
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }} numberOfLines={1}>
                    {channel.projectPath.split("/").pop() || channel.projectPath}
                  </Text>
                </View>
              ) : null}
            </View>
            {!compact && channel.description ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                {channel.description}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {channelOpenTasks.length > 0 && onOpenTask ? (
            <Pressable
              onPress={() => onOpenTask(channelOpenTasks[0]!.id)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: compact ? 8 : 9,
                paddingVertical: 6,
                borderRadius: 7,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Icon name="CheckSquare" size={13} color={theme.colors.accent} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                {compact ? channelOpenTasks.length : `${channelOpenTasks.length} 任务`}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setSearchOpen((v) => !v)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderRadius: 7,
              backgroundColor: searchOpen ? theme.colors.accent : theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Icon
              name="Search"
              size={14}
              color={searchOpen ? theme.colors.accentForeground : theme.colors.foreground}
            />
          </Pressable>

          <Pressable
            onPress={() => setSettingsOpen(true)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: compact ? 8 : 10,
              paddingVertical: 6,
              borderRadius: 7,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Icon name="Users" size={14} color={theme.colors.foreground} />
            <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
              {compact ? memberBots.length : `${memberBots.length} bots`}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Inline Search Panel */}
      {searchOpen ? (
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            gap: 8,
            maxHeight: 280,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <TextInput
              placeholder="搜索历史消息关键词…"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={() => void runSearch()}
              style={{
                flex: 1,
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                fontSize: 12,
              }}
            />
            <Pressable
              onPress={() => setSearchScopeAll((v) => !v)}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: searchScopeAll ? theme.colors.accent : theme.colors.surface2,
              }}
            >
              <Text
                style={{
                  color: searchScopeAll ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                  fontSize: 11,
                }}
              >
                {searchScopeAll ? "全部频道" : "当前频道"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void runSearch()}
              style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: theme.colors.accent }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>
                {searching ? "搜索中…" : "搜索"}
              </Text>
            </Pressable>
          </View>

          {searchHits.length > 0 ? (
            <ScrollView style={{ maxHeight: 200 }} contentContainerStyle={{ gap: 6 }}>
              {searchHits.map((hit) => (
                <Pressable
                  key={`${hit.channelId}-${hit.message.id}`}
                  onPress={() => {
                    if (hit.channelId !== channel.id && onSelectChannel) {
                      onSelectChannel(hit.channelId);
                    }
                    setSearchOpen(false);
                  }}
                  style={{
                    padding: 8,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface0,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    gap: 2,
                  }}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                    #{hit.channelName} · {hit.message.authorName} ·{" "}
                    {new Date(hit.message.createdAt).toLocaleString()}
                  </Text>
                  <Text style={{ color: theme.colors.foreground, fontSize: 12 }} numberOfLines={2}>
                    {hit.message.text}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : searchQuery.trim() && !searching ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              未找到匹配消息，换个关键词试试。
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Permission Approval Banner (directly actionable inside channel!) */}
      {permissionBots.map((bot) => {
        const diag = diagMap.get(bot.id);
        return (
          <View
            key={`perm-${bot.id}`}
            style={{
              paddingHorizontal: 14,
              paddingVertical: 9,
              backgroundColor: theme.colors.surface2,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.accent,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
              <Icon name="ShieldAlert" size={15} color={theme.colors.accent} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12, flex: 1 }}>
                @{bot.handle} 正在等你审批权限：{diag?.pendingPermissionTitle || "需要工具执行授权"}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable
                onPress={() =>
                  void approvePermission({ botId: bot.id, decision: "allow" })
                    .then((res) => toast.show(res.detail, { variant: res.ok ? "success" : "info" }))
                    .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                }
                style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.statusSuccess }}
              >
                <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>允许</Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  void approvePermission({ botId: bot.id, decision: "deny" })
                    .then((res) => toast.show(res.detail, { variant: "info" }))
                    .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                }
                style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.statusDanger }}
              >
                <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>拒绝</Text>
              </Pressable>
              <Pressable
                onPress={() => onOpenBotDm(bot.id)}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>查看详情</Text>
              </Pressable>
            </View>
          </View>
        );
      })}

      {/* Stuck-bot rescue bar */}
      {stuckBots.map((bot) => (
        <View
          key={`stuck-${bot.id}`}
          style={{
            paddingHorizontal: 16,
            paddingVertical: 8,
            backgroundColor: theme.colors.surface2,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.statusWarning,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text style={{ color: theme.colors.statusWarning, fontSize: 12, flex: 1 }}>
            @{bot.handle} 当前轮次似乎卡住了。
          </Text>
          <Pressable
            onPress={() =>
              void interruptTurn({ botId: bot.id })
                .then((res) => toast.show(res.detail, { variant: "success" }))
                .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
            }
            style={{
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.statusWarning,
            }}
          >
            <Text style={{ color: "#111", fontSize: 12, fontWeight: "600" }}>停止当前轮</Text>
          </Pressable>
        </View>
      ))}

      {/* Live Bot Progress Bar */}
      {workingBots.length > 0 ? (
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 6,
            backgroundColor: theme.colors.surface1,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          {workingBots.map((bot) => {
            const diag = diagMap.get(bot.id);
            return (
              <Pressable
                key={bot.id}
                onPress={() => onOpenBotDm(bot.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 10,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.statusSuccess }} />
                <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                  @{bot.handle}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
                  {diag?.currentAction || "思考中…"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* Message List */}
      <View style={{ flex: 1 }}>
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 20, gap: 4 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          onScroll={handleScroll}
          scrollEventThrottle={100}
        >
          {hasMoreOlder && messages.length > 0 && messages[0]!.version > 1 ? (
            <View style={{ alignItems: "center", paddingBottom: 8 }}>
              <Pressable
                disabled={loadingOlder}
                onPress={() => void loadOlder()}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 5,
                  borderRadius: 12,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {loadingOlder ? "加载中…" : "加载更早的历史消息"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {messages.length === 0 ? (
            <View style={{ padding: 24, gap: 6 }}>
              <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 15 }}>
                欢迎来到 #{channel.name}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                发到 #{channel.name} 的消息会自动通知本频道的所有 Bot，它们会自行判断是否需要回复、点赞或保持沉默；输入 @handle 可重点点名或拉入频道外的 Bot。
              </Text>
            </View>
          ) : (
            messages.map((msg, idx) => renderMessage(msg, idx, messages.length, idx > 0 ? messages[idx - 1] : undefined))
          )}
        </ScrollView>

        {/* Jump to bottom floating pill */}
        {showJumpBottom ? (
          <View style={{ position: "absolute", bottom: 12, right: 16 }}>
            <Pressable
              onPress={jumpToBottom}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 16,
                backgroundColor: theme.colors.accent,
              }}
            >
              <Icon name="ArrowDown" size={13} color={theme.colors.accentForeground} />
              <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>
                跳到最新
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {/* Raft-style Composer */}
      <ChannelComposer
        theme={theme}
        channel={channel}
        allChannels={allChannels}
        allBots={allBots}
        diagnostics={diagnostics}
        compact={compact}
        sending={sending}
        uploading={uploading}
        replyTo={replyTo}
        attachments={stagedAttachments}
        externalInsert={externalInsert}
        onSend={sendMain}
        onAddMemberBot={addMemberBot}
        onCancelReply={() => setReplyTo(null)}
        onPickFiles={() => void handlePickFiles()}
        onRemoveAttachment={(id) => setStagedAttachments((prev) => prev.filter((a) => a.id !== id))}
      />

      {/* Create Task from Message Modal */}
      <Modal
        title="从消息创建任务"
        open={taskFromMsg !== null}
        onOpenChange={(open) => {
          if (!open) setTaskFromMsg(null);
        }}
      >
        <Modal.Content>
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>任务标题</Text>
            <TextInput
              value={newTaskTitle}
              onChangeText={setNewTaskTitle}
              placeholder="简要说明要完成的事…"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 9,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                fontSize: 13,
              }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>初始状态</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {(["backlog", "todo", "in_progress"] as const).map((st) => (
                <Pressable
                  key={st}
                  onPress={() => setNewTaskStatus(st)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: newTaskStatus === st ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color: newTaskStatus === st ? theme.colors.accentForeground : theme.colors.foreground,
                      fontSize: 11,
                      fontWeight: newTaskStatus === st ? "600" : "400",
                    }}
                  >
                    {TASK_STATUS_SHORT[st]}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>指派负责人（可选）</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Pressable
                onPress={() => setNewTaskAssignee(null)}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  borderRadius: 10,
                  backgroundColor: newTaskAssignee === null ? theme.colors.accent : theme.colors.surface2,
                }}
              >
                <Text style={{ color: newTaskAssignee === null ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 11 }}>
                  未指派
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setNewTaskAssignee("human")}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  borderRadius: 10,
                  backgroundColor: newTaskAssignee === "human" ? theme.colors.accent : theme.colors.surface2,
                }}
              >
                <Text style={{ color: newTaskAssignee === "human" ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 11 }}>
                  我 (You)
                </Text>
              </Pressable>
              {memberBots.map((b) => (
                <Pressable
                  key={b.id}
                  onPress={() => setNewTaskAssignee(b.id)}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 10,
                    backgroundColor: newTaskAssignee === b.id ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text style={{ color: newTaskAssignee === b.id ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 11 }}>
                    @{b.handle}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={() => void submitTaskFromMessage()}
              style={{ marginTop: 6, paddingVertical: 10, borderRadius: 8, backgroundColor: theme.colors.accent, alignItems: "center" }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontWeight: "600", fontSize: 13 }}>
                创建任务
              </Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>

      {/* Channel Settings & Members Modal */}
      <Modal
        title={`#${channel.name} 设置与成员`}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
      >
        <Modal.Content>
          <View style={{ gap: 10 }}>
            {!channel.isDefault ? (
              <>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>频道名称</Text>
                <TextInput
                  value={editChName}
                  onChangeText={setEditChName}
                  style={{
                    color: theme.colors.foreground,
                    backgroundColor: theme.colors.surface0,
                    padding: 9,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    fontSize: 13,
                  }}
                />
              </>
            ) : null}

            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>频道简介</Text>
            <TextInput
              value={editChDesc}
              onChangeText={setEditChDesc}
              placeholder="这个频道负责协调什么主题？"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 9,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                fontSize: 13,
              }}
            />

            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              绑定本地项目目录（可选，频道内 Bot 均可感知）
            </Text>
            <TextInput
              value={editChProject}
              onChangeText={setEditChProject}
              placeholder="例如 ~/Developer/my-app"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 9,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                fontSize: 12,
              }}
            />

            <Pressable
              onPress={() => void saveChannelSettings()}
              style={{ paddingVertical: 8, borderRadius: 6, backgroundColor: theme.colors.accent, alignItems: "center" }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>
                保存频道信息
              </Text>
            </Pressable>

            <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 4 }} />

            <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
              频道成员 Bot
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              频道内的所有 Bot 都会自动收到本频道的新消息。
            </Text>
            {allBots.map((bot) => {
              const joined = channel.memberBotIds.includes(bot.id);
              return (
                <Pressable
                  key={bot.id}
                  onPress={() => void toggleMember(bot.id)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: 10,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface2,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
                      {bot.name} (@{bot.handle})
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
                      {bot.role || "未设置角色说明"}
                    </Text>
                  </View>
                  <Text
                    style={{
                      color: joined ? theme.colors.statusSuccess : theme.colors.foregroundMuted,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {joined ? "在频道内" : "加入"}
                  </Text>
                </Pressable>
              );
            })}

            {!channel.isDefault ? (
              <Pressable
                onPress={() => void archiveThisChannel()}
                style={{
                  marginTop: 6,
                  paddingVertical: 8,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: theme.colors.statusDanger,
                  alignItems: "center",
                }}
              >
                <Text style={{ color: theme.colors.statusDanger, fontSize: 12, fontWeight: "600" }}>
                  归档此频道
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Modal.Content>
      </Modal>
      {/* Mobile Message Action Sheet */}
      <Modal
        title={mobileActionMsg ? `${mobileActionMsg.authorName} 的消息` : "消息操作"}
        open={Boolean(mobileActionMsg)}
        onOpenChange={(open) => {
          if (!open) setMobileActionMsg(null);
        }}
      >
        <Modal.Content>
          {mobileActionMsg ? (
            <View style={{ gap: 12 }}>
              {/* Quick Emoji Bar */}
              <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: 6 }}>
                {EMOJI_PICKER_LIST.map((emoji) => (
                  <Pressable
                    key={emoji}
                    onPress={() => {
                      const targetId = mobileActionMsg.id;
                      setMobileActionMsg(null);
                      void reactMessage({ channelId: channel.id, messageId: targetId, emoji }).catch(() => {});
                    }}
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      backgroundColor: theme.colors.surface2,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 18 }}>{emoji}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={{ height: 1, backgroundColor: theme.colors.border }} />

              <View style={{ gap: 6 }}>
                <Pressable
                  onPress={() => {
                    const target = mobileActionMsg;
                    setMobileActionMsg(null);
                    setReplyTo(target);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 11,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <Icon name="CornerUpLeft" size={16} color={theme.colors.foreground} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>回复消息</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const txt = mobileActionMsg.text;
                    setMobileActionMsg(null);
                    void copyText(txt)
                      .then(() => toast.show("已复制消息", { variant: "success" }))
                      .catch(() => {});
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 11,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <Icon name="Copy" size={16} color={theme.colors.foreground} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>复制文本</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const target = mobileActionMsg;
                    setMobileActionMsg(null);
                    openCreateTaskFromMessage(target);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 11,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <Icon name="CheckSquare" size={16} color={theme.colors.accent} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>从消息创建任务</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const ver = mobileActionMsg.version;
                    setMobileActionMsg(null);
                    manualUnreadRef.current = true;
                    setUnreadDividerAfter(Math.max(0, ver - 1));
                    void markUnread({ channelId: channel.id, beforeVersion: ver })
                      .then(() => toast.show("已从此处标为未读", { variant: "info" }))
                      .catch((err) => toast.error(err instanceof Error ? err.message : String(err)));
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 11,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <Icon name="Mail" size={16} color={theme.colors.foregroundMuted} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>从此处标为未读</Text>
                </Pressable>

                {mobileActionMsg.authorKind === "human" ? (
                  <>
                    <Pressable
                      onPress={() => {
                        const target = mobileActionMsg;
                        setMobileActionMsg(null);
                        setEditingMsgId(target.id);
                        setEditingText(target.text);
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 11,
                        borderRadius: 8,
                        backgroundColor: theme.colors.surface1,
                      }}
                    >
                      <Icon name="Pencil" size={16} color={theme.colors.foregroundMuted} />
                      <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>编辑消息</Text>
                    </Pressable>

                    <Pressable
                      onPress={() => {
                        const targetId = mobileActionMsg.id;
                        setMobileActionMsg(null);
                        void deleteMessage({ channelId: channel.id, messageId: targetId }).catch((err) =>
                          toast.error(err instanceof Error ? err.message : String(err)),
                        );
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 11,
                        borderRadius: 8,
                        backgroundColor: theme.colors.surface1,
                      }}
                    >
                      <Icon name="Trash2" size={16} color={theme.colors.statusDanger} />
                      <Text style={{ color: theme.colors.statusDanger, fontSize: 14 }}>撤回消息</Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>
    </KeyboardAvoidingView>
  );
}
