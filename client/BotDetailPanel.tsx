import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  cancelReminderRpc,
  createReminderRpc,
  interruptBotTurnRpc,
  listProvidersRpc,
  readMemoryRpc,
  readProcLogsRpc,
  resetBotSessionRpc,
  restartBotSessionRpc,
  startProcJobRpc,
  stopProcJobRpc,
  toggleReminderRpc,
  updateBotRpc,
  writeMemoryRpc,
} from "../shared/contracts";
import { describeSchedule, parseDurationMs, parseRepeatRule } from "../shared/schedule";
import { DEFAULT_BOT_COLORS, type Bot, type Channel, type ProcJob } from "../shared/types";
import { formatBytes, formatElapsed, statusColor, statusLabel, useBotDetail } from "./state";

type DetailTab = "jobs" | "reminders" | "inbox" | "memory" | "profile";

interface BotDetailPanelProps {
  theme: PluginTheme;
  bot: Bot;
  channels: readonly Channel[];
  initialTab?: DetailTab;
  onBotUpdated?: () => void;
  onBotArchived?: () => void;
  onSessionChanged?: (newAgentId: string | null) => void;
}

function formatTokenCount(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  return `${(tokens / 1000).toFixed(tokens >= 100_000 ? 0 : 1)}k`;
}

export function BotDetailPanel({
  theme,
  bot,
  channels,
  initialTab = "jobs",
  onBotUpdated,
  onBotArchived,
  onSessionChanged,
}: BotDetailPanelProps) {
  const toast = useToast();
  const { detail, refresh } = useBotDetail(bot.id);
  const [tab, setTab] = useState<DetailTab>(initialTab);

  // Proc state
  const startProc = useRpc(startProcJobRpc);
  const stopProc = useRpc(stopProcJobRpc);
  const readLogs = useRpc(readProcLogsRpc);
  const interruptTurn = useRpc(interruptBotTurnRpc);
  const [stoppingJob, setStoppingJob] = useState<string | null>(null);
  const [logModal, setLogModal] = useState<{ name: string; text: string; bytes: number } | null>(null);
  const [showNewJob, setShowNewJob] = useState(false);
  const [jobName, setJobName] = useState("");
  const [jobCmd, setJobCmd] = useState("");
  const [jobRestart, setJobRestart] = useState<"no" | "on-failure" | "always">("no");

  // Reminder state
  const createReminder = useRpc(createReminderRpc);
  const cancelReminder = useRpc(cancelReminderRpc);
  const toggleReminder = useRpc(toggleReminderRpc);
  const [showNewRem, setShowNewRem] = useState(false);
  const [remTitle, setRemTitle] = useState("");
  const [remWhen, setRemWhen] = useState("15m");
  const [remChannelId, setRemChannelId] = useState<string | null>(null);

  // Memory state
  const readMem = useRpc(readMemoryRpc);
  const writeMem = useRpc(writeMemoryRpc);
  const [memText, setMemText] = useState("");
  const [todayLog, setTodayLog] = useState("");
  const [memLoadedFor, setMemLoadedFor] = useState<string | null>(null);

  // Profile & session lifecycle state
  const updateBot = useRpc(updateBotRpc);
  const listProviders = useRpc(listProvidersRpc);
  const restartSession = useRpc(restartBotSessionRpc);
  const resetSession = useRpc(resetBotSessionRpc);
  const [sessionBusy, setSessionBusy] = useState<"restart" | "reset" | null>(null);
  const [editName, setEditName] = useState(bot.name);
  const [editRole, setEditRole] = useState(bot.role);
  const [editColor, setEditColor] = useState(bot.color);
  const [editProvider, setEditProvider] = useState<string | null>(bot.provider ?? null);
  const [editModel, setEditModel] = useState<string | null>(bot.model ?? null);
  const [editCustomCwd, setEditCustomCwd] = useState(bot.customCwd ?? "");
  const [providers, setProviders] = useState<
    Array<{ id: string; label: string; models: Array<{ id: string; label: string }> }>
  >([]);

  useEffect(() => {
    setEditName(bot.name);
    setEditRole(bot.role);
    setEditColor(bot.color);
    setEditProvider(bot.provider ?? null);
    setEditModel(bot.model ?? null);
    setEditCustomCwd(bot.customCwd ?? "");
    setMemLoadedFor(null);
  }, [bot.id, bot.name, bot.role, bot.color, bot.provider, bot.model, bot.customCwd]);

  useEffect(() => {
    if (tab !== "profile" || providers.length > 0) return;
    void listProviders({})
      .then((res) => setProviders(res.providers))
      .catch(() => {});
  }, [tab, providers.length, listProviders]);

  useEffect(() => {
    if (tab !== "memory" || memLoadedFor === bot.id) return;
    void readMem({ botId: bot.id })
      .then((res) => {
        setMemText(res.text);
        setTodayLog(res.todayLog);
        setMemLoadedFor(bot.id);
      })
      .catch(() => {});
  }, [tab, bot.id, memLoadedFor, readMem]);

  const diag = detail?.diagnostic;
  const jobs = detail?.jobs ?? [];
  const reminders = detail?.reminders ?? [];
  const inbox = detail?.inbox ?? [];

  const handleStopJob = async (job: ProcJob) => {
    setStoppingJob(job.name);
    try {
      await stopProc({ botId: bot.id, name: job.name });
      toast.show(`Stopped job "${job.name}"`, { variant: "success" });
      setTimeout(() => void refresh(), 500);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setStoppingJob(null);
    }
  };

  const handleViewLogs = async (name: string) => {
    try {
      const res = await readLogs({ botId: bot.id, name, tail: 200 });
      setLogModal({ name, text: res.lines || "(empty log)", bytes: res.totalBytes });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStartJob = async () => {
    const parts = jobCmd.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return;
    try {
      await startProc({
        botId: bot.id,
        name: jobName.trim() || undefined,
        command: parts[0]!,
        args: parts.slice(1),
        restart: jobRestart === "no" ? { kind: "no" } : jobRestart === "always" ? { kind: "always" } : { kind: "on-failure", maxRetries: 5 },
      });
      setJobName("");
      setJobCmd("");
      setShowNewJob(false);
      toast.show("Background job started", { variant: "success" });
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateReminder = async () => {
    if (!remTitle.trim() || !remWhen.trim()) return;
    try {
      const delayMs = parseDurationMs(remWhen);
      const schedule = delayMs
        ? { kind: "once" as const, fireAt: new Date(Date.now() + delayMs).toISOString() }
        : parseRepeatRule(remWhen);
      await createReminder({
        botId: bot.id,
        title: remTitle.trim(),
        prompt: remTitle.trim(),
        schedule,
        targetChannelId: remChannelId,
      });
      setRemTitle("");
      setShowNewRem(false);
      toast.show("Reminder scheduled", { variant: "success" });
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInterrupt = async () => {
    try {
      const res = await interruptTurn({ botId: bot.id });
      toast.show(res.detail, { variant: res.interrupted ? "success" : "info" });
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRestartSession = async () => {
    if (sessionBusy) return;
    setSessionBusy("restart");
    try {
      const res = await restartSession({ botId: bot.id });
      toast.show(res.detail, { variant: res.restarted ? "success" : "info" });
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSessionBusy(null);
    }
  };

  const handleResetSession = async () => {
    if (sessionBusy) return;
    setSessionBusy("reset");
    try {
      const res = await resetSession({ botId: bot.id, openImmediately: true });
      toast.show(res.detail, { variant: "success" });
      onSessionChanged?.(res.agentId);
      onBotUpdated?.();
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSessionBusy(null);
    }
  };

  const tabs: { id: DetailTab; label: string; count?: number }[] = [
    { id: "jobs", label: "Jobs", count: jobs.filter((j) => j.state !== "exited").length },
    { id: "reminders", label: "Alarms", count: reminders.filter((r) => r.status === "scheduled").length },
    { id: "inbox", label: "Inbox", count: inbox.filter((i) => i.unread).length },
    { id: "memory", label: "Memory" },
    { id: "profile", label: "Profile" },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface1, borderLeftWidth: 1, borderLeftColor: theme.colors.border }}>
      {/* Status Banner */}
      <View
        style={{
          padding: 12,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: statusColor(diag?.status, theme) }} />
            <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }} numberOfLines={1}>
              @{bot.handle} · {statusLabel(diag?.status)}
            </Text>
          </View>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
            {diag?.sessionState === "dormant" ? "休眠中" : "会话在线"}
            {diag ? ` · ${diag.sessionTurns} 轮` : ""}
            {diag && diag.contextTokens > 0 ? ` · ${formatTokenCount(diag.contextTokens)} tokens` : ""}
            {diag && diag.constructedResets > 0 ? ` · 已冷换新 ${diag.constructedResets} 次` : ""}
          </Text>
        </View>
        {diag && (diag.status === "working" || diag.status === "stuck" || diag.status === "waiting_permission") ? (
          <Pressable
            onPress={() => void handleInterrupt()}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.statusWarning,
            }}
          >
            <Text style={{ color: "#111", fontSize: 11, fontWeight: "600" }}>Stop turn</Text>
          </Pressable>
        ) : null}
      </View>

      {/* Tabs (horizontally scrollable so all 5 tabs stay crisp on narrow phones) */}
      <View
        style={{
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 6, gap: 4, flexDirection: "row" }}
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => setTab(item.id)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 6,
                  backgroundColor: active ? theme.colors.accent : "transparent",
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: active ? "600" : "400",
                    color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                  }}
                >
                  {item.label}
                  {item.count ? ` (${item.count})` : ""}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {tab === "jobs" ? (
          <>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                Managed processes outlive turns & plugin reloads
              </Text>
              <Pressable
                onPress={() => setShowNewJob((v) => !v)}
                style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{showNewJob ? "Cancel" : "+ Start"}</Text>
              </Pressable>
            </View>

            {showNewJob ? (
              <View style={{ padding: 10, borderRadius: 8, backgroundColor: theme.colors.surface2, gap: 8 }}>
                <TextInput
                  placeholder="Job name (optional, e.g. dev-server)"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  value={jobName}
                  onChangeText={setJobName}
                  style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 8, borderRadius: 6, fontSize: 12 }}
                />
                <TextInput
                  placeholder="Command (e.g. node server.js)"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  value={jobCmd}
                  onChangeText={setJobCmd}
                  style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 8, borderRadius: 6, fontSize: 12 }}
                />
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(["no", "on-failure", "always"] as const).map((mode) => (
                    <Pressable
                      key={mode}
                      onPress={() => setJobRestart(mode)}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: jobRestart === mode ? theme.colors.accent : theme.colors.surface0,
                      }}
                    >
                      <Text style={{ fontSize: 11, color: jobRestart === mode ? theme.colors.accentForeground : theme.colors.foreground }}>
                        restart: {mode}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable
                  onPress={() => void handleStartJob()}
                  style={{ paddingVertical: 7, borderRadius: 6, backgroundColor: theme.colors.accent, alignItems: "center" }}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>Start job</Text>
                </Pressable>
              </View>
            ) : null}

            {jobs.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingVertical: 12 }}>
                No background jobs yet. Ask @{bot.handle} to start a dev server or watcher with `proc_start`, or click + Start.
              </Text>
            ) : (
              jobs.map((job) => (
                <View
                  key={job.id}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    gap: 4,
                  }}
                >
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
                      {job.name}
                    </Text>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "600",
                        color:
                          job.state === "running"
                            ? theme.colors.statusSuccess
                            : job.state === "restarting"
                              ? theme.colors.statusWarning
                              : theme.colors.foregroundMuted,
                      }}
                    >
                      {job.state === "running"
                        ? `running · ${formatElapsed(job.startedAt)}`
                        : job.state === "restarting"
                          ? `restarting #${job.restartCount}`
                          : `exited (${job.exitReason ?? job.exitCode ?? "-"})`}
                    </Text>
                  </View>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                    cmd: {job.command} · pid {job.pid ?? "-"} · mem {formatBytes(job.rssBytes)} / {formatBytes(job.memoryMaxBytes)}
                  </Text>
                  <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                    <Pressable
                      onPress={() => void handleViewLogs(job.name)}
                      style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface0 }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>Logs</Text>
                    </Pressable>
                    {job.state !== "exited" ? (
                      <Pressable
                        disabled={stoppingJob === job.name}
                        onPress={() => void handleStopJob(job)}
                        style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.statusDanger }}
                      >
                        <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>
                          {stoppingJob === job.name ? "Stopping…" : "Stop"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))
            )}
          </>
        ) : null}

        {tab === "reminders" ? (
          <>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                Persistent wake-up alarms
              </Text>
              <Pressable
                onPress={() => setShowNewRem((v) => !v)}
                style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface2 }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{showNewRem ? "Cancel" : "+ New"}</Text>
              </Pressable>
            </View>

            {showNewRem ? (
              <View style={{ padding: 10, borderRadius: 8, backgroundColor: theme.colors.surface2, gap: 8 }}>
                <TextInput
                  placeholder="What should the bot do when woken?"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  value={remTitle}
                  onChangeText={setRemTitle}
                  style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 8, borderRadius: 6, fontSize: 12 }}
                />
                <TextInput
                  placeholder='When: "15m", "2h", "every:30m", "daily@09:00", or cron'
                  placeholderTextColor={theme.colors.foregroundMuted}
                  value={remWhen}
                  onChangeText={setRemWhen}
                  style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 8, borderRadius: 6, fontSize: 12 }}
                />
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  <Pressable
                    onPress={() => setRemChannelId(null)}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 6,
                      backgroundColor: remChannelId === null ? theme.colors.accent : theme.colors.surface0,
                    }}
                  >
                    <Text style={{ fontSize: 11, color: remChannelId === null ? theme.colors.accentForeground : theme.colors.foreground }}>
                      DM
                    </Text>
                  </Pressable>
                  {channels.map((ch) => (
                    <Pressable
                      key={ch.id}
                      onPress={() => setRemChannelId(ch.id)}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: remChannelId === ch.id ? theme.colors.accent : theme.colors.surface0,
                      }}
                    >
                      <Text style={{ fontSize: 11, color: remChannelId === ch.id ? theme.colors.accentForeground : theme.colors.foreground }}>
                        #{ch.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable
                  onPress={() => void handleCreateReminder()}
                  style={{ paddingVertical: 7, borderRadius: 6, backgroundColor: theme.colors.accent, alignItems: "center" }}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>Schedule</Text>
                </Pressable>
              </View>
            ) : null}

            {reminders.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingVertical: 12 }}>
                No reminders yet. Ask @{bot.handle} to remind itself later, or add one above.
              </Text>
            ) : (
              reminders.map((rem) => {
                const targetCh = rem.targetChannelId ? channels.find((c) => c.id === rem.targetChannelId) : null;
                return (
                  <View
                    key={rem.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      gap: 4,
                    }}
                  >
                    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                      <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13, flex: 1 }}>
                        {rem.title}
                      </Text>
                      <Text style={{ fontSize: 11, color: theme.colors.foregroundMuted }}>{rem.status}</Text>
                    </View>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                      {describeSchedule(rem.schedule)}
                      {targetCh ? ` · #${targetCh.name}` : " · DM"}
                    </Text>
                    {rem.nextFireAt ? (
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                        Next: {new Date(rem.nextFireAt).toLocaleString()}
                      </Text>
                    ) : null}
                    {rem.status === "scheduled" || rem.status === "paused" ? (
                      <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                        <Pressable
                          onPress={() =>
                            void toggleReminder({ botId: bot.id, reminderId: rem.id, paused: rem.status === "scheduled" })
                              .then(() => refresh())
                          }
                          style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface0 }}
                        >
                          <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                            {rem.status === "scheduled" ? "Pause" : "Resume"}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() =>
                            void cancelReminder({ botId: bot.id, reminderId: rem.id }).then(() => refresh())
                          }
                          style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.surface0 }}
                        >
                          <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>Cancel</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </>
        ) : null}

        {tab === "inbox" ? (
          inbox.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, paddingVertical: 12 }}>
              Inbox is clear. Mentions, reminders, and job alerts queue here before waking @{bot.handle}.
            </Text>
          ) : (
            inbox.map((item) => (
              <View
                key={item.id}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: item.unread ? theme.colors.accent : theme.colors.border,
                  gap: 4,
                }}
              >
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 12, flex: 1 }}>
                    {item.title}
                    {item.count > 1 ? ` (×${item.count})` : ""}
                  </Text>
                  <Text style={{ fontSize: 11, color: theme.colors.foregroundMuted }}>{item.deliveryState}</Text>
                </View>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={4}>
                  {item.body}
                </Text>
              </View>
            ))
          )
        ) : null}

        {tab === "memory" ? (
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>MEMORY.md</Text>
            <TextInput
              multiline
              value={memText}
              onChangeText={setMemText}
              placeholder="Durable preferences, rules, and context injected into every session..."
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 160,
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: theme.colors.border,
                fontSize: 12,
                textAlignVertical: "top",
              }}
            />
            <Pressable
              onPress={() =>
                void writeMem({ botId: bot.id, text: memText })
                  .then(() => toast.show("Saved MEMORY.md", { variant: "success" }))
                  .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
              }
              style={{ paddingVertical: 8, borderRadius: 6, backgroundColor: theme.colors.accent, alignItems: "center" }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>Save memory</Text>
            </Pressable>
            <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13, marginTop: 6 }}>
              Today's Activity Log
            </Text>
            <View style={{ padding: 10, borderRadius: 8, backgroundColor: theme.colors.surface0 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {todayLog.trim() || "(no activity recorded today)"}
              </Text>
            </View>
          </View>
        ) : null}

        {tab === "profile" ? (
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>名称</Text>
            <TextInput
              value={editName}
              onChangeText={setEditName}
              style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface0, padding: 8, borderRadius: 6, fontSize: 13 }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>角色与指令</Text>
            <TextInput
              multiline
              value={editRole}
              onChangeText={setEditRole}
              style={{
                minHeight: 100,
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 8,
                borderRadius: 6,
                fontSize: 12,
                textAlignVertical: "top",
              }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              绑定本地项目目录（留空则使用 Bot 私有工作区）
            </Text>
            <TextInput
              value={editCustomCwd}
              onChangeText={setEditCustomCwd}
              placeholder="例如 ~/Developer/my-project"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                padding: 8,
                borderRadius: 6,
                fontSize: 12,
              }}
            />

            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>头像颜色</Text>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              {DEFAULT_BOT_COLORS.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => setEditColor(c)}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: c,
                    borderWidth: editColor === c ? 2 : 0,
                    borderColor: theme.colors.foreground,
                  }}
                />
              ))}
            </View>

            {providers.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Provider（修改后重启/重置会话生效）</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                  <Pressable
                    onPress={() => {
                      setEditProvider(null);
                      setEditModel(null);
                    }}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 6,
                      backgroundColor: editProvider === null ? theme.colors.accent : theme.colors.surface2,
                    }}
                  >
                    <Text
                      style={{
                        color: editProvider === null ? theme.colors.accentForeground : theme.colors.foreground,
                        fontSize: 11,
                      }}
                    >
                      跟随默认
                    </Text>
                  </Pressable>
                  {providers.map((p) => (
                    <Pressable
                      key={p.id}
                      onPress={() => {
                        setEditProvider(p.id);
                        setEditModel(null);
                      }}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 6,
                        backgroundColor: editProvider === p.id ? theme.colors.accent : theme.colors.surface2,
                      }}
                    >
                      <Text
                        style={{
                          color: editProvider === p.id ? theme.colors.accentForeground : theme.colors.foreground,
                          fontSize: 11,
                        }}
                      >
                        {p.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {editProvider ? (
                  (() => {
                    const models = providers.find((p) => p.id === editProvider)?.models ?? [];
                    if (models.length === 0) return null;
                    return (
                      <View style={{ gap: 5 }}>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>模型</Text>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                          {models.slice(0, 8).map((m) => (
                            <Pressable
                              key={m.id}
                              onPress={() => setEditModel(m.id)}
                              style={{
                                paddingHorizontal: 7,
                                paddingVertical: 3,
                                borderRadius: 6,
                                backgroundColor: editModel === m.id ? theme.colors.accent : theme.colors.surface2,
                              }}
                            >
                              <Text
                                style={{
                                  color: editModel === m.id ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                                  fontSize: 10,
                                }}
                              >
                                {m.label}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    );
                  })()
                ) : null}
              </View>
            ) : null}

            <Pressable
              onPress={() =>
                void updateBot({
                  botId: bot.id,
                  name: editName,
                  role: editRole,
                  color: editColor,
                  provider: editProvider,
                  model: editModel,
                  customCwd: editCustomCwd.trim() || null,
                })
                  .then(() => {
                    toast.show("已保存 Bot 配置", { variant: "success" });
                    onBotUpdated?.();
                  })
                  .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
              }
              style={{ paddingVertical: 8, borderRadius: 6, backgroundColor: theme.colors.accent, alignItems: "center" }}
            >
              <Text style={{ color: theme.colors.accentForeground, fontSize: 12, fontWeight: "600" }}>保存配置</Text>
            </Pressable>

            {/* Session Lifecycle Controls (Raft Restart vs Reset) */}
            <View
              style={{
                marginTop: 10,
                padding: 10,
                borderRadius: 8,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
                gap: 8,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 12 }}>
                对话会话进程
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 16 }}>
                Bot 的身份、工作区、MEMORY.md 和后台任务与当前会话解耦：重启进程会保留上下文，重置会话会归档旧上下文并开新会话。
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Pressable
                  disabled={sessionBusy !== null}
                  onPress={() => void handleRestartSession()}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    alignItems: "center",
                    opacity: sessionBusy ? 0.6 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                    {sessionBusy === "restart" ? "重启中…" : "重启进程 (保上下文)"}
                  </Text>
                </Pressable>
                <Pressable
                  disabled={sessionBusy !== null}
                  onPress={() => void handleResetSession()}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.statusWarning,
                    alignItems: "center",
                    opacity: sessionBusy ? 0.6 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.statusWarning, fontSize: 11, fontWeight: "600" }}>
                    {sessionBusy === "reset" ? "重置中…" : "重置会话 (换新上下文)"}
                  </Text>
                </Pressable>
              </View>
            </View>

            <Pressable
              onPress={() =>
                void updateBot({ botId: bot.id, archived: true })
                  .then(() => {
                    toast.show(`已归档 @${bot.handle}`, { variant: "info" });
                    onBotArchived?.();
                  })
                  .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
              }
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
                归档此 Bot（并停止其后台任务）
              </Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>

      <Modal
        title={logModal ? `Logs · ${logModal.name}` : "Logs"}
        icon={<Icon name="Terminal" size={16} color={theme.colors.foreground} />}
        open={logModal !== null}
        onOpenChange={(open) => {
          if (!open) setLogModal(null);
        }}
      >
        <Modal.Content>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            Size: {formatBytes(logModal?.bytes)}
          </Text>
          <View style={{ padding: 10, borderRadius: 8, backgroundColor: theme.colors.surface0 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 12, fontFamily: "monospace" }}>
              {logModal?.text ?? ""}
            </Text>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
