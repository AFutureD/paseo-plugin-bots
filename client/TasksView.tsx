import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Markdown, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, PanResponder, Platform, Pressable, Text, View } from "react-native";
import {
  addTaskCommentRpc,
  createTaskRpc,
  deleteTaskRpc,
  postChannelMessageRpc,
  updateTaskRpc,
} from "../shared/contracts";
import type { Bot, Channel, Task, TaskStatus } from "../shared/types";

interface TasksViewProps {
  theme: PluginTheme;
  tasks: readonly Task[];
  bots: readonly Bot[];
  channels: readonly Channel[];
  compact?: boolean;
  initialTaskId?: string | null;
  onSelectChannel: (channelId: string) => void;
  onSelectBot: (botId: string) => void;
}

interface ColumnRect {
  status: TaskStatus;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DragState {
  task: Task;
  x: number;
  y: number;
  originX: number;
  originY: number;
  hoverStatus: TaskStatus | null;
}

const STATUS_COLUMNS: Array<{
  status: TaskStatus;
  label: string;
  icon: string;
  colorKey: "foregroundMuted" | "foreground" | "accent" | "statusSuccess" | "statusDanger";
}> = [
  { status: "backlog", label: "待规划", icon: "CircleDashed", colorKey: "foregroundMuted" },
  { status: "todo", label: "待办", icon: "Circle", colorKey: "foreground" },
  { status: "in_progress", label: "进行中", icon: "CircleDot", colorKey: "accent" },
  { status: "done", label: "已完成", icon: "CheckCircle2", colorKey: "statusSuccess" },
  { status: "closed", label: "已关闭", icon: "XCircle", colorKey: "statusDanger" },
];

const STATUS_LABEL_MAP: Record<TaskStatus, string> = {
  backlog: "待规划",
  todo: "待办",
  in_progress: "进行中",
  done: "已完成",
  closed: "已关闭",
};

interface DraggableBoardCardProps {
  task: Task;
  theme: PluginTheme;
  active: boolean;
  isDraggingThis: boolean;
  channelName: string | null;
  ownerBot: Bot | null;
  assigneeLabel: string;
  prevStatus: TaskStatus | null;
  nextStatus: TaskStatus | null;
  enableDrag: boolean;
  onPress: () => void;
  onQuickMove: (nextStatus: TaskStatus) => void;
  onDragStart: (task: Task, moveX: number, moveY: number) => void;
  onDragMove: (moveX: number, moveY: number) => void;
  onDragEnd: (task: Task, moveX: number, moveY: number) => void;
  onDragCancel: () => void;
}

function DraggableBoardCard({
  task,
  theme,
  active,
  isDraggingThis,
  channelName,
  ownerBot,
  assigneeLabel,
  prevStatus,
  nextStatus,
  enableDrag,
  onPress,
  onQuickMove,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
}: DraggableBoardCardProps) {
  const [hovered, setHovered] = useState(false);
  const draggingRef = useRef(false);
  const lastPointRef = useRef({ x: 0, y: 0 });
  const justDraggedUntilRef = useRef(0);
  const latestRef = useRef({
    task,
    enableDrag,
    onDragStart,
    onDragMove,
    onDragEnd,
    onDragCancel,
  });
  latestRef.current = { task, enableDrag, onDragStart, onDragMove, onDragEnd, onDragCancel };

  const resolvePoint = (
    evt: { nativeEvent?: { pageX?: number; pageY?: number } },
    gesture: { moveX: number; moveY: number; x0: number; y0: number; dx: number; dy: number },
  ) => {
    const x =
      gesture.moveX || evt.nativeEvent?.pageX || (gesture.x0 ? gesture.x0 + gesture.dx : lastPointRef.current.x);
    const y =
      gesture.moveY || evt.nativeEvent?.pageY || (gesture.y0 ? gesture.y0 + gesture.dy : lastPointRef.current.y);
    if (x || y) {
      lastPointRef.current = { x, y };
    }
    return lastPointRef.current;
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gesture) => {
        if (!latestRef.current.enableDrag) return false;
        return Math.hypot(gesture.dx, gesture.dy) > 6;
      },
      onMoveShouldSetPanResponderCapture: (_evt, gesture) => {
        if (!latestRef.current.enableDrag) return false;
        return Math.hypot(gesture.dx, gesture.dy) > 6;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt, gesture) => {
        draggingRef.current = true;
        const pt = resolvePoint(evt, gesture);
        latestRef.current.onDragStart(latestRef.current.task, pt.x, pt.y);
      },
      onPanResponderMove: (evt, gesture) => {
        const pt = resolvePoint(evt, gesture);
        if (!draggingRef.current) {
          draggingRef.current = true;
          latestRef.current.onDragStart(latestRef.current.task, pt.x, pt.y);
        }
        latestRef.current.onDragMove(pt.x, pt.y);
      },
      onPanResponderRelease: (evt, gesture) => {
        const wasDragging = draggingRef.current;
        draggingRef.current = false;
        if (wasDragging) {
          justDraggedUntilRef.current = Date.now() + 250;
          const pt = resolvePoint(evt, gesture);
          latestRef.current.onDragEnd(latestRef.current.task, pt.x, pt.y);
        }
      },
      onPanResponderTerminate: () => {
        if (draggingRef.current) {
          justDraggedUntilRef.current = Date.now() + 250;
        }
        draggingRef.current = false;
        latestRef.current.onDragCancel();
      },
    }),
  ).current;

  const waitingOnYou = task.assigneeId === "human" && task.status === "in_progress";
  const discussionCount = task.comments.filter((c) => c.kind === "comment").length;

  return (
    <View
      {...panResponder.panHandlers}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <Pressable
        onPress={() => {
          if (Date.now() < justDraggedUntilRef.current) return;
          onPress();
        }}
        style={{
          padding: 10,
          borderRadius: 8,
          backgroundColor: active ? theme.colors.surface2 : theme.colors.surface0,
          borderWidth: 1,
          borderColor: active
            ? theme.colors.accent
            : waitingOnYou
              ? theme.colors.statusWarning
              : hovered
                ? theme.colors.accent
                : theme.colors.border,
          gap: 6,
          opacity: isDraggingThis ? 0.3 : 1,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}>
            {enableDrag ? (
              <Icon
                name="GripVertical"
                size={12}
                color={hovered ? theme.colors.foreground : theme.colors.foregroundMuted}
              />
            ) : null}
            <Text
              selectable={false}
              style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "700" }}
              numberOfLines={1}
            >
              #{task.number}
              {channelName ? ` · #${channelName}` : ""}
            </Text>
          </View>
          {waitingOnYou ? (
            <View
              style={{
                paddingHorizontal: 5,
                paddingVertical: 1,
                borderRadius: 4,
                backgroundColor: theme.colors.statusWarning,
              }}
            >
              <Text selectable={false} style={{ color: "#111", fontSize: 9, fontWeight: "700" }}>
                等你处理
              </Text>
            </View>
          ) : null}
        </View>

        <Text
          selectable={false}
          style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600", lineHeight: 17 }}
          numberOfLines={2}
        >
          {task.title}
        </Text>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {ownerBot ? (
              <View
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 4,
                  backgroundColor: ownerBot.color,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text selectable={false} style={{ color: "#fff", fontSize: 9, fontWeight: "700" }}>
                  {ownerBot.name.slice(0, 1).toUpperCase()}
                </Text>
              </View>
            ) : null}
            <Text selectable={false} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {assigneeLabel}
            </Text>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {discussionCount > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <Icon name="MessageSquare" size={11} color={theme.colors.foregroundMuted} />
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{discussionCount}</Text>
              </View>
            ) : null}
            {enableDrag && hovered ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                {prevStatus ? (
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation?.();
                      onQuickMove(prevStatus);
                    }}
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 4,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: theme.colors.surface2,
                    }}
                  >
                    <Icon name="ChevronLeft" size={12} color={theme.colors.foreground} />
                  </Pressable>
                ) : null}
                {nextStatus ? (
                  <Pressable
                    onPress={(e) => {
                      e.stopPropagation?.();
                      onQuickMove(nextStatus);
                    }}
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 4,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: theme.colors.surface2,
                    }}
                  >
                    <Icon name="ChevronRight" size={12} color={theme.colors.foreground} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>
    </View>
  );
}

export function TasksView({
  theme,
  tasks,
  bots,
  channels,
  compact = false,
  initialTaskId = null,
  onSelectChannel,
  onSelectBot,
}: TasksViewProps) {
  const toast = useToast();
  const createTask = useRpc(createTaskRpc);
  const updateTask = useRpc(updateTaskRpc);
  const addComment = useRpc(addTaskCommentRpc);
  const deleteTask = useRpc(deleteTaskRpc);
  const postChannelMessage = useRpc(postChannelMessageRpc);

  const [viewMode, setViewMode] = useState<"board" | "list">(compact ? "list" : "board");
  const [scope, setScope] = useState<"all" | "mine">("all");
  const [showClosed, setShowClosed] = useState(false);
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialTaskId);

  // Optimistic moves so dragged cards snap into their target column instantaneously
  const [optimisticStatus, setOptimisticStatus] = useState<Record<string, TaskStatus>>({});

  // Drag-and-drop state & column hit-test refs
  const rootRef = useRef<View | null>(null);
  const colRefs = useRef<Partial<Record<TaskStatus, View | null>>>({});
  const colRectsRef = useRef<ColumnRect[]>([]);
  const [dragState, setDragState] = useState<DragState | null>(null);

  // Inline quick-add per Kanban column
  const [quickAddCol, setQuickAddCol] = useState<TaskStatus | null>(null);
  const [quickAddTitle, setQuickAddTitle] = useState("");

  // Create modal state
  const [newOpen, setNewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newStatus, setNewStatus] = useState<TaskStatus>("todo");
  const [newAssignee, setNewAssignee] = useState<string | null>(null);
  const [newChannelId, setNewChannelId] = useState<string | null>(channels[0]?.id ?? null);
  const [postToChannel, setPostToChannel] = useState(true);

  // Detail pane edit / handoff / comment state
  const [editingHead, setEditingHead] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [handoffTarget, setHandoffTarget] = useState<string | null | undefined>(undefined);
  const [handoffReason, setHandoffReason] = useState("");
  const [backlogPromptOpen, setBacklogPromptOpen] = useState(false);
  const [backlogReason, setBacklogReason] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [sendingComment, setSendingComment] = useState(false);

  useEffect(() => {
    if (initialTaskId) setSelectedTaskId(initialTaskId);
  }, [initialTaskId]);

  // Clear optimistic overrides once server catches up
  useEffect(() => {
    setOptimisticStatus((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const id of keys) {
        const live = tasks.find((t) => t.id === id);
        if (!live || live.status === prev[id]) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [tasks]);

  const effectiveTasks = useMemo(
    () =>
      tasks.map((t) => {
        const override = optimisticStatus[t.id];
        return override ? { ...t, status: override } : t;
      }),
    [tasks, optimisticStatus],
  );

  const botMap = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const chMap = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);

  const visibleColumns = useMemo(
    () => (showClosed ? STATUS_COLUMNS : STATUS_COLUMNS.filter((c) => c.status !== "closed")),
    [showClosed],
  );

  const selectedTask = useMemo(
    () => (selectedTaskId ? effectiveTasks.find((t) => t.id === selectedTaskId) ?? null : null),
    [effectiveTasks, selectedTaskId],
  );

  useEffect(() => {
    setEditingHead(false);
    setHandoffTarget(undefined);
    setHandoffReason("");
    setBacklogPromptOpen(false);
    setBacklogReason("");
    setCommentDraft("");
  }, [selectedTaskId]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveTasks.filter((t) => {
      if (scope === "mine" && t.assigneeId !== "human" && t.createdBy !== "You") return false;
      if (channelFilter !== "all" && t.channelId !== channelFilter) return false;
      if (assigneeFilter === "unassigned" && t.assigneeId !== null) return false;
      if (assigneeFilter !== "all" && assigneeFilter !== "unassigned" && t.assigneeId !== assigneeFilter) {
        return false;
      }
      if (q) {
        const hay = `#${t.number} ${t.title} ${t.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [effectiveTasks, scope, channelFilter, assigneeFilter, search]);

  const renderAssigneeLabel = (assigneeId: string | null) => {
    if (assigneeId === null) return "未指派";
    if (assigneeId === "human") return "我 (You)";
    const b = botMap.get(assigneeId);
    return b ? `@${b.handle}` : assigneeId;
  };

  const handleStatusChange = async (task: Task, nextStatus: TaskStatus, reason?: string) => {
    if (task.status === nextStatus) return;
    setOptimisticStatus((prev) => ({ ...prev, [task.id]: nextStatus }));
    try {
      await updateTask({ taskId: task.id, status: nextStatus, reason });
    } catch (err) {
      setOptimisticStatus((prev) => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  // Measure column screen bounds and root offset when a drag begins
  const hitTestColumn = (moveX: number, moveY: number): TaskStatus | null => {
    for (const rect of colRectsRef.current) {
      if (
        moveX >= rect.x &&
        moveX <= rect.x + rect.width &&
        moveY >= rect.y &&
        moveY <= rect.y + rect.height
      ) {
        return rect.status;
      }
    }
    // Horizontal fallback: match by X column band even if pointer drifts slightly above/below column bottom
    for (const rect of colRectsRef.current) {
      if (moveX >= rect.x && moveX <= rect.x + rect.width) {
        return rect.status;
      }
    }
    return null;
  };

  const handleDragStart = (task: Task, moveX: number, moveY: number) => {
    const measured: ColumnRect[] = [];
    colRectsRef.current = [];
    for (const col of visibleColumns) {
      const node = colRefs.current[col.status];
      node?.measureInWindow((x, y, width, height) => {
        if (width > 0 && height > 0) {
          measured.push({ status: col.status, x, y, width, height });
          colRectsRef.current = measured;
        }
      });
    }
    setDragState({
      task,
      x: moveX,
      y: moveY,
      originX: 0,
      originY: 0,
      hoverStatus: task.status,
    });
    rootRef.current?.measureInWindow((rx, ry) => {
      setDragState((prev) => (prev ? { ...prev, originX: rx, originY: ry } : prev));
    });
  };

  const handleDragMove = (moveX: number, moveY: number) => {
    const hit = hitTestColumn(moveX, moveY);
    setDragState((prev) => (prev ? { ...prev, x: moveX, y: moveY, hoverStatus: hit } : null));
  };

  const handleDragEnd = (task: Task, moveX: number, moveY: number) => {
    const targetStatus = hitTestColumn(moveX, moveY);
    setDragState(null);
    if (targetStatus && targetStatus !== task.status) {
      void handleStatusChange(task, targetStatus);
      toast.show(`#${task.number} 已移至「${STATUS_LABEL_MAP[targetStatus]}」`, { variant: "success" });
    }
  };

  const handleDragCancel = () => {
    setDragState(null);
  };

  const openCreateInStatus = (st: TaskStatus) => {
    setNewStatus(st);
    setNewTitle("");
    setNewDesc("");
    setNewAssignee(null);
    setNewChannelId(channelFilter !== "all" ? channelFilter : channels[0]?.id ?? null);
    setNewOpen(true);
  };

  const handleQuickAdd = async (status: TaskStatus) => {
    const title = quickAddTitle.trim();
    if (!title) {
      setQuickAddCol(null);
      return;
    }
    try {
      const targetCh = channelFilter !== "all" ? channelFilter : channels[0]?.id ?? null;
      const res = await createTask({
        title,
        description: "",
        status,
        assigneeId: status === "in_progress" ? "human" : null,
        channelId: targetCh,
      });
      setQuickAddTitle("");
      setQuickAddCol(null);
      setSelectedTaskId(res.task.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreate = async () => {
    if (!newTitle.trim()) return;
    try {
      let sourceMessageId: string | null = null;
      let sourceChannelId: string | null = null;
      let sourcePreview: string | null = null;

      if (postToChannel && newChannelId) {
        const assigneeHandle =
          newAssignee && newAssignee !== "human" ? botMap.get(newAssignee)?.handle : null;
        const msgBody = [
          assigneeHandle ? `@${assigneeHandle} 新任务：${newTitle.trim()}` : `📌 新任务：${newTitle.trim()}`,
          newDesc.trim() ? newDesc.trim() : "",
        ]
          .filter(Boolean)
          .join("\n\n");
        const posted = await postChannelMessage({ channelId: newChannelId, text: msgBody });
        sourceMessageId = posted.message.id;
        sourceChannelId = newChannelId;
        sourcePreview = newTitle.trim();
      }

      const res = await createTask({
        title: newTitle.trim(),
        description: newDesc.trim(),
        status: newStatus,
        assigneeId: newAssignee,
        channelId: newChannelId,
        sourceChannelId,
        sourceMessageId,
        sourcePreview,
      });
      setNewOpen(false);
      setSelectedTaskId(res.task.id);
      toast.show(`已创建任务 #${res.task.number}`, { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmHandoff = async () => {
    if (!selectedTask || handoffTarget === undefined) return;
    try {
      await updateTask({
        taskId: selectedTask.id,
        assigneeId: handoffTarget,
        reason: handoffReason.trim() || undefined,
      });
      setHandoffTarget(undefined);
      setHandoffReason("");
      toast.show("已更新负责人", { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveHead = async () => {
    if (!selectedTask || !editTitle.trim()) return;
    try {
      await updateTask({
        taskId: selectedTask.id,
        title: editTitle.trim(),
        description: editDesc.trim(),
      });
      setEditingHead(false);
      toast.show("已更新任务内容", { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendComment = async () => {
    if (!selectedTask || !commentDraft.trim() || sendingComment) return;
    setSendingComment(true);
    try {
      await addComment({ taskId: selectedTask.id, text: commentDraft.trim() });
      setCommentDraft("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSendingComment(false);
    }
  };

  const renderCardItem = (task: Task, inBoard: boolean) => {
    const ch = task.channelId ? chMap.get(task.channelId) : null;
    const ownerBot = task.assigneeId && task.assigneeId !== "human" ? botMap.get(task.assigneeId) ?? null : null;
    const colIdx = visibleColumns.findIndex((c) => c.status === task.status);
    const prevStatus = colIdx > 0 ? visibleColumns[colIdx - 1]!.status : null;
    const nextStatus = colIdx >= 0 && colIdx < visibleColumns.length - 1 ? visibleColumns[colIdx + 1]!.status : null;

    return (
      <DraggableBoardCard
        key={task.id}
        task={task}
        theme={theme}
        active={selectedTaskId === task.id}
        isDraggingThis={dragState?.task.id === task.id}
        channelName={ch?.name ?? null}
        ownerBot={ownerBot}
        assigneeLabel={renderAssigneeLabel(task.assigneeId)}
        prevStatus={prevStatus}
        nextStatus={nextStatus}
        enableDrag={inBoard}
        onPress={() => setSelectedTaskId(task.id)}
        onQuickMove={(next) => void handleStatusChange(task, next)}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      />
    );
  };

  const renderDetailPane = (task: Task) => {
    const ch = task.channelId ? chMap.get(task.channelId) : null;
    const sourceCh = task.sourceChannelId ? chMap.get(task.sourceChannelId) : null;

    return (
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
        style={{
          flex: compact ? 1 : undefined,
          width: compact ? "100%" : 390,
          borderLeftWidth: compact ? 0 : 1,
          borderLeftColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {compact ? (
              <Pressable
                onPress={() => setSelectedTaskId(null)}
                hitSlop={8}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: theme.colors.surface0,
                  marginRight: 2,
                }}
              >
                <Icon name="ChevronLeft" size={18} color={theme.colors.foreground} />
              </Pressable>
            ) : null}
            <Text style={{ color: theme.colors.accent, fontWeight: "700", fontSize: 13 }}>
              #{task.number}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              rev {task.revision} · {task.createdBy} 创建
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              onPress={() => {
                setEditTitle(task.title);
                setEditDesc(task.description);
                setEditingHead((v) => !v);
              }}
              style={{ padding: 4 }}
            >
              <Icon name="Pencil" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
            <Pressable
              onPress={() =>
                void deleteTask({ taskId: task.id })
                  .then(() => {
                    setSelectedTaskId(null);
                    toast.show(`已删除任务 #${task.number}`, { variant: "info" });
                  })
                  .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
              }
              style={{ padding: 4 }}
            >
              <Icon name="Trash2" size={14} color={theme.colors.statusDanger} />
            </Pressable>
            {!compact ? (
              <Pressable onPress={() => setSelectedTaskId(null)} style={{ padding: 4 }}>
                <Icon name="X" size={15} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 12 }}>
          {editingHead ? (
            <View style={{ gap: 8 }}>
              <TextInput
                value={editTitle}
                onChangeText={setEditTitle}
                style={{
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface0,
                  padding: 8,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: theme.colors.accent,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              />
              <TextInput
                multiline
                value={editDesc}
                onChangeText={setEditDesc}
                placeholder="补充任务说明或验收标准…"
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  minHeight: 80,
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface0,
                  padding: 8,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  fontSize: 12,
                  textAlignVertical: "top",
                }}
              />
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Pressable
                  onPress={() => void handleSaveHead()}
                  style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, backgroundColor: theme.colors.accent }}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>保存修改</Text>
                </Pressable>
                <Pressable
                  onPress={() => setEditingHead(false)}
                  style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>取消</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 15, lineHeight: 21 }}>
                {task.title}
              </Text>
              {task.description ? (
                <Markdown>{task.description}</Markdown>
              ) : (
                <Pressable
                  onPress={() => {
                    setEditTitle(task.title);
                    setEditDesc("");
                    setEditingHead(true);
                  }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>+ 添加任务说明</Text>
                </Pressable>
              )}
            </View>
          )}

          {task.sourceMessageId && sourceCh ? (
            <Pressable
              onPress={() => onSelectChannel(sourceCh.id)}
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
                来源消息 · #{sourceCh.name}（点击查看）
              </Text>
              {task.sourcePreview ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={2}>
                  {task.sourcePreview}
                </Text>
              ) : null}
            </Pressable>
          ) : ch ? (
            <Pressable onPress={() => onSelectChannel(ch.id)}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>所属频道：#{ch.name}</Text>
            </Pressable>
          ) : null}

          <View
            style={{
              padding: 10,
              borderRadius: 8,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
              gap: 10,
            }}
          >
            <View style={{ gap: 5 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>状态</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                {STATUS_COLUMNS.map((col) => {
                  const active = task.status === col.status;
                  const label = task.status === "closed" && col.status === "todo" ? "重新打开为待办" : col.label;
                  return (
                    <Pressable
                      key={col.status}
                      onPress={() => {
                        if (col.status === "backlog" && task.status !== "backlog") {
                          setBacklogPromptOpen(true);
                        } else {
                          void handleStatusChange(task, col.status);
                        }
                      }}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      }}
                    >
                      <Text
                        style={{
                          color: active ? theme.colors.accentForeground : theme.colors.foreground,
                          fontSize: 11,
                          fontWeight: active ? "600" : "400",
                        }}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {backlogPromptOpen ? (
                <View style={{ gap: 6, marginTop: 4 }}>
                  <TextInput
                    placeholder="移至待规划的原因（可选）"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    value={backlogReason}
                    onChangeText={setBacklogReason}
                    style={{
                      color: theme.colors.foreground,
                      backgroundColor: theme.colors.surface1,
                      padding: 7,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      fontSize: 11,
                    }}
                  />
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <Pressable
                      onPress={() => {
                        void handleStatusChange(task, "backlog", backlogReason.trim() || undefined);
                        setBacklogPromptOpen(false);
                        setBacklogReason("");
                      }}
                      style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.accent }}
                    >
                      <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>
                        确认移至待规划
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setBacklogPromptOpen(false)}
                      style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>取消</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>

            <View style={{ gap: 5 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                负责人（切换即交接并唤醒对应 Bot）
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                {[
                  { id: null, label: "未指派" },
                  { id: "human", label: "我 (You)" },
                  ...bots.map((b) => ({ id: b.id, label: `@${b.handle}` })),
                ].map((opt) => (
                  <Pressable
                    key={opt.id ?? "none"}
                    disabled={task.status === "done"}
                    onPress={() => setHandoffTarget(opt.id)}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 10,
                      backgroundColor: task.assigneeId === opt.id ? theme.colors.accent : theme.colors.surface2,
                      opacity: task.status === "done" ? 0.5 : 1,
                    }}
                  >
                    <Text
                      style={{
                        color: task.assigneeId === opt.id ? theme.colors.accentForeground : theme.colors.foreground,
                        fontSize: 11,
                      }}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {handoffTarget !== undefined && handoffTarget !== task.assigneeId ? (
                <View style={{ gap: 6, marginTop: 4 }}>
                  <TextInput
                    placeholder={`交接给 ${renderAssigneeLabel(handoffTarget)} 的说明（可选）`}
                    placeholderTextColor={theme.colors.foregroundMuted}
                    value={handoffReason}
                    onChangeText={setHandoffReason}
                    style={{
                      color: theme.colors.foreground,
                      backgroundColor: theme.colors.surface1,
                      padding: 7,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: theme.colors.accent,
                      fontSize: 11,
                    }}
                  />
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <Pressable
                      onPress={() => void handleConfirmHandoff()}
                      style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.accent }}
                    >
                      <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>确认交接</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setHandoffTarget(undefined)}
                      style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>取消</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700" }}>
              任务讨论与动态 ({task.comments.length})
            </Text>
            {task.comments.map((c) => {
              if (c.kind === "event") {
                return (
                  <View key={c.id} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}>
                    <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: theme.colors.foregroundMuted }} />
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flex: 1 }}>
                      {c.text} · {new Date(c.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </Text>
                  </View>
                );
              }
              if (c.kind === "handoff") {
                return (
                  <View
                    key={c.id}
                    style={{
                      padding: 8,
                      borderRadius: 6,
                      backgroundColor: theme.colors.surface0,
                      borderLeftWidth: 3,
                      borderLeftColor: theme.colors.accent,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>{c.text}</Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                      {new Date(c.createdAt).toLocaleString()}
                    </Text>
                  </View>
                );
              }
              return (
                <View
                  key={c.id}
                  style={{
                    padding: 9,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface0,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    gap: 4,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <Pressable
                      onPress={() => {
                        if (c.authorId !== "human" && botMap.has(c.authorId)) onSelectBot(c.authorId);
                      }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 12 }}>
                        {c.authorHandle ? `${c.authorName} (@${c.authorHandle})` : c.authorName}
                      </Text>
                    </Pressable>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                      {new Date(c.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </Text>
                  </View>
                  <Markdown>{c.text}</Markdown>
                </View>
              );
            })}
          </View>
        </ScrollView>

        <View
          style={{
            padding: 10,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
            flexDirection: "row",
            gap: 6,
            alignItems: "flex-end",
          }}
        >
          <TextInput
            multiline
            placeholder="在任务内补充讨论（会自动通知负责人，支持 @bot）…"
            placeholderTextColor={theme.colors.foregroundMuted}
            value={commentDraft}
            onChangeText={setCommentDraft}
            style={{
              flex: 1,
              minHeight: 36,
              maxHeight: 100,
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface1,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: theme.colors.border,
              fontSize: 12,
            }}
          />
          <Pressable
            disabled={!commentDraft.trim() || sendingComment}
            onPress={() => void handleSendComment()}
            style={{
              width: compact ? 36 : 32,
              height: compact ? 36 : 32,
              borderRadius: 8,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: commentDraft.trim() ? theme.colors.accent : theme.colors.surface2,
            }}
          >
            <Icon
              name="ArrowUp"
              size={15}
              color={commentDraft.trim() ? theme.colors.accentForeground : theme.colors.foregroundMuted}
            />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    );
  };

  const showMainPane = !compact || !selectedTask;

  return (
    <View
      ref={rootRef}
      style={{ flex: 1, flexDirection: "row", backgroundColor: theme.colors.surface0, position: "relative" }}
    >
      {showMainPane ? (
        <View style={{ flex: 1 }}>
          {/* Top Header */}
          <View
            style={{
              paddingHorizontal: 16,
              paddingVertical: 10,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name="CheckSquare" size={16} color={theme.colors.accent} />
              <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 15 }}>任务板</Text>
              <View
                style={{
                  flexDirection: "row",
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface1,
                  padding: 2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                {(
                  [
                    { id: "all", label: "全部" },
                    { id: "mine", label: "与我相关" },
                  ] as const
                ).map((s) => (
                  <Pressable
                    key={s.id}
                    onPress={() => setScope(s.id)}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 5,
                      backgroundColor: scope === s.id ? theme.colors.surface2 : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: scope === s.id ? theme.colors.foreground : theme.colors.foregroundMuted,
                        fontSize: 11,
                        fontWeight: scope === s.id ? "600" : "400",
                      }}
                    >
                      {s.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable
                onPress={() => setShowClosed((v) => !v)}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: showClosed ? theme.colors.surface2 : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: showClosed ? theme.colors.accent : theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {showClosed ? "隐藏已关闭" : "显示已关闭"}
                </Text>
              </Pressable>

              <View
                style={{
                  flexDirection: "row",
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface1,
                  padding: 2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Pressable
                  onPress={() => setViewMode("board")}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 5,
                    backgroundColor: viewMode === "board" ? theme.colors.accent : "transparent",
                  }}
                >
                  <Text
                    style={{
                      color: viewMode === "board" ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    看板
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setViewMode("list")}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 5,
                    backgroundColor: viewMode === "list" ? theme.colors.accent : "transparent",
                  }}
                >
                  <Text
                    style={{
                      color: viewMode === "list" ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    列表
                  </Text>
                </Pressable>
              </View>

              <Pressable
                onPress={() => openCreateInStatus("todo")}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                }}
              >
                <Icon name="Plus" size={14} color={theme.colors.accentForeground} />
                <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>
                  新建任务
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Filter & Search Bar */}
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <TextInput
                placeholder="筛选标题、#编号或内容…（看板卡片可直接跨列拖拽）"
                placeholderTextColor={theme.colors.foregroundMuted}
                value={search}
                onChangeText={setSearch}
                style={{
                  minWidth: 200,
                  flex: 1,
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface0,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  fontSize: 12,
                }}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 5 }}>
                <Pressable
                  onPress={() => setChannelFilter("all")}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 10,
                    backgroundColor: channelFilter === "all" ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color: channelFilter === "all" ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                      fontSize: 11,
                    }}
                  >
                    全部频道
                  </Text>
                </Pressable>
                {channels.map((ch) => (
                  <Pressable
                    key={ch.id}
                    onPress={() => setChannelFilter(ch.id)}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 10,
                      backgroundColor: channelFilter === ch.id ? theme.colors.accent : theme.colors.surface2,
                    }}
                  >
                    <Text
                      style={{
                        color: channelFilter === ch.id ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                        fontSize: 11,
                      }}
                    >
                      #{ch.name}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 5 }}>
              {[
                { id: "all", label: "全部负责人" },
                { id: "human", label: "指派给我" },
                { id: "unassigned", label: "未指派" },
                ...bots.map((b) => ({ id: b.id, label: `@${b.handle}` })),
              ].map((opt) => (
                <Pressable
                  key={opt.id}
                  onPress={() => setAssigneeFilter(opt.id)}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 10,
                    backgroundColor: assigneeFilter === opt.id ? theme.colors.surface2 : "transparent",
                    borderWidth: 1,
                    borderColor: assigneeFilter === opt.id ? theme.colors.accent : theme.colors.border,
                  }}
                >
                  <Text
                    style={{
                      color: assigneeFilter === opt.id ? theme.colors.foreground : theme.colors.foregroundMuted,
                      fontSize: 11,
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          {/* Main Board or List */}
          {viewMode === "board" ? (
            <ScrollView
              horizontal
              scrollEnabled={dragState === null}
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: 12, gap: 10, alignItems: "stretch", minHeight: "100%" }}
            >
              {visibleColumns.map((col) => {
                const colTasks = filteredTasks.filter((t) => t.status === col.status);
                const isAddingHere = quickAddCol === col.status;
                const isDropTarget =
                  dragState !== null &&
                  dragState.hoverStatus === col.status &&
                  dragState.task.status !== col.status;

                return (
                  <View
                    key={col.status}
                    ref={(node) => {
                      colRefs.current[col.status] = node;
                    }}
                    style={{
                      width: 262,
                      borderRadius: 10,
                      backgroundColor: isDropTarget ? theme.colors.surface2 : theme.colors.surface1,
                      borderWidth: isDropTarget ? 2 : 1,
                      borderColor: isDropTarget ? theme.colors.accent : theme.colors.border,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderBottomWidth: 1,
                        borderBottomColor: theme.colors.border,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Icon name={col.icon} size={13} color={theme.colors[col.colorKey]} />
                        <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 12 }}>
                          {col.label}
                        </Text>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                          {colTasks.length}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => {
                          setQuickAddCol(col.status);
                          setQuickAddTitle("");
                        }}
                        style={{ padding: 2 }}
                      >
                        <Icon name="Plus" size={13} color={theme.colors.foregroundMuted} />
                      </Pressable>
                    </View>

                    <ScrollView
                      scrollEnabled={dragState === null}
                      style={{ flex: 1 }}
                      contentContainerStyle={{ padding: 8, gap: 8 }}
                    >
                      {isDropTarget ? (
                        <View
                          style={{
                            paddingVertical: 10,
                            paddingHorizontal: 8,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderStyle: "dashed",
                            borderColor: theme.colors.accent,
                            backgroundColor: theme.colors.surface0,
                            alignItems: "center",
                          }}
                        >
                          <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                            松手移至「{col.label}」
                          </Text>
                        </View>
                      ) : null}

                      {colTasks.map((t) => renderCardItem(t, true))}

                      {isAddingHere ? (
                        <View style={{ gap: 6 }}>
                          <TextInput
                            autoFocus
                            placeholder="输入任务标题，回车创建…"
                            placeholderTextColor={theme.colors.foregroundMuted}
                            value={quickAddTitle}
                            onChangeText={setQuickAddTitle}
                            onSubmitEditing={() => void handleQuickAdd(col.status)}
                            style={{
                              color: theme.colors.foreground,
                              backgroundColor: theme.colors.surface0,
                              padding: 8,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: theme.colors.accent,
                              fontSize: 12,
                            }}
                          />
                          <View style={{ flexDirection: "row", gap: 6 }}>
                            <Pressable
                              onPress={() => void handleQuickAdd(col.status)}
                              style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 5, backgroundColor: theme.colors.accent }}
                            >
                              <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "600" }}>
                                添加
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() => setQuickAddCol(null)}
                              style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 5, backgroundColor: theme.colors.surface2 }}
                            >
                              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>取消</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : (
                        <Pressable
                          onPress={() => {
                            setQuickAddCol(col.status);
                            setQuickAddTitle("");
                          }}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 5,
                            paddingHorizontal: 8,
                            paddingVertical: 6,
                            borderRadius: 6,
                          }}
                        >
                          <Icon name="Plus" size={12} color={theme.colors.foregroundMuted} />
                          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>添加任务</Text>
                        </Pressable>
                      )}
                    </ScrollView>
                  </View>
                );
              })}
            </ScrollView>
          ) : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 14 }}>
              {visibleColumns.map((col) => {
                const colTasks = filteredTasks.filter((t) => t.status === col.status);
                if (colTasks.length === 0) return null;
                return (
                  <View key={col.status} style={{ gap: 6 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Icon name={col.icon} size={13} color={theme.colors[col.colorKey]} />
                      <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 12 }}>
                        {col.label} ({colTasks.length})
                      </Text>
                    </View>
                    {colTasks.map((t) => renderCardItem(t, false))}
                  </View>
                );
              })}
              {filteredTasks.length === 0 ? (
                <View style={{ padding: 24, gap: 6 }}>
                  <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 14 }}>
                    没有匹配的任务
                  </Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                    你可以在这里点「新建任务」，或在任意频道消息的 `⋯` 菜单里直接「从消息创建任务」。
                  </Text>
                </View>
              ) : null}
            </ScrollView>
          )}
        </View>
      ) : null}

      {/* Master-Detail Right Panel */}
      {selectedTask ? renderDetailPane(selectedTask) : null}

      {/* Floating Drag Ghost Card */}
      {dragState ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: Math.max(8, dragState.x - dragState.originX - 110),
            top: Math.max(8, dragState.y - dragState.originY - 26),
            width: 240,
            zIndex: 100,
            padding: 10,
            borderRadius: 8,
            backgroundColor: theme.colors.surface0,
            borderWidth: 2,
            borderColor: theme.colors.accent,
            opacity: 0.95,
            gap: 4,
          }}
        >
          <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "700" }}>
            #{dragState.task.number}
            {dragState.hoverStatus && dragState.hoverStatus !== dragState.task.status
              ? ` → ${STATUS_LABEL_MAP[dragState.hoverStatus]}`
              : ""}
          </Text>
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }} numberOfLines={2}>
            {dragState.task.title}
          </Text>
        </View>
      ) : null}

      {/* New Task Modal */}
      <Modal title="新建任务" open={newOpen} onOpenChange={setNewOpen}>
        <Modal.Content>
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>任务标题</Text>
            <TextInput
              placeholder="例如：排查线上登录超时问题"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={newTitle}
              onChangeText={setNewTitle}
              style={{
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 9,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>任务说明</Text>
            <TextInput
              multiline
              placeholder="背景、验收标准或相关链接…"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={newDesc}
              onChangeText={setNewDesc}
              style={{
                minHeight: 80,
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 9,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                textAlignVertical: "top",
              }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>初始状态</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(["backlog", "todo", "in_progress"] as const).map((st) => (
                <Pressable
                  key={st}
                  onPress={() => setNewStatus(st)}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 6,
                    backgroundColor: newStatus === st ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color: newStatus === st ? theme.colors.accentForeground : theme.colors.foreground,
                      fontSize: 11,
                    }}
                  >
                    {STATUS_LABEL_MAP[st]}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>负责人（指派给 Bot 会自动唤醒）</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {[
                { id: null, label: "未指派" },
                { id: "human", label: "我 (You)" },
                ...bots.map((b) => ({ id: b.id, label: `@${b.handle}` })),
              ].map((opt) => (
                <Pressable
                  key={opt.id ?? "none"}
                  onPress={() => setNewAssignee(opt.id)}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 10,
                    backgroundColor: newAssignee === opt.id ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color: newAssignee === opt.id ? theme.colors.accentForeground : theme.colors.foreground,
                      fontSize: 11,
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>关联频道</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {channels.map((c) => (
                <Pressable
                  key={c.id}
                  onPress={() => setNewChannelId(c.id)}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 4,
                    borderRadius: 10,
                    backgroundColor: newChannelId === c.id ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color: newChannelId === c.id ? theme.colors.accentForeground : theme.colors.foreground,
                      fontSize: 11,
                    }}
                  >
                    #{c.name}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              onPress={() => setPostToChannel((v) => !v)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}
            >
              <Icon
                name={postToChannel ? "CheckSquare" : "Square"}
                size={15}
                color={postToChannel ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                同时在关联频道发出一条消息并关联为来源（Raft 模式）
              </Text>
            </Pressable>

            <Pressable
              onPress={() => void handleCreate()}
              style={{
                marginTop: 6,
                paddingVertical: 10,
                borderRadius: 8,
                backgroundColor: theme.colors.accent,
                alignItems: "center",
              }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontWeight: "600", fontSize: 13 }}>
                {postToChannel && newChannelId ? "发送并创建任务" : "创建任务"}
              </Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
