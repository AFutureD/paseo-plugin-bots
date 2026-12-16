import type { BotDetailFrame, ChannelUpdateFrame, SummaryFrame } from "./types";

/**
 * Pure monotonic `serverSeq` adjudicator (inspired by Raft's sync-core).
 * Guarantees out-of-order subscription or RPC frames never roll back newer state.
 */
export interface ClientSyncState {
  summarySeq: number;
  summary: SummaryFrame | null;
  detailByBot: Record<string, { seq: number; frame: BotDetailFrame }>;
  channelById: Record<string, { seq: number; frame: ChannelUpdateFrame }>;
}

export function initialSyncState(): ClientSyncState {
  return {
    summarySeq: -1,
    summary: null,
    detailByBot: {},
    channelById: {},
  };
}

export function applySummaryFrame(state: ClientSyncState, frame: SummaryFrame): ClientSyncState {
  if (frame.serverSeq < state.summarySeq) return state;
  return {
    ...state,
    summarySeq: frame.serverSeq,
    summary: frame,
  };
}

export function applyDetailFrame(state: ClientSyncState, frame: BotDetailFrame): ClientSyncState {
  const existing = state.detailByBot[frame.botId];
  if (existing && frame.serverSeq < existing.seq) return state;
  return {
    ...state,
    detailByBot: {
      ...state.detailByBot,
      [frame.botId]: { seq: frame.serverSeq, frame },
    },
  };
}

export function applyChannelFrame(state: ClientSyncState, frame: ChannelUpdateFrame): ClientSyncState {
  const existing = state.channelById[frame.channelId];
  if (existing && frame.serverSeq < existing.seq) return state;
  return {
    ...state,
    channelById: {
      ...state.channelById,
      [frame.channelId]: { seq: frame.serverSeq, frame },
    },
  };
}
