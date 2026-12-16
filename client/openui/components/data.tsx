// Tables and charts drawn with plain Views: plugin bundles cannot import react-native-svg.
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View, type LayoutChangeEvent } from "react-native";
import { formatNumber, seriesColor, useOpenUiTheme } from "../theme";
import { asArray, childProps, isElement, num, str, type RenderProps } from "./helpers";

// ── Table ────────────────────────────────────────────────────────────────

const PAGE = 10;

/** Rough text width in px at 13px: wide (CJK/emoji) code points count double. */
function textWidth(text: string): number {
  let units = 0;
  for (const char of text) {
    const cp = char.codePointAt(0) ?? 0;
    units += cp > 0x2e80 ? 2 : 1;
  }
  return units * 7.2;
}

/** Column width from its longest cell, so short columns stay narrow and long ones get room. */
function columnWidth(label: string, data: unknown[]): number {
  let widest = textWidth(label);
  for (const value of data) {
    if (!isElement(value)) widest = Math.max(widest, textWidth(typeof value === "number" ? formatNumber(value) : str(value)));
  }
  return Math.min(Math.max(Math.ceil(widest) + 18, 72), 320);
}

export function TableView({
  props,
  renderNode,
}: RenderProps<{ columns: unknown[]; sortable: boolean }>) {
  const { theme } = useOpenUiTheme();
  const [limit, setLimit] = useState(PAGE);
  const [visibleWidth, setVisibleWidth] = useState(0);
  const [sort, setSort] = useState<{ col: number; dir: "asc" | "desc" } | null>(null);
  const sortable = props.sortable === true;

  const columns = useMemo(
    () =>
      childProps(props.columns).map((col) => {
        const data = asArray(col.data);
        const label = str(col.label);
        return {
          label,
          data,
          numeric: col.type === "number",
          action: col.type === "action",
          width: columnWidth(label, data),
        };
      }),
    [props.columns],
  );

  const rowCount = useMemo(() => Math.max(...columns.map((col) => col.data.length), 0), [columns]);

  const rowOrder = useMemo(() => {
    const indices = Array.from({ length: rowCount }, (_, i) => i);
    if (!sortable || !sort || sort.col >= columns.length) return indices;
    const col = columns[sort.col];
    const factor = sort.dir === "asc" ? 1 : -1;
    return indices.sort((a, b) => {
      const va = col.data[a];
      const vb = col.data[b];
      if (col.numeric) {
        const na = num(va);
        const nb = num(vb);
        if (na === null && nb === null) return 0;
        if (na === null) return 1;
        if (nb === null) return -1;
        return (na - nb) * factor;
      }
      return str(va).localeCompare(str(vb), undefined, { numeric: true }) * factor;
    });
  }, [columns, rowCount, sort, sortable]);

  if (!columns.length) return null;
  const shown = Math.min(rowCount, limit);

  const toggleSort = (colIndex: number) => {
    setSort((prev) => {
      if (!prev || prev.col !== colIndex) return { col: colIndex, dir: "asc" };
      if (prev.dir === "asc") return { col: colIndex, dir: "desc" };
      return null;
    });
  };

  const cell = (value: unknown, numeric: boolean): ReactNode => {
    if (isElement(value)) return renderNode(value);
    return (
      <Text selectable style={{ color: theme.colors.foreground, fontSize: 13, textAlign: numeric ? "right" : "left" }}>
        {typeof value === "number" ? formatNumber(value) : str(value)}
      </Text>
    );
  };

  return (
    <View style={{ gap: 6 }} onLayout={(event: LayoutChangeEvent) => setVisibleWidth(event.nativeEvent.layout.width)}>
      <ScrollView horizontal>
        {/* Fill the visible width; a percentage cannot be resolved inside a horizontal ScrollView. */}
        <View style={{ minWidth: visibleWidth || undefined }}>
          <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
            {columns.map((col, index) => {
              const canSort = sortable && !col.action;
              const activeSort = sort?.col === index ? sort.dir : null;
              const headerInner = (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: col.numeric ? "flex-end" : "flex-start",
                    gap: 4,
                  }}
                >
                  <Text
                    style={{
                      color: activeSort ? theme.colors.foreground : theme.colors.foregroundMuted,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {col.label}
                  </Text>
                  {activeSort ? (
                    <Icon name={activeSort === "asc" ? "ArrowUp" : "ArrowDown"} size={11} color={theme.colors.accent} />
                  ) : null}
                </View>
              );
              const cellStyle = { flexGrow: 1, flexBasis: col.width, minWidth: col.width, paddingHorizontal: 8, paddingVertical: 6 };
              if (!canSort) {
                return (
                  <View key={index} style={cellStyle}>
                    {headerInner}
                  </View>
                );
              }
              return (
                <Pressable
                  key={index}
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${col.label}`}
                  onPress={() => toggleSort(index)}
                  style={({ pressed }) => [cellStyle, { opacity: pressed ? 0.65 : 1 }]}
                >
                  {headerInner}
                </Pressable>
              );
            })}
          </View>
          {rowOrder.slice(0, shown).map((rowIndex, visualRow) => (
            <View
              key={rowIndex}
              style={{
                flexDirection: "row",
                borderBottomWidth: visualRow === shown - 1 ? 0 : 1,
                borderBottomColor: theme.colors.border,
              }}
            >
              {columns.map((col, index) => (
                <View key={index} style={{ flexGrow: 1, flexBasis: col.width, minWidth: col.width, paddingHorizontal: 8, paddingVertical: 7, justifyContent: "center" }}>
                  {cell(col.data[rowIndex], col.numeric)}
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      {rowCount > shown ? (
        <Pressable accessibilityRole="button" onPress={() => setLimit(limit + PAGE * 2)}>
          <Text style={{ color: theme.colors.accent, fontSize: 12 }}>
            Show more ({rowCount - shown} more rows)
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// ── Chart data ───────────────────────────────────────────────────────────

interface SeriesData {
  name: string;
  values: (number | null)[];
}

function readSeries(labels: unknown, series: unknown): { labels: string[]; series: SeriesData[] } {
  const names = asArray(labels).map((label) => str(label));
  const rows = asArray(series);
  // Tabular form: labels are column names and series are rows, as in OpenUI's own charts.
  if (rows.length > 0 && Array.isArray(rows[0])) {
    const seriesNames = names.slice(1);
    const rowLabels = rows.map((row) => str((row as unknown[])[0]));
    return {
      labels: rowLabels,
      series: seriesNames.map((name, index) => ({
        name,
        values: rows.map((row) => num((row as unknown[])[index + 1])),
      })),
    };
  }
  return {
    labels: names,
    series: childProps(series).map((item) => ({
      name: str(item.category),
      // Clamp values to labels.length so extra trailing values never skew axes or overflow.
      values: asArray(item.values).slice(0, names.length).map(num),
    })),
  };
}

function Legend({ names }: { names: string[] }) {
  const { theme } = useOpenUiTheme();
  if (names.length < 2) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
      {names.map((name, index) => (
        <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: seriesColor(index) }} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{name}</Text>
        </View>
      ))}
    </View>
  );
}

/** Shows exact numeric values for the currently tapped category. */
function SelectionReadout({
  label,
  series,
  index,
}: {
  label: string;
  series: SeriesData[];
  index: number;
}) {
  const { theme } = useOpenUiTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        backgroundColor: theme.colors.surface2,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>{label}</Text>
      {series.map((s, si) => {
        const val = s.values[index];
        return (
          <View key={si} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: seriesColor(si) }} />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {series.length > 1 ? `${s.name}: ` : ""}
              {val === null || val === undefined ? "n/a" : formatNumber(val)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function AxisLabel({ text, vertical }: { text?: string; vertical?: boolean }) {
  const { theme } = useOpenUiTheme();
  if (!text) return null;
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, textAlign: vertical ? "left" : "center" }}>{text}</Text>
  );
}

function useWidth(): [number, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  return [width, (event) => setWidth(Math.round(event.nativeEvent.layout.width))];
}

function describe(labels: string[], series: SeriesData[]): string {
  return series
    .map((s) => `${s.name}: ${labels.map((label, i) => `${label} ${s.values[i] ?? "n/a"}`).join(", ")}`)
    .join("; ");
}

const PLOT_HEIGHT = 160;

// ── Vertical bars ────────────────────────────────────────────────────────

export function BarChartView({
  props,
}: RenderProps<{ labels: string[]; series: unknown[]; variant: string; xLabel: string; yLabel: string }>) {
  const { theme } = useOpenUiTheme();
  const [selected, setSelected] = useState<number | null>(null);
  const { labels, series } = readSeries(props.labels, props.series);
  if (!labels.length || !series.length) return null;
  const stacked = props.variant === "stacked";

  // Track positive and negative extents independently so negative bars render below the 0 baseline.
  const posExtents = labels.map((_, i) =>
    stacked
      ? series.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0)
      : Math.max(0, ...series.map((s) => s.values[i] ?? 0)),
  );
  const negExtents = labels.map((_, i) =>
    stacked
      ? series.reduce((sum, s) => sum + Math.max(0, -(s.values[i] ?? 0)), 0)
      : Math.max(0, ...series.map((s) => -(s.values[i] ?? 0))),
  );
  const maxPos = Math.max(...posExtents, 0);
  const maxNeg = Math.max(...negExtents, 0);
  const hasNeg = maxNeg > 0;
  const span = maxPos + maxNeg || 1;
  const posHeight = (maxPos / span) * PLOT_HEIGHT;
  const negHeight = (maxNeg / span) * PLOT_HEIGHT;
  const activeIdx = selected !== null && selected < labels.length ? selected : null;

  return (
    <View style={{ gap: 8 }} accessibilityLabel={describe(labels, series)}>
      <AxisLabel text={props.yLabel} vertical />
      {activeIdx !== null ? <SelectionReadout label={labels[activeIdx]} series={series} index={activeIdx} /> : null}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <View style={{ height: PLOT_HEIGHT, justifyContent: "space-between", alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(maxPos)}</Text>
          {hasNeg && maxPos > 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>0</Text> : null}
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{hasNeg ? formatNumber(-maxNeg) : "0"}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ height: PLOT_HEIGHT, flexDirection: "row", gap: 6 }}>
            {labels.map((label, i) => {
              const isSelected = activeIdx === i;
              return (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={`${label} data`}
                  onPress={() => setSelected(isSelected ? null : i)}
                  style={{
                    flex: 1,
                    height: PLOT_HEIGHT,
                    borderRadius: 4,
                    backgroundColor: isSelected ? theme.colors.surface2 : "transparent",
                  }}
                >
                  {/* Positive region above the 0 baseline */}
                  <View
                    style={{
                      height: posHeight,
                      flexDirection: "row",
                      alignItems: "flex-end",
                      justifyContent: "center",
                      gap: 2,
                      borderBottomWidth: 1,
                      borderBottomColor: theme.colors.border,
                    }}
                  >
                    {stacked ? (
                      <View style={{ flex: 1, maxWidth: 56, height: "100%", flexDirection: "column-reverse" }}>
                        {series.map((s, si) => {
                          const v = Math.max(0, s.values[i] ?? 0);
                          if (v === 0 || maxPos === 0) return null;
                          return (
                            <View
                              key={si}
                              style={{
                                height: `${(v / maxPos) * 100}%`,
                                backgroundColor: seriesColor(si),
                                borderTopLeftRadius: 3,
                                borderTopRightRadius: 3,
                              }}
                            />
                          );
                        })}
                      </View>
                    ) : (
                      series.map((s, si) => {
                        const v = Math.max(0, s.values[i] ?? 0);
                        return (
                          <View
                            key={si}
                            style={{
                              flex: 1,
                              maxWidth: series.length === 1 ? 56 : 32,
                              height: maxPos > 0 ? `${(v / maxPos) * 100}%` : 0,
                              backgroundColor: seriesColor(si),
                              borderTopLeftRadius: 3,
                              borderTopRightRadius: 3,
                            }}
                          />
                        );
                      })
                    )}
                  </View>
                  {/* Negative region below the 0 baseline */}
                  {hasNeg ? (
                    <View
                      style={{
                        height: negHeight,
                        flexDirection: "row",
                        alignItems: "flex-start",
                        justifyContent: "center",
                        gap: 2,
                      }}
                    >
                      {stacked ? (
                        <View style={{ flex: 1, maxWidth: 56, height: "100%", flexDirection: "column" }}>
                          {series.map((s, si) => {
                            const v = Math.max(0, -(s.values[i] ?? 0));
                            if (v === 0 || maxNeg === 0) return null;
                            return (
                              <View
                                key={si}
                                style={{
                                  height: `${(v / maxNeg) * 100}%`,
                                  backgroundColor: seriesColor(si),
                                  borderBottomLeftRadius: 3,
                                  borderBottomRightRadius: 3,
                                }}
                              />
                            );
                          })}
                        </View>
                      ) : (
                        series.map((s, si) => {
                          const v = Math.max(0, -(s.values[i] ?? 0));
                          return (
                            <View
                              key={si}
                              style={{
                                flex: 1,
                                maxWidth: series.length === 1 ? 56 : 32,
                                height: maxNeg > 0 ? `${(v / maxNeg) * 100}%` : 0,
                                backgroundColor: seriesColor(si),
                                borderBottomLeftRadius: 3,
                                borderBottomRightRadius: 3,
                              }}
                            />
                          );
                        })
                      )}
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
            {labels.map((label, i) => (
              <Text key={i} numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 11, textAlign: "center" }}>
                {label}
              </Text>
            ))}
          </View>
        </View>
      </View>
      <AxisLabel text={props.xLabel} />
      <Legend names={series.map((s) => s.name)} />
    </View>
  );
}

// ── Horizontal bars ──────────────────────────────────────────────────────

export function HorizontalBarChartView({
  props,
}: RenderProps<{ labels: string[]; series: unknown[]; variant: string }>) {
  const { theme, compact } = useOpenUiTheme();
  const [selected, setSelected] = useState<number | null>(null);
  const { labels, series } = readSeries(props.labels, props.series);
  if (!labels.length || !series.length) return null;
  const stacked = props.variant === "stacked";

  const posMax = Math.max(
    ...labels.map((_, i) =>
      stacked
        ? series.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0)
        : Math.max(0, ...series.map((s) => s.values[i] ?? 0)),
    ),
    0,
  );
  const negMax = Math.max(
    ...labels.map((_, i) =>
      stacked
        ? series.reduce((sum, s) => sum + Math.max(0, -(s.values[i] ?? 0)), 0)
        : Math.max(0, ...series.map((s) => -(s.values[i] ?? 0))),
    ),
    0,
  );
  const hasNeg = negMax > 0;
  const maxAbs = Math.max(posMax, negMax, 1);
  const activeIdx = selected !== null && selected < labels.length ? selected : null;

  return (
    <View style={{ gap: 10 }} accessibilityLabel={describe(labels, series)}>
      {activeIdx !== null ? <SelectionReadout label={labels[activeIdx]} series={series} index={activeIdx} /> : null}
      {labels.map((label, i) => (
        <Pressable
          key={i}
          accessibilityRole="button"
          accessibilityLabel={`${label} row`}
          onPress={() => setSelected(activeIdx === i ? null : i)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingVertical: 2,
            borderRadius: 4,
            backgroundColor: activeIdx === i ? theme.colors.surface2 : "transparent",
          }}
        >
          <Text numberOfLines={2} style={{ width: compact ? 80 : 120, color: theme.colors.foreground, fontSize: 12 }}>
            {label}
          </Text>
          {hasNeg ? (
            <View style={{ flex: 1, gap: 3 }}>
              {series.map((s, si) => {
                const raw = s.values[i] ?? 0;
                const negPct = raw < 0 ? (Math.abs(raw) / maxAbs) * 100 : 0;
                const posPct = raw > 0 ? (raw / maxAbs) * 100 : 0;
                const barHeight = series.length > 1 ? 8 : 14;
                return (
                  <View key={si} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
                      <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end" }}>
                        {negPct > 0 ? (
                          <View
                            style={{
                              height: barHeight,
                              width: `${Math.max(negPct, 2)}%`,
                              backgroundColor: seriesColor(si),
                              borderTopLeftRadius: 3,
                              borderBottomLeftRadius: 3,
                            }}
                          />
                        ) : null}
                      </View>
                      <View style={{ width: 1, height: barHeight + 4, backgroundColor: theme.colors.border }} />
                      <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-start" }}>
                        {posPct > 0 ? (
                          <View
                            style={{
                              height: barHeight,
                              width: `${Math.max(posPct, 2)}%`,
                              backgroundColor: seriesColor(si),
                              borderTopRightRadius: 3,
                              borderBottomRightRadius: 3,
                            }}
                          />
                        ) : null}
                      </View>
                    </View>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, minWidth: 36, textAlign: "right" }}>
                      {formatNumber(raw)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={{ flex: 1, gap: 3, flexDirection: stacked ? "row" : "column" }}>
              {series.map((s, si) => {
                const value = Math.max(0, s.values[i] ?? 0);
                return (
                  <View key={si} style={{ flexDirection: "row", alignItems: "center", gap: 6, width: stacked ? `${(value / maxAbs) * 100}%` : "100%" }}>
                    <View
                      style={{
                        height: stacked ? 14 : series.length > 1 ? 8 : 14,
                        width: stacked ? "100%" : `${Math.max((value / maxAbs) * 86, value > 0 ? 1 : 0)}%`,
                        backgroundColor: seriesColor(si),
                        borderRadius: 3,
                      }}
                    />
                    {stacked ? null : (
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{formatNumber(s.values[i] ?? 0)}</Text>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </Pressable>
      ))}
      <Legend names={series.map((s) => s.name)} />
    </View>
  );
}

// ── Single stacked bar ───────────────────────────────────────────────────

export function SingleStackedBarChartView({
  props,
}: RenderProps<{ labels: string[]; values: number[] }>) {
  const { theme } = useOpenUiTheme();
  const [selected, setSelected] = useState<number | null>(null);
  const labels = asArray(props.labels).map((label) => str(label));
  const values = asArray(props.values).map((value) => Math.max(0, num(value) ?? 0));
  const count = Math.min(labels.length, values.length);
  const total = values.slice(0, count).reduce((sum, v) => sum + v, 0);
  if (!count || total <= 0) return null;

  return (
    <View
      style={{ gap: 10 }}
      accessibilityLabel={labels.slice(0, count).map((label, i) => `${label} ${values[i]}`).join(", ")}
    >
      <View
        style={{
          flexDirection: "row",
          height: 18,
          borderRadius: 6,
          overflow: "hidden",
          backgroundColor: theme.colors.surface2,
        }}
      >
        {values.slice(0, count).map((value, i) => {
          if (value <= 0) return null;
          const dimmed = selected !== null && selected !== i;
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`${labels[i]} ${formatNumber(value)}`}
              onPress={() => setSelected(selected === i ? null : i)}
              style={{
                width: `${(value / total) * 100}%`,
                height: "100%",
                backgroundColor: seriesColor(i),
                opacity: dimmed ? 0.35 : 1,
              }}
            />
          );
        })}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {labels.slice(0, count).map((label, i) => {
          const active = selected === i;
          const pct = Math.round((values[i] / total) * 100);
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              onPress={() => setSelected(active ? null : i)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 6,
                backgroundColor: active ? theme.colors.surface2 : "transparent",
              }}
            >
              <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: seriesColor(i) }} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: active ? "600" : "400" }}>{label}</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {formatNumber(values[i])} · {pct}%
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ── Lines and areas ──────────────────────────────────────────────────────

function Segment({ x1, y1, x2, y2, color }: { x1: number; y1: number; x2: number; y2: number; color: string }) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  return (
    <View
      style={{
        position: "absolute",
        left: (x1 + x2) / 2 - length / 2,
        top: (y1 + y2) / 2 - 1,
        width: length,
        height: 2,
        borderRadius: 1,
        backgroundColor: color,
        transform: [{ rotate: `${angle}deg` }],
      }}
    />
  );
}

/** Fills the area under one segment: a rectangle plus a right triangle drawn with borders. */
function AreaSlice({ x1, y1, x2, y2, bottom, color }: { x1: number; y1: number; x2: number; y2: number; bottom: number; color: string }) {
  const width = x2 - x1;
  const top = Math.max(y1, y2);
  const rise = Math.abs(y2 - y1);
  return (
    <>
      <View style={{ position: "absolute", left: x1, top, width, height: Math.max(0, bottom - top), backgroundColor: color, opacity: 0.22 }} />
      {rise > 0.5 ? (
        <View
          style={{
            position: "absolute",
            left: x1,
            top: Math.min(y1, y2),
            width: 0,
            height: 0,
            opacity: 0.22,
            borderBottomWidth: rise,
            borderBottomColor: color,
            ...(y2 < y1
              ? { borderLeftWidth: width, borderLeftColor: "transparent" }
              : { borderRightWidth: width, borderRightColor: "transparent" }),
          }}
        />
      ) : null}
    </>
  );
}

function LineLikeChart({
  labels,
  series,
  area,
  xLabel,
  yLabel,
}: {
  labels: string[];
  series: SeriesData[];
  area: boolean;
  xLabel?: string;
  yLabel?: string;
}) {
  const { theme } = useOpenUiTheme();
  const [width, onLayout] = useWidth();
  const [selected, setSelected] = useState<number | null>(null);
  const values = series.flatMap((s) => s.values.slice(0, labels.length).filter((v): v is number => v !== null));
  if (!labels.length || !values.length) return null;
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const min = area ? Math.min(0, rawMin) : rawMin === rawMax ? rawMin - 1 : rawMin;
  const max = rawMax === min ? min + 1 : rawMax;
  const mid = (min + max) / 2;
  const pad = 6;
  const plotHeight = PLOT_HEIGHT - pad * 2;
  const step = labels.length > 1 ? (width - pad * 2) / (labels.length - 1) : 0;
  const x = (i: number) => (labels.length > 1 ? pad + i * step : width / 2);
  const y = (v: number) => pad + plotHeight - ((v - min) / (max - min)) * plotHeight;
  const labelEvery = Math.max(1, Math.ceil(labels.length / Math.max(1, Math.floor(width / 56))));
  const activeIdx = selected !== null && selected < labels.length ? selected : null;

  return (
    <View style={{ gap: 8 }} accessibilityLabel={describe(labels, series)}>
      <AxisLabel text={yLabel} vertical />
      {activeIdx !== null ? <SelectionReadout label={labels[activeIdx]} series={series} index={activeIdx} /> : null}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <View style={{ height: PLOT_HEIGHT, justifyContent: "space-between", alignItems: "flex-end", paddingVertical: pad - 6 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(max)}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(mid)}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(min)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <View
            onLayout={onLayout}
            style={{ height: PLOT_HEIGHT, borderBottomWidth: 1, borderBottomColor: theme.colors.border, overflow: "hidden" }}
          >
            {/* Subtle mid reference line */}
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: y(mid),
                height: 1,
                backgroundColor: theme.colors.border,
                opacity: 0.45,
              }}
            />
            {/* Interactive column hit targets so users can inspect exact point values */}
            {width > 0 ? (
              <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, flexDirection: "row" }}>
                {labels.map((label, i) => (
                  <Pressable
                    key={i}
                    accessibilityRole="button"
                    accessibilityLabel={`${label} point`}
                    onPress={() => setSelected(activeIdx === i ? null : i)}
                    style={{ flex: 1, height: "100%" }}
                  />
                ))}
              </View>
            ) : null}
            {width > 0 && activeIdx !== null ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: x(activeIdx),
                  top: 0,
                  bottom: 0,
                  width: 1,
                  backgroundColor: theme.colors.accent,
                  opacity: 0.45,
                }}
              />
            ) : null}
            {width > 0
              ? series.map((s, si) => {
                  const color = seriesColor(si);
                  const points = s.values.slice(0, labels.length).map((v, i) => (v === null ? null : { x: x(i), y: y(v) }));
                  return (
                    <View key={si} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }} pointerEvents="none">
                      {points.map((p, i) => {
                        const next = points[i + 1];
                        if (!p || !next) return null;
                        return (
                          <View key={`s${i}`}>
                            {area ? <AreaSlice x1={p.x} y1={p.y} x2={next.x} y2={next.y} bottom={PLOT_HEIGHT} color={color} /> : null}
                            <Segment x1={p.x} y1={p.y} x2={next.x} y2={next.y} color={color} />
                          </View>
                        );
                      })}
                      {points.map((p, i) => {
                        if (!p) return null;
                        const active = activeIdx === i;
                        const dot = active ? 8 : 6;
                        return (
                          <View
                            key={`p${i}`}
                            style={{
                              position: "absolute",
                              left: p.x - dot / 2,
                              top: p.y - dot / 2,
                              width: dot,
                              height: dot,
                              borderRadius: dot / 2,
                              backgroundColor: color,
                              borderWidth: active ? 1.5 : 0,
                              borderColor: theme.colors.surface1,
                            }}
                          />
                        );
                      })}
                    </View>
                  );
                })
              : null}
          </View>
          <View style={{ height: 16, marginTop: 4 }}>
            {width > 0
              ? labels.map((label, i) =>
                  i % labelEvery === 0 ? (
                    <Text
                      key={i}
                      numberOfLines={1}
                      style={{
                        position: "absolute",
                        left: Math.min(Math.max(x(i) - 28, 0), Math.max(0, width - 56)),
                        width: 56,
                        textAlign: "center",
                        color: activeIdx === i ? theme.colors.foreground : theme.colors.foregroundMuted,
                        fontWeight: activeIdx === i ? "600" : "400",
                        fontSize: 11,
                      }}
                    >
                      {label}
                    </Text>
                  ) : null,
                )
              : null}
          </View>
        </View>
      </View>
      <AxisLabel text={xLabel} />
      <Legend names={series.map((s) => s.name)} />
    </View>
  );
}

export function LineChartView({
  props,
}: RenderProps<{ labels: string[]; series: unknown[]; xLabel: string; yLabel: string }>) {
  const { labels, series } = readSeries(props.labels, props.series);
  return <LineLikeChart labels={labels} series={series} area={false} xLabel={props.xLabel} yLabel={props.yLabel} />;
}

export function AreaChartView({
  props,
}: RenderProps<{ labels: string[]; series: unknown[]; xLabel: string; yLabel: string }>) {
  const { labels, series } = readSeries(props.labels, props.series);
  return <LineLikeChart labels={labels} series={series} area xLabel={props.xLabel} yLabel={props.yLabel} />;
}

// ── Scatter / bubble chart ───────────────────────────────────────────────

interface ScatterPointData {
  x: number;
  y: number;
  z: number | null;
  label?: string;
}

export function ScatterChartView({
  props,
}: RenderProps<{ datasets: unknown[]; xLabel: string; yLabel: string }>) {
  const { theme } = useOpenUiTheme();
  const [width, onLayout] = useWidth();
  const [selected, setSelected] = useState<{ ds: number; pt: number } | null>(null);

  const datasets = useMemo(
    () =>
      childProps(props.datasets).map((ds) => ({
        name: str(ds.name),
        points: childProps(ds.points).flatMap((pt): ScatterPointData[] => {
          const x = num(pt.x);
          const y = num(pt.y);
          if (x === null || y === null) return [];
          return [{ x, y, z: num(pt.z), label: typeof pt.label === "string" && pt.label ? pt.label : undefined }];
        }),
      })),
    [props.datasets],
  );

  const allPoints = datasets.flatMap((ds) => ds.points);
  if (!allPoints.length) return null;

  const rawXMin = Math.min(...allPoints.map((p) => p.x));
  const rawXMax = Math.max(...allPoints.map((p) => p.x));
  const rawYMin = Math.min(...allPoints.map((p) => p.y));
  const rawYMax = Math.max(...allPoints.map((p) => p.y));
  const xSpan = rawXMax === rawXMin ? 1 : rawXMax - rawXMin;
  const ySpan = rawYMax === rawYMin ? 1 : rawYMax - rawYMin;
  const xMin = rawXMin - xSpan * 0.08;
  const xMax = rawXMax + xSpan * 0.08;
  const yMin = rawYMin - ySpan * 0.08;
  const yMax = rawYMax + ySpan * 0.08;

  const zValues = allPoints.map((p) => p.z).filter((z): z is number => z !== null && z > 0);
  const zMin = zValues.length ? Math.min(...zValues) : 0;
  const zMax = zValues.length ? Math.max(...zValues) : 0;

  const pad = 12;
  const plotW = Math.max(width - pad * 2, 1);
  const plotH = PLOT_HEIGHT - pad * 2;
  const mapX = (x: number) => pad + ((x - xMin) / (xMax - xMin)) * plotW;
  const mapY = (y: number) => pad + plotH - ((y - yMin) / (yMax - yMin)) * plotH;
  const dotSize = (z: number | null) => {
    if (z === null || z <= 0) return 9;
    if (zMax === zMin) return 14;
    return 8 + ((z - zMin) / (zMax - zMin)) * 14;
  };

  const selectedDataset = selected ? datasets[selected.ds] : undefined;
  const selectedPoint = selected && selectedDataset ? selectedDataset.points[selected.pt] : undefined;

  return (
    <View style={{ gap: 8 }}>
      <AxisLabel text={props.yLabel} vertical />
      {selectedPoint && selectedDataset ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
          }}
        >
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: seriesColor(selected!.ds) }} />
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
            {selectedPoint.label ?? selectedDataset.name}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            x: {formatNumber(selectedPoint.x)}, y: {formatNumber(selectedPoint.y)}
            {selectedPoint.z !== null ? `, z: ${formatNumber(selectedPoint.z)}` : ""}
          </Text>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 6 }}>
        <View style={{ height: PLOT_HEIGHT, justifyContent: "space-between", alignItems: "flex-end" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(rawYMax)}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber((rawYMin + rawYMax) / 2)}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(rawYMin)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <View
            onLayout={onLayout}
            style={{
              height: PLOT_HEIGHT,
              borderLeftWidth: 1,
              borderBottomWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
              borderTopRightRadius: 6,
              overflow: "hidden",
            }}
          >
            {/* Mid crosshair grid lines */}
            <View
              pointerEvents="none"
              style={{ position: "absolute", left: 0, right: 0, top: PLOT_HEIGHT / 2, height: 1, backgroundColor: theme.colors.border, opacity: 0.4 }}
            />
            {width > 0 ? (
              <View
                pointerEvents="none"
                style={{ position: "absolute", top: 0, bottom: 0, left: width / 2, width: 1, backgroundColor: theme.colors.border, opacity: 0.4 }}
              />
            ) : null}
            {width > 0
              ? datasets.map((ds, dsi) => {
                  const color = seriesColor(dsi);
                  return ds.points.map((pt, pti) => {
                    const size = dotSize(pt.z);
                    const isSelected = selected?.ds === dsi && selected?.pt === pti;
                    return (
                      <Pressable
                        key={`${dsi}-${pti}`}
                        accessibilityRole="button"
                        accessibilityLabel={`${pt.label ?? ds.name}: x ${pt.x}, y ${pt.y}`}
                        hitSlop={6}
                        onPress={() => setSelected(isSelected ? null : { ds: dsi, pt: pti })}
                        style={{
                          position: "absolute",
                          left: mapX(pt.x) - size / 2,
                          top: mapY(pt.y) - size / 2,
                          width: size,
                          height: size,
                          borderRadius: size / 2,
                          backgroundColor: color,
                          opacity: selected && !isSelected ? 0.45 : 0.9,
                          borderWidth: isSelected ? 2 : 0,
                          borderColor: theme.colors.foreground,
                        }}
                      />
                    );
                  });
                })
              : null}
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(rawXMin)}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber((rawXMin + rawXMax) / 2)}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{formatNumber(rawXMax)}</Text>
          </View>
        </View>
      </View>
      <AxisLabel text={props.xLabel} />
      <Legend names={datasets.map((ds) => ds.name)} />
    </View>
  );
}

// ── Pie ──────────────────────────────────────────────────────────────────

/** One slice of at most 180 degrees: a half disc rotated inside a right-half clipping window. */
function PieSlice({ size, start, sweep, color }: { size: number; start: number; sweep: number; color: string }) {
  const r = size / 2;
  return (
    <View style={{ position: "absolute", width: size, height: size, transform: [{ rotate: `${start}deg` }] }}>
      <View style={{ position: "absolute", left: r, width: r, height: size, overflow: "hidden" }}>
        <View style={{ position: "absolute", left: -r, width: size, height: size, transform: [{ rotate: `${sweep}deg` }] }}>
          <View
            style={{
              position: "absolute",
              left: 0,
              width: r,
              height: size,
              backgroundColor: color,
              borderTopLeftRadius: r,
              borderBottomLeftRadius: r,
            }}
          />
        </View>
      </View>
    </View>
  );
}

export function PieChartView({ props }: RenderProps<{ labels: string[]; values: number[]; variant: string }>) {
  const { theme, compact } = useOpenUiTheme();
  const labels = asArray(props.labels).map((label) => str(label));
  const values = asArray(props.values).map((value) => Math.max(0, num(value) ?? 0));
  const count = Math.min(labels.length, values.length);
  const total = values.slice(0, count).reduce((sum, v) => sum + v, 0);
  if (!count || total <= 0) return null;
  const size = compact ? 120 : 150;
  const nonZeroCount = values.slice(0, count).filter((v) => v > 0).length;
  const slices: { start: number; sweep: number; color: string }[] = [];
  let angle = 0;
  for (let i = 0; i < count; i++) {
    let sweep = (values[i] / total) * 360;
    if (sweep <= 0) continue;
    let start = angle;
    angle += sweep;
    while (sweep > 0) {
      const part = Math.min(sweep, 180);
      slices.push({ start, sweep: part, color: seriesColor(i) });
      start += part;
      sweep -= part;
    }
  }
  const singleSliceColor = nonZeroCount === 1 ? seriesColor(values.findIndex((v) => v > 0)) : null;
  return (
    <View
      style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "flex-start" : "center", gap: 16 }}
      accessibilityLabel={labels.slice(0, count).map((label, i) => `${label} ${values[i]}`).join(", ")}
    >
      <View style={{ width: size, height: size }}>
        {singleSliceColor ? (
          // Avoid a 180-degree hairline seam when one slice owns 100% of the chart.
          <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: singleSliceColor }} />
        ) : (
          slices.map((slice, index) => <PieSlice key={index} size={size} {...slice} />)
        )}
        {props.variant === "donut" ? (
          <View
            style={{
              position: "absolute",
              left: size * 0.2,
              top: size * 0.2,
              width: size * 0.6,
              height: size * 0.6,
              borderRadius: size * 0.3,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>{formatNumber(total)}</Text>
          </View>
        ) : null}
      </View>
      <View style={{ gap: 6, flexShrink: 1 }}>
        {labels.slice(0, count).map((label, i) => (
          <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: seriesColor(i) }} />
            <Text style={{ color: theme.colors.foreground, fontSize: 13, flexShrink: 1 }}>{label}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              {formatNumber(values[i])} · {Math.round((values[i] / total) * 100)}%
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
