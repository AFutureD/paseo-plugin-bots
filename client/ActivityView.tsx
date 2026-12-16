import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  approveBotPermissionRpc,
  interruptBotTurnRpc,
  searchMessagesRpc,
  updateTaskRpc,
} from "../shared/contracts";
import type { Bot, BotDiagnostic, Channel, SearchHit, Task } from "../shared/types";

interface ActivityViewProps {
  theme: PluginTheme;
  bots: readonly Bot[];
  channels: readonly Channel[];
  diagnostics: readonly BotDiagnostic[];
  tasks: readonly Task[];
  compact?: boolean;
  onSelectChannel: (channelId: string) => void;
  onSelectBot: (botId: string) => void;
  onOpenTasks: () => void;
}

export function ActivityView({
  theme,
  bots,
  channels,
  diagnostics,
  tasks,
  compact = false,
  onSelectChannel,
  onSelectBot,
  onOpenTasks,
}: ActivityViewProps) {
  const toast = useToast();
  const approvePermission = useRpc(approveBotPermissionRpc);
  const interruptTurn = useRpc(interruptBotTurnRpc);
  const updateTask = useRpc(updateTaskRpc);
  const searchMessages = useRpc(searchMessagesRpc);

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  const botMap = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const diagMap = useMemo(() => new Map(diagnostics.map((d) => [d.botId, d])), [diagnostics]);

  const waitingPermBots = bots.filter((b) => diagMap.get(b.id)?.status === "waiting_permission");
  const stuckBots = bots.filter((b) => {
    const st = diagMap.get(b.id)?.status;
    return st === "stuck" || st === "crash_loop";
  });
  const needsHumanTasks = tasks.filter(
    (t) => t.assigneeId === "human" && (t.status === "in_progress" || t.status === "todo"),
  );
  const unreadChannels = channels.filter((c) => c.version > c.humanLastReadVersion);
  const workingBots = bots.filter((b) => diagMap.get(b.id)?.status === "working");
  const botsWithJobs = bots.filter((b) => (diagMap.get(b.id)?.runningJobs ?? 0) > 0);

  const runGlobalSearch = async () => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    setSearching(true);
    try {
      const res = await searchMessages({ query: q, limit: 20 });
      setHits(res.hits);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {/* Header */}
      <View
        style={{
          paddingHorizontal: 16,
          paddingVertical: 11,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name="Bell" size={16} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 15 }}>
            动态中心 & 全局搜索
          </Text>
        </View>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: compact ? 12 : 16, gap: 14 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {/* Global Message Search */}
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput
              placeholder="跨所有频道搜索历史消息…"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => void runGlobalSearch()}
              style={{
                flex: 1,
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface1,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: theme.colors.border,
                fontSize: 13,
              }}
            />
            <Pressable
              onPress={() => void runGlobalSearch()}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 8,
                backgroundColor: theme.colors.accent,
                justifyContent: "center",
              }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>
                {searching ? "搜索中…" : "搜索"}
              </Text>
            </Pressable>
          </View>
          {hits.length > 0 ? (
            <View style={{ gap: 6 }}>
              {hits.map((hit) => (
                <Pressable
                  key={`${hit.channelId}-${hit.message.id}`}
                  onPress={() => onSelectChannel(hit.channelId)}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    gap: 3,
                  }}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                    #{hit.channelName} · {hit.message.authorName} ·{" "}
                    {new Date(hit.message.createdAt).toLocaleString()}
                  </Text>
                  <Text style={{ color: theme.colors.foreground, fontSize: 12 }} numberOfLines={3}>
                    {hit.message.text}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        {/* Action Needed: Permissions, Stuck Bots, Tasks Needing Human */}
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.5 }}>
            待你处理
          </Text>
          {waitingPermBots.length === 0 && stuckBots.length === 0 && needsHumanTasks.length === 0 ? (
            <View style={{ padding: 12, borderRadius: 8, backgroundColor: theme.colors.surface1 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                目前没有等待审批或卡住的事项，一切顺畅。
              </Text>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {waitingPermBots.map((bot) => {
                const diag = diagMap.get(bot.id);
                return (
                  <View
                    key={`perm-${bot.id}`}
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: theme.colors.accent,
                      gap: 8,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
                      @{bot.handle} 等待权限审批：{diag?.pendingPermissionTitle || "Permission"}
                    </Text>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Pressable
                        onPress={() =>
                          void approvePermission({ botId: bot.id, decision: "allow" })
                            .then((res) => toast.show(res.detail, { variant: "success" }))
                            .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                        }
                        style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 6, backgroundColor: theme.colors.statusSuccess }}
                      >
                        <Text style={{ color: "#fff", fontSize: 12, fontWeight: "600" }}>允许</Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          void approvePermission({ botId: bot.id, decision: "deny" })
                            .then((res) => toast.show(res.detail, { variant: "info" }))
                            .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                        }
                        style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 6, backgroundColor: theme.colors.statusDanger }}
                      >
                        <Text style={{ color: "#fff", fontSize: 12, fontWeight: "600" }}>拒绝</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => onSelectBot(bot.id)}
                        style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
                      >
                        <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>打开会话</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}

              {stuckBots.map((bot) => (
                <View
                  key={`stuck-${bot.id}`}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.statusWarning,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text style={{ color: theme.colors.statusWarning, fontSize: 12, flex: 1 }}>
                    @{bot.handle} 处于异常/卡住状态
                  </Text>
                  <Pressable
                    onPress={() =>
                      void interruptTurn({ botId: bot.id })
                        .then((res) => toast.show(res.detail, { variant: "success" }))
                        .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                    }
                    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, backgroundColor: theme.colors.statusWarning }}
                  >
                    <Text style={{ color: "#111", fontSize: 11, fontWeight: "600" }}>停止当前轮</Text>
                  </Pressable>
                </View>
              ))}

              {needsHumanTasks.map((task) => {
                const lastComment = task.comments.at(-1)?.text;
                return (
                  <View
                    key={`task-${task.id}`}
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: theme.colors.statusWarning,
                      gap: 6,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
                      任务等你处理：#{task.number} {task.title}
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                      指派给你
                      {lastComment ? ` · ${lastComment}` : ""}
                    </Text>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Pressable
                        onPress={() =>
                          void updateTask({ taskId: task.id, status: "done" })
                            .then(() => toast.show("已标记完成", { variant: "success" }))
                            .catch(() => {})
                        }
                        style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.statusSuccess }}
                      >
                        <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>标记完成</Text>
                      </Pressable>
                      <Pressable
                        onPress={onOpenTasks}
                        style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
                      >
                        <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>去任务板</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Unread Channels */}
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.5 }}>
            未读频道 ({unreadChannels.length})
          </Text>
          {unreadChannels.length === 0 ? (
            <View style={{ padding: 12, borderRadius: 8, backgroundColor: theme.colors.surface1 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>所有频道都已读完。</Text>
            </View>
          ) : (
            unreadChannels.map((ch) => {
              const unread = Math.max(0, ch.version - ch.humanLastReadVersion);
              return (
                <Pressable
                  key={ch.id}
                  onPress={() => onSelectChannel(ch.id)}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
                    #{ch.name}
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      borderRadius: 10,
                      backgroundColor: theme.colors.accent,
                    }}
                  >
                    <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "700" }}>
                      {unread} 未读
                    </Text>
                  </View>
                </Pressable>
              );
            })
          )}
        </View>

        {/* Live Working Bots & Background Jobs */}
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.5 }}>
            实时运行概览
          </Text>
          <View style={{ gap: 6 }}>
            {workingBots.map((bot) => {
              const diag = diagMap.get(bot.id);
              return (
                <Pressable
                  key={`work-${bot.id}`}
                  onPress={() => onSelectBot(bot.id)}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.statusSuccess }} />
                    <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 12 }}>
                      @{bot.handle}
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                      {diag?.currentAction || "思考中…"}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
            {botsWithJobs.map((bot) => {
              const diag = diagMap.get(bot.id)!;
              return (
                <Pressable
                  key={`jobs-${bot.id}`}
                  onPress={() => onSelectBot(bot.id)}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface1,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                    @{bot.handle} 正在运行 {diag.runningJobs} 个后台长驻进程
                  </Text>
                  <Text style={{ color: theme.colors.accent, fontSize: 11 }}>查看日志</Text>
                </Pressable>
              );
            })}
            {workingBots.length === 0 && botsWithJobs.length === 0 ? (
              <View style={{ padding: 12, borderRadius: 8, backgroundColor: theme.colors.surface1 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                  当前没有正在执行中的 Bot 或后台任务。
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
