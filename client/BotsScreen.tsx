import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { AgentChat, Icon, Loading, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  createBotRpc,
  createChannelRpc,
  interruptBotTurnRpc,
  listProvidersRpc,
  openBotChatRpc,
} from "../shared/contracts";
import { DEFAULT_BOT_COLORS, type Bot, type Channel } from "../shared/types";
import { ActivityView } from "./ActivityView";
import { BotDetailPanel } from "./BotDetailPanel";
import { ChannelView } from "./ChannelView";
import { statusColor, statusLabel, useSummary } from "./state";
import { TasksView } from "./TasksView";

type Selection =
  | { kind: "activity" }
  | { kind: "tasks"; taskId?: string | null }
  | { kind: "channel"; id: string }
  | { kind: "bot"; id: string };

type MobileTab = "channels" | "bots" | "tasks" | "activity";

export function BotsScreen({ theme, layout, host, params, navigation }: PluginScreenProps) {
  const toast = useToast();
  const { summary, error, refresh } = useSummary();
  const createBot = useRpc(createBotRpc);
  const createChannel = useRpc(createChannelRpc);
  const openBotChat = useRpc(openBotChatRpc);
  const interruptTurn = useRpc(interruptBotTurnRpc);
  const listProviders = useRpc(listProvidersRpc);

  const [selection, setSelection] = useState<Selection | null>(() => {
    if (params.channelId) return { kind: "channel", id: params.channelId };
    if (params.botId) return { kind: "bot", id: params.botId };
    return null;
  });
  const [mobileTab, setMobileTab] = useState<MobileTab>("channels");
  const didAutoSelectRef = useRef(false);
  const [drawerOpen, setDrawerOpen] = useState(!layout.compact);
  const [openingBotId, setOpeningBotId] = useState<string | null>(null);
  const [resolvedAgents, setResolvedAgents] = useState<Record<string, string>>({});

  // Create Channel modal state
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [chName, setChName] = useState("");
  const [chDesc, setChDesc] = useState("");
  const [chProjectPath, setChProjectPath] = useState("");
  const [chMemberIds, setChMemberIds] = useState<string[]>([]);

  // Create Bot modal state
  const [newBotOpen, setNewBotOpen] = useState(false);
  const [botName, setBotName] = useState("");
  const [botHandle, setBotHandle] = useState("");
  const [botRole, setBotRole] = useState("");
  const [botCustomCwd, setBotCustomCwd] = useState("");
  const [botColor, setBotColor] = useState<string>(DEFAULT_BOT_COLORS[0]);
  const [botProvider, setBotProvider] = useState<string | undefined>(undefined);
  const [providers, setProviders] = useState<{ id: string; label: string }[]>([]);

  useEffect(() => {
    if (params.channelId) setSelection({ kind: "channel", id: params.channelId });
    else if (params.botId) setSelection({ kind: "bot", id: params.botId });
  }, [params.channelId, params.botId]);

  // Only auto-select the first channel on desktop; on mobile stay on the directory
  // so pressing Back from a channel/bot never gets yanked back into #all.
  useEffect(() => {
    if (layout.compact || didAutoSelectRef.current || selection || !summary) return;
    didAutoSelectRef.current = true;
    if (summary.channels.length > 0) {
      setSelection({ kind: "channel", id: summary.channels[0]!.id });
    } else if (summary.bots.length > 0) {
      setSelection({ kind: "bot", id: summary.bots[0]!.id });
    }
  }, [layout.compact, selection, summary]);

  // Reset mobile Ops overlay whenever switching bots or leaving a bot screen
  useEffect(() => {
    if (layout.compact) {
      setDrawerOpen(false);
    }
  }, [layout.compact, selection?.kind, selection?.kind === "bot" ? selection.id : null]);

  useEffect(() => {
    if (!newBotOpen) return;
    void listProviders({})
      .then((res) => setProviders(res.providers.map((p) => ({ id: p.id, label: p.label }))))
      .catch(() => {});
  }, [newBotOpen, listProviders]);

  const bots = summary?.bots ?? [];
  const channels = summary?.channels ?? [];
  const diagnostics = summary?.diagnostics ?? [];
  const tasks = summary?.tasks ?? [];
  const diagMap = useMemo(() => new Map(diagnostics.map((d) => [d.botId, d])), [diagnostics]);

  const attentionCount = useMemo(() => {
    const permOrStuck = diagnostics.filter(
      (d) => d.status === "waiting_permission" || d.status === "stuck" || d.status === "crash_loop",
    ).length;
    const needsHuman = tasks.filter(
      (t) => t.assigneeId === "human" && (t.status === "in_progress" || t.status === "todo"),
    ).length;
    const unreadCh = channels.filter((c) => c.version > c.humanLastReadVersion).length;
    return permOrStuck + needsHuman + unreadCh;
  }, [diagnostics, tasks, channels]);

  const openTaskCount = useMemo(
    () => tasks.filter((t) => t.status !== "done" && t.status !== "closed").length,
    [tasks],
  );

  const totalChannelUnread = useMemo(
    () => channels.reduce((sum, c) => sum + Math.max(0, c.version - c.humanLastReadVersion), 0),
    [channels],
  );

  const selectedChannel: Channel | null =
    selection?.kind === "channel" ? channels.find((c) => c.id === selection.id) ?? null : null;
  const selectedBot: Bot | null =
    selection?.kind === "bot" ? bots.find((b) => b.id === selection.id) ?? null : null;

  const activeBotAgentId = selectedBot
    ? selectedBot.mainAgentId ?? resolvedAgents[selectedBot.id] ?? null
    : null;

  useEffect(() => {
    if (!selectedBot || activeBotAgentId || openingBotId === selectedBot.id) return;
    setOpeningBotId(selectedBot.id);
    void openBotChat({ botId: selectedBot.id })
      .then((res) => {
        setResolvedAgents((prev) => ({ ...prev, [selectedBot.id]: res.agentId }));
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setOpeningBotId((curr) => (curr === selectedBot.id ? null : curr));
      });
  }, [selectedBot, activeBotAgentId, openingBotId, openBotChat, toast]);

  const handleCreateChannel = async () => {
    const slug = chName.trim().toLowerCase().replace(/^#/, "").replace(/[^a-z0-9_-]+/g, "-");
    if (!slug) return;
    try {
      const res = await createChannel({
        name: slug,
        description: chDesc.trim(),
        projectPath: chProjectPath.trim() || null,
        memberBotIds: chMemberIds.length > 0 ? chMemberIds : bots.map((b) => b.id),
      });
      setChName("");
      setChDesc("");
      setChProjectPath("");
      setChMemberIds([]);
      setNewChannelOpen(false);
      setSelection({ kind: "channel", id: res.channel.id });
      toast.show(`Created #${res.channel.name}`, { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateBot = async () => {
    const name = botName.trim();
    const handle = (botHandle.trim() || name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")).replace(/^-+|-+$/g, "");
    if (!name || !handle) return;
    try {
      const res = await createBot({
        name,
        handle,
        role: botRole.trim(),
        color: botColor,
        provider: botProvider,
        customCwd: botCustomCwd.trim() || null,
      });
      setBotName("");
      setBotHandle("");
      setBotRole("");
      setBotCustomCwd("");
      setNewBotOpen(false);
      setSelection({ kind: "bot", id: res.bot.id });
      toast.show(`Created @${res.bot.handle}`, { variant: "success" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  if (!summary && !error) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <Loading />
      </View>
    );
  }

  const showMobileBottomNav =
    layout.compact && (!selection || selection.kind === "tasks" || selection.kind === "activity");
  const showDesktopRail = !layout.compact;

  const openMobileTab = (tab: MobileTab) => {
    setMobileTab(tab);
    if (tab === "tasks") setSelection({ kind: "tasks" });
    else if (tab === "activity") setSelection({ kind: "activity" });
    else setSelection(null);
  };

  return (
    <View style={{ flex: 1, flexDirection: layout.compact ? "column" : "row", backgroundColor: theme.colors.surface0 }}>
      {/* Desktop Left Rail: Channels & Bots */}
      {showDesktopRail ? (
        <View
          style={{
            width: 230,
            backgroundColor: theme.colors.surface1,
            borderRightWidth: 1,
            borderRightColor: theme.colors.border,
          }}
        >
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 10, gap: 14 }}>
            {/* Workspace top views: Activity & Tasks */}
            <View style={{ gap: 3 }}>
              <Pressable
                onPress={() => setSelection({ kind: "activity" })}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 8,
                  paddingVertical: 7,
                  borderRadius: 6,
                  backgroundColor: selection?.kind === "activity" ? theme.colors.surface2 : "transparent",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <Icon
                    name="Bell"
                    size={14}
                    color={selection?.kind === "activity" ? theme.colors.foreground : theme.colors.foregroundMuted}
                  />
                  <Text
                    style={{
                      color: selection?.kind === "activity" ? theme.colors.foreground : theme.colors.foregroundMuted,
                      fontWeight: selection?.kind === "activity" ? "600" : "400",
                      fontSize: 13,
                    }}
                  >
                    动态 & 搜索
                  </Text>
                </View>
                {attentionCount > 0 ? (
                  <View
                    style={{
                      minWidth: 18,
                      paddingHorizontal: 5,
                      paddingVertical: 1,
                      borderRadius: 9,
                      backgroundColor: theme.colors.accent,
                      alignItems: "center",
                    }}
                  >
                    <Text style={{ color: theme.colors.accentForeground, fontSize: 10, fontWeight: "700" }}>
                      {attentionCount}
                    </Text>
                  </View>
                ) : null}
              </Pressable>

              <Pressable
                onPress={() => setSelection({ kind: "tasks" })}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 8,
                  paddingVertical: 7,
                  borderRadius: 6,
                  backgroundColor: selection?.kind === "tasks" ? theme.colors.surface2 : "transparent",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <Icon
                    name="CheckSquare"
                    size={14}
                    color={selection?.kind === "tasks" ? theme.colors.foreground : theme.colors.foregroundMuted}
                  />
                  <Text
                    style={{
                      color: selection?.kind === "tasks" ? theme.colors.foreground : theme.colors.foregroundMuted,
                      fontWeight: selection?.kind === "tasks" ? "600" : "400",
                      fontSize: 13,
                    }}
                  >
                    任务板
                  </Text>
                </View>
                {openTaskCount > 0 ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{openTaskCount}</Text>
                ) : null}
              </Pressable>
            </View>

            {/* Channels section */}
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 6 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.5 }}>
                  CHANNELS
                </Text>
                <Pressable onPress={() => setNewChannelOpen(true)} style={{ padding: 4 }}>
                  <Icon name="Plus" size={14} color={theme.colors.foregroundMuted} />
                </Pressable>
              </View>
              {channels.map((ch) => {
                const active = selection?.kind === "channel" && selection.id === ch.id;
                const unreadCount = Math.max(0, ch.version - ch.humanLastReadVersion);
                const busyHere = diagnostics.some(
                  (d) => d.activeChannelIds.includes(ch.id) && (d.status === "working" || d.status === "stuck"),
                );
                return (
                  <Pressable
                    key={ch.id}
                    onPress={() => setSelection({ kind: "channel", id: ch.id })}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: 8,
                      paddingVertical: 7,
                      borderRadius: 6,
                      backgroundColor: active ? theme.colors.surface2 : "transparent",
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                      <Icon name="Hash" size={14} color={active || unreadCount > 0 ? theme.colors.foreground : theme.colors.foregroundMuted} />
                      <Text
                        style={{
                          color: active || unreadCount > 0 ? theme.colors.foreground : theme.colors.foregroundMuted,
                          fontWeight: active || unreadCount > 0 ? "600" : "400",
                          fontSize: 13,
                        }}
                        numberOfLines={1}
                      >
                        {ch.name}
                      </Text>
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                      {unreadCount > 0 && !active ? (
                        <View
                          style={{
                            minWidth: 17,
                            paddingHorizontal: 5,
                            paddingVertical: 1,
                            borderRadius: 9,
                            backgroundColor: theme.colors.accent,
                            alignItems: "center",
                          }}
                        >
                          <Text style={{ color: theme.colors.accentForeground, fontSize: 10, fontWeight: "700" }}>
                            {unreadCount > 99 ? "99+" : unreadCount}
                          </Text>
                        </View>
                      ) : null}
                      {busyHere ? (
                        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.statusSuccess }} />
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {/* Bots (DMs) section */}
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 6 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.5 }}>
                  BOTS
                </Text>
                <Pressable onPress={() => setNewBotOpen(true)} style={{ padding: 4 }}>
                  <Icon name="Plus" size={14} color={theme.colors.foregroundMuted} />
                </Pressable>
              </View>
              {bots.map((bot) => {
                const active = selection?.kind === "bot" && selection.id === bot.id;
                const diag = diagMap.get(bot.id);
                return (
                  <Pressable
                    key={bot.id}
                    onPress={() => setSelection({ kind: "bot", id: bot.id })}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: 8,
                      paddingVertical: 7,
                      borderRadius: 6,
                      backgroundColor: active ? theme.colors.surface2 : "transparent",
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                      <View
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 6,
                          backgroundColor: bot.color,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>
                          {bot.name.slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                            fontWeight: active ? "600" : "400",
                            fontSize: 13,
                          }}
                          numberOfLines={1}
                        >
                          {bot.name}
                        </Text>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }} numberOfLines={1}>
                          @{bot.handle}
                          {diag && diag.runningJobs > 0 ? ` · ${diag.runningJobs} jobs` : ""}
                        </Text>
                      </View>
                    </View>
                    <View
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 4,
                        backgroundColor: statusColor(diag?.status, theme),
                      }}
                    />
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      ) : null}

      {/* Mobile Root Directory (Channels / Bots list when no chat is open) */}
      {layout.compact && !selection ? (
        <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
          <View
            style={{
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 17 }}>
              {mobileTab === "channels" ? "频道" : "Bots"}
            </Text>
            <Pressable
              onPress={() => (mobileTab === "channels" ? setNewChannelOpen(true) : setNewBotOpen(true))}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 8,
                backgroundColor: theme.colors.accent,
              }}
            >
              <Icon name="Plus" size={14} color={theme.colors.accentForeground} />
              <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>
                {mobileTab === "channels" ? "新建频道" : "新建 Bot"}
              </Text>
            </Pressable>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 8 }}>
            {mobileTab === "channels" ? (
              channels.length === 0 ? (
                <View style={{ padding: 24, alignItems: "center", gap: 8 }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>还没有频道</Text>
                </View>
              ) : (
                channels.map((ch) => {
                  const unreadCount = Math.max(0, ch.version - ch.humanLastReadVersion);
                  const busyHere = diagnostics.some(
                    (d) => d.activeChannelIds.includes(ch.id) && (d.status === "working" || d.status === "stuck"),
                  );
                  return (
                    <Pressable
                      key={ch.id}
                      onPress={() => setSelection({ kind: "channel", id: ch.id })}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: 14,
                        paddingVertical: 13,
                        borderRadius: 12,
                        backgroundColor: theme.colors.surface1,
                        borderWidth: 1,
                        borderColor: unreadCount > 0 ? theme.colors.accent : theme.colors.border,
                        gap: 10,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
                        <View
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 10,
                            backgroundColor: theme.colors.surface2,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Icon name="Hash" size={16} color={theme.colors.foreground} />
                        </View>
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text
                            style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 15 }}
                            numberOfLines={1}
                          >
                            {ch.name}
                          </Text>
                          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                            {ch.description || `${ch.memberBotIds.length} 个 Bot 成员`}
                          </Text>
                        </View>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        {busyHere ? (
                          <View
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: theme.colors.statusSuccess,
                            }}
                          />
                        ) : null}
                        {unreadCount > 0 ? (
                          <View
                            style={{
                              minWidth: 22,
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 11,
                              backgroundColor: theme.colors.accent,
                              alignItems: "center",
                            }}
                          >
                            <Text style={{ color: theme.colors.accentForeground, fontSize: 11, fontWeight: "700" }}>
                              {unreadCount > 99 ? "99+" : unreadCount}
                            </Text>
                          </View>
                        ) : (
                          <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
                        )}
                      </View>
                    </Pressable>
                  );
                })
              )
            ) : bots.length === 0 ? (
              <View style={{ padding: 24, alignItems: "center", gap: 8 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>还没有 Bot，点右上角新建一个</Text>
              </View>
            ) : (
              bots.map((bot) => {
                const diag = diagMap.get(bot.id);
                return (
                  <Pressable
                    key={bot.id}
                    onPress={() => setSelection({ kind: "bot", id: bot.id })}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: 14,
                      paddingVertical: 12,
                      borderRadius: 12,
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      gap: 10,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
                      <View
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 10,
                          backgroundColor: bot.color,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ color: "#fff", fontSize: 15, fontWeight: "700" }}>
                          {bot.name.slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Text
                            style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 15 }}
                            numberOfLines={1}
                          >
                            {bot.name}
                          </Text>
                          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                            @{bot.handle}
                          </Text>
                        </View>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                          {statusLabel(diag?.status)}
                          {diag && diag.runningJobs > 0 ? ` · ${diag.runningJobs} 个后台任务` : ""}
                          {bot.role ? ` · ${bot.role}` : ""}
                        </Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: statusColor(diag?.status, theme),
                        }}
                      />
                      <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
                    </View>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      ) : null}

      {/* Main Content Stage */}
      {!layout.compact || selection ? (
        <View style={{ flex: 1 }}>
          {selection?.kind === "activity" ? (
            <ActivityView
              theme={theme}
              bots={bots}
              channels={channels}
              diagnostics={diagnostics}
              tasks={tasks}
              compact={layout.compact}
              onSelectChannel={(id) => {
                setMobileTab("channels");
                setSelection({ kind: "channel", id });
              }}
              onSelectBot={(id) => {
                setMobileTab("bots");
                setSelection({ kind: "bot", id });
              }}
              onOpenTasks={() => {
                setMobileTab("tasks");
                setSelection({ kind: "tasks" });
              }}
            />
          ) : selection?.kind === "tasks" ? (
            <TasksView
              theme={theme}
              tasks={tasks}
              bots={bots}
              channels={channels}
              compact={layout.compact}
              initialTaskId={selection.taskId ?? null}
              onSelectChannel={(id) => {
                setMobileTab("channels");
                setSelection({ kind: "channel", id });
              }}
              onSelectBot={(id) => {
                setMobileTab("bots");
                setSelection({ kind: "bot", id });
              }}
            />
          ) : selectedChannel ? (
            <ChannelView
              theme={theme}
              channel={selectedChannel}
              allChannels={channels}
              allBots={bots}
              diagnostics={diagnostics}
              tasks={tasks}
              compact={layout.compact}
              onBack={layout.compact ? () => setSelection(null) : undefined}
              onOpenBotDm={(botId) => {
                setMobileTab("bots");
                setSelection({ kind: "bot", id: botId });
              }}
              onSelectChannel={(channelId) => setSelection({ kind: "channel", id: channelId })}
              onOpenTask={(taskId) => {
                setMobileTab("tasks");
                setSelection({ kind: "tasks", taskId });
              }}
              onChannelArchived={() => {
                if (layout.compact) {
                  setSelection(null);
                } else {
                  const fallback = channels.find((c) => c.id !== selectedChannel.id);
                  setSelection(fallback ? { kind: "channel", id: fallback.id } : { kind: "activity" });
                }
              }}
            />
          ) : selectedBot ? (
            <View style={{ flex: 1, flexDirection: "row" }}>
              {/* Native AgentChat Column (hidden on mobile while full-screen Ops Panel is open) */}
              {!(layout.compact && drawerOpen) ? (
                <View style={{ flex: 1 }}>
                  {/* Bot Header */}
                  <View
                    style={{
                      paddingHorizontal: layout.compact ? 10 : 14,
                      paddingVertical: 10,
                      borderBottomWidth: 1,
                      borderBottomColor: theme.colors.border,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
                      {layout.compact ? (
                        <Pressable
                          onPress={() => setSelection(null)}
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
                      <View
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: 7,
                          backgroundColor: selectedBot.color,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ color: "#fff", fontWeight: "700", fontSize: 12 }}>
                          {selectedBot.name.slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 14 }}
                          numberOfLines={1}
                        >
                          {selectedBot.name}
                        </Text>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
                          @{selectedBot.handle} · {statusLabel(diagMap.get(selectedBot.id)?.status)}
                        </Text>
                      </View>
                    </View>

                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      {diagMap.get(selectedBot.id)?.status === "stuck" ? (
                        <Pressable
                          onPress={() =>
                            void interruptTurn({ botId: selectedBot.id })
                              .then((res) => toast.show(res.detail, { variant: "success" }))
                              .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                          }
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 6,
                            borderRadius: 7,
                            backgroundColor: theme.colors.statusWarning,
                          }}
                        >
                          <Text style={{ color: "#111", fontSize: 11, fontWeight: "600" }}>
                            {layout.compact ? "急停" : "Stop stuck turn"}
                          </Text>
                        </Pressable>
                      ) : null}
                      {!layout.compact && activeBotAgentId && navigation ? (
                        <Pressable
                          onPress={() => navigation.openAgent({ agentId: activeBotAgentId, serverId: host.id })}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 6,
                            borderRadius: 7,
                            backgroundColor: theme.colors.surface1,
                            borderWidth: 1,
                            borderColor: theme.colors.border,
                          }}
                        >
                          <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>Open in Paseo</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        onPress={() => setDrawerOpen((v) => !v)}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: 9,
                          paddingVertical: 6,
                          borderRadius: 7,
                          backgroundColor: drawerOpen ? theme.colors.accent : theme.colors.surface1,
                          borderWidth: 1,
                          borderColor: drawerOpen ? theme.colors.accent : theme.colors.border,
                        }}
                      >
                        <Icon
                          name="SlidersHorizontal"
                          size={13}
                          color={drawerOpen ? theme.colors.accentForeground : theme.colors.foreground}
                        />
                        <Text
                          style={{
                            color: drawerOpen ? theme.colors.accentForeground : theme.colors.foreground,
                            fontSize: 11,
                            fontWeight: "600",
                          }}
                        >
                          {layout.compact ? "管理" : "Ops Panel"}
                        </Text>
                      </Pressable>
                    </View>
                  </View>

                  {/* Embedded Paseo Native Chat */}
                  <View style={{ flex: 1 }}>
                    {activeBotAgentId && typeof AgentChat === "function" ? (
                      <AgentChat agentId={activeBotAgentId} hostId={host.id} />
                    ) : activeBotAgentId && navigation ? (
                      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
                        <Text style={{ color: theme.colors.foregroundMuted }}>Embedded chat unavailable on this client.</Text>
                        <Pressable
                          onPress={() => navigation.openAgent({ agentId: activeBotAgentId, serverId: host.id })}
                          style={{
                            paddingHorizontal: 14,
                            paddingVertical: 8,
                            borderRadius: 8,
                            backgroundColor: theme.colors.accent,
                          }}
                        >
                          <Text style={{ color: theme.colors.accentForeground, fontWeight: "600" }}>Open Native Chat</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <Loading />
                    )}
                  </View>
                </View>
              ) : null}

              {/* Right Ops Drawer on Desktop, or Full-Screen Ops Panel on Mobile */}
              {drawerOpen ? (
                <View style={layout.compact ? { flex: 1 } : { width: 320 }}>
                  {layout.compact ? (
                    <View
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderBottomWidth: 1,
                        borderBottomColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                      }}
                    >
                      <Pressable
                        onPress={() => setDrawerOpen(false)}
                        style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}
                      >
                        <Icon name="ChevronLeft" size={18} color={theme.colors.foreground} />
                        <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
                          返回 {selectedBot.name} 对话
                        </Text>
                      </Pressable>
                      {activeBotAgentId && navigation ? (
                        <Pressable
                          onPress={() => navigation.openAgent({ agentId: activeBotAgentId, serverId: host.id })}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 5,
                            borderRadius: 6,
                            backgroundColor: theme.colors.surface0,
                            borderWidth: 1,
                            borderColor: theme.colors.border,
                          }}
                        >
                          <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>原生会话</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                  <BotDetailPanel
                    theme={theme}
                    bot={selectedBot}
                    channels={channels}
                    onBotUpdated={() => void refresh()}
                    onBotArchived={() => {
                      if (layout.compact) {
                        setDrawerOpen(false);
                        setSelection(null);
                      } else {
                        const fallbackCh = channels[0];
                        setSelection(fallbackCh ? { kind: "channel", id: fallbackCh.id } : { kind: "activity" });
                      }
                      void refresh();
                    }}
                    onSessionChanged={(newAgentId) => {
                      if (newAgentId) {
                        setResolvedAgents((prev) => ({ ...prev, [selectedBot.id]: newAgentId }));
                      } else {
                        setResolvedAgents((prev) => {
                          const next = { ...prev };
                          delete next[selectedBot.id];
                          return next;
                        });
                      }
                    }}
                  />
                </View>
              ) : null}
            </View>
          ) : (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
              <Text style={{ color: theme.colors.foregroundMuted }}>Select a channel or bot from the left.</Text>
            </View>
          )}
        </View>
      ) : null}

      {/* Mobile Bottom Tab Bar (Channels / Bots / Tasks / Activity) */}
      {showMobileBottomNav ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-around",
            paddingTop: 6,
            paddingBottom: 10,
            paddingHorizontal: 8,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
          }}
        >
          {(
            [
              { id: "channels", label: "频道", icon: "Hash", badge: totalChannelUnread },
              { id: "bots", label: "Bots", icon: "Bot", badge: 0 },
              { id: "tasks", label: "任务", icon: "CheckSquare", badge: openTaskCount },
              { id: "activity", label: "动态", icon: "Bell", badge: attentionCount },
            ] as const
          ).map((item) => {
            const active =
              (item.id === "tasks" && selection?.kind === "tasks") ||
              (item.id === "activity" && selection?.kind === "activity") ||
              (!selection && mobileTab === item.id);
            return (
              <Pressable
                key={item.id}
                onPress={() => openMobileTab(item.id)}
                style={{
                  flex: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  paddingVertical: 4,
                  gap: 3,
                }}
              >
                <View style={{ position: "relative" }}>
                  <Icon
                    name={item.icon}
                    size={20}
                    color={active ? theme.colors.accent : theme.colors.foregroundMuted}
                  />
                  {item.badge > 0 ? (
                    <View
                      style={{
                        position: "absolute",
                        top: -5,
                        right: -10,
                        minWidth: 16,
                        paddingHorizontal: 4,
                        borderRadius: 8,
                        backgroundColor: theme.colors.accent,
                        alignItems: "center",
                      }}
                    >
                      <Text style={{ color: theme.colors.accentForeground, fontSize: 9, fontWeight: "700" }}>
                        {item.badge > 99 ? "99+" : item.badge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text
                  style={{
                    color: active ? theme.colors.accent : theme.colors.foregroundMuted,
                    fontSize: 11,
                    fontWeight: active ? "700" : "500",
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* Create Channel Modal */}
      <Modal title="Create Channel" open={newChannelOpen} onOpenChange={setNewChannelOpen}>
        <Modal.Content>
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Channel name (lowercase slug)</Text>
            <TextInput
              placeholder="e.g. launch, backend, ops"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={chName}
              onChangeText={setChName}
              style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Description</Text>
            <TextInput
              placeholder="What topic does this channel coordinate?"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={chDesc}
              onChangeText={setChDesc}
              style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>绑定本地项目目录（可选）</Text>
            <TextInput
              placeholder="例如 ~/Developer/my-app"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={chProjectPath}
              onChangeText={setChProjectPath}
              style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Member bots (defaults to all if none picked)</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {bots.map((b) => {
                const picked = chMemberIds.includes(b.id);
                return (
                  <Pressable
                    key={b.id}
                    onPress={() =>
                      setChMemberIds((prev) =>
                        prev.includes(b.id) ? prev.filter((id) => id !== b.id) : [...prev, b.id],
                      )
                    }
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 12,
                      backgroundColor: picked ? theme.colors.accent : theme.colors.surface2,
                    }}
                  >
                    <Text style={{ color: picked ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 12 }}>
                      @{b.handle}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              onPress={() => void handleCreateChannel()}
              style={{ paddingVertical: 10, borderRadius: 8, backgroundColor: theme.colors.accent, alignItems: "center", marginTop: 6 }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontWeight: "600" }}>Create Channel</Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>

      {/* Create Bot Modal */}
      <Modal title="Create Bot" open={newBotOpen} onOpenChange={setNewBotOpen}>
        <Modal.Content>
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Name</Text>
            <TextInput
              placeholder="e.g. Ops, Reviewer, Designer"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={botName}
              onChangeText={setBotName}
              style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>@handle (used in channels)</Text>
            <TextInput
              placeholder="e.g. ops, review, design"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={botHandle}
              onChangeText={setBotHandle}
              style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Role & instructions</Text>
            <TextInput
              multiline
              placeholder="Describe what this bot owns and how it should respond..."
              placeholderTextColor={theme.colors.foregroundMuted}
              value={botRole}
              onChangeText={setBotRole}
              style={{ minHeight: 90, color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border, textAlignVertical: "top" }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>绑定本地项目目录（可选，留空使用独立工作区）</Text>
            <TextInput
              placeholder="例如 ~/Developer/my-repo"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={botCustomCwd}
              onChangeText={setBotCustomCwd}
              style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 10, borderRadius: 6, borderWidth: 1, borderColor: theme.colors.border }}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              {DEFAULT_BOT_COLORS.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => setBotColor(c)}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    backgroundColor: c,
                    borderWidth: botColor === c ? 2 : 0,
                    borderColor: theme.colors.foreground,
                  }}
                />
              ))}
            </View>
            {providers.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Provider (optional)</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  <Pressable
                    onPress={() => setBotProvider(undefined)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: botProvider === undefined ? theme.colors.accent : theme.colors.surface2,
                    }}
                  >
                    <Text style={{ color: botProvider === undefined ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 12 }}>
                      Host default
                    </Text>
                  </Pressable>
                  {providers.map((p) => (
                    <Pressable
                      key={p.id}
                      onPress={() => setBotProvider(p.id)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 6,
                        backgroundColor: botProvider === p.id ? theme.colors.accent : theme.colors.surface2,
                      }}
                    >
                      <Text style={{ color: botProvider === p.id ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 12 }}>
                        {p.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            <Pressable
              onPress={() => void handleCreateBot()}
              style={{ paddingVertical: 10, borderRadius: 8, backgroundColor: theme.colors.accent, alignItems: "center", marginTop: 6 }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontWeight: "600" }}>Create Bot</Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
