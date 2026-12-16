import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Component, useCallback, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { library } from "./library";
import { Renderer, type ActionEvent, type OpenUIError } from "./openui";
import { getBlockState, setBlockState } from "./state-cache";
import { MONOSPACE, OpenUiThemeProvider, type OpenUiTheme } from "./theme";

export interface OpenUiBlockProps {
  code: string;
  complete: boolean;
  /** Key for remembered field values; omit to keep state only while mounted. */
  stateKey?: string;
  theme: PluginTheme;
  compact: boolean;
  onAction?: (event: ActionEvent) => void;
  /** Shown with the errors once the block finished streaming. */
  onRepair?: (errors: OpenUIError[]) => void;
}

export function OpenUiBlock({ code, complete, stateKey, theme, compact, onAction, onRepair }: OpenUiBlockProps) {
  const [errors, setErrors] = useState<OpenUIError[]>([]);
  const value = useMemo<OpenUiTheme>(() => ({ theme, compact }), [theme, compact]);
  const initialState = useMemo(() => (stateKey ? getBlockState(stateKey) : undefined), [stateKey]);
  const onStateUpdate = useCallback(
    (state: Record<string, unknown>) => {
      if (stateKey) setBlockState(stateKey, state);
    },
    [stateKey],
  );
  const blocking = complete ? errors.filter((error) => error.severity !== "warning") : [];
  return (
    <OpenUiThemeProvider value={value}>
      <View style={{ gap: 6 }}>
        <BlockBoundary theme={theme} code={code}>
          <Renderer
            response={code}
            library={library}
            isStreaming={!complete}
            onAction={onAction}
            onError={setErrors}
            initialState={initialState}
            onStateUpdate={onStateUpdate}
          />
        </BlockBoundary>
        <BlockFooter code={code} complete={complete} issues={blocking} theme={theme} onRepair={onRepair} />
      </View>
    </OpenUiThemeProvider>
  );
}

export interface BlockIssue {
  code: string;
  message: string;
}

/** Source toggle, issue count and the repair request, shared by both renderers. */
export function BlockFooter<Issue extends BlockIssue>({
  code,
  complete,
  issues,
  theme,
  onRepair,
}: {
  code: string;
  complete: boolean;
  issues: Issue[];
  theme: PluginTheme;
  onRepair?: (issues: Issue[]) => void;
}) {
  const [showSource, setShowSource] = useState(false);
  if (!complete) return null;
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={showSource ? "Hide OpenUI source" : "Show OpenUI source"}
          onPress={() => setShowSource(!showSource)}
          hitSlop={6}
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
        >
          <Icon name="Code" size={12} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{showSource ? "Hide source" : "Source"}</Text>
        </Pressable>
        {issues.length ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="TriangleAlert" size={12} color={theme.colors.statusWarning} />
            <Text style={{ color: theme.colors.statusWarning, fontSize: 11 }}>
              {issues.length === 1 ? "1 issue" : `${issues.length} issues`}
            </Text>
          </View>
        ) : null}
        {issues.length && onRepair ? (
          <Pressable accessibilityRole="button" onPress={() => onRepair(issues)} hitSlop={6}>
            <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>Ask the agent to fix it</Text>
          </Pressable>
        ) : null}
      </View>
      {showSource ? <SourceView code={code} errors={issues} theme={theme} /> : null}
    </>
  );
}

function SourceView({ code, errors, theme }: { code: string; errors: BlockIssue[]; theme: PluginTheme }) {
  return (
    <View style={{ borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 }}>
      {errors.map((error, index) => (
        <Text key={index} selectable style={{ color: theme.colors.statusWarning, fontSize: 12, paddingHorizontal: 12, paddingTop: 8 }}>
          {error.code}: {error.message}
        </Text>
      ))}
      <ScrollView horizontal>
        <Text selectable style={{ color: theme.colors.foreground, fontFamily: MONOSPACE, fontSize: 12, lineHeight: 18, padding: 12 }}>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

class BlockBoundary extends Component<{ theme: PluginTheme; code: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(previous: { code: string }) {
    // A later streaming update may fix the program; try again with the new code.
    if (this.state.error && previous.code !== this.props.code) this.setState({ error: null });
  }

  render() {
    const { theme } = this.props;
    if (!this.state.error) return this.props.children;
    return (
      <View style={{ padding: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colors.statusDanger, gap: 4 }}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13, fontWeight: "600" }}>This UI block failed to render</Text>
        <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {this.state.error.message}
        </Text>
      </View>
    );
  }
}
