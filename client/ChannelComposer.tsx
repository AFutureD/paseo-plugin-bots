import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  Text,
  View,
  type NativeSyntheticEvent,
  type TextInput as RNTextInput,
  type TextInputKeyPressEventData,
  type TextInputSelectionChangeEventData,
} from "react-native";
import {
  applyAutocompleteSelection,
  detectAutocompleteTrigger,
  extractWillWakeBots,
  rankChannelCandidates,
  rankMentionCandidates,
  type AutocompleteItem,
} from "../shared/composer";
import type { Bot, BotDiagnostic, Channel, ChannelMessage, MessageAttachment } from "../shared/types";
import { formatBytes, statusColor } from "./state";
import {
  isDesktopWebPlatform,
  isImeComposingKeyEvent,
  readChannelDraft,
  writeChannelDraft,
} from "./web";

interface ChannelComposerProps {
  theme: PluginTheme;
  channel: Channel;
  allChannels: readonly Channel[];
  allBots: readonly Bot[];
  diagnostics: readonly BotDiagnostic[];
  compact?: boolean;
  sending: boolean;
  uploading?: boolean;
  replyTo?: ChannelMessage | null;
  attachments?: readonly MessageAttachment[];
  /** Incrementing token + text payload to insert text from outside (e.g. clicking a bot @handle in chat) */
  externalInsert?: { id: number; text: string } | null;
  onSend: (text: string) => Promise<boolean>;
  onAddMemberBot: (botId: string) => Promise<void>;
  onCancelReply?: () => void;
  onPickFiles?: () => void;
  onRemoveAttachment?: (attachmentId: string) => void;
}

const MIN_INPUT_HEIGHT = 40;
const MAX_INPUT_HEIGHT = 160;

export function ChannelComposer({
  theme,
  channel,
  allChannels,
  allBots,
  diagnostics,
  compact = false,
  sending,
  uploading = false,
  replyTo = null,
  attachments = [],
  externalInsert,
  onSend,
  onAddMemberBot,
  onCancelReply,
  onPickFiles,
  onRemoveAttachment,
}: ChannelComposerProps) {
  const inputRef = useRef<RNTextInput | null>(null);

  const [draft, setDraft] = useState<string>(() => readChannelDraft(channel.id));
  const [cursor, setCursor] = useState<number>(() => readChannelDraft(channel.id).length);
  const [focused, setFocused] = useState(false);
  const [inputHeight, setInputHeight] = useState(MIN_INPUT_HEIGHT);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const lastInsertIdRef = useRef<number>(0);

  // Restore per-channel draft when switching channels
  useEffect(() => {
    const saved = readChannelDraft(channel.id);
    setDraft(saved);
    setCursor(saved.length);
    setInputHeight(MIN_INPUT_HEIGHT);
    setActiveIndex(0);
    setDismissedTriggerKey(null);
  }, [channel.id]);

  // Apply external insert requests (e.g. clicking @handle on a message bubble)
  useEffect(() => {
    if (!externalInsert || externalInsert.id === lastInsertIdRef.current) return;
    lastInsertIdRef.current = externalInsert.id;
    setDraft((prev) => {
      const prefix = prev && !/\s$/.test(prev) ? `${prev} ` : prev;
      const next = `${prefix}${externalInsert.text}`;
      writeChannelDraft(channel.id, next);
      setCursor(next.length);
      return next;
    });
    inputRef.current?.focus();
  }, [externalInsert, channel.id]);

  const diagMap = useMemo(() => new Map(diagnostics.map((d) => [d.botId, d])), [diagnostics]);
  const memberBots = useMemo(
    () => allBots.filter((b) => !b.archived && channel.memberBotIds.includes(b.id)),
    [allBots, channel.memberBotIds],
  );

  const trigger = useMemo(() => detectAutocompleteTrigger(draft, cursor), [draft, cursor]);
  const triggerKey = trigger ? `${trigger.kind}:${trigger.start}:${trigger.query}` : null;

  useEffect(() => {
    if (!trigger) {
      setDismissedTriggerKey(null);
    }
    setActiveIndex(0);
  }, [trigger?.kind, trigger?.start, trigger?.query]);

  const mentionGroups = useMemo(
    () =>
      trigger?.kind === "mention"
        ? rankMentionCandidates(allBots, channel.memberBotIds, trigger.query)
        : null,
    [trigger, allBots, channel.memberBotIds],
  );

  const channelItems = useMemo(
    () =>
      trigger?.kind === "channel"
        ? rankChannelCandidates(allChannels, channel.id, trigger.query)
        : [],
    [trigger, allChannels, channel.id],
  );

  const items: AutocompleteItem[] = useMemo(() => {
    if (!trigger || dismissedTriggerKey === triggerKey) return [];
    if (trigger.kind === "mention") return mentionGroups?.items ?? [];
    return channelItems;
  }, [trigger, triggerKey, dismissedTriggerKey, mentionGroups, channelItems]);

  const popoverOpen = items.length > 0;
  const clampedActiveIndex = popoverOpen ? Math.min(activeIndex, items.length - 1) : 0;

  const willWakeBots = useMemo(() => extractWillWakeBots(draft, memberBots), [draft, memberBots]);
  const canSend = !sending && !uploading && (draft.trim().length > 0 || attachments.length > 0);
  const showDesktopHints = isDesktopWebPlatform();

  const updateDraftText = (next: string, nextCursor?: number) => {
    setDraft(next);
    writeChannelDraft(channel.id, next);
    if (nextCursor !== undefined) {
      setCursor(nextCursor);
    } else if (cursor > next.length) {
      setCursor(next.length);
    }
    if (!next) {
      setInputHeight(MIN_INPUT_HEIGHT);
    }
  };

  const handleChangeText = (next: string) => {
    // Advance cursor heuristically in case onSelectionChange lags behind on web
    const delta = next.length - draft.length;
    const guessedCursor = Math.max(0, Math.min(next.length, cursor + delta));
    setDraft(next);
    setCursor(guessedCursor);
    writeChannelDraft(channel.id, next);
    if (!next) {
      setInputHeight(MIN_INPUT_HEIGHT);
    }
  };

  const handleSelectionChange = (e: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => {
    const end = e.nativeEvent.selection?.end;
    if (typeof end === "number") {
      setCursor(end);
    }
  };

  const insertTriggerChar = (ch: "@" | "#") => {
    const safePos = Math.max(0, Math.min(cursor, draft.length));
    const before = draft.slice(0, safePos);
    const after = draft.slice(safePos);
    const needsLeadSpace = before.length > 0 && !/[\s(\[{"']$/.test(before);
    const inserted = needsLeadSpace ? ` ${ch}` : ch;
    const next = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    setDismissedTriggerKey(null);
    updateDraftText(next, nextCursor);
    inputRef.current?.focus();
  };

  const selectCandidate = (item: AutocompleteItem) => {
    if (!trigger) return;
    if (item.kind === "mention") {
      const { nextText, nextCursor } = applyAutocompleteSelection(draft, trigger, `@${item.bot.handle}`);
      updateDraftText(nextText, nextCursor);
      if (!item.inChannel) {
        void onAddMemberBot(item.bot.id);
      }
    } else {
      const { nextText, nextCursor } = applyAutocompleteSelection(draft, trigger, `#${item.channel.name}`);
      updateDraftText(nextText, nextCursor);
    }
    setActiveIndex(0);
    setDismissedTriggerKey(null);
    inputRef.current?.focus();
  };

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if ((!trimmed && attachments.length === 0) || sending || uploading) return;
    const ok = await onSend(trimmed);
    if (ok) {
      updateDraftText("", 0);
      setDismissedTriggerKey(null);
      inputRef.current?.focus();
    }
  };

  const handleKeyPress = (e: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    if (isImeComposingKeyEvent(e)) return;

    const ne = e.nativeEvent as TextInputKeyPressEventData & {
      shiftKey?: boolean;
      metaKey?: boolean;
      ctrlKey?: boolean;
      altKey?: boolean;
    };
    const key = ne.key;

    if (popoverOpen) {
      if (key === "ArrowDown") {
        e.preventDefault?.();
        setActiveIndex((prev) => (prev + 1) % items.length);
        return;
      }
      if (key === "ArrowUp") {
        e.preventDefault?.();
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
        return;
      }
      if (key === "Enter" || key === "Tab") {
        e.preventDefault?.();
        const chosen = items[clampedActiveIndex];
        if (chosen) selectCandidate(chosen);
        return;
      }
      if (key === "Escape") {
        e.preventDefault?.();
        if (triggerKey) setDismissedTriggerKey(triggerKey);
        return;
      }
    }

    // Send on Enter (desktop/web), newline on Shift+Enter, also allow Cmd/Ctrl+Enter
    if (key === "Enter") {
      const isModEnter = Boolean(ne.metaKey || ne.ctrlKey);
      const isPlainEnter = !ne.shiftKey && !ne.altKey && !ne.metaKey && !ne.ctrlKey;
      if (isModEnter || (showDesktopHints && isPlainEnter)) {
        e.preventDefault?.();
        void handleSubmit();
      }
    }
  };

  const renderMentionRow = (item: AutocompleteItem & { kind: "mention" }, flatIndex: number) => {
    const active = flatIndex === clampedActiveIndex;
    const diag = diagMap.get(item.bot.id);
    return (
      <Pressable
        key={item.bot.id}
        onPress={() => selectCandidate(item)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingVertical: 7,
          borderRadius: 6,
          backgroundColor: active ? theme.colors.surface2 : "transparent",
          borderLeftWidth: 2,
          borderLeftColor: active ? theme.colors.accent : "transparent",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              backgroundColor: item.bot.color,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>
              {item.bot.name.slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                {item.bot.name}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                @{item.bot.handle}
              </Text>
            </View>
            {item.bot.role ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }} numberOfLines={1}>
                {item.bot.role}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {!item.inChannel ? (
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 4,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
                + 加入频道
              </Text>
            </View>
          ) : (
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                backgroundColor: statusColor(diag?.status, theme),
              }}
            />
          )}
        </View>
      </Pressable>
    );
  };

  const renderChannelRow = (item: AutocompleteItem & { kind: "channel" }, flatIndex: number) => {
    const active = flatIndex === clampedActiveIndex;
    return (
      <Pressable
        key={item.channel.id}
        onPress={() => selectCandidate(item)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingVertical: 7,
          borderRadius: 6,
          backgroundColor: active ? theme.colors.surface2 : "transparent",
          borderLeftWidth: 2,
          borderLeftColor: active ? theme.colors.accent : "transparent",
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          <Icon name="Hash" size={13} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
            {item.channel.name}
          </Text>
          {item.channel.description ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flex: 1 }} numberOfLines={1}>
              {item.channel.description}
            </Text>
          ) : null}
        </View>
        {item.isCurrent ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>当前</Text>
        ) : null}
      </Pressable>
    );
  };

  return (
    <View
      style={{
        paddingHorizontal: compact ? 10 : 14,
        paddingTop: 8,
        paddingBottom: compact ? 10 : 12,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        gap: 8,
      }}
    >
      {/* Floating Autocomplete Popover */}
      {popoverOpen ? (
        <View
          style={{
            borderRadius: 10,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
            overflow: "hidden",
            maxHeight: 230,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              {trigger?.kind === "mention" ? "提及 Bot (@)" : "引用频道 (#)"}
            </Text>
            {showDesktopHints ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                ↑↓ 选择 · Enter / Tab 确认 · Esc 关闭
              </Text>
            ) : null}
          </View>

          <ScrollView
            style={{ maxHeight: 195 }}
            contentContainerStyle={{ padding: 4, gap: 2 }}
            keyboardShouldPersistTaps="handled"
          >
            {trigger?.kind === "mention" && mentionGroups ? (
              <>
                {mentionGroups.inChannel.length > 0 ? (
                  <>
                    <Text
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: 10,
                        fontWeight: "700",
                        paddingHorizontal: 8,
                        paddingTop: 4,
                        paddingBottom: 2,
                      }}
                    >
                      本频道成员
                    </Text>
                    {mentionGroups.inChannel.map((item, idx) => renderMentionRow(item, idx))}
                  </>
                ) : null}
                {mentionGroups.notInChannel.length > 0 ? (
                  <>
                    <Text
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: 10,
                        fontWeight: "700",
                        paddingHorizontal: 8,
                        paddingTop: mentionGroups.inChannel.length > 0 ? 8 : 4,
                        paddingBottom: 2,
                      }}
                    >
                      其他 Bot（选择将自动加入本频道）
                    </Text>
                    {mentionGroups.notInChannel.map((item, idx) =>
                      renderMentionRow(item, mentionGroups.inChannel.length + idx),
                    )}
                  </>
                ) : null}
              </>
            ) : (
              channelItems.map((item, idx) => renderChannelRow(item, idx))
            )}
          </ScrollView>
        </View>
      ) : null}

      {/* Framed Raft-Style Composer */}
      <View
        style={{
          borderRadius: 12,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: theme.colors.border,
          overflow: "hidden",
        }}
      >
        {/* Reply-quote preview bar */}
        {replyTo ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 12,
              paddingVertical: 6,
              backgroundColor: theme.colors.surface1,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              <Icon name="CornerUpLeft" size={12} color={theme.colors.accent} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, flex: 1 }} numberOfLines={1}>
                回复 {replyTo.authorHandle ? `@${replyTo.authorHandle}` : replyTo.authorName}: {replyTo.text}
              </Text>
            </View>
            <Pressable onPress={() => onCancelReply?.()} style={{ padding: 2 }}>
              <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        ) : null}

        {/* Staged attachments */}
        {attachments.length > 0 ? (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 6,
              paddingHorizontal: 10,
              paddingTop: 8,
            }}
          >
            {attachments.map((att) => (
              <View
                key={att.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Icon
                  name={att.mimeType.startsWith("image/") ? "Image" : "FileText"}
                  size={12}
                  color={theme.colors.accent}
                />
                <Text style={{ color: theme.colors.foreground, fontSize: 11, maxWidth: 160 }} numberOfLines={1}>
                  {att.name}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                  {formatBytes(att.sizeBytes)}
                </Text>
                <Pressable onPress={() => onRemoveAttachment?.(att.id)}>
                  <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        <TextInput
          ref={inputRef}
          multiline
          placeholder={
            compact
              ? `发消息到 #${channel.name}…`
              : `给 #${channel.name} 发消息… 频道内所有 Bot 都会看到，@ 可重点点名`
          }
          placeholderTextColor={theme.colors.foregroundMuted}
          value={draft}
          onChangeText={handleChangeText}
          onSelectionChange={handleSelectionChange}
          onKeyPress={handleKeyPress}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onContentSizeChange={(e) => {
            const h = e.nativeEvent.contentSize?.height;
            if (typeof h === "number" && Number.isFinite(h)) {
              setInputHeight(Math.max(MIN_INPUT_HEIGHT, Math.min(MAX_INPUT_HEIGHT, Math.ceil(h) + 8)));
            }
          }}
          underlineColorAndroid="transparent"
          style={{
            minHeight: MIN_INPUT_HEIGHT,
            height: inputHeight,
            maxHeight: MAX_INPUT_HEIGHT,
            paddingHorizontal: 13,
            paddingTop: 10,
            paddingBottom: 6,
            color: theme.colors.foreground,
            backgroundColor: "transparent",
            borderWidth: 0,
            ...(showDesktopHints
              ? {
                  outlineStyle: "none" as never,
                  outlineWidth: 0,
                  outlineColor: "transparent",
                }
              : {}),
            fontSize: 13,
            lineHeight: 19,
            textAlignVertical: "top",
          }}
        />

        {/* Bottom Toolbar */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 8,
            paddingBottom: 7,
            paddingTop: 4,
            gap: 8,
          }}
        >
          {/* Left: @ / # triggers + live Will-wake pill or quick chips */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flex: 1, flexWrap: "wrap" }}>
            <Pressable
              onPress={() => insertTriggerChar("@")}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: trigger?.kind === "mention" ? theme.colors.surface2 : "transparent",
                flexDirection: "row",
                alignItems: "center",
                gap: 3,
              }}
            >
              <Icon name="AtSign" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>

            <Pressable
              onPress={() => insertTriggerChar("#")}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: trigger?.kind === "channel" ? theme.colors.surface2 : "transparent",
                flexDirection: "row",
                alignItems: "center",
                gap: 3,
              }}
            >
              <Icon name="Hash" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>

            {showDesktopHints && onPickFiles ? (
              <Pressable
                disabled={uploading}
                onPress={() => onPickFiles()}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 4,
                  borderRadius: 6,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  opacity: uploading ? 0.5 : 1,
                }}
              >
                <Icon name="Paperclip" size={14} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}

            {willWakeBots.length > 0 ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 10,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Icon name="Zap" size={11} color={theme.colors.accent} />
                <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                  重点点名 {willWakeBots.map((b) => `@${b.handle}`).join(" ")}
                </Text>
              </View>
            ) : memberBots.length > 0 && !draft ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                {memberBots.slice(0, 4).map((bot) => {
                  const diag = diagMap.get(bot.id);
                  return (
                    <Pressable
                      key={bot.id}
                      onPress={() => {
                        const next = `@${bot.handle} `;
                        updateDraftText(next, next.length);
                        inputRef.current?.focus();
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingHorizontal: 7,
                        paddingVertical: 2,
                        borderRadius: 10,
                        backgroundColor: theme.colors.surface1,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                      }}
                    >
                      <View
                        style={{
                          width: 5,
                          height: 5,
                          borderRadius: 3,
                          backgroundColor: statusColor(diag?.status, theme),
                        }}
                      />
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                        @{bot.handle}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>

          {/* Right: Send-key hint + Send button */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {showDesktopHints && (focused || draft.length > 0) ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                Enter 发送 · Shift+Enter 换行
              </Text>
            ) : null}

            <Pressable
              disabled={!canSend}
              onPress={() => void handleSubmit()}
              style={{
                width: compact ? 36 : 30,
                height: compact ? 36 : 30,
                borderRadius: compact ? 10 : 8,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: canSend ? theme.colors.accent : theme.colors.surface2,
                opacity: sending ? 0.6 : 1,
              }}
            >
              <Icon
                name="ArrowUp"
                size={compact ? 18 : 16}
                color={canSend ? theme.colors.accentForeground : theme.colors.foregroundMuted}
              />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}
