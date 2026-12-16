import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  PROC_ALERT_CARD_KIND,
  ProcAlertCardDataSchema,
  REMINDER_CARD_KIND,
  ReminderCardDataSchema,
} from "./shared/types";
import { BotsScreen } from "./client/BotsScreen";
import {
  BotJobsPill,
  BotOpsAgentPanel,
  BotStuckFooter,
  BotsSettingsScreen,
  ProcAlertTimelineCard,
  ReminderTimelineCard,
} from "./client/ChatEnhancements";
import { BOTS_SCREEN_ID, SidebarSection } from "./client/SidebarSection";

export default function contribute(client: PluginClientContext) {
  const cleanups: (() => void)[] = [];

  cleanups.push(
    client.addScreen({
      id: BOTS_SCREEN_ID,
      title: "Raft Bots",
      Component: BotsScreen,
    }),
  );

  cleanups.push(
    client.addSidebarHeaderItem({
      id: "raft-bots-sidebar",
      title: "Raft Bots",
      Component: SidebarSection,
    }),
  );

  if (typeof client.addChatFooterItem === "function") {
    cleanups.push(
      client.addChatFooterItem({
        id: "raft-bots-stuck-footer",
        Component: BotStuckFooter,
      }),
    );
  }

  if (typeof client.addComposerPillItem === "function") {
    cleanups.push(
      client.addComposerPillItem({
        id: "raft-bots-jobs-pill",
        title: "Background Jobs",
        Component: BotJobsPill,
      }),
    );
  }

  cleanups.push(
    client.addAgentPanel({
      id: "raft-bots-ops",
      title: "Bot Ops",
      icon: "Cpu",
      Component: BotOpsAgentPanel,
    }),
  );

  cleanups.push(
    client.addTimelineRenderer({
      kind: REMINDER_CARD_KIND,
      version: 1,
      schema: ReminderCardDataSchema,
      Component: ReminderTimelineCard,
    }),
  );

  cleanups.push(
    client.addTimelineRenderer({
      kind: PROC_ALERT_CARD_KIND,
      version: 1,
      schema: ProcAlertCardDataSchema,
      Component: ProcAlertTimelineCard,
    }),
  );

  if (typeof client.addSettingsScreen === "function") {
    cleanups.push(
      client.addSettingsScreen({
        id: "raft-bots-settings",
        title: "Raft Bots",
        icon: "Bot",
        Component: BotsSettingsScreen,
      }),
    );
  }

  cleanups.push(
    client.addCommandCenterItem({
      id: "open-raft-bots",
      title: "Open Raft Bots & Channels",
      icon: "Hash",
      keywords: ["bot", "channel", "raft", "jobs", "reminders"],
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: BOTS_SCREEN_ID });
      },
    }),
  );

  return () => {
    for (const stop of cleanups.reverse()) stop();
  };
}
