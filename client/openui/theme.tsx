import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { createContext, useContext } from "react";
import { Platform } from "react-native";

export interface OpenUiTheme {
  theme: PluginTheme;
  compact: boolean;
}

const OpenUiThemeContext = createContext<OpenUiTheme | null>(null);

export const OpenUiThemeProvider = OpenUiThemeContext.Provider;

export function useOpenUiTheme(): OpenUiTheme {
  const value = useContext(OpenUiThemeContext);
  if (!value) throw new Error("OpenUI components must render inside OpenUiThemeProvider");
  return value;
}

export function themeFromHost(props: Pick<PluginHostProps, "theme" | "layout">): OpenUiTheme {
  return { theme: props.theme, compact: props.layout.compact };
}

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export function toneColor(theme: PluginTheme, tone: string | undefined): string {
  switch (tone) {
    case "success":
      return theme.colors.statusSuccess;
    case "warning":
      return theme.colors.statusWarning;
    case "danger":
    case "error":
      return theme.colors.statusDanger;
    case "info":
      return theme.colors.accent;
    default:
      return theme.colors.foregroundMuted;
  }
}

/** Categorical series colors, readable on light and dark surfaces. */
export const SERIES_COLORS = ["#4f8ef7", "#f2a541", "#3fb68b", "#e5616b", "#9b7ff0", "#38b8c9", "#d97ad9", "#8a9a5b"];

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

export const MONOSPACE = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
});

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(abs >= 1e10 ? 0 : 1)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}M`;
  if (abs >= 1e4) return `${(value / 1e3).toFixed(abs >= 1e5 ? 0 : 1)}k`;
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}
