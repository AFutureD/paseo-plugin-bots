import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Markdown, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo, useRef } from "react";
import { View } from "react-native";
import {
  actionToMessage,
  isAllowedExternalUrl,
  repairMessage,
  type ActionLike,
} from "../shared/openui/action-message";
import { hasOpenUiFence, splitOpenUi } from "../shared/openui/segment";
import { OpenUiBlock } from "./openui/block";

interface ChannelMessageBodyProps {
  text: string;
  channelId: string;
  messageId: string;
  authorHandle?: string;
  authorKind: "human" | "bot" | "system";
  theme: PluginTheme;
  compact?: boolean;
  onSendActionReply?: (text: string, replyToId: string) => Promise<void>;
}

/**
 * Renders channel message text as Markdown, upgrading any ```openui-lang / ```openui
 * fenced blocks inline into interactive OpenUI Generative UI cards.
 * Button clicks and form submissions automatically reply to the card's message in
 * the channel (addressing the authoring bot via `@handle`).
 */
export function ChannelMessageBody({
  text,
  channelId,
  messageId,
  authorHandle,
  authorKind,
  theme,
  compact = false,
  onSendActionReply,
}: ChannelMessageBodyProps) {
  const toast = useToast();
  const sendingRef = useRef(false);

  const segments = useMemo(() => {
    if (!hasOpenUiFence(text)) return null;
    const parsed = splitOpenUi(text, false);
    if (!parsed.some((seg) => seg.kind === "block")) return null;
    return parsed;
  }, [text]);

  const sendReply = useCallback(
    async (payload: string, toastText?: string) => {
      if (!onSendActionReply || sendingRef.current) return;
      sendingRef.current = true;
      try {
        const prefix = authorKind === "bot" && authorHandle ? `@${authorHandle} ` : "";
        await onSendActionReply(`${prefix}${payload}`, messageId);
        if (toastText) toast.show(toastText, { variant: "success" });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        sendingRef.current = false;
      }
    },
    [onSendActionReply, authorKind, authorHandle, messageId, toast],
  );

  const handleAction = useCallback(
    (event: ActionLike) => {
      if (event.type === "open_url") {
        const url = event.params?.url;
        if (typeof url === "string") {
          if (isAllowedExternalUrl(url)) {
            void openExternalUrl(url);
          } else {
            toast.show("已拦截不支持的链接协议", { variant: "warning" });
          }
        }
        return;
      }
      if (event.type === "continue_conversation") {
        const msg = actionToMessage(event);
        const label = authorKind === "bot" && authorHandle ? `已发送交互给 @${authorHandle}` : "已发送到频道";
        void sendReply(msg, label);
      }
    },
    [authorHandle, authorKind, sendReply, toast],
  );

  const handleRepair = useCallback(
    (code: string, errors: { code: string; message: string }[]) => {
      void sendReply(repairMessage(code, errors), "已请求 Bot 修复 OpenUI 卡片");
    },
    [sendReply],
  );

  if (!segments) {
    return <Markdown>{text}</Markdown>;
  }

  return (
    <View style={{ gap: 8 }}>
      {segments.map((segment, index) => {
        if (segment.kind === "text") {
          return <Markdown key={`t-${index}`}>{segment.text}</Markdown>;
        }
        return (
          <OpenUiBlock
            key={`b-${index}`}
            code={segment.code}
            complete={segment.complete}
            stateKey={`ch:${channelId}:${messageId}:${index}`}
            theme={theme}
            compact={compact}
            onAction={handleAction}
            onRepair={
              authorKind === "bot" && onSendActionReply
                ? (errors) => handleRepair(segment.code, errors)
                : undefined
            }
          />
        );
      })}
    </View>
  );
}
