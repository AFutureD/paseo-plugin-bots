import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View, type GestureResponderEvent } from "react-native";
import {
  FormNameContext,
  FormValidationContext,
  parseStructuredRules,
  useCreateFormValidation,
  useFormName,
  useFormValidation,
  useIsStreaming,
  useSetFieldValue,
  useStateField,
  useTriggerAction,
  type ActionPlan,
} from "../openui";
import { toneColor, useOpenUiTheme } from "../theme";
import { childProps, isElement, num, str, type RenderProps } from "./helpers";
import { SafeIcon } from "./safe-icon";

type Rules = Record<string, unknown> | undefined;

const FALLBACK_FIELD_NAMES: Record<string, string> = {
  Input: "input",
  TextArea: "text",
  Select: "select",
  DatePicker: "date",
  CheckBoxGroup: "checkboxes",
  SwitchGroup: "switches",
  RadioGroup: "choice",
  Chips: "chips",
  OptionCards: "options",
  Slider: "slider",
};

/** Prevents accidental rapid double-taps on action triggers. */
function useActionCooldown(cooldownMs = 350) {
  const lastRef = useRef(0);
  return useCallback(
    (fn: () => void) => {
      const now = Date.now();
      if (now - lastRef.current < cooldownMs) return;
      lastRef.current = now;
      fn();
    },
    [cooldownMs],
  );
}

/** Registers a field's rules with the enclosing Form so a primary button validates it. */
function useFieldRules(name: string, rules: Rules, getValue: () => unknown) {
  const isStreaming = useIsStreaming();
  const validation = useFormValidation();
  const parsed = useMemo(() => parseStructuredRules(rules), [rules]);
  const getter = useRef(getValue);
  getter.current = getValue;
  useEffect(() => {
    if (isStreaming || !validation || parsed.length === 0) return undefined;
    validation.registerField(name, parsed, () => getter.current());
    return () => validation.unregisterField(name);
  }, [isStreaming, name, parsed, validation]);
  return { parsed, validation };
}

/** Writes a default into form state once streaming ends, so it is submitted untouched. */
function useDefaultValue(componentType: string, name: string, current: unknown, fallback: unknown) {
  const isStreaming = useIsStreaming();
  const formName = useFormName();
  const setFieldValue = useSetFieldValue();
  useEffect(() => {
    if (isStreaming || current !== undefined || fallback === undefined) return;
    setFieldValue(formName, componentType, name, fallback, false);
  }, [componentType, current, fallback, formName, isStreaming, name, setFieldValue]);
}

// ── Form structure ───────────────────────────────────────────────────────

export function FormView({ props, renderNode }: RenderProps<{ name: string; buttons: unknown; fields: unknown[] }>) {
  const validation = useCreateFormValidation();
  return (
    <FormValidationContext.Provider value={validation}>
      <FormNameContext.Provider value={str(props.name, "form")}>
        <View style={{ gap: 14 }}>
          {renderNode(props.fields)}
          {renderNode(props.buttons)}
        </View>
      </FormNameContext.Provider>
    </FormValidationContext.Provider>
  );
}

export function FormControlView({ props, renderNode }: RenderProps<{ label: string; input: unknown; hint: string }>) {
  const { theme } = useOpenUiTheme();
  const validation = useFormValidation();
  const inputEl = isElement(props.input) ? props.input : undefined;
  const input = inputEl?.props;
  const fallbackName = inputEl?.typeName ? FALLBACK_FIELD_NAMES[inputEl.typeName] : undefined;
  const fieldName = typeof input?.name === "string" && input.name ? input.name : fallbackName;
  const required = (input?.rules as Rules)?.required === true;
  const error = fieldName ? validation?.errors[fieldName] : undefined;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
        {str(props.label)}
        {required ? <Text style={{ color: theme.colors.statusDanger }}> *</Text> : null}
      </Text>
      {renderNode(props.input)}
      {error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{error}</Text>
      ) : props.hint ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{props.hint}</Text>
      ) : null}
    </View>
  );
}

// ── Text fields ──────────────────────────────────────────────────────────

const KEYBOARDS = { email: "email-address", number: "numeric", url: "url" } as const;

function TextField({
  name,
  placeholder,
  rules,
  value,
  multiline,
  rows,
  type,
}: {
  name: string;
  placeholder?: string;
  rules: Rules;
  value: unknown;
  multiline?: boolean;
  rows?: number;
  type?: string;
}) {
  const { theme } = useOpenUiTheme();
  const isStreaming = useIsStreaming();
  const field = useStateField(name, value);
  const current = typeof field.value === "string" ? field.value : field.value == null ? "" : String(field.value);
  const { parsed, validation } = useFieldRules(field.name, rules, () => field.value);
  const error = validation?.errors[field.name];
  return (
    <TextInput
      accessibilityLabel={placeholder || name}
      value={current}
      placeholder={placeholder}
      placeholderTextColor={theme.colors.foregroundMuted}
      editable={!isStreaming}
      multiline={multiline}
      numberOfLines={multiline ? rows ?? 3 : 1}
      secureTextEntry={type === "password"}
      keyboardType={KEYBOARDS[type as keyof typeof KEYBOARDS] ?? "default"}
      autoCapitalize={type === "email" || type === "url" ? "none" : undefined}
      onFocus={() => validation?.clearFieldError(field.name)}
      onChangeText={(text: string) => {
        field.setValue(text);
        if (parsed.length) validation?.clearFieldError(field.name);
      }}
      onBlur={() => {
        if (parsed.length) validation?.validateField(field.name, field.value, parsed);
      }}
      style={{
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface2,
        borderColor: error ? theme.colors.statusDanger : theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: 14,
        minHeight: multiline ? (rows ?? 3) * 20 + 16 : undefined,
        textAlignVertical: multiline ? "top" : "center",
      }}
    />
  );
}

export function InputView({
  props,
}: RenderProps<{ name: string; placeholder: string; type: string; rules: Rules; value: unknown }>) {
  return <TextField name={str(props.name, "input")} placeholder={props.placeholder} rules={props.rules} value={props.value} type={props.type} />;
}

export function TextAreaView({
  props,
}: RenderProps<{ name: string; placeholder: string; rows: number; rules: Rules; value: unknown }>) {
  return (
    <TextField
      name={str(props.name, "text")}
      placeholder={props.placeholder}
      rules={props.rules}
      value={props.value}
      multiline
      rows={num(props.rows) ?? 3}
    />
  );
}

// ── Choices ──────────────────────────────────────────────────────────────

export function SelectView({
  props,
}: RenderProps<{ name: string; items: unknown[]; placeholder: string; rules: Rules; value: unknown }>) {
  const { theme } = useOpenUiTheme();
  const isStreaming = useIsStreaming();
  const field = useStateField(str(props.name, "select"), props.value);
  const { parsed, validation } = useFieldRules(field.name, props.rules, () => field.value);
  const [open, setOpen] = useState(false);
  const items = childProps(props.items).map((item) => ({ value: str(item.value), label: str(item.label, str(item.value)) }));
  const selected = items.find((item) => item.value === field.value);
  const error = validation?.errors[field.name];
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: error ? theme.colors.statusDanger : theme.colors.border,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open, disabled: isStreaming }}
        disabled={isStreaming}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 9, gap: 8 }}
      >
        <Text style={{ flex: 1, color: selected ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 14 }}>
          {selected?.label ?? str(props.placeholder, "Choose…")}
        </Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
      </Pressable>
      {open
        ? items.map((item, index) => {
            const active = item.value === field.value;
            return (
              <Pressable
                key={`${item.value}-${index}`}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  field.setValue(item.value);
                  setOpen(false);
                  if (parsed.length) validation?.validateField(field.name, item.value, parsed);
                }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderTopWidth: 1,
                  borderTopColor: theme.colors.border,
                  backgroundColor: pressed ? theme.colors.surface1 : "transparent",
                })}
              >
                <View style={{ width: 14 }}>{active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}</View>
                <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{item.label}</Text>
              </Pressable>
            );
          })
        : null}
    </View>
  );
}

// ── DatePicker (pure RN calendar) ────────────────────────────────────────

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatIsoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

function todayIso(): string {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

function parseIsoYearMonth(iso: string | undefined): { year: number; month: number } {
  const match = typeof iso === "string" ? /^(\d{4})-(\d{2})-\d{2}$/.exec(iso) : null;
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    if (month >= 0 && month <= 11) return { year, month };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

interface DateRangeValue {
  start?: string;
  end?: string;
}

function readDateRange(value: unknown): DateRangeValue {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    return {
      start: typeof rec.start === "string" ? rec.start : undefined,
      end: typeof rec.end === "string" ? rec.end : undefined,
    };
  }
  return {};
}

export function DatePickerView({
  props,
}: RenderProps<{ name: string; mode: string; rules: Rules; value: unknown }>) {
  const { theme } = useOpenUiTheme();
  const isStreaming = useIsStreaming();
  const isRange = props.mode === "range";
  const field = useStateField(str(props.name, "date"), props.value);
  const { parsed, validation } = useFieldRules(field.name, props.rules, () => field.value);
  const error = validation?.errors[field.name];
  const [open, setOpen] = useState(false);

  const singleDate = !isRange && typeof field.value === "string" && field.value ? field.value : undefined;
  const range = isRange ? readDateRange(field.value) : {};
  const initialYM = parseIsoYearMonth(singleDate ?? range.start);
  const [viewYear, setViewYear] = useState(initialYM.year);
  const [viewMonth, setViewMonth] = useState(initialYM.month);
  const [pendingStart, setPendingStart] = useState<string | null>(null);

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const commit = (nextVal: unknown) => {
    field.setValue(nextVal);
    if (parsed.length) validation?.validateField(field.name, nextVal, parsed);
  };

  const selectDay = (day: number) => {
    const iso = formatIsoDate(viewYear, viewMonth, day);
    if (!isRange) {
      commit(iso);
      setOpen(false);
      return;
    }
    if (!pendingStart) {
      setPendingStart(iso);
      commit({ start: iso, end: iso });
    } else {
      const [start, end] = pendingStart <= iso ? [pendingStart, iso] : [iso, pendingStart];
      setPendingStart(null);
      commit({ start, end });
      setOpen(false);
    }
  };

  const displayLabel = isRange
    ? range.start && range.end
      ? range.start === range.end
        ? `${range.start}${pendingStart ? " → …" : ""}`
        : `${range.start} → ${range.end}`
      : "Select date range…"
    : singleDate ?? "Select date…";
  const hasValue = Boolean(isRange ? range.start : singleDate);
  const today = todayIso();

  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: error ? theme.colors.statusDanger : theme.colors.border,
        borderRadius: 8,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open, disabled: isStreaming }}
        disabled={isStreaming}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 9, gap: 8 }}
      >
        <Icon name="Calendar" size={15} color={theme.colors.foregroundMuted} />
        <Text style={{ flex: 1, color: hasValue ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 14 }}>
          {displayLabel}
        </Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={theme.colors.foregroundMuted} />
      </Pressable>
      {open ? (
        <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border, padding: 10, gap: 8, backgroundColor: theme.colors.surface1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={8} onPress={() => shiftMonth(-1)}>
              <Icon name="ChevronLeft" size={16} color={theme.colors.foreground} />
            </Pressable>
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              {MONTHS[viewMonth]} {viewYear}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Next month" hitSlop={8} onPress={() => shiftMonth(1)}>
              <Icon name="ChevronRight" size={16} color={theme.colors.foreground} />
            </Pressable>
          </View>
          <View style={{ flexDirection: "row" }}>
            {WEEKDAYS.map((wd) => (
              <Text key={wd} style={{ flex: 1, textAlign: "center", color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                {wd}
              </Text>
            ))}
          </View>
          {Array.from({ length: cells.length / 7 }, (_, row) => (
            <View key={row} style={{ flexDirection: "row" }}>
              {cells.slice(row * 7, row * 7 + 7).map((day, col) => {
                if (day === null) return <View key={col} style={{ flex: 1, height: 30 }} />;
                const iso = formatIsoDate(viewYear, viewMonth, day);
                const isSelected = isRange ? iso === range.start || iso === range.end : iso === singleDate;
                const inRange = Boolean(isRange && range.start && range.end && iso > range.start && iso < range.end);
                const isToday = iso === today;
                return (
                  <Pressable
                    key={col}
                    accessibilityRole="button"
                    accessibilityLabel={iso}
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => selectDay(day)}
                    style={{
                      flex: 1,
                      height: 30,
                      borderRadius: 6,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: isSelected
                        ? theme.colors.accent
                        : inRange
                          ? theme.colors.surface2
                          : "transparent",
                      borderWidth: isToday && !isSelected ? 1 : 0,
                      borderColor: theme.colors.accent,
                    }}
                  >
                    <Text
                      style={{
                        color: isSelected ? theme.colors.accentForeground : theme.colors.foreground,
                        fontSize: 12,
                        fontWeight: isSelected || isToday ? "600" : "400",
                      }}
                    >
                      {day}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 4 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const now = new Date();
                setViewYear(now.getFullYear());
                setViewMonth(now.getMonth());
                if (!isRange) {
                  commit(today);
                  setOpen(false);
                }
              }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}>Today</Text>
            </Pressable>
            {hasValue ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setPendingStart(null);
                  commit(isRange ? {} : "");
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Clear</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

// ── Chips & OptionCards ──────────────────────────────────────────────────

function readSelection(value: unknown, multiple: boolean): string[] {
  if (multiple) {
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
    if (typeof value === "string" && value) return [value];
    return [];
  }
  return typeof value === "string" && value ? [value] : [];
}

function toggleSelection(current: string[], target: string, multiple: boolean): string | string[] {
  if (!multiple) return target;
  return current.includes(target) ? current.filter((item) => item !== target) : [...current, target];
}

export function ChipsView({
  props,
}: RenderProps<{
  name: string;
  type: string;
  items: unknown[];
  rules: Rules;
  defaultValue: string | string[];
  value: unknown;
}>) {
  const { theme } = useOpenUiTheme();
  const isStreaming = useIsStreaming();
  const multiple = props.type === "multiple";
  const field = useStateField(str(props.name, "chips"), props.value);
  const { parsed, validation } = useFieldRules(field.name, props.rules, () => field.value);
  useDefaultValue("Chips", field.name, field.value, props.defaultValue);
  const selected = readSelection(field.value !== undefined ? field.value : props.defaultValue, multiple);
  const items = childProps(props.items);

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {items.map((item, index) => {
        const value = str(item.value);
        const label = str(item.label, value);
        const iconName = typeof item.icon === "string" ? item.icon : undefined;
        const disabled = isStreaming || item.disabled === true;
        const active = selected.includes(value);
        return (
          <Pressable
            key={`${value}-${index}`}
            accessibilityRole={multiple ? "checkbox" : "radio"}
            accessibilityState={{ checked: active, disabled }}
            disabled={disabled}
            onPress={() => {
              const next = toggleSelection(selected, value, multiple);
              field.setValue(next);
              if (parsed.length) validation?.validateField(field.name, next, parsed);
            }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 11,
              paddingVertical: 6,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? theme.colors.accent : theme.colors.border,
              backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
              opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
            })}
          >
            {iconName ? (
              <SafeIcon name={iconName} size={13} color={active ? theme.colors.accentForeground : theme.colors.foregroundMuted} />
            ) : null}
            <Text style={{ color: active ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 13, fontWeight: active ? "600" : "400" }}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function OptionCardsView({
  props,
}: RenderProps<{
  name: string;
  type: string;
  items: unknown[];
  rules: Rules;
  defaultValue: string | string[];
  value: unknown;
}>) {
  const { theme, compact } = useOpenUiTheme();
  const isStreaming = useIsStreaming();
  const multiple = props.type === "multiple";
  const field = useStateField(str(props.name, "options"), props.value);
  const { parsed, validation } = useFieldRules(field.name, props.rules, () => field.value);
  useDefaultValue("OptionCards", field.name, field.value, props.defaultValue);
  const selected = readSelection(field.value !== undefined ? field.value : props.defaultValue, multiple);
  const items = childProps(props.items);

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {items.map((item, index) => {
        const value = str(item.value);
        const title = str(item.title, value);
        const subtitle = str(item.subtitle);
        const iconName = typeof item.icon === "string" ? item.icon : undefined;
        const disabled = isStreaming || item.disabled === true;
        const active = selected.includes(value);
        return (
          <Pressable
            key={`${value}-${index}`}
            accessibilityRole={multiple ? "checkbox" : "radio"}
            accessibilityState={{ checked: active, disabled }}
            disabled={disabled}
            onPress={() => {
              const next = toggleSelection(selected, value, multiple);
              field.setValue(next);
              if (parsed.length) validation?.validateField(field.name, next, parsed);
            }}
            style={({ pressed }) => ({
              flexGrow: 1,
              flexBasis: compact ? 240 : 185,
              minWidth: 0,
              padding: 12,
              borderRadius: 10,
              borderWidth: active ? 1.5 : 1,
              borderColor: active ? theme.colors.accent : theme.colors.border,
              backgroundColor: active ? theme.colors.surface2 : theme.colors.surface0,
              gap: 6,
              opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                {iconName ? (
                  <SafeIcon name={iconName} size={16} color={active ? theme.colors.accent : theme.colors.foregroundMuted} />
                ) : null}
                <Text numberOfLines={2} style={{ flex: 1, color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
                  {title}
                </Text>
              </View>
              <Mark checked={active} round={!multiple} />
            </View>
            {subtitle ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{subtitle}</Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Checkbox / Switch / Radio ────────────────────────────────────────────

function Mark({ checked, round }: { checked: boolean; round?: boolean }) {
  const { theme } = useOpenUiTheme();
  return (
    <View
      style={{
        width: 18,
        height: 18,
        borderRadius: round ? 9 : 4,
        borderWidth: 1.5,
        borderColor: checked ? theme.colors.accent : theme.colors.foregroundMuted,
        backgroundColor: checked && !round ? theme.colors.accent : "transparent",
        alignItems: "center",
        justifyContent: "center",
        marginTop: 1,
      }}
    >
      {checked ? (
        round ? (
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.accent }} />
        ) : (
          <Icon name="Check" size={12} color={theme.colors.accentForeground} />
        )
      ) : null}
    </View>
  );
}

function OptionRow({
  label,
  description,
  checked,
  round,
  disabled,
  onPress,
}: {
  label: string;
  description?: string;
  checked: boolean;
  round?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { theme } = useOpenUiTheme();
  return (
    <Pressable
      accessibilityRole={round ? "radio" : "checkbox"}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ flexDirection: "row", gap: 10, paddingVertical: 4 }}
    >
      <Mark checked={checked} round={round} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{label}</Text>
        {description ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{description}</Text> : null}
      </View>
    </Pressable>
  );
}

function booleanMap(value: unknown): Record<string, boolean> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, boolean>;
}

/** Builds a memoized default map keyed only on item names and defaultChecked flags. */
function useBooleanDefaults(items: Record<string, unknown>[]): Record<string, boolean> | undefined {
  const signature = items.map((item) => `${str(item.name)}=${item.defaultChecked === true ? 1 : 0}`).join("|");
  return useMemo(() => {
    if (!signature) return undefined;
    const out: Record<string, boolean> = {};
    for (const pair of signature.split("|")) {
      const sep = pair.lastIndexOf("=");
      const key = pair.slice(0, sep);
      if (key) out[key] = pair.slice(sep + 1) === "1";
    }
    return Object.keys(out).length ? out : undefined;
  }, [signature]);
}

export function CheckBoxGroupView({
  props,
}: RenderProps<{ name: string; items: unknown[]; rules: Rules; value: unknown }>) {
  const isStreaming = useIsStreaming();
  const field = useStateField(str(props.name, "checkboxes"), props.value);
  const { parsed, validation } = useFieldRules(field.name, props.rules, () => field.value);
  const items = childProps(props.items);
  const defaults = useBooleanDefaults(items);
  useDefaultValue("CheckBoxGroup", field.name, field.value, defaults);
  const current = booleanMap(field.value) ?? defaults ?? {};
  return (
    <View style={{ gap: 4 }}>
      {items.map((item, index) => {
        const key = str(item.name);
        return (
          <OptionRow
            key={`${key}-${index}`}
            label={str(item.label, key)}
            description={str(item.description)}
            checked={current[key] === true}
            disabled={isStreaming}
            onPress={() => {
              const next = { ...current, [key]: !current[key] };
              field.setValue(next);
              if (parsed.length) validation?.validateField(field.name, next, parsed);
            }}
          />
        );
      })}
    </View>
  );
}

export function SwitchGroupView({ props }: RenderProps<{ name: string; items: unknown[]; value: unknown }>) {
  const { theme } = useOpenUiTheme();
  const isStreaming = useIsStreaming();
  const field = useStateField(str(props.name, "switches"), props.value);
  const items = childProps(props.items);
  const defaults = useBooleanDefaults(items);
  useDefaultValue("SwitchGroup", field.name, field.value, defaults);
  const current = booleanMap(field.value) ?? defaults ?? {};
  return (
    <View style={{ gap: 8 }}>
      {items.map((item, index) => {
        const key = str(item.name);
        const on = current[key] === true;
        return (
          <Pressable
            key={`${key}-${index}`}
            accessibilityRole="switch"
            accessibilityState={{ checked: on, disabled: isStreaming }}
            disabled={isStreaming}
            onPress={() => field.setValue({ ...current, [key]: !on })}
            style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
          >
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{str(item.label, key)}</Text>
              {item.description ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{str(item.description)}</Text> : null}
            </View>
            <View
              style={{
                width: 36,
                height: 20,
                borderRadius: 10,
                padding: 2,
                backgroundColor: on ? theme.colors.accent : theme.colors.surface2,
                borderWidth: 1,
                borderColor: on ? theme.colors.accent : theme.colors.border,
                alignItems: on ? "flex-end" : "flex-start",
              }}
            >
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: on ? theme.colors.accentForeground : theme.colors.foregroundMuted }} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function RadioGroupView({
  props,
}: RenderProps<{ name: string; items: unknown[]; defaultValue: string; rules: Rules; value: unknown }>) {
  const isStreaming = useIsStreaming();
  const field = useStateField(str(props.name, "choice"), props.value);
  const { parsed, validation } = useFieldRules(field.name, props.rules, () => field.value);
  useDefaultValue("RadioGroup", field.name, field.value, props.defaultValue);
  const current = typeof field.value === "string" ? field.value : props.defaultValue;
  return (
    <View style={{ gap: 4 }}>
      {childProps(props.items).map((item, index) => {
        const value = str(item.value);
        return (
          <OptionRow
            key={`${value}-${index}`}
            round
            label={str(item.label, value)}
            description={str(item.description)}
            checked={current === value}
            disabled={isStreaming}
            onPress={() => {
              field.setValue(value);
              if (parsed.length) validation?.validateField(field.name, value, parsed);
            }}
          />
        );
      })}
    </View>
  );
}

// ── Slider ───────────────────────────────────────────────────────────────

export function SliderView({
  props,
}: RenderProps<{
  name: string;
  variant: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number[];
  label: string;
  rules: Rules;
  value: unknown;
}>) {
  const { theme } = useOpenUiTheme();
  const isStreaming = useIsStreaming();
  const field = useStateField(str(props.name, "slider"), props.value);
  const { parsed, validation } = useFieldRules(field.name, props.rules, () => field.value);
  const min = num(props.min) ?? 0;
  const max = Math.max(num(props.max) ?? 100, min + 1e-9);
  const rawStep = num(props.step);
  // Guard against step <= 0 which would divide by zero and produce NaN.
  const step = rawStep !== null && rawStep > 0 ? rawStep : props.variant === "discrete" ? 1 : (max - min) / 100;
  const fallback = Array.isArray(props.defaultValue) ? num(props.defaultValue[0]) : null;
  useDefaultValue("Slider", field.name, field.value, fallback === null ? undefined : [fallback]);
  const stored = Array.isArray(field.value) ? num(field.value[0]) : num(field.value);
  const value = Math.min(max, Math.max(min, stored ?? fallback ?? min));
  const [width, setWidth] = useState(0);
  const snap = (raw: number) => {
    const snapped = Math.round((raw - min) / step) * step + min;
    return Math.min(max, Math.max(min, Number(snapped.toFixed(6))));
  };
  const updateValue = (next: number) => {
    if (next === value) return;
    const wrapped = [next];
    field.setValue(wrapped);
    if (parsed.length) validation?.validateField(field.name, wrapped, parsed);
  };
  const setFromX = (event: GestureResponderEvent) => {
    if (width <= 0) return;
    const ratio = Math.min(1, Math.max(0, event.nativeEvent.locationX / width));
    updateValue(snap(min + ratio * (max - min)));
  };
  const ratio = (value - min) / (max - min);
  const thumbLeft = Math.min(Math.max(0, ratio * width - 8), Math.max(0, width - 16));
  const nudge = (direction: 1 | -1) => updateValue(snap(value + direction * step));
  const label = str(props.label);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {label ? <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{label}</Text> : <View />}
        <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>{Number(value.toFixed(4))}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Decrease" disabled={isStreaming} hitSlop={8} onPress={() => nudge(-1)}>
          <Icon name="Minus" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
        <View
          accessibilityRole="adjustable"
          accessibilityLabel={label || field.name}
          accessibilityValue={{ min, max, now: value }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => !isStreaming}
          onMoveShouldSetResponder={() => !isStreaming}
          onResponderGrant={setFromX}
          onResponderMove={setFromX}
          style={{ flex: 1, height: 24, justifyContent: "center" }}
        >
          {/* Children ignore touches so locationX stays relative to the track. */}
          <View pointerEvents="none" style={{ height: 4, borderRadius: 2, backgroundColor: theme.colors.surface2 }}>
            <View style={{ width: `${ratio * 100}%`, height: 4, borderRadius: 2, backgroundColor: theme.colors.accent }} />
          </View>
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: thumbLeft,
              width: 16,
              height: 16,
              borderRadius: 8,
              backgroundColor: theme.colors.accent,
              borderWidth: 2,
              borderColor: theme.colors.surface1,
            }}
          />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Increase" disabled={isStreaming} hitSlop={8} onPress={() => nudge(1)}>
          <Icon name="Plus" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 24 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{min}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{max}</Text>
      </View>
    </View>
  );
}

// ── Buttons ──────────────────────────────────────────────────────────────

function needsValidation(action: ActionPlan | undefined): boolean {
  if (!action?.steps) return true;
  return action.steps.some(
    (step) =>
      step.type === "continue_conversation" ||
      step.type === "custom_action" ||
      (step.type === "run" && (step as { refType?: string }).refType === "mutation"),
  );
}

export function ButtonView({ props }: RenderProps<{ label: string; action: unknown; variant: string; type: string }>) {
  const { theme } = useOpenUiTheme();
  const triggerAction = useTriggerAction();
  const formName = useFormName();
  const validation = useFormValidation();
  const isStreaming = useIsStreaming();
  const guardTap = useActionCooldown();
  const label = str(props.label, "Continue");
  const variant = props.variant ?? "primary";
  const destructive = props.type === "destructive";
  const action = props.action as ActionPlan | undefined;
  const fill = destructive ? theme.colors.statusDanger : theme.colors.accent;
  const press = () => {
    guardTap(() => {
      if (validation && variant === "primary" && needsValidation(action) && !validation.validateForm()) return;
      void triggerAction(label, formName, action);
    });
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isStreaming }}
      disabled={isStreaming}
      onPress={press}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 8,
        opacity: isStreaming ? 0.5 : pressed ? 0.75 : 1,
        backgroundColor: variant === "primary" ? fill : variant === "secondary" ? theme.colors.surface2 : "transparent",
        borderWidth: variant === "secondary" ? 1 : 0,
        borderColor: theme.colors.border,
      })}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: "600",
          color:
            variant === "primary"
              ? theme.colors.accentForeground
              : destructive
                ? theme.colors.statusDanger
                : variant === "tertiary"
                  ? theme.colors.accent
                  : theme.colors.foreground,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButtonView({
  props,
}: RenderProps<{ name: string; icon: string; action: unknown; variant: string; shape: string }>) {
  const { theme } = useOpenUiTheme();
  const triggerAction = useTriggerAction();
  const formName = useFormName();
  const validation = useFormValidation();
  const isStreaming = useIsStreaming();
  const guardTap = useActionCooldown();
  const label = str(props.name, "Action");
  const variant = props.variant ?? "secondary";
  const circle = props.shape === "circle";
  const action = props.action as ActionPlan | undefined;
  const press = () => {
    guardTap(() => {
      if (validation && variant === "primary" && needsValidation(action) && !validation.validateForm()) return;
      void triggerAction(label, formName, action);
    });
  };
  const iconColor =
    variant === "primary"
      ? theme.colors.accentForeground
      : variant === "tertiary"
        ? theme.colors.accent
        : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isStreaming }}
      disabled={isStreaming}
      onPress={press}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: circle ? 17 : 8,
        alignItems: "center",
        justifyContent: "center",
        opacity: isStreaming ? 0.5 : pressed ? 0.75 : 1,
        backgroundColor: variant === "primary" ? theme.colors.accent : variant === "secondary" ? theme.colors.surface2 : "transparent",
        borderWidth: variant === "secondary" ? 1 : 0,
        borderColor: theme.colors.border,
      })}
    >
      <SafeIcon name={props.icon} size={16} color={iconColor} />
    </Pressable>
  );
}

export function ButtonsView({ props, renderNode }: RenderProps<{ buttons: unknown[]; direction: string }>) {
  const column = props.direction === "column";
  return (
    <View style={{ flexDirection: column ? "column" : "row", flexWrap: "wrap", gap: 8 }}>{renderNode(props.buttons)}</View>
  );
}

export function FollowUpBlockView({ props }: RenderProps<{ items: unknown[] }>) {
  const { theme } = useOpenUiTheme();
  const triggerAction = useTriggerAction();
  const isStreaming = useIsStreaming();
  const guardTap = useActionCooldown();
  const items = childProps(props.items).map((item) => str(item.text)).filter(Boolean);
  if (!items.length) return null;
  return (
    <View style={{ gap: 6 }}>
      {items.map((text, index) => (
        <Pressable
          key={index}
          accessibilityRole="button"
          accessibilityLabel={text}
          disabled={isStreaming}
          onPress={() => guardTap(() => void triggerAction(text))}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: pressed ? theme.colors.surface2 : "transparent",
          })}
        >
          <Icon name="CornerDownRight" size={14} color={toneColor(theme, "info")} />
          <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 13 }}>{text}</Text>
        </Pressable>
      ))}
    </View>
  );
}
