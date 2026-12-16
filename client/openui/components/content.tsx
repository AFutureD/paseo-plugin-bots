import { openExternalUrl } from "@getpaseo/plugin/client";
import { Icon, Markdown, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Image as RNImage, Pressable, Text, View } from "react-native";
import { isAllowedExternalUrl } from "../../../shared/openui/action-message";
import { useIsStreaming, useStateField, useTriggerAction, type ActionPlan } from "../openui";
import { MONOSPACE, toneColor, useOpenUiTheme } from "../theme";
import { childProps, num, str, type RenderProps } from "./helpers";
import { SafeIcon } from "./safe-icon";

interface SourceItem {
  title: string;
  sourceName?: string;
  url?: string;
}

export function CardView({
  props,
  renderNode,
}: RenderProps<{ children: unknown[]; sources: SourceItem[] }>) {
  const { theme, compact } = useOpenUiTheme();
  const toast = useToast();
  const sources = (props.sources ?? []).filter((item) => item && typeof item === "object" && typeof item.title === "string");
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: compact ? 12 : 16,
        gap: 12,
      }}
    >
      {renderNode(props.children)}
      {sources.length > 0 ? (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingTop: 10,
            gap: 6,
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>Sources</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {sources.map((src, index) => {
              const label = src.sourceName ? `[${index + 1}] ${src.title} · ${src.sourceName}` : `[${index + 1}] ${src.title}`;
              const hasUrl = typeof src.url === "string" && src.url.trim() !== "";
              const badge = (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface2,
                  }}
                >
                  <Text numberOfLines={1} style={{ color: hasUrl ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 11, maxWidth: 240 }}>
                    {label}
                  </Text>
                  {hasUrl ? <Icon name="ExternalLink" size={11} color={theme.colors.accent} /> : null}
                </View>
              );
              if (!hasUrl) return <View key={index}>{badge}</View>;
              return (
                <Pressable
                  key={index}
                  accessibilityRole="link"
                  accessibilityLabel={src.title}
                  onPress={() => {
                    if (src.url && isAllowedExternalUrl(src.url)) void openExternalUrl(src.url);
                    else toast.show("Blocked unsupported link protocol", { variant: "warning" });
                  }}
                  style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                >
                  {badge}
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function CardHeaderView({ props }: RenderProps<{ title: string; subtitle: string }>) {
  const { theme } = useOpenUiTheme();
  if (!props.title && !props.subtitle) return null;
  return (
    <View style={{ gap: 2 }}>
      {props.title ? (
        <Text selectable style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
          {props.title}
        </Text>
      ) : null}
      {props.subtitle ? (
        <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          {props.subtitle}
        </Text>
      ) : null}
    </View>
  );
}

export function InlineHeaderView({ props }: RenderProps<{ heading: string; description: string }>) {
  const { theme } = useOpenUiTheme();
  const heading = str(props.heading);
  if (!heading && !props.description) return null;
  return (
    <View style={{ gap: 2, paddingTop: 2 }}>
      {heading ? (
        <Text selectable style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
          {heading}
        </Text>
      ) : null}
      {props.description ? (
        <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {str(props.description)}
        </Text>
      ) : null}
    </View>
  );
}

const TEXT_SIZES: Record<string, { fontSize: number; fontWeight: "400" | "600" | "700" }> = {
  small: { fontSize: 12, fontWeight: "400" },
  default: { fontSize: 14, fontWeight: "400" },
  large: { fontSize: 17, fontWeight: "400" },
  "small-heavy": { fontSize: 12, fontWeight: "600" },
  "large-heavy": { fontSize: 18, fontWeight: "700" },
};

export function TextContentView({ props }: RenderProps<{ text: string; size: string }>) {
  const { theme } = useOpenUiTheme();
  const size = TEXT_SIZES[props.size ?? "default"] ?? TEXT_SIZES.default;
  return (
    <Text selectable style={{ color: theme.colors.foreground, lineHeight: size.fontSize * 1.45, ...size }}>
      {str(props.text)}
    </Text>
  );
}

export function MarkdownView({ props }: RenderProps<{ textMarkdown: string; variant: string }>) {
  const { theme } = useOpenUiTheme();
  const boxed = props.variant === "card" || props.variant === "sunk";
  const body = <Markdown>{str(props.textMarkdown)}</Markdown>;
  if (!boxed) return body;
  return (
    <View
      style={{
        backgroundColor: props.variant === "sunk" ? theme.colors.surface0 : theme.colors.surface2,
        borderRadius: 8,
        padding: 12,
      }}
    >
      {body}
    </View>
  );
}

const CALLOUT_ICONS: Record<string, string> = {
  info: "Info",
  warning: "TriangleAlert",
  error: "CircleX",
  success: "CircleCheck",
  neutral: "MessageSquare",
};

export function CalloutView({
  props,
}: RenderProps<{ variant: string; title: string; description: string; visible: unknown }>) {
  const { theme } = useOpenUiTheme();
  const field = useStateField("visible", props.visible);
  // Honor both reactive `$visible` bindings and literal `false`.
  if (field.isReactive) {
    if (!(field.value === true || field.value === "true")) return null;
  } else if (props.visible === false) {
    return null;
  }
  const variant = props.variant ?? "info";
  const color = toneColor(theme, variant);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        padding: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: color,
        backgroundColor: theme.colors.surface2,
      }}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon name={CALLOUT_ICONS[variant] ?? "Info"} size={16} color={color} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        {props.title ? (
          <Text selectable style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: 14 }}>
            {props.title}
          </Text>
        ) : null}
        {props.description ? (
          <Text selectable style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 19 }}>
            {props.description}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function CodeBlockView({ props }: RenderProps<{ language: string; codeString: string }>) {
  const { theme } = useOpenUiTheme();
  const toast = useToast();
  const code = str(props.codeString);
  return (
    <View style={{ borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, overflow: "hidden" }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 12,
          paddingVertical: 6,
          backgroundColor: theme.colors.surface2,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{str(props.language, "code")}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy code"
          hitSlop={8}
          onPress={() => {
            void copyText(code).then(
              () => toast.show("Copied", { variant: "success" }),
              () => toast.show("Could not copy code", { variant: "error" }),
            );
          }}
        >
          <Icon name="Copy" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <ScrollView horizontal style={{ backgroundColor: theme.colors.surface0 }}>
        <Text selectable style={{ color: theme.colors.foreground, fontFamily: MONOSPACE, fontSize: 12.5, lineHeight: 19, padding: 12 }}>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

export function ImageView({ props }: RenderProps<{ alt: string; src: string }>) {
  const { theme } = useOpenUiTheme();
  const src = str(props.src);
  const [ratio, setRatio] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  // Reset aspect ratio and error state when the image URL changes (e.g. while streaming).
  useEffect(() => {
    setRatio(null);
    setFailed(false);
  }, [src]);

  if (!/^https:\/\//i.test(src) || failed) {
    return props.alt ? (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontStyle: "italic" }}>{props.alt}</Text>
    ) : null;
  }
  return (
    <RNImage
      accessibilityLabel={str(props.alt)}
      source={{ uri: src }}
      resizeMode="contain"
      onLoad={(event) => {
        const { width, height } = event.nativeEvent.source ?? {};
        if (width && height) setRatio(width / height);
      }}
      onError={() => setFailed(true)}
      style={{
        width: "100%",
        aspectRatio: ratio ?? 16 / 9,
        maxHeight: 360,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
      }}
    />
  );
}

export function SeparatorView() {
  const { theme } = useOpenUiTheme();
  return <View style={{ height: 1, backgroundColor: theme.colors.border }} />;
}

export function TagPill({ text, tone }: { text: string; tone?: string }) {
  const { theme } = useOpenUiTheme();
  const color = toneColor(theme, tone);
  return (
    <View
      style={{
        alignSelf: "flex-start",
        borderRadius: 999,
        borderWidth: 1,
        borderColor: tone && tone !== "neutral" ? color : theme.colors.border,
        backgroundColor: theme.colors.surface2,
        paddingHorizontal: 8,
        paddingVertical: 2,
      }}
    >
      <Text style={{ color: tone && tone !== "neutral" ? color : theme.colors.foreground, fontSize: 12 }}>{text}</Text>
    </View>
  );
}

export function TagView({ props }: RenderProps<{ text: string; variant: string }>) {
  return <TagPill text={str(props.text)} tone={props.variant} />;
}

export function TagBlockView({ props }: RenderProps<{ tags: string[] }>) {
  const tags = (props.tags ?? []).filter((tag): tag is string => typeof tag === "string");
  if (!tags.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {tags.map((tag, index) => (
        <TagPill key={`${tag}-${index}`} text={tag} />
      ))}
    </View>
  );
}

export function ContextCardBlockView({
  props,
}: RenderProps<{ items: unknown[]; action: unknown }>) {
  const { theme, compact } = useOpenUiTheme();
  const triggerAction = useTriggerAction();
  const isStreaming = useIsStreaming();
  const lastTapRef = useRef(0);
  const items = childProps(props.items);
  const action = props.action as ActionPlan | undefined;
  if (!items.length) return null;

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
      {items.map((item, index) => {
        const id = str(item.id, `ctx-${index}`);
        const title = str(item.title);
        const body = str(item.body);
        const itemTone = typeof item.tone === "string" ? item.tone : undefined;
        const iconName = typeof item.icon === "string" ? item.icon : undefined;
        const accent = itemTone && itemTone !== "neutral" ? toneColor(theme, itemTone) : theme.colors.border;
        const iconColor = itemTone && itemTone !== "neutral" ? accent : theme.colors.accent;
        const cardInner = (
          <View
            style={{
              flex: 1,
              padding: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: accent,
              backgroundColor: theme.colors.surface2,
              gap: 6,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {iconName ? <SafeIcon name={iconName} size={15} color={iconColor} /> : null}
              <Text selectable={!action} numberOfLines={2} style={{ flex: 1, color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
                {title}
              </Text>
              {action ? <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} /> : null}
            </View>
            {body ? (
              <Text selectable={!action} style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}>
                {body}
              </Text>
            ) : null}
          </View>
        );
        const cellStyle = { flexGrow: 1, flexBasis: compact ? 260 : 210, minWidth: 0 };
        if (!action) {
          return (
            <View key={`${id}-${index}`} style={cellStyle}>
              {cardInner}
            </View>
          );
        }
        return (
          <Pressable
            key={`${id}-${index}`}
            accessibilityRole="button"
            accessibilityLabel={title}
            disabled={isStreaming}
            onPress={() => {
              const now = Date.now();
              if (now - lastTapRef.current < 350) return;
              lastTapRef.current = now;
              const promptLabel = body ? `${title}: ${body}` : title;
              void triggerAction(promptLabel, undefined, action);
            }}
            style={({ pressed }) => [cellStyle, { opacity: pressed ? 0.72 : 1 }]}
          >
            {cardInner}
          </Pressable>
        );
      })}
    </View>
  );
}

export function MetricView({
  props,
}: RenderProps<{ label: string; value: string | number; change: string; tone: string }>) {
  const { theme, compact } = useOpenUiTheme();
  const change = str(props.change);
  const arrow = change.startsWith("-") || change.startsWith("−") ? "ArrowDownRight" : change.startsWith("+") ? "ArrowUpRight" : null;
  const changeColor = props.tone ? toneColor(theme, props.tone) : theme.colors.foregroundMuted;
  return (
    <View
      // Width comes from the surrounding Stack cell; a flexBasis here would set the height in a column.
      style={{
        minWidth: 110,
        gap: 4,
        padding: 12,
        borderRadius: 10,
        backgroundColor: theme.colors.surface2,
      }}
    >
      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
        {str(props.label)}
      </Text>
      <Text selectable numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: compact ? 19 : 22, fontWeight: "700" }}>
        {str(props.value)}
      </Text>
      {change ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          {arrow ? <Icon name={arrow} size={12} color={changeColor} /> : null}
          <Text numberOfLines={1} style={{ color: changeColor, fontSize: 12 }}>
            {change}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function ProgressView({
  props,
}: RenderProps<{ label: string; value: number; max: number; variant: string }>) {
  const { theme } = useOpenUiTheme();
  const value = num(props.value) ?? 0;
  const max = num(props.max) ?? 100;
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const color = props.variant && props.variant !== "neutral" ? toneColor(theme, props.variant) : theme.colors.accent;
  return (
    <View
      style={{ gap: 6 }}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max, now: value }}
      accessibilityLabel={str(props.label)}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13, flexShrink: 1 }}>{str(props.label)}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {max === 100 ? `${Math.round(ratio * 100)}%` : `${value} / ${max}`}
        </Text>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.colors.surface2, overflow: "hidden" }}>
        <View style={{ width: `${ratio * 100}%`, height: 6, borderRadius: 3, backgroundColor: color }} />
      </View>
    </View>
  );
}

export function StepsView({ props }: RenderProps<{ items: unknown[] }>) {
  const { theme } = useOpenUiTheme();
  const items = childProps(props.items);
  return (
    <View style={{ gap: 0 }}>
      {items.map((item, index) => {
        const status = str(item.status, "todo");
        const last = index === items.length - 1;
        const color =
          status === "done"
            ? theme.colors.statusSuccess
            : status === "failed"
              ? theme.colors.statusDanger
              : status === "current"
                ? theme.colors.accent
                : theme.colors.foregroundMuted;
        return (
          <View key={index} style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ alignItems: "center", width: 22 }}>
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  borderWidth: 1.5,
                  borderColor: color,
                  backgroundColor: status === "done" || status === "failed" ? color : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {status === "done" ? (
                  <Icon name="Check" size={13} color={theme.colors.surface1} />
                ) : status === "failed" ? (
                  <Icon name="X" size={13} color={theme.colors.surface1} />
                ) : (
                  <Text style={{ color, fontSize: 11, fontWeight: "600" }}>{index + 1}</Text>
                )}
              </View>
              {last ? null : <View style={{ flex: 1, width: 1.5, minHeight: 12, backgroundColor: theme.colors.border }} />}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : 12, gap: 2 }}>
              <Text selectable style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: status === "current" ? "700" : "600" }}>
                {str(item.title)}
              </Text>
              {item.details ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
                  {str(item.details)}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function ListBlockView({ props }: RenderProps<{ items: unknown[] }>) {
  const { theme } = useOpenUiTheme();
  const triggerAction = useTriggerAction();
  const isStreaming = useIsStreaming();
  const lastTapRef = useRef(0);
  const items = childProps(props.items);
  return (
    <View style={{ gap: 2 }}>
      {items.map((item, index) => {
        const title = str(item.title);
        const action = item.action as ActionPlan | undefined;
        const row = (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, width: 18, textAlign: "right" }}>{index + 1}.</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text selectable style={{ color: theme.colors.foreground, fontSize: 14 }}>
                {title}
              </Text>
              {item.subtitle ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                  {str(item.subtitle)}
                </Text>
              ) : null}
            </View>
            {action ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                {item.actionLabel ? <Text style={{ color: theme.colors.accent, fontSize: 12 }}>{str(item.actionLabel)}</Text> : null}
                <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
              </View>
            ) : null}
          </View>
        );
        if (!action) return <View key={index}>{row}</View>;
        return (
          <Pressable
            key={index}
            accessibilityRole="button"
            accessibilityLabel={title}
            disabled={isStreaming}
            onPress={() => {
              const now = Date.now();
              if (now - lastTapRef.current < 350) return;
              lastTapRef.current = now;
              void triggerAction(title, undefined, action);
            }}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            {row}
          </Pressable>
        );
      })}
    </View>
  );
}

interface EntityRowData {
  left: string;
  right: string;
  rightVariant?: "text" | "number";
}

function EntityRowItem({
  row,
  emphasis,
  borderTop,
}: {
  row: EntityRowData;
  emphasis?: "header" | "footer";
  borderTop?: boolean;
}) {
  const { theme } = useOpenUiTheme();
  const isHeader = emphasis === "header";
  const isFooter = emphasis === "footer";
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        gap: 12,
        paddingVertical: 7,
        borderTopWidth: borderTop ? 1 : 0,
        borderTopColor: theme.colors.border,
      }}
    >
      <Text
        selectable
        style={{
          color: isFooter ? theme.colors.foreground : theme.colors.foregroundMuted,
          fontSize: isHeader ? 12 : 13,
          fontWeight: isHeader || isFooter ? "600" : "400",
          flexShrink: 1,
        }}
      >
        {str(row.left)}
      </Text>
      <Text
        selectable
        style={{
          color: isHeader ? theme.colors.foregroundMuted : theme.colors.foreground,
          fontSize: isHeader ? 12 : 13,
          fontWeight: isHeader || isFooter ? "600" : "500",
          fontVariant: row.rightVariant === "number" ? ["tabular-nums"] : undefined,
          flexShrink: 1,
          textAlign: "right",
        }}
      >
        {str(row.right)}
      </Text>
    </View>
  );
}

export function EntityListView({
  props,
}: RenderProps<{ rows: EntityRowData[]; header: EntityRowData; footer: EntityRowData }>) {
  const rows = (props.rows ?? []).filter((row) => row && typeof row === "object");
  const header = props.header && typeof props.header === "object" ? props.header : null;
  const footer = props.footer && typeof props.footer === "object" ? props.footer : null;
  if (!header && !rows.length && !footer) return null;
  return (
    <View>
      {header ? <EntityRowItem row={header} emphasis="header" /> : null}
      {rows.map((row, index) => (
        <EntityRowItem key={index} row={row} borderTop={Boolean(header) || index > 0} />
      ))}
      {footer ? <EntityRowItem row={footer} emphasis="footer" borderTop={Boolean(header) || rows.length > 0} /> : null}
    </View>
  );
}
