import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Children, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { useOpenUiTheme } from "../theme";
import { asArray, childProps, str, type RenderProps } from "./helpers";

const GAPS: Record<string, number> = { none: 0, small: 6, medium: 12, large: 20 };

export function StackView({
  props,
  renderNode,
}: RenderProps<{ children: unknown[]; direction: string; gap: string }>) {
  const gap = GAPS[props.gap ?? "medium"] ?? 12;
  const row = props.direction === "row";
  if (!row) return <View style={{ gap }}>{renderNode(props.children)}</View>;
  // Each child gets its own flexible cell so rows wrap cleanly on narrow screens.
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
      {asArray(props.children).map((child, index) => (
        <View key={index} style={{ flexGrow: 1, flexBasis: 140, minWidth: 0 }}>
          {renderNode(child)}
        </View>
      ))}
    </View>
  );
}

export function TabsView({ props, renderNode }: RenderProps<{ items: unknown[] }>) {
  const { theme } = useOpenUiTheme();
  const items = childProps(props.items);
  const [selected, setSelected] = useState<string | null>(null);
  if (!items.length) return null;
  const values = items.map((item, index) => str(item.value, `tab-${index}`));
  const active = selected !== null && values.includes(selected) ? selected : values[0];
  const activeItem = items[values.indexOf(active)];
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        {items.map((item, index) => {
          const isActive = values[index] === active;
          return (
            <Pressable
              key={`${values[index]}-${index}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              onPress={() => setSelected(values[index])}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 8,
                marginBottom: -1,
                borderBottomWidth: 2,
                borderBottomColor: isActive ? theme.colors.accent : "transparent",
              }}
            >
              <Text style={{ color: isActive ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 13, fontWeight: isActive ? "600" : "400" }}>
                {str(item.trigger, values[index])}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ gap: 12 }}>{renderNode(activeItem?.content)}</View>
    </View>
  );
}

export function AccordionView({ props, renderNode }: RenderProps<{ items: unknown[] }>) {
  const { theme } = useOpenUiTheme();
  const items = childProps(props.items);
  const [open, setOpen] = useState<Set<string> | null>(null);
  if (!items.length) return null;
  const values = items.map((item, index) => str(item.value, `section-${index}`));
  // The first section starts open so a streamed answer is visible without a click.
  const openSet = open ?? new Set(values.slice(0, 1));
  const toggle = (value: string) => {
    const next = new Set(openSet);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setOpen(next);
  };
  return (
    <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, overflow: "hidden" }}>
      {items.map((item, index) => {
        const value = values[index];
        const isOpen = openSet.has(value);
        return (
          <View key={`${value}-${index}`} style={{ borderTopWidth: index === 0 ? 0 : 1, borderTopColor: theme.colors.border }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              onPress={() => toggle(value)}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10 }}
            >
              <Icon name={isOpen ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", flex: 1 }}>
                {str(item.trigger, value)}
              </Text>
            </Pressable>
            {isOpen ? <Section>{renderNode(item.content)}</Section> : null}
          </View>
        );
      })}
    </View>
  );
}

export function SectionBlockView({
  props,
  renderNode,
}: RenderProps<{ sections: unknown[]; isFoldable: boolean }>) {
  const { theme } = useOpenUiTheme();
  const sections = childProps(props.sections);
  const foldable = props.isFoldable !== false;
  // Track user-collapsed sections so newly streamed sections auto-open naturally.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  if (!sections.length) return null;

  const toggle = (value: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  return (
    <View style={{ gap: foldable ? 8 : 14 }}>
      {sections.map((section, index) => {
        const value = str(section.value, `sec-${index}`);
        const trigger = str(section.trigger, value);
        const isOpen = !foldable || !collapsed.has(value);
        return (
          <View
            key={`${value}-${index}`}
            style={{
              borderTopWidth: index === 0 ? 0 : 1,
              borderTopColor: theme.colors.border,
              paddingTop: index === 0 ? 0 : foldable ? 8 : 12,
              gap: 10,
            }}
          >
            {foldable ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: isOpen }}
                onPress={() => toggle(value)}
                style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Icon name={isOpen ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foregroundMuted} />
                <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", flex: 1 }}>{trigger}</Text>
              </Pressable>
            ) : (
              <Text selectable style={{ color: theme.colors.foreground, fontSize: 14.5, fontWeight: "600" }}>
                {trigger}
              </Text>
            )}
            {isOpen ? <View style={{ gap: 10 }}>{renderNode(section.content)}</View> : null}
          </View>
        );
      })}
    </View>
  );
}

export function CarouselView({
  props,
  renderNode,
}: RenderProps<{ children: unknown[][]; variant: string }>) {
  const { theme, compact } = useOpenUiTheme();
  const [containerWidth, setContainerWidth] = useState(0);
  const [page, setPage] = useState(0);
  const scrollRef = useRef<{ scrollTo?: (opts: { x: number; animated?: boolean }) => void } | null>(null);
  const slides = asArray(props.children).filter((slide) => slide !== null && slide !== undefined);
  if (!slides.length) return null;

  const gap = 10;
  const cardWidth = containerWidth > 0 ? Math.min(compact ? Math.max(containerWidth - 32, 220) : 300, containerWidth) : compact ? 260 : 300;
  const sunk = props.variant === "sunk";

  const scrollToPage = (nextPage: number) => {
    const clamped = Math.max(0, Math.min(slides.length - 1, nextPage));
    setPage(clamped);
    scrollRef.current?.scrollTo?.({ x: clamped * (cardWidth + gap), animated: true });
  };

  return (
    <View
      style={{ gap: 8 }}
      onLayout={(event: LayoutChangeEvent) => setContainerWidth(Math.round(event.nativeEvent.layout.width))}
    >
      <ScrollView
        ref={scrollRef as never}
        horizontal
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event: { nativeEvent?: { contentOffset?: { x?: number } } }) => {
          const offsetX = event.nativeEvent?.contentOffset?.x ?? 0;
          setPage(Math.max(0, Math.min(slides.length - 1, Math.round(offsetX / (cardWidth + gap)))));
        }}
        contentContainerStyle={{ gap, paddingVertical: 2 }}
      >
        {slides.map((slide, index) => (
          <View
            key={index}
            style={{
              width: cardWidth,
              padding: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: sunk ? theme.colors.surface0 : theme.colors.surface2,
              gap: 10,
            }}
          >
            {renderNode(slide)}
          </View>
        ))}
      </ScrollView>
      {slides.length > 1 ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {page + 1} / {slides.length}
          </Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous slide"
              disabled={page <= 0}
              onPress={() => scrollToPage(page - 1)}
              hitSlop={6}
              style={{
                width: 26,
                height: 26,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: page <= 0 ? 0.35 : 1,
              }}
            >
              <Icon name="ChevronLeft" size={14} color={theme.colors.foreground} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next slide"
              disabled={page >= slides.length - 1}
              onPress={() => scrollToPage(page + 1)}
              hitSlop={6}
              style={{
                width: 26,
                height: 26,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: page >= slides.length - 1 ? 0.35 : 1,
              }}
            >
              <Icon name="ChevronRight" size={14} color={theme.colors.foreground} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Section({ children }: { children: ReactNode }) {
  if (Children.count(children) === 0) return null;
  return <View style={{ gap: 12, paddingHorizontal: 12, paddingBottom: 12 }}>{children}</View>;
}
