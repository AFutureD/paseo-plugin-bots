import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { useSummary } from "./state";

export const BOTS_SCREEN_ID = "raft-bots";

export function SidebarSection({ theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const { summary } = useSummary();
  const isBotsScreen = currentScreen?.screenId === BOTS_SCREEN_ID;

  const totalRunningJobs = (summary?.diagnostics ?? []).reduce((sum, d) => sum + d.runningJobs, 0);
  const anyAttention = (summary?.diagnostics ?? []).some(
    (d) => d.status === "stuck" || d.status === "waiting_permission" || d.status === "crash_loop",
  );
  const totalUnread = (summary?.channels ?? []).reduce(
    (sum, ch) => sum + Math.max(0, ch.version - ch.humanLastReadVersion),
    0,
  );

  return (
    <SidebarRow
      id="raft-bots-home"
      icon="Bot"
      label="Raft Bots"
      active={isBotsScreen}
      trailing={
        anyAttention ? (
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: theme.colors.statusWarning,
            }}
          />
        ) : totalUnread > 0 ? (
          <View
            style={{
              minWidth: 16,
              paddingHorizontal: 4,
              borderRadius: 8,
              backgroundColor: theme.colors.accent,
              alignItems: "center",
            }}
          >
            <Text style={{ fontSize: 10, color: theme.colors.accentForeground, fontWeight: "700" }}>
              {totalUnread > 99 ? "99+" : totalUnread}
            </Text>
          </View>
        ) : totalRunningJobs > 0 ? (
          <Text style={{ fontSize: 11, color: theme.colors.foregroundMuted }}>{totalRunningJobs}j</Text>
        ) : null
      }
      onPress={() => openScreen({ screenId: BOTS_SCREEN_ID })}
    />
  );
}
