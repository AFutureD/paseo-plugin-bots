import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useCallback, useEffect, useState } from "react";
import {
  getBotDetailRpc,
  getSummaryRpc,
  listChannelMessagesRpc,
  subscribeBotDetailSub,
  subscribeChannelSub,
  subscribeSummarySub,
} from "../shared/contracts";
import { applyChannelFrame, applyDetailFrame, applySummaryFrame, initialSyncState } from "../shared/sync";
import type {
  BotActivityStatus,
  BotDetailFrame,
  ChannelMessage,
  SummaryFrame,
} from "../shared/types";

export function useSummary() {
  const fetchSummary = useRpc(getSummaryRpc);
  const [sync, setSync] = useState(initialSyncState);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const frame = await fetchSummary({});
      setSync((prev) => applySummaryFrame(prev, frame));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [fetchSummary]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useSubscription(subscribeSummarySub, {}, (frame) => {
    setSync((prev) => applySummaryFrame(prev, frame));
    setError(null);
  });

  return {
    summary: sync.summary as SummaryFrame | null,
    error,
    refresh,
  };
}

export function useBotDetail(botId: string | null) {
  const fetchDetail = useRpc(getBotDetailRpc);
  const [sync, setSync] = useState(initialSyncState);

  const refresh = useCallback(async () => {
    if (!botId) return;
    try {
      const frame = await fetchDetail({ botId });
      setSync((prev) => applyDetailFrame(prev, frame));
    } catch {
      // Ignore transient errors while switching bots.
    }
  }, [botId, fetchDetail]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useSubscription(subscribeBotDetailSub, { botId }, (frame) => {
    setSync((prev) => applyDetailFrame(prev, frame));
  });

  const detail: BotDetailFrame | null = botId ? sync.detailByBot[botId]?.frame ?? null : null;
  return { detail, refresh };
}

export function useChannelMessages(channelId: string | null) {
  const listMessages = useRpc(listChannelMessagesRpc);
  const [sync, setSync] = useState(initialSyncState);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!channelId) return;
    setLoading(true);
    try {
      const res = await listMessages({ channelId, limit: 150 });
      setSync((prev) =>
        applyChannelFrame(prev, {
          serverSeq: res.serverSeq,
          channelId,
          messages: res.messages,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [channelId, listMessages]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useSubscription(subscribeChannelSub, { channelId }, (frame) => {
    setSync((prev) => applyChannelFrame(prev, frame));
  });

  const messages: ChannelMessage[] = channelId
    ? sync.channelById[channelId]?.frame.messages ?? []
    : [];

  return { messages, loading, refresh };
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatElapsed(isoDate: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(isoDate)) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ${min % 60}m`;
  return `${Math.floor(hr / 24)}d ${hr % 24}h`;
}

export function statusColor(status: BotActivityStatus | undefined, theme: PluginTheme): string {
  switch (status) {
    case "working":
      return theme.colors.statusSuccess;
    case "waiting_permission":
    case "stuck":
      return theme.colors.statusWarning;
    case "crash_loop":
    case "error":
      return theme.colors.statusDanger;
    default:
      return theme.colors.foregroundMuted;
  }
}

export function statusLabel(status: BotActivityStatus | undefined): string {
  switch (status) {
    case "working":
      return "Working";
    case "waiting_permission":
      return "Needs approval";
    case "stuck":
      return "Stuck";
    case "crash_loop":
      return "Crash loop";
    case "error":
      return "Error";
    default:
      return "Idle";
  }
}
