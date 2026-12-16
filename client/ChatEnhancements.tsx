import type {
  PluginAgentPanelProps,
  PluginChatFooterItemProps,
  PluginComposerPillItemProps,
  PluginComposerPillPopoverProps,
  PluginSurfaceProps,
  PluginTimelineItemProps,
} from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  ComposerPill,
  Icon,
  ScrollView,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { interruptBotTurnRpc, pluginSettings, stopProcJobRpc } from "../shared/contracts";
import type { ProcAlertCardData, ReminderCardData } from "../shared/types";
import { BotDetailPanel } from "./BotDetailPanel";
import { BOTS_SCREEN_ID } from "./SidebarSection";
import { formatBytes, formatElapsed, useBotDetail, useSummary } from "./state";

/**
 * Shown at the bottom of a Bot's native Paseo chat when the turn appears stuck
 * or in a crash-loop, letting the user interrupt ONLY the current turn without
 * touching managed background jobs.
 */
export function BotStuckFooter({ agentId, theme }: PluginChatFooterItemProps) {
  const toast = useToast();
  const { summary } = useSummary();
  const interruptTurn = useRpc(interruptBotTurnRpc);

  const bot = summary?.bots.find((b) => b.mainAgentId === agentId);
  if (!bot) return null;
  const diag = summary?.diagnostics.find((d) => d.botId === bot.id);
  if (!diag || (diag.status !== "stuck" && diag.status !== "crash_loop")) return null;

  const stuckMinutes = diag.stuckSinceMs
    ? Math.max(1, Math.floor((Date.now() - diag.stuckSinceMs) / 60_000))
    : 1;

  return (
    <View
      style={{
        marginTop: 6,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: diag.status === "stuck" ? theme.colors.statusWarning : theme.colors.statusDanger,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
        <Icon
          name="AlertTriangle"
          size={15}
          color={diag.status === "stuck" ? theme.colors.statusWarning : theme.colors.statusDanger}
        />
        <Text style={{ color: theme.colors.foreground, fontSize: 12, flex: 1 }}>
          {diag.status === "stuck"
            ? `@${bot.handle} has been quiet for ~${stuckMinutes}m on the current turn.`
            : `@${bot.handle} failed ${diag.consecutiveFailures} times in a row.`}
        </Text>
      </View>
      <Pressable
        onPress={() =>
          void interruptTurn({ botId: bot.id })
            .then((res) => toast.show(res.detail, { variant: "success" }))
            .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
        }
        style={{
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: 6,
          backgroundColor: theme.colors.statusWarning,
        }}
      >
        <Text style={{ color: "#111", fontSize: 12, fontWeight: "600" }}>Stop turn</Text>
      </Pressable>
    </View>
  );
}

function JobsPopover({ agentId, theme, openScreen, close }: PluginComposerPillPopoverProps) {
  const toast = useToast();
  const { summary } = useSummary();
  const bot = summary?.bots.find((b) => b.mainAgentId === agentId) ?? null;
  const { detail, refresh } = useBotDetail(bot?.id ?? null);
  const stopProc = useRpc(stopProcJobRpc);

  if (!bot) return null;
  const active = (detail?.jobs ?? []).filter((j) => j.state !== "exited");

  return (
    <View style={{ flex: 1, minHeight: 0, padding: 12, gap: 8 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 13 }}>
          @{bot.handle} · Background Jobs ({active.length})
        </Text>
        <Pressable
          onPress={() => {
            close();
            openScreen({ screenId: BOTS_SCREEN_ID, params: { botId: bot.id } });
          }}
        >
          <Text style={{ color: theme.colors.accent, fontSize: 12 }}>Open Ops</Text>
        </Pressable>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 6 }}>
        {active.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>No running jobs.</Text>
        ) : (
          active.map((job) => (
            <View
              key={job.id}
              style={{
                padding: 8,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 12 }}>
                  {job.name}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {formatElapsed(job.startedAt)} · {formatBytes(job.rssBytes)}
                </Text>
              </View>
              <Pressable
                onPress={() =>
                  void stopProc({ botId: bot.id, name: job.name })
                    .then(() => {
                      toast.show(`Stopped ${job.name}`, { variant: "success" });
                      void refresh();
                    })
                    .catch((err) => toast.error(err instanceof Error ? err.message : String(err)))
                }
                style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: theme.colors.statusDanger }}
              >
                <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>Stop</Text>
              </Pressable>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

/** Pill above a Bot's native composer showing running managed background jobs. */
export function BotJobsPill({ agentId, openPopover }: PluginComposerPillItemProps) {
  const { summary } = useSummary();
  const bot = summary?.bots.find((b) => b.mainAgentId === agentId);
  if (!bot) return null;
  const diag = summary?.diagnostics.find((d) => d.botId === bot.id);
  if (!diag || diag.runningJobs === 0) return null;

  return (
    <ComposerPill
      icon="Cpu"
      label={`${diag.runningJobs} job${diag.runningJobs > 1 ? "s" : ""}`}
      title="Managed background jobs"
      onPress={() => openPopover(JobsPopover)}
    />
  );
}

/** Agent tab panel for inspecting a Bot's Jobs, Reminders, Inbox & Memory inside Paseo's native agent view. */
export function BotOpsAgentPanel({ theme, params }: PluginAgentPanelProps) {
  const { summary, refresh } = useSummary();
  const bot = summary?.bots.find((b) => b.mainAgentId === params.agentId);
  if (!bot) {
    return (
      <View style={{ flex: 1, padding: 20, backgroundColor: theme.colors.surface0 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          This session does not belong to a Raft Bot. Open Raft Bots from the sidebar to create or manage bots.
        </Text>
      </View>
    );
  }
  return (
    <BotDetailPanel
      theme={theme}
      bot={bot}
      channels={summary?.channels ?? []}
      onBotUpdated={() => void refresh()}
    />
  );
}

export function ReminderTimelineCard({ item, theme }: PluginTimelineItemProps<ReminderCardData>) {
  return (
    <View
      style={{
        padding: 12,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="AlarmClock" size={15} color={theme.colors.accent} />
        <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
          Reminder · {item.data.title}
        </Text>
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
        Fired at {new Date(item.data.firedAt).toLocaleString()}
        {item.data.channelName ? ` · #${item.data.channelName}` : ""}
      </Text>
    </View>
  );
}

export function ProcAlertTimelineCard({ item, theme }: PluginTimelineItemProps<ProcAlertCardData>) {
  return (
    <View
      style={{
        padding: 12,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="Terminal" size={15} color={theme.colors.statusWarning} />
        <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 13 }}>
          Background Job Alert · {item.data.jobName}
        </Text>
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{item.data.detail}</Text>
    </View>
  );
}

export function BotsSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(pluginSettings);
  if (settings.status !== "ready") {
    return (
      <View style={{ flex: 1, padding: 16, backgroundColor: theme.colors.surface0 }}>
        <SettingsRow label="Raft Bots Settings" hint="Loading settings…" />
      </View>
    );
  }
  const values = settings.values;
  const revision = settings.revision;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <SettingsSection title="Long-Running Controls">
        <SettingsCard>
          <SettingsInput
            label="Stuck turn threshold (minutes)"
            hint="Show the Stop turn rescue banner after a running turn is quiet for this many minutes."
            initialValue={String(values.stuckThresholdMinutes)}
            onChangeText={(text) => {
              const n = Number.parseInt(text, 10);
              if (Number.isInteger(n) && n >= 1 && n <= 120) {
                void settings.save({ ...values, stuckThresholdMinutes: n }, revision);
              }
            }}
          />
          <SettingsInput
            label="Background job memory cap (MB)"
            hint="Default 4096 MB (0 disables memory cap enforcement)."
            initialValue={String(values.procMemoryMaxMb)}
            onChangeText={(text) => {
              const n = Number.parseInt(text, 10);
              if (Number.isInteger(n) && n >= 0 && n <= 65536) {
                void settings.save({ ...values, procMemoryMaxMb: n }, revision);
              }
            }}
          />
          <SettingsInput
            label="Max bot-to-bot @mention chain depth"
            hint="Prevents infinite @mention loops between bots in channels."
            initialValue={String(values.maxMentionDepth)}
            onChangeText={(text) => {
              const n = Number.parseInt(text, 10);
              if (Number.isInteger(n) && n >= 1 && n <= 12) {
                void settings.save({ ...values, maxMentionDepth: n }, revision);
              }
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Channel Coordination & Cold-Wake Context">
        <SettingsCard>
          <SettingsSwitch
            label="Freshness-checked Held Drafts"
            hint="When a channel moves while a bot is drafting, hold the draft and show what arrived so the bot can revise, send as-is, or stay silent."
            value={values.enableHeldDrafts}
            onValueChange={(next) => {
              void settings.save({ ...values, enableHeldDrafts: next }, revision);
            }}
          />
          <SettingsSwitch
            label="Idle session hibernation"
            hint="Automatically archive idle, oversized Paseo agent sessions after the idle threshold so they wake next time with Constructed Initial Context (background proc jobs stay running)."
            value={values.idleHibernateEnabled}
            onValueChange={(next) => {
              void settings.save({ ...values, idleHibernateEnabled: next }, revision);
            }}
          />
          <SettingsInput
            label="Cold-wake idle threshold (minutes)"
            hint="Hibernate or rotate long sessions after this many idle minutes (default 60)."
            initialValue={String(values.coldWakeIdleMinutes)}
            onChangeText={(text) => {
              const n = Number.parseInt(text, 10);
              if (Number.isInteger(n) && n >= 5 && n <= 1440) {
                void settings.save({ ...values, coldWakeIdleMinutes: n }, revision);
              }
            }}
          />
          <SettingsInput
            label="Minimum context tokens before rotation"
            hint="Rotate/hibernate an idle session once its real context usage reaches this many tokens (default 64000; 0 disables token trigger)."
            initialValue={String(values.coldWakeMinTokens)}
            onChangeText={(text) => {
              const n = Number.parseInt(text, 10);
              if (Number.isInteger(n) && n >= 0 && n <= 1_000_000) {
                void settings.save({ ...values, coldWakeMinTokens: n }, revision);
              }
            }}
          />
          <SettingsInput
            label="Minimum turns before cold-wake rotation"
            hint="Fallback threshold when token usage is unavailable: rotate an idle session once it reaches this many turns (default 12)."
            initialValue={String(values.coldWakeMinTurns)}
            onChangeText={(text) => {
              const n = Number.parseInt(text, 10);
              if (Number.isInteger(n) && n >= 1 && n <= 200) {
                void settings.save({ ...values, coldWakeMinTurns: n }, revision);
              }
            }}
          />
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
